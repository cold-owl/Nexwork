import crypto from 'node:crypto';
import type express from 'express';
import {
  GAMING_SEPARATION_INVARIANTS,
  MISSION_DIFFICULTY_META,
  MISSION_TRACK_META,
  canReviewMissionSubmission,
  computePlayerProgression,
  evaluateGamingAchievements,
  type GamingPointEntry,
  type MissionDifficulty,
  type MissionTrack,
  type SubmissionStatus,
} from '../src/lib/ecoGaming.ts';
import { isSafeHttpUrl } from '../src/lib/validation.ts';
import type { PublicUser } from '../src/types/domain.ts';
import type { PreviewStore } from './store.ts';
import type { Phase26Handle } from './phase26Store.ts';

const NYSOR_REPO_URL = 'https://github.com/cold-owl/project-nysor';

const VALID_TRACKS = new Set<MissionTrack>(['engineering', 'nysor', 'team', 'community', 'seasonal']);
const VALID_DIFFICULTIES = new Set<MissionDifficulty>(['starter', 'intermediate', 'advanced', 'research']);

interface MissionRecord {
  id: string;
  slug: string;
  title: string;
  track: MissionTrack;
  difficulty: MissionDifficulty;
  summary: string;
  description: string;
  deliverables: string[];
  pointsReward: number;
  seasonId: string;
  isTeamMission: boolean;
  maxTeamSize: number;
  externalRepoUrl: string | null;
  externalIssueRef: string | null;
  nysorComponent: string | null;
  status: 'open' | 'closed';
  isSample: boolean;
  createdAt: string;
}

interface TeamMemberRecord {
  userId: string;
  username: string;
  displayName: string;
  responsibility: string;
  joinedAt: string;
}

interface MissionTeamRecord {
  id: string;
  missionId: string;
  name: string;
  goalNote: string;
  createdByUserId: string;
  members: TeamMemberRecord[];
  createdAt: string;
}

interface MissionSubmissionRecord {
  id: string;
  missionId: string;
  userId: string;
  username: string;
  displayName: string;
  teamId: string | null;
  teamName: string | null;
  summary: string;
  evidenceUrl: string;
  status: SubmissionStatus;
  reviewerUserId: string | null;
  reviewerUsername: string | null;
  reviewNote: string;
  reviewedAt: string | null;
  createdAt: string;
  isSample: boolean;
}

interface GamingLedgerRecord extends GamingPointEntry {
  isSample: boolean;
}

function isReviewer(user: ReturnType<PreviewStore['resolveSession']>): boolean {
  return Boolean(user && (user.platformRole === 'admin' || user.platformRole === 'moderator'));
}

function cleanText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

