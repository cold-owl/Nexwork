import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  Check,
  CornerDownRight,
  ExternalLink,
  GitBranch,
  History,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { apiRequest, ApiError } from '../../services/api';
import { useAuth } from '../../app/AuthContext';
import { isSafeHttpUrl } from '../../lib/validation';
import {
  NYSOR_DIFFICULTY_META,
  NYSOR_DISCUSSION_ROOMS,
  NYSOR_LOBBY_INVARIANTS,
  NYSOR_RANK_TIERS,
  NYSOR_REVIEW_TIER_META,
  NYSOR_SPECIALIZATIONS,
  canAuthorAnyLobbyQuest,
  getNysorRankLabel,
  getNysorSpecializationMeta,
  resolveLobbyPermissions,
  type ComputedContributorRank,
  type NysorLobbyPermissions,
  type NysorQuestDifficulty,
  type NysorRankId,
  type NysorReviewTier,
  type NysorRoomId,
  type NysorRoomMeta,
  type NysorSpecializationId,
  type NysorSubmissionStatus,
} from '../../lib/nysorLobby';
import { Button, LinkButton } from '../ui/Button';
import { SkeletonRow } from '../ui/StateViews';

type LobbyView = 'quests' | 'ranks' | 'rooms' | 'audit';
type PostKind = 'discussion' | 'help_request' | 'rfc' | 'experiment' | 'mentorship';

interface GitHubVerification {
  status: string;
  verifiedAt: string;
  summary: string;
  githubState: string | null;
  githubTitle: string | null;
  source: 'github_public_api' | 'parser_only';
}

interface RepoSnapshot {
  repo: string;
  url: string;
  inspectedCommitSha: string;
  lastPushedAt: string;
  inspectedOn: string;
  isLiveSync: boolean;
  note: string;
}

interface QuestClaim {
  userId: string;
  username: string;
  displayName: string;
  note: string;
  claimedAt: string;
}

interface QuestItem {
  id: string;
  slug: string;
  parentQuestId: string | null;
  parentSlug: string | null;
  parentTitle: string | null;
  title: string;
  specialization: NysorSpecializationId;
  difficulty: NysorQuestDifficulty;
  targetMinRank: NysorRankId;
  targetMaxRank: NysorRankId;
  reviewTier: NysorReviewTier;
  objective: string;
  context: string;
  expectedOutcome: string;
  acceptanceCriteria: string[];
  dependencies: string[];
  subtasks: string[];
  verificationRequirements: string;
  docUrl: string | null;
  githubIssueNumber: number | null;
  repoPaths: string[];
  cmakeTestTarget: string | null;
  rewardPoints: number;
  status: 'open' | 'closed';
  closedAt: string | null;
  isSample: boolean;
  createdByName: string;
  createdByRank: NysorRankId;
  childrenCount: number;
  childrenTotalCount?: number;
  childrenCompletedCount?: number;
  childrenProgressPercent?: number;
  objectiveReadyForClosure?: boolean;
  activeClaimsCount: number;
  viewerClaimed?: boolean;
  viewerSubmissionStatus: NysorSubmissionStatus | null;
  submissionCount: number;
}

interface QuestSubmission {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  summary: string;
  evidenceUrl: string;
  revisionOfSubmissionId: string | null;
  githubVerification: GitHubVerification | null;
  status: NysorSubmissionStatus;
  reviewerUsername: string | null;
  reviewNote: string;
  createdAt: string;
  viewerCanReview?: { ok: boolean; reason?: string };
}

interface LinkedDiscussion {
  id: string;
  roomId: NysorRoomId;
  postKind: PostKind;
  title: string;
  authorDisplayName: string;
  authorRankSnapshot: NysorRankId;
  replyCount: number;
}

interface AuditEvent {
  id: string;
  actorLabel: string;
  action: string;
  targetType: string;
  targetId: string;
  detail: string;
  createdAt: string;
}

interface QuestDetailPayload {
  quest: QuestItem;
  parent: { id: string; slug: string; title: string } | null;
  children: Array<QuestItem & { acceptedCount?: number }>;
  claims: QuestClaim[];
  submissions: QuestSubmission[];
  linkedDiscussions: LinkedDiscussion[];
  auditTrail: AuditEvent[];
  viewerClaimed: boolean;
  viewerCanDecompose: boolean;
  viewerCanClose: boolean;
}

interface LobbyMePayload {
  rank?: ComputedContributorRank | null;
  permissions?: Partial<NysorLobbyPermissions> | null;
}

interface RosterEntry {
  userId: string;
  username: string;
  displayName: string;
  rank: NysorRankId;
  rankLabel: string;
  isMaintainerAppointed: boolean;
  acceptedQuests: number;
  topSpecializations: Array<{ id: NysorSpecializationId; shortLabel: string; level: number; levelLabel: string }>;
  isSample: boolean;
}

interface RoomSummary extends NysorRoomMeta {
  postCount: number;
  viewerCanRead: boolean;
  viewerCanPost: { ok: boolean; reason?: string };
}

interface RoomReply {
  id: string;
  authorDisplayName?: string;
  authorUsername?: string;
  authorRankSnapshot?: NysorRankId;
  authorRank?: NysorRankId;
  body: string;
  createdAt: string;
}

interface RoomPost {
  id: string;
  roomId: NysorRoomId;
  authorUsername: string;
  authorDisplayName: string;
  authorRankSnapshot?: NysorRankId;
  authorRank?: NysorRankId;
  specialization: NysorSpecializationId | null;
  linkedQuestId: string | null;
  linkedQuestSlug?: string | null;
  linkedQuestTitle?: string | null;
  postKind: PostKind;
  title: string;
  body: string;
  isSample?: boolean;
  createdAt: string;
  replies?: RoomReply[];
}

const STATUS_STYLE: Record<NysorSubmissionStatus, { label: string; cls: string }> = {
  submitted: { label: 'Pending review', cls: 'text-warn' },
  accepted: { label: 'Accepted', cls: 'text-ok' },
  changes_requested: { label: 'Changes requested', cls: 'text-warn' },
  rejected: { label: 'Not accepted', cls: 'text-danger' },
};

const POST_KIND_LABELS: Record<PostKind, string> = {
  discussion: 'Discussion',
  help_request: 'Help request',
  rfc: 'RFC / Proposal',
  experiment: 'Experiment',
  mentorship: 'Mentorship',
};

function verifyBadgeClass(status: string): string {
  if (status.startsWith('verified_')) return 'text-ok';
  if (status === 'not_found') return 'text-danger';
  return 'text-warn';
}

