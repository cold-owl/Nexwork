import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  MapPin,
  MicOff,
  Send,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../app/AuthContext';
import { usePersonalization } from '../../app/PersonalizationContext';
import { useRealtime } from '../../app/RealtimeContext';
import { useWorld } from '../../app/WorldContext';
import { useWorldAvailability } from '../../hooks/useWorldAvailability';
import {
  AVATAR_COAT_PALETTE,
  type PresenceAvailability,
  type PresenceVisibility,
} from '../../lib/nocturnePersonalization';
import { isPublicRoomScope, type RemoteParticipant } from '../../lib/nocturneRealtime';
import {
  formatParticipantLocationLabel,
  resolveParticipantLocationTarget,
} from '../../lib/worldLocationIdentity';

interface NocturneCollaborationPanelProps {
  open: boolean;
  onClose: () => void;
  roomLabel: string;
  currentRoute: string;
}

const AVAILABILITY_DOT: Record<PresenceAvailability, string> = {
  available: 'bg-emerald-400',
  focusing: 'bg-violet-400',
  busy: 'bg-rose-400',
  away: 'bg-amber-400',
};

export function NocturneCollaborationPanel({
  open,
  onClose,
  roomLabel,
  currentRoute,
}: NocturneCollaborationPanelProps) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { travelToPhysicalDestination, beginInAppNavigation } = useWorld();
  const worldEligible = useWorldAvailability().eligible;
  const { prefs, updatePrefs } = usePersonalization();
  const {
    status,
    unavailableReason,
    selfUserId,
    participants,
    onlineCount,
    currentRoomScope,
    roomMessages,
    roomError,
    sendChat,
    sendInvite,
    clearRoomError,
  } = useRealtime();

  const [tab, setTab] = useState<'room' | 'people' | 'me'>('room');
  const [draft, setDraft] = useState('');
  const [invitedIds, setInvitedIds] = useState<Set<string>>(() => new Set());

  if (!open) return null;

  const sameRoomPeers = participants.filter((p) => p.roomScope === currentRoomScope);
  const otherPeers = participants.filter((p) => p.userId !== selfUserId);

  const handleSend = (e: FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    if (sendChat(draft)) {
      setDraft('');
    }
  };

  const handleJoinPeer = (participant: RemoteParticipant) => {
    const target = resolveParticipantLocationTarget(participant);
    if (!target.ok) return;
    if (!worldEligible) {
      if (!target.route) return;
      beginInAppNavigation(target.route);
      navigate(target.route);
      onClose();
      return;
    }
    if (target.kind === 'room') {
      travelToPhysicalDestination({
        districtId: target.districtId,
        buildingId: target.buildingId,
        roomId: target.room.roomId,
        route: target.route,
        mode: 'room',
      });
    } else {
      travelToPhysicalDestination({
        districtId: target.districtId,
        mode: 'plaza',
        syncRoute: false,
      });
    }
    onClose();
  };

  const handleInvite = (targetUserId: string) => {
    sendInvite(targetUserId, currentRoomScope, roomLabel, currentRoute);
    setInvitedIds((prev) => {
      const next = new Set(prev);
      next.add(targetUserId);
      return next;
    });
  };

  const statusLabel =
    status === 'connected'
      ? 'Live'
      : status === 'connecting'
        ? 'Connecting'
        : status === 'reconnecting'
          ? 'Reconnecting'
          : status === 'unavailable'
            ? 'Unavailable'
            : 'Offline';

  return (
    <>
      <div
        aria-hidden="true"
        onClick={onClose}
        className="pointer-events-auto fixed inset-0 top-[44px] bg-black/30 z-40"
      />
      <aside
        aria-label="People and live room collaboration"
        data-testid="collaboration-panel"
        className="pointer-events-auto fixed top-[44px] right-0 bottom-0 w-[min(390px,100vw)] bg-surface border-l border-line-strong flex flex-col text-ink shadow-2xl z-50"
      >
        <div className="h-12 px-4 border-b border-line flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Users className="w-4 h-4 text-accent shrink-0" />
            <span className="text-[12.5px] font-semibold truncate">People</span>
            <span className="font-mono text-[10.5px] text-ink-muted tabular-nums">
              {user
                ? status === 'unavailable'
                  ? 'Realtime unavailable'
                  : `${onlineCount} online · ${statusLabel}`
                : 'Sign in required'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
            aria-label="Close people panel"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!user ? (
          <div className="p-6 space-y-4">
            <h2 className="text-sm font-semibold text-ink">Join live multi-user presence</h2>
            <p className="text-xs leading-relaxed text-ink-secondary">
              Sign in to see collaborators walking the city, chat inside public and project rooms, invite teammates, and receive live task updates.
            </p>
            <button
              type="button"
              onClick={() => {
                onClose();
                navigate('/login');
              }}
              className="h-9 px-4 bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-medium cursor-pointer"
            >
              Sign in
            </button>
          </div>
        ) : (
          <>
            <div className="px-4 border-b border-line flex items-center gap-5 shrink-0" role="tablist">
              {(
                [
                  { id: 'room', label: `Room (${sameRoomPeers.length})` },
                  { id: 'people', label: `Online (${participants.length})` },
                  { id: 'me', label: 'My presence' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  onClick={() => setTab(t.id)}
                  className={`relative py-2.5 text-[11.5px] font-medium cursor-pointer transition-colors ${
                    tab === t.id ? 'text-ink' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {t.label}
                  {tab === t.id ? (
                    <span className="absolute bottom-0 inset-x-0 h-[1.5px] bg-accent" aria-hidden="true" />
                  ) : null}
                </button>
              ))}
            </div>

            {tab === 'room' ? (
              <div className="flex-1 flex flex-col min-h-0">
                <div className="px-4 py-2.5 border-b border-line bg-canvas/50 shrink-0">
                  <div className="text-[11.5px] font-medium text-ink truncate">{roomLabel}</div>
                  <div className="font-mono text-[10px] text-ink-muted truncate">
                    {isPublicRoomScope(currentRoomScope) ? 'Public room channel' : 'Project-member room channel'} · {currentRoomScope}
                  </div>
                </div>

                {roomError ? (
                  <div
                    role="alert"
                    className="mx-4 mt-3 px-3 py-2 border border-danger/50 bg-danger/10 text-[11.5px] text-danger flex items-start justify-between gap-2"
                  >
                    <span>{roomError}</span>
                    <button type="button" onClick={clearRoomError} className="shrink-0 cursor-pointer">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : null}

                <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3" data-testid="room-chat-messages">
                  {roomMessages.length === 0 ? (
                    <p className="text-xs text-ink-muted py-6 text-center">
                      No messages in this room yet. Say hello to anyone here.
                    </p>
                  ) : (
                    roomMessages.map((m) => {
                      const isSelf = m.userId === selfUserId;
                      return (
                        <div key={m.id} className="space-y-0.5">
                          <div className="flex items-baseline gap-2">
                            <span className={`text-[11.5px] font-medium ${isSelf ? 'text-accent' : 'text-ink'}`}>
                              {m.displayName}
                            </span>
                            <span className="font-mono text-[10px] text-ink-muted">
                              @{m.username}
                            </span>
                          </div>
                          <p className="text-[12.5px] leading-snug text-ink-secondary break-words">
                            {m.text}
                          </p>
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="px-4 py-2 border-t border-line bg-canvas/40 flex items-center gap-2 text-[10.5px] text-ink-muted shrink-0">
                  <MicOff className="w-3.5 h-3.5 shrink-0" />
                  <span>Voice &amp; screen-share require WebRTC signaling + TURN (not configured here).</span>
                </div>

                <form onSubmit={handleSend} className="p-3 border-t border-line flex items-center gap-2 shrink-0">
                  <input
                    type="text"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    maxLength={480}
                    disabled={status !== 'connected' || Boolean(roomError)}
                    placeholder={
                      status === 'unavailable'
                        ? unavailableReason ?? 'Realtime is not configured'
                        : status !== 'connected'
                          ? 'Connecting to room…'
                          : roomError
                            ? 'Unavailable for this room'
                            : 'Message this room…'
                    }
                    aria-label="Room chat message"
                    className="flex-1 h-9 px-3 bg-canvas border border-line text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent disabled:opacity-50"
                  />
                  <button
                    type="submit"
                    disabled={status !== 'connected' || !draft.trim() || Boolean(roomError)}
                    aria-label="Send message"
                    className="h-9 px-3 bg-accent-solid hover:bg-accent-solid-hover text-white disabled:opacity-40 cursor-pointer flex items-center justify-center"
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>
                </form>
              </div>
            ) : null}

            {tab === 'people' ? (
              <div className="flex-1 overflow-y-auto divide-y divide-line">
                {participants.map((p) => {
                  const isSelf = p.userId === selfUserId;
                  const target = resolveParticipantLocationTarget(p);
                  const locationLabel = formatParticipantLocationLabel(p);
                  const canJoin = target.ok && (worldEligible || target.route !== null);
                  return (
                    <div key={p.userId} className="px-4 py-3 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${AVAILABILITY_DOT[p.availability]}`}
                            aria-hidden="true"
                          />
                          <span className="text-[12.5px] font-medium text-ink truncate">
                            {p.displayName}{isSelf ? ' (you)' : ''}
                          </span>
                          <span className="font-mono text-[10px] text-ink-muted capitalize">
                            {p.availability}
                          </span>
                        </div>
                        <div className="mt-0.5 font-mono text-[10.5px] text-ink-muted truncate">
                          {locationLabel}
                        </div>
                        {p.statusMessage ? (
                          <p className="mt-1 text-[11.5px] text-ink-secondary truncate">
                            {p.statusMessage}
                          </p>
                        ) : null}
                      </div>
                      {!isSelf ? (
                        <div className="flex items-center gap-1 shrink-0">
                          {canJoin ? (
                            <button
                              type="button"
                              onClick={() => handleJoinPeer(p)}
                              className="h-7 px-2 border border-line hover:border-accent text-[11px] text-ink-secondary hover:text-ink inline-flex items-center gap-1 cursor-pointer"
                              title={target.ok && target.kind === 'room' ? 'Go to their room' : 'Go to their district location'}
                            >
                              <MapPin className="w-3 h-3" />
                              Go
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => handleInvite(p.userId)}
                            disabled={invitedIds.has(p.userId)}
                            className="h-7 px-2 border border-line hover:border-accent text-[11px] text-ink-secondary hover:text-ink disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer"
                            title="Invite to your current room"
                          >
                            <UserPlus className="w-3 h-3" />
                            {invitedIds.has(p.userId) ? 'Sent' : 'Invite'}
                          </button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
                {otherPeers.length === 0 ? (
                  <p className="px-4 py-6 text-xs text-ink-muted text-center">
                    Only you are currently visible. Open another signed-in session to collaborate live.
                  </p>
                ) : null}
              </div>
            ) : null}

            {tab === 'me' ? (
              <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
                <div className="space-y-2">
                  <span className="block font-mono text-[10.5px] uppercase tracking-[0.12em] text-ink-muted">
                    Visibility
                  </span>
                  <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Presence visibility">
                    {(['everyone', 'team', 'invisible'] as PresenceVisibility[]).map((v) => (
                      <button
                        key={v}
                        type="button"
                        role="radio"
                        aria-checked={prefs.presenceVisibility === v}
                        onClick={() => updatePrefs({ presenceVisibility: v })}
                        className={`h-8 border text-[11px] font-medium capitalize cursor-pointer transition-colors ${
                          prefs.presenceVisibility === v
                            ? 'border-accent bg-accent-soft text-ink'
                            : 'border-line text-ink-secondary hover:text-ink'
                        }`}
                      >
                        {v}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <span className="block font-mono text-[10.5px] uppercase tracking-[0.12em] text-ink-muted">
                    Availability
                  </span>
                  <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Availability status">
                    {(['available', 'focusing', 'busy', 'away'] as PresenceAvailability[]).map((av) => (
                      <button
                        key={av}
                        type="button"
                        role="radio"
                        aria-checked={prefs.availability === av}
                        onClick={() => updatePrefs({ availability: av })}
                        className={`h-8 px-2.5 border text-[11px] font-medium capitalize flex items-center gap-2 cursor-pointer transition-colors ${
                          prefs.availability === av
                            ? 'border-accent bg-accent-soft text-ink'
                            : 'border-line text-ink-secondary hover:text-ink'
                        }`}
                      >
                        <span className={`w-2 h-2 rounded-full ${AVAILABILITY_DOT[av]}`} />
                        {av}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <label
                    htmlFor="collab-status-note"
                    className="block font-mono text-[10.5px] uppercase tracking-[0.12em] text-ink-muted"
                  >
                    Status message
                  </label>
                  <input
                    id="collab-status-note"
                    type="text"
                    maxLength={80}
                    value={prefs.statusMessage}
                    onChange={(e) => updatePrefs({ statusMessage: e.target.value })}
                    placeholder="What are you working on?"
                    className="w-full h-9 px-3 bg-canvas border border-line text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
                  />
                </div>

                {worldEligible ? (
                  <div className="space-y-2">
                    <span className="block font-mono text-[10.5px] uppercase tracking-[0.12em] text-ink-muted">
                      Avatar coat color
                    </span>
                    <div className="flex items-center gap-2">
                      {AVATAR_COAT_PALETTE.map((hex) => {
                        const css = `#${hex.toString(16).padStart(6, '0')}`;
                        const active = prefs.avatarColorHex === hex;
                        return (
                          <button
                            key={hex}
                            type="button"
                            onClick={() => updatePrefs({ avatarColorHex: hex })}
                            aria-label={`Select coat color ${css}`}
                            className={`w-6 h-6 border cursor-pointer transition-transform ${
                              active ? 'border-accent scale-110' : 'border-line hover:scale-105'
                            }`}
                            style={{ backgroundColor: css }}
                          />
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </aside>
    </>
  );
}
