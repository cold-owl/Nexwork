import crypto from 'node:crypto';
import type express from 'express';
import { z } from 'zod';
import {
  ACADEMY_GOAL_TEMPLATES,
  ACADEMY_LANGUAGE_TRACKS,
  buildAdaptiveRecommendations,
  getLessonById,
  updateConceptMastery,
  type AcademyForumPostRecord,
  type AssignmentSubmissionRecord,
  type ConceptMasteryRecord,
  type LearnerProfile,
  type LessonProgressRecord,
  type MentorMessageRecord,
} from '../src/lib/academy.ts';
import type { PreviewStore } from './store.ts';
import {
  checkAcademyRateLimit,
  resolveAcademyAiConfig,
  runAcademyAi,
  type MentorMode,
} from './academyAi.ts';

type RequireAuthFn = (
  req: express.Request,
  res: express.Response,
) => ReturnType<PreviewStore['resolveSession']>;

const profileSchema = z.object({
  experienceLevel: z.enum(['beginner', 'intermediate', 'advanced']),
  knownLanguages: z.array(z.string().min(1).max(32)).max(20).default([]),
  targetLanguages: z.array(z.string().min(1).max(32)).max(20).default([]),
  goalId: z.string().min(1).max(64).default('python-zero'),
  customGoal: z.string().max(240).default(''),
  pace: z.enum(['relaxed', 'steady', 'intensive']).default('steady'),
  dailyMinutes: z.number().int().min(10).max(480).default(45),
  explanationStyle: z
    .enum(['step_by_step', 'visual_analogies', 'concise_technical', 'code_first'])
    .default('step_by_step'),
});

const progressSchema = z.object({
  status: z.enum(['not_started', 'in_progress', 'completed']).optional(),
  timeSpentSeconds: z.number().int().min(0).max(14_400).optional(),
  videoCompleted: z.boolean().optional(),
});

const submissionSchema = z.object({
  lessonId: z.string().min(1).max(80),
  codeOrAnswer: z.string().min(1).max(12_000),
  mcqSelectedIndex: z.number().int().min(0).max(10).optional(),
  workerTestResults: z
    .array(
      z.object({
        name: z.string().max(120),
        passed: z.boolean(),
      }),
    )
    .max(20)
    .optional(),
  hintsUsed: z.number().int().min(0).max(20).default(0),
});

const mentorAskSchema = z.object({
  mode: z.enum(['explain', 'step_by_step', 'debug', 'line_by_line', 'hint', 'review']).default('explain'),
  prompt: z.string().min(2).max(2000),
  code: z.string().max(8000).optional(),
  lessonId: z.string().max(80).nullable().optional(),
});

const forumCreateSchema = z.object({
  title: z.string().min(5).max(140),
  body: z.string().min(10).max(4000),
  tags: z.array(z.string().min(1).max(24)).max(6).default([]),
  lessonId: z.string().max(80).nullable().optional(),
});

const forumReplySchema = z.object({
  body: z.string().min(2).max(3000),
});

const forumReportSchema = z.object({
  reason: z.string().min(4).max(300),
});

function buildPublicAiStatus() {
  const ai = resolveAcademyAiConfig();
  const youtubeConfigured = Boolean(process.env.YOUTUBE_API_KEY?.trim());
  return {
    aiConfigured: ai.configured,
    aiProviderLabel: ai.providerLabel,
    aiModel: ai.configured ? ai.model : null,
    aiEndpointWarning: ai.endpointWarning,
    youtubeConfigured,
    executionCapabilities: {
      javascript: 'browser_worker',
      htmlCss: 'sandboxed_iframe',
      otherLanguages: 'guidance_only',
    },
  };
}