export function NysorLobbyPanel() {
  const { user } = useAuth();
  const [view, setView] = useState<LobbyView>('quests');

  const [quests, setQuests] = useState<QuestItem[]>([]);
  const [questsError, setQuestsError] = useState<string | null>(null);
  const [repoSnapshot, setRepoSnapshot] = useState<RepoSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [diffFilter, setDiffFilter] = useState<'all' | NysorQuestDifficulty>('all');
  const [specFilter, setSpecFilter] = useState<'all' | NysorSpecializationId>('all');
  const [query, setQuery] = useState('');

  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [detail, setDetail] = useState<QuestDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [me, setMe] = useState<LobbyMePayload | null>(null);
  const [roster, setRoster] = useState<RosterEntry[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);

  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [activeRoomId, setActiveRoomId] = useState<NysorRoomId>('welcome-hearth');
  const [roomKindFilter, setRoomKindFilter] = useState<'all' | PostKind>('all');
  const [roomSearch, setRoomSearch] = useState('');
  const [roomPosts, setRoomPosts] = useState<RoomPost[]>([]);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [roomCanPost, setRoomCanPost] = useState<{ ok: boolean; reason?: string }>({ ok: false });

  // Quest actions state
  const [claimNote, setClaimNote] = useState('');
  const [subUrl, setSubUrl] = useState('');
  const [subSummary, setSubSummary] = useState('');
  const [revisionOfId, setRevisionOfId] = useState<string | null>(null);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Quest authoring / decomposition drawer state
  const [composerOpen, setComposerOpen] = useState(false);
  const [qParentId, setQParentId] = useState<string | null>(null);
  const [qTitle, setQTitle] = useState('');
  const [qSpec, setQSpec] = useState<NysorSpecializationId>('graphs');
  const [qDiff, setQDiff] = useState<NysorQuestDifficulty>('beginner');
  const [qMinRank, setQMinRank] = useState<NysorRankId>('recruit');
  const [qMaxRank, setQMaxRank] = useState<NysorRankId>('initiate');
  const [qReviewTier, setQReviewTier] = useState<NysorReviewTier>('peer_and_mod');
  const [qObjective, setQObjective] = useState('');
  const [qOutcome, setQOutcome] = useState('');
  const [qCriteria, setQCriteria] = useState('');
  const [qReward, setQReward] = useState(40);
  const [qDocUrl, setQDocUrl] = useState<string>(NYSOR_LOBBY_INVARIANTS.externalRepoUrl);
  const [qRepoPaths, setQRepoPaths] = useState('');
  const [qCmakeTarget, setQCmakeTarget] = useState('');
  const [qIssueNum, setQIssueNum] = useState('');

  // Discussion post & reply form
  const [postTitle, setPostTitle] = useState('');
  const [postBody, setPostBody] = useState('');
  const [postSpec, setPostSpec] = useState<'' | NysorSpecializationId>('');
  const [postKind, setPostKind] = useState<PostKind>('discussion');
  const [postLinkedQuestId, setPostLinkedQuestId] = useState('');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  const loadQuests = useCallback(async () => {
    setLoading(true);
    setQuestsError(null);
    try {
      const data = await apiRequest<{ quests?: QuestItem[]; repoSnapshot?: RepoSnapshot }>('/api/nysor/lobby/quests');
      setQuests(Array.isArray(data?.quests) ? data.quests : []);
      if (data?.repoSnapshot) setRepoSnapshot(data.repoSnapshot);
    } catch (err) {
      setQuests([]);
      setQuestsError(err instanceof ApiError ? err.message : 'Unable to load Nysor quests right now.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDetail = useCallback(async (slug: string) => {
    setDetailLoading(true);
    setFeedback(null);
    setRevisionOfId(null);
    try {
      const data = await apiRequest<Partial<QuestDetailPayload>>(`/api/nysor/lobby/quests/${encodeURIComponent(slug)}`);
      if (!data?.quest) {
        setDetail(null);
        return;
      }
      setDetail({
        quest: {
          ...data.quest,
          acceptanceCriteria: Array.isArray(data.quest.acceptanceCriteria) ? data.quest.acceptanceCriteria : [],
          dependencies: Array.isArray(data.quest.dependencies) ? data.quest.dependencies : [],
          subtasks: Array.isArray(data.quest.subtasks) ? data.quest.subtasks : [],
          repoPaths: Array.isArray(data.quest.repoPaths) ? data.quest.repoPaths : [],
          childrenCount: data.quest.childrenCount ?? data.quest.childrenTotalCount ?? 0,
          activeClaimsCount: data.quest.activeClaimsCount ?? 0,
        },
        parent: data.parent ?? null,
        children: Array.isArray(data.children) ? data.children : [],
        claims: Array.isArray(data.claims) ? data.claims : [],
        submissions: Array.isArray(data.submissions) ? data.submissions : [],
        linkedDiscussions: Array.isArray(data.linkedDiscussions) ? data.linkedDiscussions : [],
        auditTrail: Array.isArray(data.auditTrail) ? data.auditTrail : [],
        viewerClaimed: data.viewerClaimed === true,
        viewerCanDecompose: data.viewerCanDecompose === true,
        viewerCanClose: data.viewerCanClose === true,
      });
    } catch {
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const loadMe = useCallback(async () => {
    if (!user) {
      setMe(null);
      return;
    }
    try {
      const data = await apiRequest<LobbyMePayload>('/api/nysor/lobby/me');
      setMe({
        rank: data?.rank ?? null,
        permissions: resolveLobbyPermissions(data?.permissions),
      });
    } catch {
      setMe(null);
    }
  }, [user]);

  const loadRoster = useCallback(async () => {
    try {
      const data = await apiRequest<{ roster?: RosterEntry[] }>('/api/nysor/lobby/roster');
      setRoster(Array.isArray(data?.roster) ? data.roster : []);
    } catch {
      setRoster([]);
    }
  }, []);

  const loadAudit = useCallback(async () => {
    try {
      const data = await apiRequest<{ events?: AuditEvent[] }>('/api/nysor/lobby/audit');
      setAuditEvents(Array.isArray(data?.events) ? data.events : []);
    } catch {
      setAuditEvents([]);
    }
  }, []);

  const loadRooms = useCallback(async () => {
    try {
      const data = await apiRequest<{ rooms?: RoomSummary[] }>('/api/nysor/lobby/rooms');
      setRooms(Array.isArray(data?.rooms) ? data.rooms : []);
    } catch {
      setRooms([]);
    }
  }, []);

  const loadRoomPosts = useCallback(
    async (roomId: NysorRoomId) => {
      setRoomError(null);
      try {
        const params = new URLSearchParams();
        if (roomKindFilter !== 'all') params.set('kind', roomKindFilter);
        if (roomSearch.trim()) params.set('q', roomSearch.trim());
        const qs = params.toString() ? `?${params.toString()}` : '';
        const data = await apiRequest<{
          posts?: RoomPost[];
          viewerCanPost?: { ok: boolean; reason?: string };
        }>(`/api/nysor/lobby/rooms/${encodeURIComponent(roomId)}/posts${qs}`);
        setRoomPosts(Array.isArray(data?.posts) ? data.posts : []);
        setRoomCanPost({
          ok: data?.viewerCanPost?.ok === true,
          reason: data?.viewerCanPost?.reason,
        });
      } catch (err) {
        setRoomPosts([]);
        setRoomCanPost({ ok: false });
        setRoomError(err instanceof ApiError ? err.message : 'Unable to open this discussion room.');
      }
    },
    [roomKindFilter, roomSearch],
  );

  useEffect(() => {
    void Promise.all([loadQuests(), loadRoster(), loadRooms(), loadMe()]);
  }, [loadQuests, loadRoster, loadRooms, loadMe, user]);

  useEffect(() => {
    if (view === 'rooms') {
      void loadRoomPosts(activeRoomId);
    } else if (view === 'audit') {
      void loadAudit();
    }
  }, [view, activeRoomId, loadRoomPosts, loadAudit, user]);

  const orderedQuests = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = quests.filter((item) => {
      if (diffFilter !== 'all' && item.difficulty !== diffFilter) return false;
      if (specFilter !== 'all' && item.specialization !== specFilter) return false;
      if (q) {
        const hay = `${item.title} ${item.objective} ${item.specialization} ${item.difficulty} ${(Array.isArray(item.repoPaths) ? item.repoPaths : []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const matchIds = new Set(matches.map((m) => m.id));
    const ordered: Array<{ quest: QuestItem; isChildIndent: boolean }> = [];
    const emitted = new Set<string>();

    for (const item of matches) {
      if (!item.parentQuestId || !matchIds.has(item.parentQuestId)) {
        if (!emitted.has(item.id)) {
          ordered.push({ quest: item, isChildIndent: false });
          emitted.add(item.id);
        }
        const children = matches.filter((c) => c.parentQuestId === item.id);
        for (const child of children) {
          if (!emitted.has(child.id)) {
            ordered.push({ quest: child, isChildIndent: true });
            emitted.add(child.id);
          }
        }
      }
    }
    return ordered;
  }, [quests, diffFilter, specFilter, query]);

  useEffect(() => {
    if (view !== 'quests') return;
    if (orderedQuests.length === 0) {
      setSelectedSlug(null);
      setDetail(null);
      return;
    }
    const stillHere = selectedSlug && orderedQuests.some((o) => o.quest.slug === selectedSlug);
    if (!stillHere) {
      const next = orderedQuests[0].quest.slug;
      setSelectedSlug(next);
      void loadDetail(next);
    }
  }, [view, orderedQuests, selectedSlug, loadDetail]);

  const openDecompose = (parent: QuestItem) => {
    setQParentId(parent.id);
    setQSpec(parent.specialization);
    setQDiff('beginner');
    setQMinRank('recruit');
    setQMaxRank('initiate');
    setQReviewTier('peer_and_mod');
    setQReward(40);
    setComposerOpen(true);
  };

  const handleClaim = async () => {
    if (!detail) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/nysor/lobby/quests/${encodeURIComponent(detail.quest.slug)}/claim`, {
        method: 'POST',
        body: JSON.stringify({ note: claimNote || 'Working on this quest' }),
      });
      setClaimNote('');
      setFeedback({ kind: 'ok', text: 'You joined this quest. Coordinate via linked discussions.' });
      await Promise.all([loadDetail(detail.quest.slug), loadQuests()]);
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof ApiError ? err.message : 'Unable to claim quest.' });
    } finally {
      setBusy(false);
    }
  };

  const handleUnclaim = async () => {
    if (!detail) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/nysor/lobby/quests/${encodeURIComponent(detail.quest.slug)}/claim`, {
        method: 'DELETE',
      });
      setFeedback({ kind: 'ok', text: 'Left quest participation.' });
      await Promise.all([loadDetail(detail.quest.slug), loadQuests()]);
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof ApiError ? err.message : 'Unable to leave quest.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCloseQuest = async () => {
    if (!detail) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/nysor/lobby/quests/${encodeURIComponent(detail.quest.slug)}/close`, {
        method: 'POST',
      });
      setFeedback({ kind: 'ok', text: 'Quest marked complete and closed.' });
      await Promise.all([loadDetail(detail.quest.slug), loadQuests()]);
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof ApiError ? err.message : 'Unable to close quest.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateQuest = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ quest?: QuestItem; slug?: string }>('/api/nysor/lobby/quests', {
        method: 'POST',
        body: JSON.stringify({
          parentQuestId: qParentId,
          title: qTitle,
          specialization: qSpec,
          difficulty: qDiff,
          targetMinRank: qMinRank,
          targetMaxRank: qMaxRank,
          reviewTier: qReviewTier,
          objective: qObjective,
          expectedOutcome: qOutcome,
          acceptanceCriteria: qCriteria,
          rewardPoints: Number(qReward),
          docUrl: qDocUrl || undefined,
          repoPaths: qRepoPaths.split(',').map((s) => s.trim()).filter(Boolean),
          cmakeTestTarget: qCmakeTarget || undefined,
          githubIssueNumber: qIssueNum ? Number(qIssueNum) : undefined,
        }),
      });
      const createdTitle = res.quest?.title ?? qTitle;
      const createdSlug = res.quest?.slug ?? res.slug ?? null;
      setQTitle('');
      setQObjective('');
      setQOutcome('');
      setQCriteria('');
      setQRepoPaths('');
      setQCmakeTarget('');
      setQIssueNum('');
      setQParentId(null);
      setComposerOpen(false);
      setFeedback({ kind: 'ok', text: `Quest created: "${createdTitle}".` });
      await loadQuests();
      if (createdSlug) {
        setSelectedSlug(createdSlug);
        await loadDetail(createdSlug);
      }
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof ApiError ? err.message : 'Unable to create quest.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitEvidence = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ submission?: QuestSubmission }>(
        `/api/nysor/lobby/quests/${encodeURIComponent(detail.quest.slug)}/submissions`,
        {
          method: 'POST',
          body: JSON.stringify({
            summary: subSummary,
            evidenceUrl: subUrl,
            revisionOfSubmissionId: revisionOfId || undefined,
          }),
        },
      );
      setSubSummary('');
      setSubUrl('');
      setRevisionOfId(null);
      const ghNote = res.submission?.githubVerification?.summary;
      setFeedback({
        kind: 'ok',
        text: `Evidence submitted for independent review.${ghNote ? ` ${ghNote}` : ''}`,
      });
      await Promise.all([loadDetail(detail.quest.slug), loadQuests(), loadMe()]);
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof ApiError ? err.message : 'Unable to submit evidence.' });
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyGithub = async (submissionId: string) => {
    if (!detail) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ githubVerification?: GitHubVerification }>(
        `/api/nysor/lobby/submissions/${encodeURIComponent(submissionId)}/verify-github`,
        { method: 'POST' },
      );
      setFeedback({
        kind: 'ok',
        text: res.githubVerification?.summary ?? 'GitHub verification completed.',
      });
      await loadDetail(detail.quest.slug);
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof ApiError ? err.message : 'GitHub check failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleReview = async (
    submissionId: string,
    decision: 'accepted' | 'changes_requested' | 'rejected',
  ) => {
    if (!detail) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ pointsAwarded?: number; awardedPoints?: number }>(
        `/api/nysor/lobby/submissions/${encodeURIComponent(submissionId)}/review`,
        {
          method: 'POST',
          body: JSON.stringify({ decision, reviewNote: reviewNotes[submissionId] ?? '' }),
        },
      );
      const awarded = res.pointsAwarded ?? res.awardedPoints ?? 0;
      setFeedback({
        kind: 'ok',
        text:
          decision === 'accepted'
            ? `Accepted. Awarded ${awarded} Nysor Progression points (NP).`
            : `Marked as ${(STATUS_STYLE[decision] ?? STATUS_STYLE.submitted).label.toLowerCase()}.`,
      });
      await Promise.all([loadDetail(detail.quest.slug), loadQuests(), loadMe(), loadRoster()]);
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof ApiError ? err.message : 'Review failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePost = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setRoomError(null);
    try {
      await apiRequest(`/api/nysor/lobby/rooms/${encodeURIComponent(activeRoomId)}/posts`, {
        method: 'POST',
        body: JSON.stringify({
          title: postTitle,
          body: postBody,
          specialization: postSpec || undefined,
          postKind,
          linkedQuestId: postLinkedQuestId || undefined,
        }),
      });
      setPostTitle('');
      setPostBody('');
      setPostSpec('');
      setPostLinkedQuestId('');
      await Promise.all([loadRoomPosts(activeRoomId), loadRooms()]);
    } catch (err) {
      setRoomError(err instanceof ApiError ? err.message : 'Unable to publish post.');
    } finally {
      setBusy(false);
    }
  };

  const handleReply = async (postId: string) => {
    const body = (replyDrafts[postId] ?? '').trim();
    if (body.length < 4) return;
    setBusy(true);
    setRoomError(null);
    try {
      await apiRequest(`/api/nysor/lobby/posts/${encodeURIComponent(postId)}/replies`, {
        method: 'POST',
        body: JSON.stringify({ body }),
      });
      setReplyDrafts((prev) => ({ ...prev, [postId]: '' }));
      await loadRoomPosts(activeRoomId);
    } catch (err) {
      setRoomError(err instanceof ApiError ? err.message : 'Unable to post reply.');
    } finally {
      setBusy(false);
    }
  };

  const permissions = resolveLobbyPermissions(me?.permissions);
  const canCreateAny = Boolean(me && canAuthorAnyLobbyQuest(permissions));

  return (
    <div className="space-y-6">
      {/* Lobby Banner with Honest Repository Snapshot */}
      <div className="rounded-xl border border-line bg-canvas-subtle p-5 md:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="max-w-2xl">
          <p className="font-mono text-xs text-accent flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>cold-owl/project-nysor · Ranked Contributor Lobby</span>
            {repoSnapshot ? (
              <span className="text-ink-muted inline-flex items-center gap-1">
                <GitBranch className="w-3 h-3" aria-hidden="true" />
                HEAD {repoSnapshot.inspectedCommitSha.slice(0, 7)} (read-only snapshot)
              </span>
            ) : null}
          </p>
          <h2 className="mt-1 text-xl md:text-2xl font-semibold tracking-tight text-ink">
            Learn by shipping quests. Earn scope, not ego.
          </h2>
          <p className="mt-2 text-sm text-ink-secondary leading-relaxed">
            Quests reference real files, CMake test targets, and GitHub issues (#22–#28) from{' '}
            <span className="text-ink font-medium">project-nysor</span>. Nysor stays an independent
            project — rank never buys authority, makes an opinion automatically correct, or converts
            into automatic Professional Reputation. Eligible accepted quests also award universal DP.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-muted">
            <a
              href={NYSOR_LOBBY_INVARIANTS.externalRepoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-accent hover:underline font-medium"
            >
              project-nysor on GitHub
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </a>
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              NP tracks Nysor rank · separate from GP, real money &amp; PR
            </span>
            <Link to="/wallet" className="text-ink-secondary hover:text-ink underline underline-offset-4">
              DP Wallet
            </Link>
          </div>
        </div>

        {/* Viewer Rank Card */}
        {user && me?.rank?.rank ? (
          <div className="lg:min-w-[270px] rounded-xl border border-line bg-surface p-4 shrink-0">
            <div className="flex items-baseline justify-between gap-3">
              <div>
                <p className="text-[11px] text-ink-muted">Your Nysor rank</p>
                <p className="text-lg font-semibold text-ink">
                  {me.rank.rank.label}
                  {me.rank.isMaintainerAppointed ? (
                    <span className="ml-1.5 text-[11px] font-normal text-ink-muted">Appointed</span>
                  ) : null}
                </p>
              </div>
              <p className="font-mono text-sm font-semibold text-ink tabular-nums">
                {me.rank.totalPoints ?? 0} <span className="text-xs font-normal text-ink-muted">NP</span>
              </p>
            </div>
            <div className="mt-3 h-1.5 w-full rounded-full bg-surface-hover overflow-hidden">
              <div
                className="h-full bg-accent-solid transition-all duration-300"
                style={{ width: `${me.rank.progressPercent ?? 0}%` }}
              />
            </div>
            <p className="mt-2 text-[11px] text-ink-muted">
              {me.rank.nextRank
                ? `Next: ${me.rank.nextRank.label} (${me.rank.progressPercent ?? 0}% criteria met${
                    me.rank.nextRank.maintainerAppointedOnly ? ' · appointment required' : ''
                  })`
                : 'Highest maintainer stewardship rank'}
            </p>
          </div>
        ) : user ? (
          <div className="lg:min-w-[270px] rounded-xl border border-line bg-surface p-4 shrink-0">
            <p className="text-[11px] text-ink-muted">Your Nysor rank</p>
            <p className="text-sm font-medium text-ink mt-1">Rank data unavailable</p>
            <p className="text-[11px] text-ink-muted mt-1">
              Authoring and restricted actions stay locked until rank data loads.
            </p>
          </div>
        ) : (
          <div className="shrink-0">
            <LinkButton to="/login" variant="primary" size="sm">
              Sign in to enter as Recruit
            </LinkButton>
          </div>
        )}
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-3">
        <div role="tablist" aria-label="Nysor Lobby views" className="flex flex-wrap items-center gap-5">
          {(
            [
              { id: 'quests', label: 'Quest hierarchy' },
              { id: 'ranks', label: 'Ranks & specializations' },
              { id: 'rooms', label: 'Rank discussions' },
              { id: 'audit', label: 'Audit log' },
            ] as const
          ).map((item) => {
            const active = view === item.id;
            return (
              <button
                key={item.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => {
                  setView(item.id);
                  setFeedback(null);
                }}
                className={`relative text-sm font-medium cursor-pointer transition-colors ${
                  active ? 'text-ink' : 'text-ink-secondary hover:text-ink'
                }`}
              >
                {item.label}
                {active ? (
                  <span className="absolute left-0 right-0 -bottom-[13px] h-[2px] bg-accent" />
                ) : null}
              </button>
            );
          })}
        </div>

        {view === 'quests' ? (
          <div className="flex items-center gap-2">
            {canCreateAny ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  setQParentId(null);
                  setComposerOpen((prev) => !prev);
                }}
              >
                <Plus className="w-3.5 h-3.5 mr-1" aria-hidden="true" />
                {composerOpen ? 'Close composer' : 'Author quest'}
              </Button>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
                <Lock className="w-3 h-3" aria-hidden="true" />
                Quest authoring unlocks at Engineer rank
              </span>
            )}
          </div>
        ) : null}
      </div>

      {feedback ? (
        <div
          role="status"
          className={`rounded-lg border border-line bg-canvas-subtle px-4 py-3 text-sm ${
            feedback.kind === 'ok' ? 'text-ok' : 'text-danger'
          }`}
        >
          {feedback.text}
        </div>
      ) : null}

      {/* AUTHOR / DECOMPOSE QUEST COMPOSER */}
      {composerOpen && view === 'quests' && canCreateAny ? (
        <form onSubmit={handleCreateQuest} className="rounded-xl border border-line bg-surface p-5 md:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-ink">
              {qParentId ? 'Decompose parent objective into child quest' : 'Author an engineering quest'}
            </h3>
            <button
              type="button"
              onClick={() => setComposerOpen(false)}
              className="text-xs text-ink-muted hover:text-ink cursor-pointer"
            >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input
              type="text"
              required
              minLength={8}
              value={qTitle}
              onChange={(e) => setQTitle(e.target.value)}
              placeholder="Quest title (concise engineering outcome)"
              aria-label="Quest title"
              className="h-9 px-3 rounded-md border border-line bg-canvas text-sm text-ink"
            />
            <select
              value={qSpec}
              onChange={(e) => setQSpec(e.target.value as NysorSpecializationId)}
              aria-label="Specialization"
              className="h-9 px-3 rounded-md border border-line bg-canvas text-sm text-ink"
            >
              {NYSOR_SPECIALIZATIONS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
            <select
              value={qDiff}
              onChange={(e) => {
                const d = e.target.value as NysorQuestDifficulty;
                setQDiff(d);
                setQReward(NYSOR_DIFFICULTY_META[d].minReward);
              }}
              aria-label="Difficulty"
              className="h-9 px-3 rounded-md border border-line bg-canvas text-sm text-ink"
            >
              <option value="beginner" disabled={!permissions.canCreateBeginner}>
                Beginner (20–70 NP)
              </option>
              <option value="intermediate" disabled={!permissions.canCreateIntermediate}>
                Intermediate (75–160 NP)
              </option>
              <option value="advanced" disabled={!permissions.canCreateAdvanced}>
                Advanced (165–320 NP)
              </option>
            </select>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={qMinRank}
                onChange={(e) => setQMinRank(e.target.value as NysorRankId)}
                aria-label="Minimum target rank"
                className="h-9 px-2.5 rounded-md border border-line bg-canvas text-sm text-ink"
              >
                {NYSOR_RANK_TIERS.map((r) => (
                  <option key={r.id} value={r.id}>
                    Min: {r.label}
                  </option>
                ))}
              </select>
              <select
                value={qMaxRank}
                onChange={(e) => setQMaxRank(e.target.value as NysorRankId)}
                aria-label="Maximum target rank"
                className="h-9 px-2.5 rounded-md border border-line bg-canvas text-sm text-ink"
              >
                {NYSOR_RANK_TIERS.map((r) => (
                  <option key={r.id} value={r.id}>
                    Max: {r.label}
                  </option>
                ))}
              </select>
            </div>
            <select
              value={qReviewTier}
              onChange={(e) => setQReviewTier(e.target.value as NysorReviewTier)}
              aria-label="Review requirement"
              className="h-9 px-3 rounded-md border border-line bg-canvas text-sm text-ink"
            >
              <option value="peer_and_mod">Review: Peer specialist or moderator</option>
              <option value="domain_specialist">Review: Domain specialist (Lv. 2+)</option>
              <option value="maintainer">Review: Maintainer / Steward required</option>
            </select>
            <input
              type="number"
              min={NYSOR_DIFFICULTY_META[qDiff].minReward}
              max={NYSOR_DIFFICULTY_META[qDiff].maxReward}
              value={qReward}
              onChange={(e) => setQReward(Number(e.target.value))}
              aria-label="Reward progression points"
              className="h-9 px-3 rounded-md border border-line bg-canvas text-sm text-ink font-mono"
            />
            <input
              type="text"
              value={qRepoPaths}
              onChange={(e) => setQRepoPaths(e.target.value)}
              placeholder="Repo paths (comma-separated, e.g. include/nysor/runtime.hpp)"
              aria-label="Repository paths"
              className="h-9 px-3 rounded-md border border-line bg-canvas text-sm text-ink font-mono"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={qCmakeTarget}
                onChange={(e) => setQCmakeTarget(e.target.value)}
                placeholder="CMake target (optional)"
                aria-label="CMake test target"
                className="h-9 px-3 rounded-md border border-line bg-canvas text-sm text-ink font-mono"
              />
              <input
                type="number"
                min={1}
                value={qIssueNum}
                onChange={(e) => setQIssueNum(e.target.value)}
                placeholder="Issue # (optional)"
                aria-label="GitHub issue number"
                className="h-9 px-3 rounded-md border border-line bg-canvas text-sm text-ink font-mono"
              />
            </div>
          </div>
          <textarea
            required
            minLength={15}
            rows={2}
            value={qObjective}
            onChange={(e) => setQObjective(e.target.value)}
            placeholder="Engineering objective (what problem does this solve?)"
            aria-label="Objective"
            className="w-full px-3 py-2 rounded-md border border-line bg-canvas text-sm text-ink"
          />
          <textarea
            required
            minLength={10}
            rows={2}
            value={qOutcome}
            onChange={(e) => setQOutcome(e.target.value)}
            placeholder="Expected outcome"
            aria-label="Expected outcome"
            className="w-full px-3 py-2 rounded-md border border-line bg-canvas text-sm text-ink"
          />
          <textarea
            required
            rows={3}
            value={qCriteria}
            onChange={(e) => setQCriteria(e.target.value)}
            placeholder="Acceptance criteria (one per line)"
            aria-label="Acceptance criteria"
            className="w-full px-3 py-2 rounded-md border border-line bg-canvas text-sm text-ink"
          />
          <input
            type="url"
            value={qDocUrl}
            onChange={(e) => setQDocUrl(e.target.value)}
            placeholder="https://github.com/cold-owl/project-nysor"
            aria-label="Documentation URL"
            className="w-full h-9 px-3 rounded-md border border-line bg-canvas text-sm text-ink"
          />
          <Button type="submit" size="sm" variant="primary" disabled={busy}>
            Publish quest
          </Button>
        </form>
      ) : null}

      {/* VIEW 1: QUEST HIERARCHY */}
      {view === 'quests' ? (
        <section role="tabpanel" aria-label="Nysor quest hierarchy" className="space-y-5">
          <div className="flex flex-col md:flex-row md:items-center gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search objectives, files, CMake targets..."
                aria-label="Search Nysor quests"
                className="w-full h-9 pl-9 pr-3 rounded-md border border-line bg-surface text-sm text-ink placeholder:text-ink-muted"
              />
            </div>
            <select
              value={diffFilter}
              onChange={(e) => setDiffFilter(e.target.value as 'all' | NysorQuestDifficulty)}
              aria-label="Filter by difficulty"
              className="h-9 px-2.5 rounded-md border border-line bg-surface text-sm text-ink"
            >
              <option value="all">All difficulties</option>
              <option value="beginner">Beginner (Recruit – Initiate)</option>
              <option value="intermediate">Intermediate (Engineer)</option>
              <option value="advanced">Advanced (Specialist – Principal)</option>
            </select>
            <select
              value={specFilter}
              onChange={(e) => setSpecFilter(e.target.value as 'all' | NysorSpecializationId)}
              aria-label="Filter by specialization"
              className="h-9 px-2.5 rounded-md border border-line bg-surface text-sm text-ink"
            >
              <option value="all">All specializations</option>
              {NYSOR_SPECIALIZATIONS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.shortLabel}
                </option>
              ))}
            </select>
          </div>

          {loading ? (
            <SkeletonRow />
          ) : questsError ? (
            <div className="rounded-xl border border-line bg-surface p-6 text-center space-y-2">
              <p className="text-sm text-danger">{questsError}</p>
              <Button type="button" size="sm" variant="secondary" onClick={() => void loadQuests()}>
                Retry
              </Button>
            </div>
          ) : orderedQuests.length === 0 ? (
            <p className="rounded-xl border border-line bg-surface p-8 text-center text-sm text-ink-secondary">
              No quests match these filters.
            </p>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left: Tree List */}
              <div className="lg:col-span-5 divide-y divide-line rounded-xl border border-line bg-surface overflow-hidden">
                {orderedQuests.map(({ quest: q, isChildIndent }) => {
                  const selected = selectedSlug === q.slug;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => {
                        setSelectedSlug(q.slug);
                        void loadDetail(q.slug);
                      }}
                      className={`w-full text-left p-4 transition-colors cursor-pointer ${
                        isChildIndent ? 'pl-8 bg-canvas-subtle/50' : ''
                      } ${selected ? 'bg-accent-soft/60' : 'hover:bg-surface-hover'}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-mono text-[11px] text-ink-muted flex items-center gap-1">
                          {isChildIndent ? (
                            <CornerDownRight className="w-3 h-3 text-accent shrink-0" aria-hidden="true" />
                          ) : null}
                          {getNysorSpecializationMeta(q.specialization).shortLabel} ·{' '}
                          {(NYSOR_DIFFICULTY_META[q.difficulty] ?? NYSOR_DIFFICULTY_META.beginner).label}
                          {q.githubIssueNumber ? ` · #${q.githubIssueNumber}` : ''}
                        </span>
                        <span className="font-mono text-xs font-semibold text-ink tabular-nums shrink-0">
                          {q.rewardPoints} NP
                        </span>
                      </div>
                      <h3 className="mt-1 text-sm font-semibold text-ink leading-snug">{q.title}</h3>
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-muted">
                        <span>
                          For {getNysorRankLabel(q.targetMinRank)}–{getNysorRankLabel(q.targetMaxRank)}
                        </span>
                        {(q.childrenCount ?? q.childrenTotalCount ?? 0) > 0 ? (
                          <span className="text-accent font-medium tabular-nums">
                            · {q.childrenCompletedCount ?? 0}/{q.childrenCount ?? q.childrenTotalCount ?? 0} children accepted
                          </span>
                        ) : null}
                        {(q.activeClaimsCount ?? 0) > 0 ? <span>· {q.activeClaimsCount} active</span> : null}
                        {q.status === 'closed' ? <span className="text-ok font-medium">· Closed</span> : null}
                        {q.viewerSubmissionStatus ? (
                          <span className={`font-medium ${(STATUS_STYLE[q.viewerSubmissionStatus] ?? STATUS_STYLE.submitted).cls}`}>
                            · {(STATUS_STYLE[q.viewerSubmissionStatus] ?? STATUS_STYLE.submitted).label}
                          </span>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Right: Quest Inspector */}
              <div className="lg:col-span-7 rounded-xl border border-line bg-surface p-5 md:p-7 lg:sticky lg:top-[76px]">
                {detailLoading && !detail ? (
                  <SkeletonRow />
                ) : detail ? (
                  <div className="space-y-5">
                    <div className="pb-4 border-b border-line flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        {detail.parent ? (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSlug(detail.parent!.slug);
                              void loadDetail(detail.parent!.slug);
                            }}
                            className="text-xs text-accent hover:underline mb-1.5 inline-block cursor-pointer"
                          >
                            Part of: {detail.parent.title}
                          </button>
                        ) : null}
                        <p className="font-mono text-xs text-ink-muted">
                          {getNysorSpecializationMeta(detail.quest.specialization).label} ·{' '}
                          {(NYSOR_DIFFICULTY_META[detail.quest.difficulty] ?? NYSOR_DIFFICULTY_META.beginner).label} · Target{' '}
                          {getNysorRankLabel(detail.quest.targetMinRank)}–
                          {getNysorRankLabel(detail.quest.targetMaxRank)}
                        </p>
                        <h3 className="mt-1.5 text-xl font-semibold text-ink tracking-tight">
                          {detail.quest.title}
                        </h3>
                        <p className="mt-1 text-xs text-ink-muted">
                          Authored by {detail.quest.createdByName || 'Contributor'} ({getNysorRankLabel(detail.quest.createdByRank)})
                          {detail.quest.status === 'closed' ? ' · Closed' : ''}
                          {detail.quest.isSample ? ' · Grounded sample quest' : ''}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-mono text-2xl font-semibold text-ink tabular-nums">
                          {detail.quest.rewardPoints}
                        </p>
                        <p className="text-xs text-ink-muted">Nysor NP</p>
                      </div>
                    </div>

                    {/* Real Repository References */}
                    {(detail.quest.repoPaths.length > 0 || detail.quest.cmakeTestTarget || detail.quest.githubIssueNumber) ? (
                      <div className="rounded-lg border border-line bg-canvas-subtle p-3.5 text-xs space-y-1.5">
                        {detail.quest.repoPaths.length > 0 ? (
                          <p className="font-mono text-ink-secondary">
                            <span className="text-ink font-semibold font-sans">Source paths: </span>
                            {detail.quest.repoPaths.join(' · ')}
                          </p>
                        ) : null}
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                          {detail.quest.cmakeTestTarget ? (
                            <span className="font-mono text-ink-secondary">
                              <span className="text-ink font-semibold font-sans">CMake test: </span>
                              {detail.quest.cmakeTestTarget}
                            </span>
                          ) : null}
                          {detail.quest.githubIssueNumber ? (
                            <a
                              href={`https://github.com/cold-owl/project-nysor/issues/${detail.quest.githubIssueNumber}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-accent hover:underline font-medium"
                            >
                              GitHub issue #{detail.quest.githubIssueNumber}
                              <ExternalLink className="w-3 h-3" aria-hidden="true" />
                            </a>
                          ) : null}
                        </div>
                      </div>
                    ) : null}

                    {/* Parent Objective Progress Bar */}
                    {detail.children.length > 0 ? (
                      <div className="rounded-lg border border-line bg-canvas-subtle p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-ink">Parent objective progress</span>
                          <span className="font-mono text-ink-secondary tabular-nums">
                            {detail.quest.childrenCompletedCount ?? 0} / {detail.children.length} child quests accepted
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-surface-hover overflow-hidden">
                          <div
                            className="h-full bg-accent-solid transition-all duration-300"
                            style={{ width: `${detail.quest.childrenProgressPercent ?? 0}%` }}
                          />
                        </div>
                        {detail.viewerCanClose && detail.quest.status === 'open' ? (
                          <div className="pt-1 flex items-center justify-between gap-2">
                            <span className="text-[11px] text-ink-muted">
                              {detail.quest.objectiveReadyForClosure
                                ? 'All child quests accepted — ready to close.'
                                : 'Parent closes once every child quest has an accepted submission.'}
                            </span>
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={busy || !detail.quest.objectiveReadyForClosure}
                              onClick={() => void handleCloseQuest()}
                            >
                              Close objective
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {/* Claim / Active Participation */}
                    <div className="rounded-lg border border-line p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-ink flex items-center gap-1.5">
                          <Users className="w-3.5 h-3.5 text-ink-secondary" aria-hidden="true" />
                          Active participants ({detail.claims.length})
                        </span>
                        {user && detail.viewerClaimed ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleUnclaim()}
                            className="text-xs text-ink-muted hover:text-ink cursor-pointer"
                          >
                            Leave quest
                          </button>
                        ) : null}
                      </div>
                      {detail.claims.length > 0 ? (
                        <ul className="space-y-1 text-xs text-ink-secondary">
                          {detail.claims.map((c) => (
                            <li key={c.userId}>
                              <span className="font-medium text-ink">{c.displayName}</span> — {c.note}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-ink-muted">Nobody has claimed this quest yet.</p>
                      )}
                      {user && !detail.viewerClaimed && detail.quest.status === 'open' ? (
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={claimNote}
                            onChange={(e) => setClaimNote(e.target.value)}
                            placeholder="Optional note (e.g., testing on Linux GCC 13)"
                            aria-label="Participation note"
                            className="flex-1 h-8 px-2.5 rounded-md border border-line bg-canvas text-xs text-ink"
                          />
                          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void handleClaim()}>
                            Claim quest
                          </Button>
                        </div>
                      ) : null}
                    </div>

                    <div className="space-y-3 text-sm leading-relaxed text-ink-secondary">
                      <div>
                        <h4 className="text-xs font-semibold text-ink uppercase tracking-wide">Objective</h4>
                        <p className="mt-1">{detail.quest.objective}</p>
                      </div>
                      <div>
                        <h4 className="text-xs font-semibold text-ink uppercase tracking-wide">Context</h4>
                        <p className="mt-1">{detail.quest.context}</p>
                      </div>
                      <div>
                        <h4 className="text-xs font-semibold text-ink uppercase tracking-wide">Expected outcome</h4>
                        <p className="mt-1">{detail.quest.expectedOutcome}</p>
                      </div>
                    </div>

                    <div>
                      <h4 className="text-xs font-semibold text-ink uppercase tracking-wide">Acceptance criteria</h4>
                      <ul className="mt-2 space-y-1.5">
                        {detail.quest.acceptanceCriteria.map((item) => (
                          <li key={item} className="flex items-start gap-2 text-sm text-ink-secondary">
                            <Check className="w-4 h-4 text-accent shrink-0 mt-0.5" aria-hidden="true" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="rounded-lg border border-line bg-canvas-subtle p-3.5 text-xs text-ink-secondary">
                      <span className="font-semibold text-ink">
                        Verification ({(NYSOR_REVIEW_TIER_META[detail.quest.reviewTier] ?? NYSOR_REVIEW_TIER_META.peer_and_mod).label}):{' '}
                      </span>
                      {detail.quest.verificationRequirements}
                    </div>

                    {/* Child Quests / Decomposition */}
                    {(detail.children.length > 0 || detail.viewerCanDecompose) ? (
                      <div className="pt-4 border-t border-line space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-xs font-semibold text-ink uppercase tracking-wide">
                            Delegated child quests ({detail.children.length})
                          </h4>
                          {detail.viewerCanDecompose ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              onClick={() => openDecompose(detail.quest)}
                            >
                              Decompose child quest
                            </Button>
                          ) : null}
                        </div>
                        {detail.children.length > 0 ? (
                          <div className="divide-y divide-line rounded-lg border border-line overflow-hidden">
                            {detail.children.map((child) => (
                              <button
                                key={child.id}
                                type="button"
                                onClick={() => {
                                  setSelectedSlug(child.slug);
                                  void loadDetail(child.slug);
                                }}
                                className="w-full text-left px-3.5 py-2.5 hover:bg-surface-hover flex items-center justify-between gap-3 text-sm cursor-pointer"
                              >
                                <span className="text-ink truncate">
                                  {child.title}
                                  <span className="ml-2 text-xs text-ink-muted">
                                    {getNysorRankLabel(child.targetMinRank)}
                                  </span>
                                  {(child.acceptedCount ?? 0) > 0 ? (
                                    <span className="ml-2 text-xs text-ok font-medium">Accepted</span>
                                  ) : null}
                                </span>
                                <span className="font-mono text-xs text-ink-secondary tabular-nums shrink-0">
                                  {child.rewardPoints} NP
                                </span>
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {/* Linked Discussions */}
                    {detail.linkedDiscussions.length > 0 ? (
                      <div className="pt-4 border-t border-line space-y-2">
                        <h4 className="text-xs font-semibold text-ink uppercase tracking-wide">
                          Linked discussions
                        </h4>
                        <div className="space-y-1.5">
                          {detail.linkedDiscussions.map((disc) => (
                            <button
                              key={disc.id}
                              type="button"
                              onClick={() => {
                                setActiveRoomId(disc.roomId);
                                setView('rooms');
                              }}
                              className="w-full text-left rounded-lg border border-line px-3 py-2 text-xs hover:bg-surface-hover flex items-center justify-between gap-2 cursor-pointer"
                            >
                              <span className="text-ink font-medium truncate">
                                [{POST_KIND_LABELS[disc.postKind]}] {disc.title}
                              </span>
                              <span className="text-ink-muted shrink-0">
                                {disc.replyCount} replies
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {/* Submit evidence / revision */}
                    {detail.quest.status === 'open' ? (
                      <div className="pt-4 border-t border-line space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-sm font-semibold text-ink">
                            {revisionOfId ? 'Submit revised solution' : 'Submit quest solution'}
                          </h4>
                          {revisionOfId ? (
                            <button
                              type="button"
                              onClick={() => setRevisionOfId(null)}
                              className="text-xs text-ink-muted hover:text-ink cursor-pointer"
                            >
                              Cancel revision link
                            </button>
                          ) : null}
                        </div>
                        <p className="text-xs text-ink-muted">
                          Pasted GitHub URLs are checked read-only via the public GitHub API when reachable; a URL alone is never accepted without independent review.
                        </p>
                        {user ? (
                          <form onSubmit={handleSubmitEvidence} className="space-y-3">
                            <input
                              type="url"
                              required
                              value={subUrl}
                              onChange={(e) => setSubUrl(e.target.value)}
                              placeholder="https://github.com/cold-owl/project-nysor/pull/..."
                              aria-label="Evidence URL"
                              className="w-full h-9 px-3 rounded-md border border-line bg-canvas text-sm text-ink"
                            />
                            <textarea
                              required
                              minLength={15}
                              rows={3}
                              value={subSummary}
                              onChange={(e) => setSubSummary(e.target.value)}
                              placeholder="Describe what changed, exact ctest commands run, and any limitations..."
                              aria-label="Solution summary"
                              className="w-full px-3 py-2 rounded-md border border-line bg-canvas text-sm text-ink"
                            />
                            <Button type="submit" size="sm" variant="primary" disabled={busy}>
                              Submit for independent review
                            </Button>
                          </form>
                        ) : (
                          <LinkButton to="/login" variant="secondary" size="sm">
                            Sign in to submit evidence
                          </LinkButton>
                        )}
                      </div>
                    ) : null}

                    {/* Submissions & domain-scoped review */}
                    {detail.submissions.length > 0 ? (
                      <div className="pt-4 border-t border-line space-y-3">
                        <h4 className="text-sm font-semibold text-ink">Submissions</h4>
                        <div className="divide-y divide-line">
                          {detail.submissions.map((sub) => (
                            <div key={sub.id} className="py-3 first:pt-0 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <span className="font-medium text-ink">
                                  {sub.displayName}
                                  {sub.revisionOfSubmissionId ? (
                                    <span className="ml-1.5 text-ink-muted font-normal">(Revision)</span>
                                  ) : null}
                                </span>
                                <span className={`font-medium ${(STATUS_STYLE[sub.status] ?? STATUS_STYLE.submitted).cls}`}>
                                  {(STATUS_STYLE[sub.status] ?? STATUS_STYLE.submitted).label}
                                </span>
                              </div>
                              <p className="text-sm text-ink-secondary">{sub.summary}</p>
                              <div className="flex flex-wrap items-center gap-3 text-xs">
                                {isSafeHttpUrl(sub.evidenceUrl) ? (
                                  <a
                                    href={sub.evidenceUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-accent hover:underline break-all"
                                  >
                                    {sub.evidenceUrl}
                                    <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                                  </a>
                                ) : null}
                                {user ? (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleVerifyGithub(sub.id)}
                                    className="inline-flex items-center gap-1 text-ink-muted hover:text-ink cursor-pointer"
                                  >
                                    <RefreshCw className="w-3 h-3" aria-hidden="true" />
                                    Re-verify GitHub
                                  </button>
                                ) : null}
                              </div>
                              {sub.githubVerification ? (
                                <p className={`text-[11px] ${verifyBadgeClass(sub.githubVerification.status)}`}>
                                  GitHub check: {sub.githubVerification.summary}
                                </p>
                              ) : null}
                              {sub.reviewNote ? (
                                <p className="text-xs text-ink-muted">
                                  Reviewer ({sub.reviewerUsername ?? 'reviewer'}): {sub.reviewNote}
                                </p>
                              ) : null}
                              {user && sub.userId === user.id && sub.status === 'changes_requested' ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRevisionOfId(sub.id);
                                    setSubUrl(sub.evidenceUrl);
                                  }}
                                  className="text-xs text-accent hover:underline cursor-pointer"
                                >
                                  Submit revision for this feedback
                                </button>
                              ) : null}
                              {sub.viewerCanReview?.ok ? (
                                <div className="pt-2 space-y-2">
                                  <input
                                    type="text"
                                    value={reviewNotes[sub.id] ?? ''}
                                    onChange={(e) =>
                                      setReviewNotes((prev) => ({ ...prev, [sub.id]: e.target.value }))
                                    }
                                    placeholder="Review note (required context for requester)"
                                    aria-label={`Review note for ${sub.displayName}`}
                                    className="w-full h-8 px-2.5 rounded-md border border-line bg-canvas text-xs text-ink"
                                  />
                                  <div className="flex flex-wrap gap-2">
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="primary"
                                      disabled={busy}
                                      onClick={() => void handleReview(sub.id, 'accepted')}
                                    >
                                      Accept &amp; award {detail.quest.rewardPoints} NP
                                    </Button>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="secondary"
                                      disabled={busy}
                                      onClick={() => void handleReview(sub.id, 'changes_requested')}
                                    >
                                      Request changes
                                    </Button>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      disabled={busy}
                                      onClick={() => void handleReview(sub.id, 'rejected')}
                                    >
                                      Reject
                                    </Button>
                                  </div>
                                </div>
                              ) : sub.viewerCanReview?.reason ? (
                                <p className="text-[11px] text-ink-muted">{sub.viewerCanReview.reason}</p>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          )}
        </section>
      ) : null}

      {/* VIEW 2: RANKS, SPECIALIZATIONS & ROSTER */}
      {view === 'ranks' ? (
        <section role="tabpanel" aria-label="Nysor ranks and specializations" className="space-y-8">
          <div>
            <h3 className="text-base font-semibold text-ink">Independent specialization tracks</h3>
            <p className="mt-1 text-sm text-ink-secondary">
              Demonstrated skill stays scoped to each domain — high rank in Graphs &amp; IR does not
              grant review authority over Parallelism or Packaging.
            </p>
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {(Array.isArray(me?.rank?.specializations)
                ? me!.rank!.specializations
                : NYSOR_SPECIALIZATIONS.map((s) => ({
                    id: s.id,
                    label: s.label,
                    shortLabel: s.shortLabel,
                    points: 0,
                    acceptedQuests: 0,
                    level: 0,
                    levelLabel: 'Unproven',
                    nextLevelPoints: 35,
                    progressPercent: 0,
                  }))).map((spec) => (
                <div key={spec.id} className="rounded-xl border border-line bg-surface p-4">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-sm font-semibold text-ink">{spec.shortLabel}</p>
                    <span className="font-mono text-xs text-ink-muted tabular-nums">
                      Lv. {spec.level} · {spec.levelLabel}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-ink-secondary leading-relaxed">
                    {getNysorSpecializationMeta(spec.id).description}
                  </p>
                  <div className="mt-3 h-1.5 w-full rounded-full bg-surface-hover overflow-hidden">
                    <div
                      className="h-full bg-accent-solid transition-all duration-300"
                      style={{ width: `${spec.progressPercent}%` }}
                    />
                  </div>
                  <p className="mt-1.5 font-mono text-[11px] text-ink-muted tabular-nums">
                    {spec.points} NP · {spec.acceptedQuests} accepted
                  </p>
                </div>
              ))}
            </div>
          </div>

          {user && me?.rank?.nextRank ? (
            <div className="rounded-xl border border-line bg-surface p-5">
              <h3 className="text-base font-semibold text-ink">
                Path from {me.rank.rank?.label ?? 'Recruit'} to {me.rank.nextRank.label}
              </h3>
              <ul className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm">
                {(Array.isArray(me.rank.nextRankCriteria) ? me.rank.nextRankCriteria : []).map((c) => (
                  <li key={c.label} className="flex items-center justify-between gap-3 rounded-lg bg-canvas-subtle px-3.5 py-2">
                    <span className={c.met ? 'text-ok font-medium' : 'text-ink-secondary'}>{c.label}</span>
                    <span className="font-mono text-xs text-ink tabular-nums">
                      {c.current} / {c.target}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div>
            <h3 className="text-base font-semibold text-ink">Rank progression &amp; earned responsibility</h3>
            <div className="mt-3 divide-y divide-line rounded-xl border border-line bg-surface">
              {NYSOR_RANK_TIERS.map((tier) => (
                <div key={tier.id} className="p-4 flex flex-col md:flex-row md:items-start justify-between gap-4">
                  <div className="max-w-xl">
                    <p className="text-sm font-semibold text-ink">
                      {tier.label}
                      {tier.maintainerAppointedOnly ? (
                        <span className="ml-2 text-xs font-normal text-ink-muted">Maintainer-appointed only</span>
                      ) : tier.minPoints > 0 ? (
                        <span className="ml-2 font-mono text-xs font-normal text-ink-muted tabular-nums">
                          {tier.minPoints}+ NP · {tier.minAcceptedQuests}+ quests
                        </span>
                      ) : (
                        <span className="ml-2 text-xs font-normal text-ink-muted">Entry rank</span>
                      )}
                    </p>
                    <p className="mt-1 text-xs text-ink-secondary">{tier.summary}</p>
                  </div>
                  <ul className="text-xs text-ink-secondary space-y-1 md:text-right shrink-0">
                    {tier.unlocks.map((u) => (
                      <li key={u}>{u}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>

          <div>
            <h3 className="text-base font-semibold text-ink flex items-center gap-2">
              <Users className="w-4 h-4 text-ink-secondary" aria-hidden="true" />
              Active contributor lobby
            </h3>
            <p className="mt-1 text-xs text-ink-muted">
              Shows demonstrated ranks and domain readiness for mentorship — not vanity rankings.
            </p>
            <div className="mt-3 rounded-xl border border-line bg-surface overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-line bg-canvas-subtle text-xs text-ink-muted">
                  <tr>
                    <th className="py-3 px-4 font-medium">Contributor</th>
                    <th className="py-3 px-4 font-medium">Rank</th>
                    <th className="py-3 px-4 font-medium">Top specializations</th>
                    <th className="py-3 px-4 font-medium text-right">Accepted quests</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {roster.map((row) => (
                    <tr key={row.userId}>
                      <td className="py-3 px-4">
                        <Link
                          to={`/u/${encodeURIComponent(row.username)}`}
                          className="font-medium text-ink hover:text-accent transition-colors"
                        >
                          {row.displayName}
                        </Link>
                        {row.isSample ? <span className="ml-2 text-[11px] text-ink-muted">Sample</span> : null}
                      </td>
                      <td className="py-3 px-4 text-ink-secondary">
                        {row.rankLabel}
                        {row.isMaintainerAppointed ? (
                          <span className="ml-1.5 text-[11px] text-ink-muted">Appointed</span>
                        ) : null}
                      </td>
                      <td className="py-3 px-4 text-xs text-ink-secondary">
                        {row.topSpecializations.length > 0
                          ? row.topSpecializations.map((s) => `${s.shortLabel} (Lv. ${s.level})`).join(' · ')
                          : 'Building fundamentals'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-ink tabular-nums">
                        {row.acceptedQuests}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      ) : null}

      {/* VIEW 3: RANK-BASED DISCUSSIONS WITH QUEST LINKS & REPLIES */}
      {view === 'rooms' ? (
        <section role="tabpanel" aria-label="Rank-based Nysor discussions" className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-4 divide-y divide-line rounded-xl border border-line bg-surface overflow-hidden">
            {(rooms.length > 0
              ? rooms
              : NYSOR_DISCUSSION_ROOMS.map((r) => ({
                  ...r,
                  postCount: 0,
                  viewerCanRead: r.isPublicReadable,
                  viewerCanPost: { ok: false, reason: 'Sign in to post.' },
                }))).map((room) => {
              const active = activeRoomId === room.id;
              return (
                <button
                  key={room.id}
                  type="button"
                  onClick={() => setActiveRoomId(room.id)}
                  className={`w-full text-left p-4 transition-colors cursor-pointer ${
                    active ? 'bg-accent-soft/60' : 'hover:bg-surface-hover'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-ink flex items-center gap-1.5">
                      {!room.isPublicReadable ? (
                        <Lock className="w-3.5 h-3.5 text-ink-muted" aria-hidden="true" />
                      ) : (
                        <MessageSquare className="w-3.5 h-3.5 text-ink-muted" aria-hidden="true" />
                      )}
                      {room.label}
                    </span>
                    <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                      {room.postCount}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-ink-secondary line-clamp-2">{room.description}</p>
                  <p className="mt-2 text-[11px] text-ink-muted">
                    {room.isPublicReadable ? 'Open reading' : `Read: ${getNysorRankLabel(room.minReadRank)}+`} ·{' '}
                    Post: {getNysorRankLabel(room.minPostRank)}+
                  </p>
                </button>
              );
            })}
          </div>

          <div className="lg:col-span-8 rounded-xl border border-line bg-surface p-5 md:p-6 space-y-5">
            {(() => {
              const meta = NYSOR_DISCUSSION_ROOMS.find((r) => r.id === activeRoomId) ?? NYSOR_DISCUSSION_ROOMS[0];
              return (
                <div className="pb-4 border-b border-line flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                  <div>
                    <h3 className="text-lg font-semibold text-ink">{meta.label}</h3>
                    <p className="mt-1 text-sm text-ink-secondary">{meta.description}</p>
                    <p className="mt-1.5 text-xs text-ink-muted">
                      Rank unlocks posting responsibility — never makes an opinion automatically correct.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      type="search"
                      value={roomSearch}
                      onChange={(e) => setRoomSearch(e.target.value)}
                      placeholder="Filter threads..."
                      aria-label="Filter room threads"
                      className="h-8 px-2.5 w-36 rounded-md border border-line bg-canvas text-xs text-ink"
                    />
                    <select
                      value={roomKindFilter}
                      onChange={(e) => setRoomKindFilter(e.target.value as 'all' | PostKind)}
                      aria-label="Filter post type"
                      className="h-8 px-2 rounded-md border border-line bg-canvas text-xs text-ink"
                    >
                      <option value="all">All types</option>
                      {(Object.keys(POST_KIND_LABELS) as PostKind[]).map((k) => (
                        <option key={k} value={k}>
                          {POST_KIND_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })()}

            {roomError ? (
              <div className="rounded-lg border border-line bg-canvas-subtle p-4 text-sm text-ink-secondary flex items-center gap-2">
                <Lock className="w-4 h-4 text-ink-muted shrink-0" aria-hidden="true" />
                <span>{roomError}</span>
              </div>
            ) : (
              <>
                <div className="divide-y divide-line">
                  {roomPosts.length === 0 ? (
                    <p className="py-6 text-sm text-ink-muted">No discussions match this filter.</p>
                  ) : (
                    roomPosts.map((post) => (
                      <article key={post.id} className="py-4 first:pt-0 space-y-2">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-muted">
                          <span className="font-medium text-ink">{post.authorDisplayName || post.authorUsername}</span>
                          <span>· {getNysorRankLabel(post.authorRankSnapshot ?? post.authorRank)}</span>
                          <span>· {POST_KIND_LABELS[post.postKind] ?? 'Discussion'}</span>
                          {post.specialization ? (
                            <span>· {getNysorSpecializationMeta(post.specialization).shortLabel}</span>
                          ) : null}
                          {post.isSample ? <span>· Sample</span> : null}
                        </div>
                        <h4 className="text-[15px] font-semibold text-ink">{post.title}</h4>
                        <p className="text-sm text-ink-secondary leading-relaxed whitespace-pre-line">
                          {post.body}
                        </p>
                        {post.linkedQuestSlug && post.linkedQuestTitle ? (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSlug(post.linkedQuestSlug ?? null);
                              setView('quests');
                              void loadDetail(post.linkedQuestSlug!);
                            }}
                            className="text-xs text-accent hover:underline cursor-pointer"
                          >
                            Linked quest: {post.linkedQuestTitle}
                          </button>
                        ) : null}

                        {/* Replies */}
                        {Array.isArray(post.replies) && post.replies.length > 0 ? (
                          <div className="mt-2 ml-4 pl-3 border-l border-line space-y-2">
                            {post.replies.map((r) => (
                              <div key={r.id} className="text-xs">
                                <span className="font-medium text-ink">{r.authorDisplayName || r.authorUsername || 'Contributor'}</span>
                                <span className="text-ink-muted"> · {getNysorRankLabel(r.authorRankSnapshot ?? r.authorRank)}: </span>
                                <span className="text-ink-secondary">{r.body}</span>
                              </div>
                            ))}
                          </div>
                        ) : null}

                        {roomCanPost.ok ? (
                          <div className="mt-2 flex gap-2">
                            <input
                              type="text"
                              value={replyDrafts[post.id] ?? ''}
                              onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [post.id]: e.target.value }))}
                              placeholder="Write a reply..."
                              aria-label={`Reply to ${post.title}`}
                              className="flex-1 h-8 px-2.5 rounded-md border border-line bg-canvas text-xs text-ink"
                            />
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={busy}
                              onClick={() => void handleReply(post.id)}
                            >
                              Reply
                            </Button>
                          </div>
                        ) : null}
                      </article>
                    ))
                  )}
                </div>

                <div className="pt-4 border-t border-line">
                  {roomCanPost.ok ? (
                    <form onSubmit={handleCreatePost} className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <input
                          type="text"
                          required
                          minLength={5}
                          value={postTitle}
                          onChange={(e) => setPostTitle(e.target.value)}
                          placeholder="Discussion title"
                          aria-label="Discussion title"
                          className="sm:col-span-2 h-9 px-3 rounded-md border border-line bg-canvas text-sm text-ink"
                        />
                        <select
                          value={postKind}
                          onChange={(e) => setPostKind(e.target.value as PostKind)}
                          aria-label="Post type"
                          className="h-9 px-2.5 rounded-md border border-line bg-canvas text-sm text-ink"
                        >
                          {(Object.keys(POST_KIND_LABELS) as PostKind[]).map((k) => (
                            <option key={k} value={k}>
                              {POST_KIND_LABELS[k]}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <select
                          value={postSpec}
                          onChange={(e) => setPostSpec(e.target.value as '' | NysorSpecializationId)}
                          aria-label="Topic specialization"
                          className="h-9 px-2.5 rounded-md border border-line bg-canvas text-sm text-ink"
                        >
                          <option value="">General topic</option>
                          {NYSOR_SPECIALIZATIONS.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.shortLabel}
                            </option>
                          ))}
                        </select>
                        <select
                          value={postLinkedQuestId}
                          onChange={(e) => setPostLinkedQuestId(e.target.value)}
                          aria-label="Link to quest"
                          className="h-9 px-2.5 rounded-md border border-line bg-canvas text-sm text-ink"
                        >
                          <option value="">No linked quest</option>
                          {quests.map((q) => (
                            <option key={q.id} value={q.id}>
                              {q.title.slice(0, 56)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <textarea
                        required
                        minLength={15}
                        rows={3}
                        value={postBody}
                        onChange={(e) => setPostBody(e.target.value)}
                        placeholder="Share trade-offs, reproducible notes, or a welcoming question..."
                        aria-label="Discussion message"
                        className="w-full px-3 py-2 rounded-md border border-line bg-canvas text-sm text-ink"
                      />
                      <Button type="submit" size="sm" variant="primary" disabled={busy}>
                        Post in room
                      </Button>
                    </form>
                  ) : (
                    <p className="text-xs text-ink-muted">
                      {roomCanPost.reason ?? 'Reach the required rank to post in this room.'}
                    </p>
                  )}
                </div>
              </>
            )}
          </div>
        </section>
      ) : null}

      {/* VIEW 4: TRANSPARENT LOBBY AUDIT TRAIL */}
      {view === 'audit' ? (
        <section role="tabpanel" aria-label="Nysor Lobby audit trail" className="space-y-4">
          <div>
            <h3 className="text-base font-semibold text-ink flex items-center gap-2">
              <History className="w-4 h-4 text-ink-secondary" aria-hidden="true" />
              Audit &amp; activity trail
            </h3>
            <p className="mt-1 text-xs text-ink-muted">
              Records quest creation, decompositions, claims, GitHub checks, submissions, reviews, and objective closures transparently.
            </p>
          </div>
          <div className="rounded-xl border border-line bg-surface divide-y divide-line">
            {auditEvents.length === 0 ? (
              <p className="p-6 text-sm text-ink-secondary">
                No live session events recorded yet. Claim a quest, post a discussion, or submit evidence to populate the audit trail.
              </p>
            ) : (
              auditEvents.map((ev) => (
                <div key={ev.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm">
                  <div className="min-w-0">
                    <p className="text-ink">
                      <span className="font-medium">{ev.actorLabel}</span>{' '}
                      <span className="font-mono text-xs text-accent">{ev.action}</span>
                    </p>
                    {ev.detail ? <p className="text-xs text-ink-secondary mt-0.5 truncate">{ev.detail}</p> : null}
                  </div>
                  <span className="font-mono text-[11px] text-ink-muted shrink-0">
                    {ev.createdAt.slice(0, 19).replace('T', ' ')} UTC
                  </span>
                </div>
              ))
            )}
          </div>
        </section>
      ) : null}
    </div>
  );
}
