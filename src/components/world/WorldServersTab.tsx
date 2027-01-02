import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  UserPlus,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { useAuth } from '../../app/AuthContext';
import { useRealtime } from '../../app/RealtimeContext';
import { ApiError, apiRequest } from '../../services/api';
import {
  MAX_WORLD_SERVER_PLAYERS,
  WORLD_FRIENDS_API_BASE,
  WORLD_INVITATIONS_API_BASE,
  WORLD_SERVERS_API_BASE,
  formatCapacityStatusLabel,
  type WorldFriendSummary,
  type WorldFriendsResponse,
  type WorldInvitationRecord,
  type WorldServerDirectoryResponse,
  type WorldServerFullErrorPayload,
  type WorldServerReservationResponse,
  type WorldServerSummary,
} from '../../lib/worldServerDirectory';

const FOCUS_RING =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent';

function statusToneClass(status: WorldServerSummary['capacityStatus']): string {
  switch (status) {
    case 'available':
      return 'text-emerald-600 dark:text-emerald-400';
    case 'nearly_full':
      return 'text-amber-600 dark:text-amber-400';
    case 'full':
      return 'text-rose-600 dark:text-rose-400';
    case 'closed':
      return 'text-ink-muted';
  }
}

function connectionBadge(state: string): { label: string; dotClass: string } {
  switch (state) {
    case 'connected':
      return { label: 'Connected', dotClass: 'bg-emerald-500' };
    case 'reconnecting':
    case 'connecting':
      return { label: 'Reconnecting', dotClass: 'bg-amber-500' };
    case 'server_full':
      return { label: 'Server Full', dotClass: 'bg-rose-500' };
    case 'unavailable':
      return { label: 'Unavailable', dotClass: 'bg-ink-muted' };
    default:
      return { label: 'Connection Lost', dotClass: 'bg-rose-500' };
  }
}

interface WorldServersTabProps {
  currentRoomScope: string;
  currentRoomLabel: string;
  currentRoute: string;
}