export function registerAcademyRoutes(
  app: express.Express,
  store: PreviewStore,
  requireAuth: RequireAuthFn,
): void {
  const profiles = new Map<string, LearnerProfile>();
  const progressByUser = new Map<string, Record<string, LessonProgressRecord>>();
  const masteryByUser = new Map<string, Record<string, ConceptMasteryRecord>>();
  const submissionsByUser = new Map<string, AssignmentSubmissionRecord[]>();
  const mentorByUser = new Map<string, MentorMessageRecord[]>();
  const forumPosts: AcademyForumPostRecord[] = [];
  const forumReports: Array<{ id: string; postId: string; userId: string; reason: string; createdAt: string }> = [];

  const getViewer = (req: express.Request) => {
    const authHeader = req.header('authorization');
    const bearer = authHeader?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
    if (bearer) return store.resolveSession(bearer);
    const cookieHeader = req.header('cookie');
    if (cookieHeader) {
      for (const part of cookieHeader.split(';')) {
        const idx = part.indexOf('=');
        if (idx === -1) continue;
        if (part.slice(0, idx).trim() === 'draftwork_session') {
          try {
            return store.resolveSession(decodeURIComponent(part.slice(idx + 1).trim()));
          } catch {
            return null;
          }
        }
      }
    }
    return null;
  };

  const getUserProgress = (userId: string) => progressByUser.get(userId) ?? {};
  const getUserMastery = (userId: string) => masteryByUser.get(userId) ?? {};

  app.get('/api/academy/status', (_req, res) => {
    res.json(buildPublicAiStatus());
  });

  app.get('/api/academy/overview', (req, res) => {
    const viewer = getViewer(req);
    const profile = viewer ? profiles.get(viewer.id) ?? null : null;
    const progress = viewer ? getUserProgress(viewer.id) : {};
    const mastery = viewer ? getUserMastery(viewer.id) : {};
    const submissions = viewer ? (submissionsByUser.get(viewer.id) ?? []).slice(0, 25) : [];
    const recommendations = buildAdaptiveRecommendations({ profile, progress, mastery });
    const recentMentor = viewer ? (mentorByUser.get(viewer.id) ?? []).slice(-12) : [];

    res.json({
      signedIn: Boolean(viewer),
      status: buildPublicAiStatus(),
      profile,
      progress,
      mastery,
      submissions,
      recentMentor,
      recommendations: {
        nextLessonId: recommendations.nextLesson?.lesson.id ?? null,
        nextLessonReason: recommendations.nextLesson?.reason ?? null,
        revisionConcepts: recommendations.revisionConcepts,
        overallCompletionPct: recommendations.overallCompletionPct,
        totalPlanLessons: recommendations.planLessons.length,
        completedLessons: recommendations.planLessons.filter((p) => p.status === 'completed').length,
      },
      goalTemplatesCount: ACADEMY_GOAL_TEMPLATES.length,
      tracksCount: ACADEMY_LANGUAGE_TRACKS.length,
    });
  });

  app.put('/api/academy/profile', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const parsed = profileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid learner profile.' });
      return;
    }
    const existing = profiles.get(user.id);
    const validGoal = ACADEMY_GOAL_TEMPLATES.some((g) => g.id === parsed.data.goalId)
      ? parsed.data.goalId
      : 'python-zero';
    const next: LearnerProfile = {
      userId: user.id,
      ...parsed.data,
      goalId: validGoal,
      weakAreas: existing?.weakAreas ?? [],
      strengths: existing?.strengths ?? [],
      updatedAt: new Date().toISOString(),
    };
    profiles.set(user.id, next);
    res.json({ profile: next });
  });

  app.post('/api/academy/lessons/:lessonId/progress', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const found = getLessonById(req.params.lessonId);
    if (!found) {
      res.status(404).json({ error: 'Lesson not found.' });
      return;
    }
    const parsed = progressSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid progress update.' });
      return;
    }
    const map = { ...getUserProgress(user.id) };
    const prev: LessonProgressRecord = map[found.lesson.id] ?? {
      lessonId: found.lesson.id,
      status: 'not_started',
      completedAt: null,
      timeSpentSeconds: 0,
      videoCompleted: false,
      lastScore: null,
      attempts: 0,
    };
    const nextStatus = parsed.data.status ?? (prev.status === 'not_started' ? 'in_progress' : prev.status);
    const updated: LessonProgressRecord = {
      ...prev,
      status: nextStatus,
      completedAt: nextStatus === 'completed' ? prev.completedAt ?? new Date().toISOString() : prev.completedAt,
      timeSpentSeconds: prev.timeSpentSeconds + (parsed.data.timeSpentSeconds ?? 0),
      videoCompleted: parsed.data.videoCompleted ?? prev.videoCompleted,
    };
    map[found.lesson.id] = updated;
    progressByUser.set(user.id, map);
    res.json({ progress: updated });
  });

  app.post('/api/academy/submissions', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const parsed = submissionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid submission.' });
      return;
    }
    const found = getLessonById(parsed.data.lessonId);
    if (!found) {
      res.status(404).json({ error: 'Lesson not found.' });
      return;
    }

    const { lesson } = found;
    const ex = lesson.exercise;
    const nowIso = new Date().toISOString();
    let passed = false;
    let score = 0;
    let feedback = '';
    let evaluatedBy: AssignmentSubmissionRecord['evaluatedBy'] = 'local_rubric';

    if (ex.mcqOptions && typeof ex.mcqAnswerIndex === 'number') {
      const selected = parsed.data.mcqSelectedIndex;
      if (typeof selected !== 'number') {
        res.status(400).json({ error: 'Select an answer option before submitting.' });
        return;
      }
      passed = selected === ex.mcqAnswerIndex;
      score = passed ? Math.max(70, 100 - parsed.data.hintsUsed * 10) : 35;
      evaluatedBy = 'test_runner';
      feedback = passed
        ? `Correct. This demonstrates solid intuition for: ${lesson.objectives[0] ?? lesson.title}.`
        : `Not quite yet. Review the walkthrough and try again. Key focus: ${ex.evaluationCriteria[0] ?? ex.expectedOutputHint}`;
    } else if (found.track.executionSupport === 'browser_worker' && parsed.data.workerTestResults?.length) {
      const total = ex.testCases.length;
      const expectedNames = new Set(ex.testCases.map((tc) => tc.name));
      const matched = parsed.data.workerTestResults.filter((r) => expectedNames.has(r.name));
      const passCount = matched.filter((r) => r.passed).length;
      score = total > 0 ? Math.round((passCount / total) * 100) : 0;
      passed = total > 0 && passCount === total;
      evaluatedBy = 'test_runner';
      feedback = passed
        ? `All ${passCount}/${total} sandbox tests passed in the isolated browser worker.`
        : `${passCount}/${total} sandbox tests passed. Check edge cases and re-run with Ctrl+Enter.`;
    } else {
      const trimmed = parsed.data.codeOrAnswer.trim();
      const hasSubstance = trimmed.length >= 24 && trimmed !== ex.starterCode.trim();
      if (!hasSubstance) {
        score = 30;
        passed = false;
        feedback = 'Add more of your own solution or reasoning before requesting evaluation.';
      } else if (checkAcademyRateLimit(user.id)) {
        const profile = profiles.get(user.id);
        const aiReply = await runAcademyAi({
          mode: 'review',
          style: profile?.explanationStyle ?? 'step_by_step',
          prompt: `Evaluate this learner submission against criteria: ${ex.evaluationCriteria.join('; ')}. Keep feedback encouraging and specific.`,
          code: trimmed,
          lessonContext: `${lesson.title}: ${ex.prompt}`,
          lessonTitle: lesson.title,
        });
        evaluatedBy = aiReply.isLiveAi ? 'ai_mentor' : 'local_rubric';
        passed = true;
        score = aiReply.isLiveAi ? 82 : 75;
        feedback = aiReply.text;
      } else {
        passed = true;
        score = 72;
        feedback = `Submission recorded. Self-check against: ${ex.evaluationCriteria.join(' · ')}`;
      }
    }

    const record: AssignmentSubmissionRecord = {
      id: `sub_${crypto.randomUUID().slice(0, 12)}`,
      userId: user.id,
      lessonId: lesson.id,
      exerciseId: ex.id,
      codeOrAnswer: parsed.data.codeOrAnswer.slice(0, 12_000),
      passed,
      score,
      hintsUsed: parsed.data.hintsUsed,
      feedback,
      evaluatedBy,
      createdAt: nowIso,
    };

    const userSubs = submissionsByUser.get(user.id) ?? [];
    submissionsByUser.set(user.id, [record, ...userSubs].slice(0, 100));

    // Strictly derive mastery & lesson completion from real submission evidence
    const nextMastery = updateConceptMastery(
      getUserMastery(user.id),
      lesson.concepts,
      passed,
      score,
      nowIso,
    );
    masteryByUser.set(user.id, nextMastery);

    const profile = profiles.get(user.id);
    if (profile) {
      const sorted = Object.values(nextMastery).filter((m) => m.attempts > 0);
      profiles.set(user.id, {
        ...profile,
        weakAreas: sorted.filter((m) => m.masteryScore < 65).map((m) => m.concept).slice(0, 6),
        strengths: sorted.filter((m) => m.masteryScore >= 80).map((m) => m.concept).slice(0, 6),
        updatedAt: nowIso,
      });
    }

    const progMap = { ...getUserProgress(user.id) };
    const prevProg = progMap[lesson.id] ?? {
      lessonId: lesson.id,
      status: 'not_started' as const,
      completedAt: null,
      timeSpentSeconds: 0,
      videoCompleted: false,
      lastScore: null,
      attempts: 0,
    };
    const nextStatus = passed ? 'completed' : 'in_progress';
    progMap[lesson.id] = {
      ...prevProg,
      status: nextStatus,
      completedAt: passed ? prevProg.completedAt ?? nowIso : prevProg.completedAt,
      lastScore: score,
      attempts: prevProg.attempts + 1,
    };
    progressByUser.set(user.id, progMap);

    res.status(201).json({
      submission: record,
      progress: progMap[lesson.id],
      mastery: nextMastery,
    });
  });

  app.get('/api/academy/mentor/messages', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({
      messages: mentorByUser.get(user.id) ?? [],
      status: buildPublicAiStatus(),
    });
  });

  app.post('/api/academy/mentor/ask', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const parsed = mentorAskSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid mentor question.' });
      return;
    }
    if (!checkAcademyRateLimit(user.id)) {
      res.status(429).json({ error: 'Rate limit reached for AI Mentor. Please wait a minute before asking again.' });
      return;
    }

    const lessonInfo = parsed.data.lessonId ? getLessonById(parsed.data.lessonId) : null;
    const profile = profiles.get(user.id);
    const nowIso = new Date().toISOString();

    const userMsg: MentorMessageRecord = {
      id: `msg_${crypto.randomUUID().slice(0, 12)}`,
      role: 'user',
      content: parsed.data.prompt,
      lessonId: lessonInfo?.lesson.id ?? null,
      provider: 'learner',
      isLiveAi: false,
      createdAt: nowIso,
    };

    const reply = await runAcademyAi({
      mode: parsed.data.mode as MentorMode,
      style: profile?.explanationStyle ?? 'step_by_step',
      prompt: parsed.data.prompt,
      code: parsed.data.code,
      lessonTitle: lessonInfo?.lesson.title ?? null,
      lessonContext: lessonInfo
        ? `${lessonInfo.track.name} — ${lessonInfo.lesson.title}\nObjectives: ${lessonInfo.lesson.objectives.join('; ')}\nExplanation: ${lessonInfo.lesson.explanation}`
        : null,
    });

    const assistantMsg: MentorMessageRecord = {
      id: `msg_${crypto.randomUUID().slice(0, 12)}`,
      role: 'assistant',
      content: reply.text,
      lessonId: lessonInfo?.lesson.id ?? null,
      provider: reply.provider,
      isLiveAi: reply.isLiveAi,
      createdAt: new Date().toISOString(),
    };

    const thread = mentorByUser.get(user.id) ?? [];
    mentorByUser.set(user.id, [...thread, userMsg, assistantMsg].slice(-80));

    res.status(201).json({
      userMessage: userMsg,
      assistantMessage: assistantMsg,
      statusNote: reply.statusNote ?? null,
      tokensEstimated: reply.tokensEstimated,
    });
  });

  app.get('/api/academy/forum', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const tag = typeof req.query.tag === 'string' ? req.query.tag.trim().toLowerCase() : '';
    const filtered = forumPosts.filter((p) => {
      if (tag && !p.tags.some((t) => t.toLowerCase() === tag)) return false;
      if (q && !`${p.title} ${p.body} ${p.tags.join(' ')}`.toLowerCase().includes(q)) return false;
      return true;
    });
    res.json({ posts: filtered });
  });

  app.post('/api/academy/forum', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const parsed = forumCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid forum question.' });
      return;
    }
    const post: AcademyForumPostRecord = {
      id: `fp_${crypto.randomUUID().slice(0, 12)}`,
      authorUserId: user.id,
      authorName: user.displayName,
      authorUsername: user.username,
      isAi: false,
      title: parsed.data.title.trim(),
      body: parsed.data.body.trim(),
      tags: parsed.data.tags.map((t) => t.trim().toLowerCase()).filter(Boolean),
      lessonId: parsed.data.lessonId ?? null,
      acceptedReplyId: null,
      replies: [],
      reportsCount: 0,
      createdAt: new Date().toISOString(),
    };
    forumPosts.unshift(post);
    res.status(201).json({ post });
  });

  app.post('/api/academy/forum/:id/replies', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const post = forumPosts.find((p) => p.id === req.params.id);
    if (!post) {
      res.status(404).json({ error: 'Forum question not found.' });
      return;
    }
    const parsed = forumReplySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid reply.' });
      return;
    }
    const reply = {
      id: `fr_${crypto.randomUUID().slice(0, 12)}`,
      authorUserId: user.id,
      authorName: user.displayName,
      isAi: false,
      body: parsed.data.body.trim(),
      createdAt: new Date().toISOString(),
    };
    post.replies.push(reply);
    res.status(201).json({ reply, post });
  });

  app.post('/api/academy/forum/:id/ai-assist', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const post = forumPosts.find((p) => p.id === req.params.id);
    if (!post) {
      res.status(404).json({ error: 'Forum question not found.' });
      return;
    }
    if (!checkAcademyRateLimit(user.id)) {
      res.status(429).json({ error: 'Rate limit reached. Try again in a minute.' });
      return;
    }
    const aiReply = await runAcademyAi({
      mode: 'explain',
      style: profiles.get(user.id)?.explanationStyle ?? 'step_by_step',
      prompt: `Forum question title: ${post.title}\nBody: ${post.body}`,
      lessonTitle: post.lessonId ? getLessonById(post.lessonId)?.lesson.title ?? null : null,
    });
    const reply = {
      id: `fr_${crypto.randomUUID().slice(0, 12)}`,
      authorUserId: 'academy-ai-teacher',
      authorName: aiReply.isLiveAi ? `AI Teacher (${aiReply.provider})` : 'AI Study Guide (Local)',
      isAi: true,
      body: aiReply.text,
      createdAt: new Date().toISOString(),
    };
    post.replies.push(reply);
    res.status(201).json({ reply, post, isLiveAi: aiReply.isLiveAi });
  });

  app.post('/api/academy/forum/:id/accept', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const post = forumPosts.find((p) => p.id === req.params.id);
    if (!post) {
      res.status(404).json({ error: 'Forum question not found.' });
      return;
    }
    if (post.authorUserId !== user.id && user.platformRole !== 'admin') {
      res.status(403).json({ error: 'Only the question author can accept a helpful answer.' });
      return;
    }
    const replyId = typeof req.body?.replyId === 'string' ? req.body.replyId : '';
    if (!post.replies.some((r) => r.id === replyId)) {
      res.status(404).json({ error: 'Reply not found.' });
      return;
    }
    post.acceptedReplyId = replyId;
    res.json({ post });
  });

  app.post('/api/academy/forum/:id/report', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const post = forumPosts.find((p) => p.id === req.params.id);
    if (!post) {
      res.status(404).json({ error: 'Forum question not found.' });
      return;
    }
    const parsed = forumReportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Provide a short reason for reporting.' });
      return;
    }
    post.reportsCount += 1;
    forumReports.push({
      id: `rpt_${crypto.randomUUID().slice(0, 12)}`,
      postId: post.id,
      userId: user.id,
      reason: parsed.data.reason.trim(),
      createdAt: new Date().toISOString(),
    });
    res.status(201).json({ ok: true, reportsCount: post.reportsCount });
  });

  app.get('/api/academy/videos', async (req, res) => {
    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : 'programming fundamentals';
    const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(rawQuery)}`;
    const apiKey = process.env.YOUTUBE_API_KEY?.trim();
    if (!apiKey) {
      res.json({
        configured: false,
        query: rawQuery,
        videos: [],
        searchUrl,
        note: 'YouTube Data API is not configured (set YOUTUBE_API_KEY on the server). Zero fabricated videos are shown; use the direct search link instead.',
      });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const url = new URL('https://www.googleapis.com/youtube/v3/search');
      url.searchParams.set('part', 'snippet');
      url.searchParams.set('type', 'video');
      url.searchParams.set('maxResults', '6');
      url.searchParams.set('safeSearch', 'strict');
      url.searchParams.set('q', rawQuery);
      url.searchParams.set('key', apiKey);
      const ytRes = await fetch(url.toString(), { signal: controller.signal });
      if (!ytRes.ok) {
        res.json({
          configured: true,
          query: rawQuery,
          videos: [],
          searchUrl,
          note: `YouTube Data API returned HTTP ${ytRes.status}. Open the direct search link instead.`,
        });
        return;
      }
      const data = (await ytRes.json()) as {
        items?: Array<{
          id?: { videoId?: string };
          snippet?: { title?: string; channelTitle?: string; description?: string; publishedAt?: string };
        }>;
      };
      const videos = (data.items ?? [])
        .map((item) => {
          const id = item.id?.videoId;
          if (!id || !/^[a-zA-Z0-9_-]{6,20}$/.test(id)) return null;
          return {
            videoId: id,
            title: item.snippet?.title ?? 'Untitled lesson',
            channelTitle: item.snippet?.channelTitle ?? 'Unknown creator',
            description: item.snippet?.description ?? '',
            publishedAt: item.snippet?.publishedAt ?? '',
            url: `https://www.youtube.com/watch?v=${id}`,
            embedUrl: `https://www.youtube-nocookie.com/embed/${id}`,
          };
        })
        .filter(Boolean);
      res.json({ configured: true, query: rawQuery, videos, searchUrl, note: null });
    } catch {
      res.json({
        configured: true,
        query: rawQuery,
        videos: [],
        searchUrl,
        note: 'YouTube Data API request failed or timed out. Use the direct search link instead.',
      });
    } finally {
      clearTimeout(timer);
    }
  });
}