export function registerV7GamingRoutes(
  app: express.Application,
  store: PreviewStore,
  requireAuth: (req: express.Request, res: express.Response) => ReturnType<PreviewStore['resolveSession']>,
  deps?: { logAudit?: Phase26Handle['logAudit'] },
) {
  const seasonId = GAMING_SEPARATION_INVARIANTS.currentSeasonId;

  const audit = (
    actor: ReturnType<PreviewStore['resolveSession']>,
    action: string,
    targetType: string,
    targetId: string,
  ) => {
    if (!deps?.logAudit || !actor) return;
    deps.logAudit(store.toPublicUser(actor) as PublicUser, null, action, targetType, targetId);
  };

  const missions: MissionRecord[] = [
    {
      id: 'mis-nysor-cycle-tests',
      slug: 'nysor-graph-cycle-tests',
      title: 'Author cycle-detection test cases for Nysor dependency graphs',
      track: 'nysor',
      difficulty: 'starter',
      summary:
        'Design minimal, reproducible test fixtures proving Nysor catches direct and indirect cycles before IR compilation.',
      description:
        'Independent contribution mission supporting cold-owl/project-nysor. Write clear graph specs covering self-loops, 2-node cycles, diamond DAGs (valid), and disconnected subgraphs so maintainers can validate dependency ordering reliably. Do not claim Draftwork executes Nysor natively — link your branch, PR, or reproducible snippet on GitHub.',
      deliverables: [
        'At least 4 minimal graph test fixtures (2 cyclic, 2 valid DAGs)',
        'Expected diagnostic behavior note for each case',
        'Public link to repository branch, gist, or PR referencing cold-owl/project-nysor',
      ],
      pointsReward: 50,
      seasonId,
      isTeamMission: false,
      maxTeamSize: 1,
      externalRepoUrl: NYSOR_REPO_URL,
      externalIssueRef: 'dependency-validation',
      nysorComponent: 'Dependency Graph & IR Compiler',
      status: 'open',
      isSample: true,
      createdAt: '2026-10-04T10:00:00.000Z',
    },
    {
      id: 'mis-nysor-dissolver-spec',
      slug: 'nysor-dissolver-port-spec',
      title: 'Specify a typed Dissolver block for heterogeneous I/O ports',
      track: 'nysor',
      difficulty: 'intermediate',
      summary:
        'Document and prototype conversion semantics for a Nysor Dissolver block bridging two incompatible port types.',
      description:
        'Dissolvers allow Nysor graphs to bridge heterogeneous blocks cleanly without hardcoding pairwise adapters. Propose a concise block contract covering input/output port schemas, precision or data-loss warnings, error states, and one worked example.',
      deliverables: [
        'External block schema definition with named input/output ports',
        'Failure mode table (overflow, missing field, unit mismatch)',
        'Worked conversion example linking source data to expected output',
      ],
      pointsReward: 110,
      seasonId,
      isTeamMission: true,
      maxTeamSize: 3,
      externalRepoUrl: NYSOR_REPO_URL,
      externalIssueRef: 'dissolver-blocks',
      nysorComponent: 'Dissolver Blocks & Port Contracts',
      status: 'open',
      isSample: true,
      createdAt: '2026-10-08T12:00:00.000Z',
    },
    {
      id: 'mis-nysor-taskflow-benchmark',
      slug: 'nysor-taskflow-parallel-benchmark',
      title: 'Benchmark parallel Taskflow scheduling under fan-out load',
      track: 'nysor',
      difficulty: 'advanced',
      summary:
        'Measure single-thread vs. multi-thread execution latency for a synthetic fan-out/fan-in block graph.',
      description:
        'Help Nysor stay honest about hardware-aware adaptation. Reproduce a repeatable benchmark script with recorded CPU count, RAM budget, compiler flags, and warm/cold run variance — explicitly labeling where serial execution beats parallel overhead.',
      deliverables: [
        'Repeatable benchmark script with exact build instructions',
        'Hardware environment record (OS, CPU cores, RAM, compiler version)',
        'Median and p95 timings across at least 3 graph widths',
      ],
      pointsReward: 210,
      seasonId,
      isTeamMission: true,
      maxTeamSize: 4,
      externalRepoUrl: NYSOR_REPO_URL,
      externalIssueRef: 'taskflow-parallelism',
      nysorComponent: 'Taskflow Parallel Executor',
      status: 'open',
      isSample: true,
      createdAt: '2026-10-12T15:30:00.000Z',
    },
    {
      id: 'mis-nysor-onboarding-docs',
      slug: 'nysor-first-workflow-guide',
      title: 'Write a newcomer guide for building a first Nysor workflow',
      track: 'nysor',
      difficulty: 'starter',
      summary:
        'Turn raw block-graph concepts into a calm, copy-pasteable 10-minute walkthrough for new contributors.',
      description:
        'Lower the barrier to contributing to cold-owl/project-nysor. Walk a developer from reading an external block definition through composing a two-step graph and verifying output, noting every assumption honestly.',
      deliverables: [
        'Step-by-step markdown guide reviewed by at least one peer',
        'Plain-language glossary entries for Block, Port, IR, and Dissolver',
        'Clear troubleshooting checklist for common build/schema errors',
      ],
      pointsReward: 45,
      seasonId,
      isTeamMission: false,
      maxTeamSize: 1,
      externalRepoUrl: NYSOR_REPO_URL,
      externalIssueRef: 'contributor-docs',
      nysorComponent: 'Documentation & Examples',
      status: 'open',
      isSample: true,
      createdAt: '2026-10-15T09:00:00.000Z',
    },
    {
      id: 'mis-eng-migration-audit',
      slug: 'additive-sql-migration-verifier',
      title: 'Build a minimal additive-only SQL migration check',
      track: 'engineering',
      difficulty: 'intermediate',
      summary:
        'Create a deterministic test or CLI check that rejects destructive DDL statements before staging rollout.',
      description:
        'Practice production reliability. Write a small script or test suite that parses SQL migration files and flags DROP TABLE, DROP COLUMN, TRUNCATE, or unguarded DELETE statements while allowing safe additive CREATE/ALTER operations.',
      deliverables: [
        'Runnable verification script or unit test file',
        'Fixtures covering 2 rejected destructive patterns and 2 valid additive migrations',
        'Brief README explaining false-positive boundaries',
      ],
      pointsReward: 95,
      seasonId,
      isTeamMission: false,
      maxTeamSize: 1,
      externalRepoUrl: null,
      externalIssueRef: null,
      nysorComponent: null,
      status: 'open',
      isSample: true,
      createdAt: '2026-10-18T11:00:00.000Z',
    },
    {
      id: 'mis-team-collab-cli',
      slug: 'team-reproducible-bug-clinic',
      title: 'Run a 2–4 person reproducible bug clinic',
      track: 'team',
      difficulty: 'intermediate',
      summary:
        'Pair up across roles (repro author, root-cause analyst, test writer, doc reviewer) to turn an open issue into a verified fix plan.',
      description:
        'Designed for cooperative learning without solo farming. Form a small team, record each member’s responsibility, and submit a single evidence link summarizing the minimal reproduction, root cause, and regression test plan.',
      deliverables: [
        'Team roster with distinct responsibility notes for every member',
        'Minimal reproduction steps confirmed by at least two teammates',
        'Proposed regression test case or patch link',
      ],
      pointsReward: 120,
      seasonId,
      isTeamMission: true,
      maxTeamSize: 4,
      externalRepoUrl: null,
      externalIssueRef: null,
      nysorComponent: null,
      status: 'open',
      isSample: true,
      createdAt: '2026-10-20T14:00:00.000Z',
    },
    {
      id: 'mis-community-first-review',
      slug: 'community-constructive-review',
      title: 'Complete two thoughtful code or design reviews for newcomers',
      track: 'community',
      difficulty: 'starter',
      summary:
        'Help a fellow builder sharpen a starter project with concrete, respectful, evidence-backed feedback.',
      description:
        'Community health depends on calm technical critique. Share links to two public reviews that highlight strengths, identify one actionable trade-off, and suggest a clear next step without rewriting someone else’s project uninvited.',
      deliverables: [
        'Links to 2 substantive reviews written during the current season',
        'Short reflection on what helped the author unblock fastest',
      ],
      pointsReward: 40,
      seasonId,
      isTeamMission: false,
      maxTeamSize: 1,
      externalRepoUrl: null,
      externalIssueRef: null,
      nysorComponent: null,
      status: 'open',
      isSample: true,
      createdAt: '2026-10-22T08:30:00.000Z',
    },
    {
      id: 'mis-seasonal-open-graph-sprint',
      slug: 'season-2026-q4-graph-sprint',
      title: 'Season Q4 Sprint: Publish a composable workflow demo',
      track: 'seasonal',
      difficulty: 'research',
      summary:
        'Seasonal capstone event inviting teams or solo builders to share a small, inspectable DAG or automation pipeline.',
      description:
        'Part of Season 2026 Q4 — Open Graph Foundations. Build a tiny deterministic pipeline (in TypeScript, Rust, Python, or C++), visualize or print its dependency plan, and document trade-offs honestly for the community.',
      deliverables: [
        'Working repository or interactive demo link with open license',
        'Dependency graph diagram or structured JSON description',
        'Limitations note explaining what the prototype does not yet handle',
      ],
      pointsReward: 240,
      seasonId,
      isTeamMission: true,
      maxTeamSize: 5,
      externalRepoUrl: null,
      externalIssueRef: null,
      nysorComponent: null,
      status: 'open',
      isSample: true,
      createdAt: '2026-10-25T16:00:00.000Z',
    },
  ];

  const teams: MissionTeamRecord[] = [];
  const submissions: MissionSubmissionRecord[] = [];
  const ledger: GamingLedgerRecord[] = [];

  // Seed clearly labeled sample team + accepted Gaming XP history for realistic leaderboards.
  // Strictly isolated from spendable Draftwork Points (DP) and Professional Reputation.
  const elena = store.findUserByUsername('elena-vance');
  const marcus = store.findUserByUsername('marcus-chen');
  const priya = store.findUserByUsername('priya-raman');

  if (elena && marcus && priya) {
    teams.push({
      id: 'team-sample-dissolver',
      missionId: 'mis-nysor-dissolver-spec',
      name: 'Graph Bridge Guild',
      goalNote: 'Drafting a clean float-to-integer Dissolver contract with lossy-cast warnings.',
      createdByUserId: elena.id,
      members: [
        {
          userId: elena.id,
          username: elena.username,
          displayName: elena.displayName,
          responsibility: 'Port schema & error semantics',
          joinedAt: '2026-10-26T09:00:00.000Z',
        },
        {
          userId: marcus.id,
          username: marcus.username,
          displayName: marcus.displayName,
          responsibility: 'Worked examples & edge-case tests',
          joinedAt: '2026-10-26T12:00:00.000Z',
        },
      ],
      createdAt: '2026-10-26T09:00:00.000Z',
    });

    const sampleAwards: Array<{
      id: string;
      user: typeof elena;
      missionId: string;
      track: MissionTrack;
      delta: number;
      reason: string;
      evidenceUrl: string;
      createdAt: string;
    }> = [
      {
        id: 'gp-sample-1',
        user: elena,
        missionId: 'mis-nysor-cycle-tests',
        track: 'nysor',
        delta: 50,
        reason: 'Sample accepted mission: cycle-detection test fixtures for cold-owl/project-nysor.',
        evidenceUrl: NYSOR_REPO_URL,
        createdAt: '2026-10-28T14:00:00.000Z',
      },
      {
        id: 'gp-sample-2',
        user: elena,
        missionId: 'mis-eng-migration-audit',
        track: 'engineering',
        delta: 95,
        reason: 'Sample accepted mission: additive-only SQL migration verifier.',
        evidenceUrl: 'https://github.com/cold-owl/Nexwork',
        createdAt: '2026-11-02T11:30:00.000Z',
      },
      {
        id: 'gp-sample-3',
        user: marcus,
        missionId: 'mis-team-collab-cli',
        track: 'team',
        delta: 120,
        reason: 'Sample accepted team mission: reproducible bug clinic.',
        evidenceUrl: 'https://github.com/cold-owl/Nexwork',
        createdAt: '2026-11-04T16:15:00.000Z',
      },
      {
        id: 'gp-sample-4',
        user: priya,
        missionId: 'mis-community-first-review',
        track: 'community',
        delta: 40,
        reason: 'Sample accepted mission: two newcomer project reviews.',
        evidenceUrl: 'https://github.com/cold-owl/Nexwork',
        createdAt: '2026-11-06T09:45:00.000Z',
      },
      {
        id: 'gp-sample-5',
        user: priya,
        missionId: 'mis-nysor-onboarding-docs',
        track: 'nysor',
        delta: 45,
        reason: 'Sample accepted mission: newcomer Nysor workflow walkthrough.',
        evidenceUrl: NYSOR_REPO_URL,
        createdAt: '2026-11-08T17:20:00.000Z',
      },
    ];

    for (const a of sampleAwards) {
      const subId = `sub-${a.id}`;
      submissions.push({
        id: subId,
        missionId: a.missionId,
        userId: a.user.id,
        username: a.user.username,
        displayName: a.user.displayName,
        teamId: null,
        teamName: null,
        summary: a.reason,
        evidenceUrl: a.evidenceUrl,
        status: 'accepted',
        reviewerUserId: 'sample-reviewer',
        reviewerUsername: 'draftwork-review',
        reviewNote: 'Sample demonstration entry for preview leaderboards.',
        reviewedAt: a.createdAt,
        createdAt: a.createdAt,
        isSample: true,
      });
      ledger.push({
        id: a.id,
        userId: a.user.id,
        delta: a.delta,
        track: a.track,
        seasonId,
        missionId: a.missionId,
        submissionId: subId,
        reason: a.reason,
        idempotencyKey: `mission:${subId}`,
        createdAt: a.createdAt,
        isSample: true,
      });
    }
  }

  function findMissionBySlug(slug: string): MissionRecord | undefined {
    return missions.find((m) => m.slug === slug);
  }

  function awardPointsOnce(entry: Omit<GamingLedgerRecord, 'id' | 'createdAt' | 'isSample'>): boolean {
    if (ledger.some((e) => e.idempotencyKey === entry.idempotencyKey)) {
      return false;
    }
    ledger.push({
      id: `gp-${crypto.randomUUID()}`,
      ...entry,
      createdAt: new Date().toISOString(),
      isSample: false,
    });
    return true;
  }

  // -------------------------------------------------------------------------
  // Public metadata & separation invariants
  // -------------------------------------------------------------------------
  app.get('/api/gaming/meta', (_req, res) => {
    res.json({
      tracks: MISSION_TRACK_META,
      difficulties: MISSION_DIFFICULTY_META,
      invariants: GAMING_SEPARATION_INVARIANTS,
      separationNote:
        'Gaming XP tracks mission progression, levels, and contextual leaderboards only. Spendable rewards are issued exclusively as Draftwork Points (DP). Gaming XP is never redeemable as cash, cannot be purchased, and never modifies Professional Reputation or platform-wide Achievements.',
      nysorNote:
        'Nysor missions link externally to cold-owl/project-nysor. Draftwork Gaming does not execute Nysor runtimes or perform live GitHub sync in this environment.',
    });
  });

  // -------------------------------------------------------------------------
  // Missions catalog & detail
  // -------------------------------------------------------------------------
  app.get('/api/gaming/missions', (req, res) => {
    const viewer = store.resolveSession(
      typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ')
        ? req.headers.authorization.slice(7).trim()
        : undefined,
    );
    const trackParam = typeof req.query.track === 'string' ? req.query.track.trim().toLowerCase() : '';
    const diffParam = typeof req.query.difficulty === 'string' ? req.query.difficulty.trim().toLowerCase() : '';
    const qParam = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

    const filtered = missions.filter((m) => {
      if (trackParam && trackParam !== 'all' && VALID_TRACKS.has(trackParam as MissionTrack) && m.track !== trackParam) {
        return false;
      }
      if (
        diffParam &&
        diffParam !== 'all' &&
        VALID_DIFFICULTIES.has(diffParam as MissionDifficulty) &&
        m.difficulty !== diffParam
      ) {
        return false;
      }
      if (qParam) {
        const hay = `${m.title} ${m.summary} ${m.description} ${m.nysorComponent ?? ''} ${m.track}`.toLowerCase();
        if (!hay.includes(qParam)) return false;
      }
      return true;
    });

    const items = filtered.map((m) => {
      const mTeams = teams.filter((t) => t.missionId === m.id);
      const mSubs = submissions.filter((s) => s.missionId === m.id && !s.isSample);
      const viewerTeam = viewer ? mTeams.find((t) => t.members.some((mem) => mem.userId === viewer.id)) ?? null : null;
      const viewerSubmission = viewer
        ? submissions
            .filter((s) => s.missionId === m.id && s.userId === viewer.id)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null
        : null;
      const pendingReviewCount = isReviewer(viewer)
        ? submissions.filter((s) => s.missionId === m.id && s.status === 'submitted').length
        : 0;

      return {
        ...m,
        teamCount: mTeams.length,
        submissionCount: mSubs.length,
        viewerTeam: viewerTeam ? { id: viewerTeam.id, name: viewerTeam.name, memberCount: viewerTeam.members.length } : null,
        viewerSubmissionStatus: viewerSubmission?.status ?? null,
        pendingReviewCount,
      };
    });

    res.json({
      missions: items,
      seasonId,
      seasonLabel: GAMING_SEPARATION_INVARIANTS.currentSeasonLabel,
    });
  });

  app.get('/api/gaming/missions/:slug', (req, res) => {
    const mission = findMissionBySlug(req.params.slug);
    if (!mission) {
      res.status(404).json({ error: 'Mission not found.' });
      return;
    }
    const viewer = store.resolveSession(
      typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ')
        ? req.headers.authorization.slice(7).trim()
        : undefined,
    );
    const reviewer = isReviewer(viewer);
    const missionTeams = teams.filter((t) => t.missionId === mission.id);
    const visibleSubmissions = submissions
      .filter((s) => s.missionId === mission.id)
      .filter((s) => reviewer || (viewer && s.userId === viewer.id))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    res.json({
      mission,
      teams: missionTeams,
      submissions: visibleSubmissions,
      canReview: reviewer,
    });
  });

  // -------------------------------------------------------------------------
  // Collaborative teams
  // -------------------------------------------------------------------------
  app.post('/api/gaming/missions/:slug/teams', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const mission = findMissionBySlug(req.params.slug);
    if (!mission) {
      res.status(404).json({ error: 'Mission not found.' });
      return;
    }
    if (!mission.isTeamMission) {
      res.status(400).json({ error: 'This is a solo mission and does not use teams.' });
      return;
    }
    const name = cleanText(req.body?.name, 64);
    const goalNote = cleanText(req.body?.goalNote, 240);
    const responsibility = cleanText(req.body?.responsibility, 100) || 'Team coordinator';
    if (name.length < 3) {
      res.status(400).json({ error: 'Team name must be at least 3 characters.' });
      return;
    }
    if (teams.some((t) => t.missionId === mission.id && t.name.toLowerCase() === name.toLowerCase())) {
      res.status(409).json({ error: 'A team with that name already exists on this mission.' });
      return;
    }
    if (teams.some((t) => t.missionId === mission.id && t.members.some((m) => m.userId === user.id))) {
      res.status(409).json({ error: 'You are already part of a team for this mission.' });
      return;
    }

    const now = new Date().toISOString();
    const team: MissionTeamRecord = {
      id: `team-${crypto.randomUUID()}`,
      missionId: mission.id,
      name,
      goalNote,
      createdByUserId: user.id,
      members: [
        {
          userId: user.id,
          username: user.username,
          displayName: user.displayName,
          responsibility,
          joinedAt: now,
        },
      ],
      createdAt: now,
    };
    teams.push(team);
    audit(user, 'gaming.team.created', 'gaming_mission_team', team.id);
    res.status(201).json({ team });
  });

  app.post('/api/gaming/missions/:slug/teams/:teamId/join', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const mission = findMissionBySlug(req.params.slug);
    if (!mission) {
      res.status(404).json({ error: 'Mission not found.' });
      return;
    }
    const team = teams.find((t) => t.id === req.params.teamId && t.missionId === mission.id);
    if (!team) {
      res.status(404).json({ error: 'Team not found for this mission.' });
      return;
    }
    if (team.members.some((m) => m.userId === user.id)) {
      res.status(409).json({ error: 'You are already a member of this team.' });
      return;
    }
    if (teams.some((t) => t.missionId === mission.id && t.members.some((m) => m.userId === user.id))) {
      res.status(409).json({ error: 'You are already part of another team on this mission.' });
      return;
    }
    if (team.members.length >= mission.maxTeamSize) {
      res.status(409).json({ error: `This team has reached its maximum size of ${mission.maxTeamSize}.` });
      return;
    }
    const responsibility = cleanText(req.body?.responsibility, 100);
    if (responsibility.length < 3) {
      res.status(400).json({ error: 'Describe your role or responsibility (at least 3 characters).' });
      return;
    }

    team.members.push({
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      responsibility,
      joinedAt: new Date().toISOString(),
    });
    audit(user, 'gaming.team.joined', 'gaming_mission_team', team.id);
    res.json({ team });
  });

  // -------------------------------------------------------------------------
  // Submissions & moderator/admin verification (anti-farming)
  // -------------------------------------------------------------------------
  app.post('/api/gaming/missions/:slug/submissions', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const mission = findMissionBySlug(req.params.slug);
    if (!mission) {
      res.status(404).json({ error: 'Mission not found.' });
      return;
    }
    if (mission.status !== 'open') {
      res.status(409).json({ error: 'This mission is closed to new submissions.' });
      return;
    }
    const summary = cleanText(req.body?.summary, 1200);
    const evidenceUrl = cleanText(req.body?.evidenceUrl, 500);
    const requestedTeamId = cleanText(req.body?.teamId, 120) || null;

    if (summary.length < 15) {
      res.status(400).json({ error: 'Provide a completion summary of at least 15 characters.' });
      return;
    }
    if (!evidenceUrl || !isSafeHttpUrl(evidenceUrl)) {
      res.status(400).json({ error: 'Provide a valid http:// or https:// evidence URL (PR, repo, gist, or doc).' });
      return;
    }

    let linkedTeam: MissionTeamRecord | null = null;
    if (requestedTeamId) {
      const candidate = teams.find((t) => t.id === requestedTeamId && t.missionId === mission.id);
      if (!candidate || !candidate.members.some((m) => m.userId === user.id)) {
        res.status(403).json({ error: 'You can only submit on behalf of a team you belong to.' });
        return;
      }
      linkedTeam = candidate;
    } else if (mission.isTeamMission) {
      linkedTeam = teams.find((t) => t.missionId === mission.id && t.members.some((m) => m.userId === user.id)) ?? null;
    }

    const submission: MissionSubmissionRecord = {
      id: `sub-${crypto.randomUUID()}`,
      missionId: mission.id,
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      teamId: linkedTeam?.id ?? null,
      teamName: linkedTeam?.name ?? null,
      summary,
      evidenceUrl,
      status: 'submitted',
      reviewerUserId: null,
      reviewerUsername: null,
      reviewNote: '',
      reviewedAt: null,
      createdAt: new Date().toISOString(),
      isSample: false,
    };
    submissions.push(submission);
    audit(user, 'gaming.submission.created', 'gaming_submission', submission.id);
    res.status(201).json({
      submission,
      note: 'Submission recorded for moderator or admin review. Gaming XP and eligible Draftwork Points (DP) are awarded only after verification.',
    });
  });

  app.post('/api/gaming/submissions/:id/review', (req, res) => {
    const reviewer = requireAuth(req, res);
    if (!reviewer) return;

    const submission = submissions.find((s) => s.id === req.params.id);
    if (!submission) {
      res.status(404).json({ error: 'Submission not found.' });
      return;
    }
    const check = canReviewMissionSubmission({
      reviewerUserId: reviewer.id,
      submitterUserId: submission.userId,
      reviewerRole: reviewer.platformRole,
      currentStatus: submission.status,
    });
    if (!check.ok) {
      res.status(403).json({ error: check.reason });
      return;
    }

    const decision = cleanText(req.body?.decision, 40) as SubmissionStatus;
    const reviewNote = cleanText(req.body?.reviewNote, 600);
    if (decision !== 'accepted' && decision !== 'changes_requested' && decision !== 'rejected') {
      res.status(400).json({ error: 'Decision must be accepted, changes_requested, or rejected.' });
      return;
    }

    const mission = missions.find((m) => m.id === submission.missionId);
    if (!mission) {
      res.status(404).json({ error: 'Associated mission not found.' });
      return;
    }

    submission.status = decision;
    submission.reviewerUserId = reviewer.id;
    submission.reviewerUsername = reviewer.username;
    submission.reviewNote = reviewNote;
    submission.reviewedAt = new Date().toISOString();

    let pointsAwardedTotal = 0;
    const awardedUserIds: string[] = [];

    if (decision === 'accepted') {
      const team = submission.teamId ? teams.find((t) => t.id === submission.teamId) : null;
      const recipients = team && team.members.length > 0 ? team.members.map((m) => m.userId) : [submission.userId];
      for (const recipientId of recipients) {
        const key =
          team && team.members.length > 0 ? `mission:${submission.id}:${recipientId}` : `mission:${submission.id}`;
        const created = awardPointsOnce({
          userId: recipientId,
          delta: mission.pointsReward,
          track: mission.track,
          seasonId: mission.seasonId,
          missionId: mission.id,
          submissionId: submission.id,
          reason: `Accepted mission: ${mission.title}`,
          idempotencyKey: key,
        });
        if (created) {
          pointsAwardedTotal += mission.pointsReward;
          awardedUserIds.push(recipientId);
        }
      }
    }

    audit(reviewer, `gaming.submission.${decision}`, 'gaming_submission', submission.id);
    res.json({
      submission,
      pointsAwardedPerMember: decision === 'accepted' ? mission.pointsReward : 0,
      pointsAwardedTotal,
      awardedUserIds,
    });
  });

  // -------------------------------------------------------------------------
  // Signed-in progression, achievements, history & ledger
  // -------------------------------------------------------------------------
  app.get('/api/gaming/me', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const myEntries = ledger
      .filter((e) => e.userId === user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const progression = computePlayerProgression(myEntries, seasonId);
    const mySubmissions = submissions
      .filter((s) => s.userId === user.id)
      .map((s) => ({
        ...s,
        missionSlug: missions.find((m) => m.id === s.missionId)?.slug ?? null,
        missionTitle: missions.find((m) => m.id === s.missionId)?.title ?? 'Mission',
        missionTrack: missions.find((m) => m.id === s.missionId)?.track ?? 'engineering',
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const myTeams = teams
      .filter((t) => t.members.some((m) => m.userId === user.id))
      .map((t) => ({
        ...t,
        missionSlug: missions.find((m) => m.id === t.missionId)?.slug ?? null,
        missionTitle: missions.find((m) => m.id === t.missionId)?.title ?? 'Mission',
      }));

    const acceptedSubmissions = mySubmissions.filter((s) => s.status === 'accepted').length;
    const acceptedNysorSubmissions = mySubmissions.filter(
      (s) => s.status === 'accepted' && s.missionTrack === 'nysor',
    ).length;

    const achievements = evaluateGamingAchievements({
      acceptedSubmissions,
      acceptedNysorSubmissions,
      teamMissionsJoined: myTeams.length,
      totalPoints: progression.totalPoints,
      level: progression.level,
    });

    res.json({
      progression,
      achievements,
      submissions: mySubmissions,
      teams: myTeams,
      ledger: myEntries,
      invariants: GAMING_SEPARATION_INVARIANTS,
    });
  });

  // -------------------------------------------------------------------------
  // Contextual leaderboards (Gaming XP only — never DP, followers, or reputation)
  // -------------------------------------------------------------------------
  app.get('/api/gaming/leaderboards', (req, res) => {
    const scopeParam = typeof req.query.scope === 'string' ? req.query.scope.trim().toLowerCase() : 'season';
    const validScopes = new Set(['season', 'overall', 'engineering', 'nysor', 'team', 'community', 'seasonal']);
    const scope = validScopes.has(scopeParam) ? scopeParam : 'season';

    const byUser = new Map<
      string,
      {
        scopedPoints: number;
        entries: GamingLedgerRecord[];
        hasSample: boolean;
      }
    >();

    for (const entry of ledger) {
      const existing = byUser.get(entry.userId) ?? { scopedPoints: 0, entries: [], hasSample: false };
      existing.entries.push(entry);
      if (entry.isSample) existing.hasSample = true;

      const matchesScope =
        scope === 'overall' ||
        (scope === 'season' && entry.seasonId === seasonId) ||
        entry.track === scope;
      if (matchesScope) {
        existing.scopedPoints += entry.delta;
      }
      byUser.set(entry.userId, existing);
    }

    const rows = Array.from(byUser.entries())
      .filter(([, value]) => value.scopedPoints > 0)
      .map(([userId, value]) => {
        const user = store.findUserById(userId);
        const progression = computePlayerProgression(value.entries, seasonId);
        return {
          userId,
          username: user?.username ?? userId,
          displayName: user?.displayName ?? 'Member',
          scopedPoints: value.scopedPoints,
          totalPoints: progression.totalPoints,
          level: progression.level,
          levelTitle: progression.levelTitle,
          isSample: value.hasSample,
        };
      })
      .sort((a, b) => b.scopedPoints - a.scopedPoints || a.displayName.localeCompare(b.displayName))
      .map((row, idx) => ({ rank: idx + 1, ...row }));

    res.json({
      scope,
      seasonId,
      seasonLabel: GAMING_SEPARATION_INVARIANTS.currentSeasonLabel,
      entries: rows,
      note: 'Contextual leaderboards reflect verified Gaming XP only — never Draftwork Points (DP), popularity, or Professional Reputation.',
    });
  });
}