export function WorldServersTab({
  currentRoomScope,
  currentRoomLabel,
  currentRoute,
}: WorldServersTabProps) {
  const { user } = useAuth();
  const {
    worldConnectionStatus,
    currentWorldServerId,
    currentWorldServerName,
    worldMaxPlayers,
    worldServerError,
    worldServerAlternatives,
    worldSwitchInFlight,
    switchWorldServer,
    quickJoinWorldServer,
  } = useRealtime();

  const [servers, setServers] = useState<WorldServerSummary[]>([]);
  const [directoryAvailable, setDirectoryAvailable] = useState(true);
  const [directoryReason, setDirectoryReason] = useState<string | null>(null);
  const [friends, setFriends] = useState<WorldFriendSummary[]>([]);
  const [incomingInvites, setIncomingInvites] = useState<WorldInvitationRecord[]>([]);
  const [outgoingInvites, setOutgoingInvites] = useState<WorldInvitationRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [fullAlternatives, setFullAlternatives] = useState<WorldServerSummary[]>([]);
  const [invitedFriendIds, setInvitedFriendIds] = useState<Set<string>>(() => new Set());
  const [busyInviteId, setBusyInviteId] = useState<string | null>(null);
  const [busyFriendId, setBusyFriendId] = useState<string | null>(null);

  const loadDirectoryAndFriends = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [dirRes, friendsRes] = await Promise.all([
        apiRequest<WorldServerDirectoryResponse>(WORLD_SERVERS_API_BASE),
        apiRequest<WorldFriendsResponse>(WORLD_FRIENDS_API_BASE).catch(() => ({
          available: false,
          friends: [],
          incomingInvitations: [],
          outgoingInvitations: [],
        })),
      ]);
      setDirectoryAvailable(dirRes.available);
      setDirectoryReason(dirRes.reason ?? null);
      setServers(dirRes.servers);
      setFriends(friendsRes.friends);
      setIncomingInvites(friendsRes.incomingInvitations);
      setOutgoingInvites(friendsRes.outgoingInvitations);
    } catch (err) {
      setFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Could not refresh World servers.',
      });
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadDirectoryAndFriends();
  }, [loadDirectoryAndFriends, currentWorldServerId]);

  const handleQuickJoin = async () => {
    setFeedback(null);
    setFullAlternatives([]);
    const res = await quickJoinWorldServer();
    if (res.ok) {
      setFeedback({ tone: 'ok', text: 'Joined an available World server.' });
      void loadDirectoryAndFriends();
    } else {
      setFeedback({ tone: 'err', text: res.error ?? 'Could not quick-join a World server.' });
    }
  };

  const handleJoinOrSwitch = async (server: WorldServerSummary) => {
    setFeedback(null);
    setFullAlternatives([]);
    const res = await switchWorldServer(server.serverId, { serverName: server.name });
    if (res.ok) {
      setFeedback({ tone: 'ok', text: `Entered ${server.name}.` });
      void loadDirectoryAndFriends();
    } else {
      if (res.alternatives && res.alternatives.length > 0) {
        setFullAlternatives(res.alternatives);
      }
      setFeedback({
        tone: 'err',
        text: res.error ?? `Could not switch to ${server.name}. You remain in your current server.`,
      });
    }
  };

  const handleCreateServer = async () => {
    setCreating(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ ok: boolean; server: WorldServerSummary }>(WORLD_SERVERS_API_BASE, {
        method: 'POST',
        body: JSON.stringify({ isPrivate: false }),
      });
      await loadDirectoryAndFriends();
      setFeedback({ tone: 'ok', text: `${res.server.name} is ready (${res.server.serverId}).` });
    } catch (err) {
      setFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Could not create a new World server.',
      });
    } finally {
      setCreating(false);
    }
  };

  const handleJoinFriend = async (friend: WorldFriendSummary) => {
    setBusyFriendId(friend.userId);
    setFeedback(null);
    setFullAlternatives([]);
    try {
      const res = await apiRequest<WorldServerReservationResponse>(`${WORLD_FRIENDS_API_BASE}/join`, {
        method: 'POST',
        body: JSON.stringify({
          friendUserId: friend.userId,
          fromServerId: currentWorldServerId ?? undefined,
        }),
      });
      const transfer = await switchWorldServer(res.serverId, {
        reservationId: res.reservationId,
        serverName: res.serverName,
      });
      if (transfer.ok) {
        setFeedback({ tone: 'ok', text: `Joined ${friend.displayName} in ${res.serverName}.` });
        void loadDirectoryAndFriends();
      } else {
        setFeedback({
          tone: 'err',
          text: transfer.error ?? 'Could not complete server transfer. You stayed in your current server.',
        });
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const body = err.data as Partial<WorldServerFullErrorPayload> | undefined;
        if (body?.alternatives?.length) setFullAlternatives(body.alternatives);
        setFeedback({ tone: 'err', text: body?.error ?? err.message });
      } else {
        setFeedback({
          tone: 'err',
          text: err instanceof Error ? err.message : 'Your friend could not be reached right now.',
        });
      }
      void loadDirectoryAndFriends();
    } finally {
      setBusyFriendId(null);
    }
  };

  const handleInviteFriend = async (friend: WorldFriendSummary) => {
    if (!currentWorldServerId) {
      setFeedback({ tone: 'err', text: 'Join a World server before inviting friends.' });
      return;
    }
    setBusyFriendId(friend.userId);
    setFeedback(null);
    try {
      await apiRequest(WORLD_INVITATIONS_API_BASE, {
        method: 'POST',
        body: JSON.stringify({
          targetUserId: friend.userId,
          serverId: currentWorldServerId,
          roomScope: currentRoomScope,
          roomLabel: currentRoomLabel,
          route: currentRoute,
        }),
      });
      setInvitedFriendIds((prev) => new Set(prev).add(friend.userId));
      setFeedback({ tone: 'ok', text: `Invited ${friend.displayName} to ${currentWorldServerName ?? currentWorldServerId}.` });
      void loadDirectoryAndFriends();
    } catch (err) {
      setFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Could not send invitation.',
      });
    } finally {
      setBusyFriendId(null);
    }
  };

  const handleAcceptInvite = async (invite: WorldInvitationRecord) => {
    setBusyInviteId(invite.id);
    setFeedback(null);
    setFullAlternatives([]);
    try {
      const res = await apiRequest<{
        ok: boolean;
        serverId: string;
        serverName: string;
        reservationId: string;
      }>(`${WORLD_INVITATIONS_API_BASE}/${encodeURIComponent(invite.id)}/accept`, {
        method: 'POST',
        body: JSON.stringify({ fromServerId: currentWorldServerId ?? undefined }),
      });
      const transfer = await switchWorldServer(res.serverId, {
        reservationId: res.reservationId,
        serverName: res.serverName,
      });
      if (transfer.ok) {
        setFeedback({ tone: 'ok', text: `Joined ${invite.fromDisplayName} in ${res.serverName}.` });
      } else {
        setFeedback({ tone: 'err', text: transfer.error ?? 'Transfer failed. You stayed in your current server.' });
      }
      void loadDirectoryAndFriends();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const body = err.data as Partial<WorldServerFullErrorPayload> | undefined;
        if (body?.alternatives?.length) setFullAlternatives(body.alternatives);
        setFeedback({ tone: 'err', text: body?.error ?? err.message });
      } else {
        setFeedback({ tone: 'err', text: err instanceof Error ? err.message : 'Invitation could not be accepted.' });
      }
      void loadDirectoryAndFriends();
    } finally {
      setBusyInviteId(null);
    }
  };

  const handleDeclineInvite = async (invite: WorldInvitationRecord) => {
    setBusyInviteId(invite.id);
    try {
      await apiRequest(`${WORLD_INVITATIONS_API_BASE}/${encodeURIComponent(invite.id)}/decline`, {
        method: 'POST',
      });
      setIncomingInvites((prev) => prev.filter((item) => item.id !== invite.id));
    } catch (err) {
      setFeedback({ tone: 'err', text: err instanceof Error ? err.message : 'Could not decline invitation.' });
    } finally {
      setBusyInviteId(null);
    }
  };

  const badge = connectionBadge(worldConnectionStatus);
  const currentServerObj = servers.find((s) => s.serverId === currentWorldServerId) ?? null;
  const displayedAlternatives = fullAlternatives.length > 0 ? fullAlternatives : worldServerAlternatives;

  return (
    <div
      id="collab-tabpanel-servers"
      role="tabpanel"
      aria-labelledby="collab-tab-servers"
      data-testid="world-servers-tab"
      className="flex-1 overflow-y-auto px-4 py-3 space-y-4 text-xs"
    >
      {/* Current World Server Summary (independent of Work/Projects) */}
      <section className="border-b border-line pb-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Server className="w-3.5 h-3.5 text-accent shrink-0" aria-hidden="true" />
            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-ink-muted">
              World Server
            </span>
          </div>
          <span
            data-testid="world-connection-indicator"
            className="inline-flex items-center gap-1.5 font-mono text-[10px] text-ink-secondary"
          >
            <span className={`w-1.5 h-1.5 rounded-full ${badge.dotClass}`} aria-hidden="true" />
            <span>{badge.label}</span>
          </span>
        </div>

        <div className="flex items-baseline justify-between gap-2">
          <div className="min-w-0">
            <p className="font-display text-sm font-semibold text-ink truncate">
              {currentWorldServerName ?? currentWorldServerId ?? 'Not joined'}
            </p>
            <p className="font-mono text-[10px] text-ink-muted truncate">
              {currentWorldServerId
                ? `${currentWorldServerId} · Work & Projects remain independent`
                : 'Each NOCTURNE World server hosts up to 25 unique players'}
            </p>
          </div>
          <span className="font-mono text-[11px] font-semibold text-ink tabular-nums shrink-0">
            {currentServerObj
              ? `${currentServerObj.currentPlayers}/${currentServerObj.maxPlayers}`
              : `0/${worldMaxPlayers || MAX_WORLD_SERVER_PLAYERS}`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <button
            type="button"
            onClick={() => void handleQuickJoin()}
            disabled={!directoryAvailable || worldSwitchInFlight}
            data-testid="world-quick-join-button"
            className={`min-h-[34px] px-3 bg-accent-solid hover:bg-accent-solid-hover disabled:opacity-50 text-white text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer ${FOCUS_RING}`}
          >
            {worldSwitchInFlight ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Zap className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>Quick Join</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCreateServer()}
            disabled={!directoryAvailable || creating}
            data-testid="world-create-server-button"
            className={`min-h-[34px] px-2.5 border border-line hover:border-accent disabled:opacity-50 text-ink text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${FOCUS_RING}`}
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{creating ? 'Creating…' : 'Create Server'}</span>
          </button>
          <button
            type="button"
            onClick={() => void loadDirectoryAndFriends()}
            disabled={loading}
            aria-label="Refresh World servers"
            data-testid="world-refresh-servers-button"
            className={`min-h-[34px] px-2.5 border border-line hover:border-accent text-ink-secondary hover:text-ink text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${FOCUS_RING}`}
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      </section>

      {!directoryAvailable && (
        <p className="border-y border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-ink-secondary">
          {directoryReason ?? 'World multiplayer servers are not enabled in this environment.'}
        </p>
      )}

      {(feedback || worldServerError) && (
        <div
          role={feedback?.tone === 'ok' ? 'status' : 'alert'}
          className={`border-y px-3 py-2 text-[11px] ${
            feedback?.tone === 'ok'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          {feedback?.text ?? worldServerError}
        </div>
      )}

      {displayedAlternatives.length > 0 && (
        <section className="space-y-1.5 border-b border-line pb-3">
          <p className="font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-ink-muted">
            Available Alternatives
          </p>
          <div className="space-y-1">
            {displayedAlternatives.slice(0, 3).map((alt) => (
              <div key={alt.serverId} className="flex items-center justify-between gap-2 py-1 border-b border-line/60 last:border-b-0">
                <span className="truncate text-[11.5px] text-ink">
                  {alt.name}{' '}
                  <span className="font-mono text-[10px] text-ink-muted tabular-nums">
                    {alt.currentPlayers}/{alt.maxPlayers}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => void handleJoinOrSwitch(alt)}
                  disabled={worldSwitchInFlight}
                  className={`min-h-[28px] px-2.5 border border-accent text-accent hover:bg-accent hover:text-white text-[10.5px] font-medium cursor-pointer ${FOCUS_RING}`}
                >
                  Switch
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Pending Invitations */}
      {incomingInvites.length > 0 && (
        <section className="space-y-2 border-b border-line pb-3">
          <p className="font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-accent">
            Pending Invitations ({incomingInvites.length})
          </p>
          <div className="space-y-2">
            {incomingInvites.map((inv) => (
              <div
                key={inv.id}
                data-testid={`world-invite-${inv.id}`}
                className="border border-line p-2.5 space-y-2 bg-canvas/40"
              >
                <div className="min-w-0">
                  <p className="text-[11.5px] font-medium text-ink truncate">
                    {inv.fromDisplayName} invited you to {inv.serverName}
                  </p>
                  <p className="font-mono text-[10px] text-ink-muted truncate">
                    {inv.roomLabel} · {inv.serverId}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busyInviteId === inv.id || worldSwitchInFlight}
                    onClick={() => void handleAcceptInvite(inv)}
                    className={`min-h-[30px] px-2.5 bg-accent-solid hover:bg-accent-solid-hover text-white text-[10.5px] font-medium inline-flex items-center gap-1 cursor-pointer ${FOCUS_RING}`}
                  >
                    <Check className="w-3 h-3" aria-hidden="true" />
                    <span>Accept</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyInviteId === inv.id}
                    onClick={() => void handleDeclineInvite(inv)}
                    className={`min-h-[30px] px-2.5 border border-line hover:border-ink text-ink-secondary text-[10.5px] font-medium inline-flex items-center gap-1 cursor-pointer ${FOCUS_RING}`}
                  >
                    <X className="w-3 h-3" aria-hidden="true" />
                    <span>Decline</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Friends Online & Join / Invite */}
      <section className="space-y-2 border-b border-line pb-3">
        <div className="flex items-center justify-between">
          <span className="font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-ink-muted inline-flex items-center gap-1.5">
            <Users className="w-3 h-3" aria-hidden="true" />
            <span>Friends ({friends.length})</span>
          </span>
          {outgoingInvites.length > 0 && (
            <span className="font-mono text-[10px] text-ink-muted">
              {outgoingInvites.length} sent
            </span>
          )}
        </div>

        {friends.length === 0 ? (
          <p className="text-[11px] text-ink-muted leading-relaxed">
            Accepted connections from your Draftwork Network appear here when they enter NOCTURNE World.
          </p>
        ) : (
          <div className="divide-y divide-line">
            {friends.map((friend) => (
              <div key={friend.userId} className="py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11.5px] font-medium text-ink truncate inline-flex items-center gap-1.5">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${friend.online ? 'bg-emerald-500' : 'bg-ink-muted/50'}`}
                      aria-hidden="true"
                    />
                    <span className="truncate">{friend.displayName}</span>
                  </p>
                  <p className="font-mono text-[10px] text-ink-muted truncate">
                    {friend.online && friend.serverName
                      ? `${friend.serverName}${friend.districtId ? ` · ${friend.districtId}` : ''}`
                      : friend.unavailableReason ?? 'Offline'}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {friend.online && friend.serverId && friend.serverId !== currentWorldServerId && (
                    <button
                      type="button"
                      disabled={!friend.joinable || busyFriendId === friend.userId || worldSwitchInFlight}
                      onClick={() => void handleJoinFriend(friend)}
                      data-testid={`join-friend-${friend.username}`}
                      className={`min-h-[28px] px-2 bg-accent-solid hover:bg-accent-solid-hover disabled:opacity-45 text-white text-[10.5px] font-medium cursor-pointer ${FOCUS_RING}`}
                    >
                      Join
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!currentWorldServerId || busyFriendId === friend.userId || invitedFriendIds.has(friend.userId)}
                    onClick={() => void handleInviteFriend(friend)}
                    data-testid={`invite-friend-${friend.username}`}
                    className={`min-h-[28px] px-2 border border-line hover:border-accent disabled:opacity-45 text-ink text-[10.5px] font-medium inline-flex items-center gap-1 cursor-pointer ${FOCUS_RING}`}
                    title={invitedFriendIds.has(friend.userId) ? 'Invitation sent' : 'Invite to current server'}
                  >
                    <UserPlus className="w-3 h-3" aria-hidden="true" />
                    <span>{invitedFriendIds.has(friend.userId) ? 'Sent' : 'Invite'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Server Directory */}
      <section className="space-y-2">
        <p className="font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-ink-muted">
          Change Server ({servers.length})
        </p>
        {servers.length === 0 ? (
          <p className="text-[11px] text-ink-muted">
            {loading ? 'Loading World servers…' : 'No active World servers listed yet.'}
          </p>
        ) : (
          <div className="divide-y divide-line">
            {servers.map((server) => {
              const isCurrent = server.serverId === currentWorldServerId;
              const isFull = server.capacityStatus === 'full' || !server.acceptingPlayers;
              return (
                <div
                  key={server.serverId}
                  data-testid={`world-server-row-${server.serverId}`}
                  className="py-2.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[12px] font-medium text-ink truncate">{server.name}</span>
                      {isCurrent && (
                        <span className="font-mono text-[9.5px] font-bold uppercase tracking-[0.06em] text-accent">
                          Current
                        </span>
                      )}
                      {server.isPrivate && (
                        <span className="font-mono text-[9.5px] uppercase text-ink-muted">Private</span>
                      )}
                    </div>
                    <p className="font-mono text-[10px] text-ink-muted tabular-nums truncate">
                      {server.serverId} · {server.currentPlayers}/{server.maxPlayers} ·{' '}
                      <span className={statusToneClass(server.capacityStatus)}>
                        {formatCapacityStatusLabel(server.capacityStatus)}
                      </span>
                      {server.friendCount > 0 ? ` · ${server.friendCount} friend${server.friendCount === 1 ? '' : 's'}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isCurrent || isFull || worldSwitchInFlight}
                    onClick={() => void handleJoinOrSwitch(server)}
                    data-testid={`join-server-${server.serverId}`}
                    className={`min-h-[30px] px-2.5 text-[10.5px] font-medium cursor-pointer shrink-0 ${FOCUS_RING} ${
                      isCurrent
                        ? 'border border-line text-ink-muted cursor-default'
                        : isFull
                          ? 'border border-line text-ink-muted opacity-50 cursor-not-allowed'
                          : 'border border-accent text-accent hover:bg-accent hover:text-white'
                    }`}
                  >
                    {isCurrent ? 'Joined' : isFull ? 'Full' : currentWorldServerId ? 'Switch' : 'Join'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
