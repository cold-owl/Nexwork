import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowUpRight,
  Calendar,
  Check,
  Coffee,
  ExternalLink,
  Megaphone,
  Presentation,
  Radio,
  Search,
  Trees,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../app/AuthContext';
import { useRealtime } from '../../app/RealtimeContext';
import { useWorld } from '../../app/WorldContext';
import { apiRequest } from '../../services/api';
import { escapeArbiter } from '../../lib/inputArbitration';
import { COMMUNITY_CATEGORIES, type CommunityPost, type ProjectSummary } from '../../types/domain';
import {
  NOCTURNE_APPROACH_PARTICIPANT_EVENT,
  NOCTURNE_ENTER_CAFETERIA_EVENT,
  NOCTURNE_ENTER_PARK_EVENT,
  NOCTURNE_ENTER_THEATRE_EVENT,
  NOCTURNE_OPEN_COLLAB_EVENT,
  type ApproachParticipantEventDetail,
  type OpenCollabEventDetail,
} from '../../lib/nocturneEvents';
import {
  COMMUNITY_THEATRE_ROOM_SCOPE,
  COMMUNITY_THEATRE_ROUTE,
  buildTheatreAttendeeSummary,
  filterTheatreEvents,
  formatEventSchedule,
  formatEventTypeLabel,
  isSafeMeetingUrl,
  resolveEventProjectRoute,
  selectTheatreAnnouncements,
  sortTheatreEvents,
  type CommunityTheatreTab,
  type TheatreEventRecord,
  type TheatreEventRegistrationStatus,
} from '../../lib/communityTheatre';

interface CommunityTheatrePanelProps {
  open: boolean;
  onClose: () => void;
  initialTab?: CommunityTheatreTab;
  initialEventId?: string | null;
  initialNotice?: string | null;
}

export default function CommunityTheatrePanel({
  open,
  onClose,
  initialTab,
  initialEventId,
  initialNotice,
}: CommunityTheatrePanelProps) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { participants } = useRealtime();
  const { beginInAppNavigation } = useWorld();

  const [tab, setTab] = useState<CommunityTheatreTab>(initialTab ?? 'stage');
  const [events, setEvents] = useState<TheatreEventRecord[]>([]);
  const [announcements, setAnnouncements] = useState<CommunityPost[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(initialEventId ?? null);

  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'live' | 'scheduled' | 'completed'>('all');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(initialNotice ?? null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (initialTab) setTab(initialTab);
    if (initialEventId) setSelectedEventId(initialEventId);
    if (initialNotice) setNotice(initialNotice);
  }, [open, initialTab, initialEventId, initialNotice]);

  useEffect(() => {
    if (!open) return;
    return escapeArbiter.register({
      id: 'community-theatre-panel',
      priority: 'modal-dialog',
      isModalDialog: true,
      allowInEditable: true,
      handle: () => {
        onClose();
        return true;
      },
    });
  }, [open, onClose]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [evRes, commRes, projRes] = await Promise.all([
        apiRequest<{ events: TheatreEventRecord[] }>('/api/network/events'),
        apiRequest<{ posts: CommunityPost[] }>('/api/community').catch(() => ({
          posts: [] as CommunityPost[],
        })),
        apiRequest<{ projects: ProjectSummary[] }>('/api/projects').catch(() => ({
          projects: [] as ProjectSummary[],
        })),
      ]);
      const sorted = sortTheatreEvents(evRes.events ?? []);
      setEvents(sorted);
      setAnnouncements(selectTheatreAnnouncements(commRes.posts ?? [], 15));
      setProjects(projRes.projects ?? []);
      setSelectedEventId((prev) => {
        if (prev && sorted.some((e) => e.id === prev)) return prev;
        return sorted[0]?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Community Theatre schedule.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadData();
  }, [open, loadData]);

  const selectedEvent = useMemo(
    () => events.find((e) => e.id === selectedEventId) ?? events[0] ?? null,
    [events, selectedEventId],
  );

  const filteredEvents = useMemo(
    () => filterTheatreEvents(events, { query, status: statusFilter }),
    [events, query, statusFilter],
  );

  const attendeeSummary = useMemo(
    () => buildTheatreAttendeeSummary(selectedEvent, participants),
    [selectedEvent, participants],
  );

  const linkedProject = useMemo(
    () => (selectedEvent ? resolveEventProjectRoute(selectedEvent, projects) : null),
    [selectedEvent, projects],
  );

  const openRoute = useCallback(
    (route: string) => {
      beginInAppNavigation();
      navigate(route);
      onClose();
    },
    [beginInAppNavigation, navigate, onClose],
  );

  const handleRsvp = async (eventId: string, status: TheatreEventRegistrationStatus) => {
    if (!user) {
      openRoute('/login');
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/network/events/${encodeURIComponent(eventId)}/register`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      setNotice(
        status === 'cancelled'
          ? 'RSVP cancelled.'
          : status === 'going'
            ? 'You are registered as Going.'
            : 'Saved as Interested.',
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update RSVP.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  const tabs: ReadonlyArray<{ id: CommunityTheatreTab; label: string; icon: typeof Presentation }> = [
    { id: 'stage', label: 'Stage', icon: Presentation },
    { id: 'schedule', label: `Events (${events.length})`, icon: Calendar },
    { id: 'attendees', label: 'Attendees', icon: Users },
    { id: 'announcements', label: 'Announcements', icon: Megaphone },
  ];

  return (
    <>
      <div
        className="fixed inset-0 z-40 bg-black/20 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        data-testid="community-theatre-panel"
        role="complementary"
        aria-label="Commons Community Theatre — stage, events, attendees, and announcements"
        className="fixed top-[44px] right-0 bottom-0 z-50 w-full max-w-[460px] bg-surface border-l border-line shadow-2xl flex flex-col"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-line flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Presentation className="w-4 h-4 text-amber-500 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-ink leading-tight">Community Theatre</div>
              <div className="font-mono text-[10px] text-ink-muted truncate">
                Commons Auditorium · {COMMUNITY_THEATRE_ROOM_SCOPE}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Community Theatre"
            className="w-7 h-7 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Spatial travel strip */}
        <div className="px-4 py-2 border-b border-line bg-canvas/40 flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="theatre-enter-auditorium-button"
            onClick={() => {
              window.dispatchEvent(new CustomEvent(NOCTURNE_ENTER_THEATRE_EVENT));
              onClose();
            }}
            className="h-6 px-2.5 border border-amber-500/50 hover:border-amber-500 text-[10px] font-medium text-ink inline-flex items-center gap-1 cursor-pointer"
          >
            <Presentation className="w-2.5 h-2.5 text-amber-500" />
            <span>Enter Auditorium</span>
          </button>
          <button
            type="button"
            onClick={() => {
              window.dispatchEvent(new CustomEvent(NOCTURNE_ENTER_CAFETERIA_EVENT));
              onClose();
            }}
            className="h-6 px-2 border border-line hover:border-accent text-[10px] font-medium text-ink-secondary hover:text-ink inline-flex items-center gap-1 cursor-pointer"
          >
            <Coffee className="w-2.5 h-2.5 text-amber-500" />
            <span>Cafeteria</span>
          </button>
          <button
            type="button"
            onClick={() => {
              window.dispatchEvent(new CustomEvent(NOCTURNE_ENTER_PARK_EVENT));
              onClose();
            }}
            className="h-6 px-2 border border-line hover:border-accent text-[10px] font-medium text-ink-secondary hover:text-ink inline-flex items-center gap-1 cursor-pointer"
          >
            <Trees className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400" />
            <span>Park</span>
          </button>
        </div>

        {/* Tabs */}
        <div
          role="tablist"
          aria-label="Community Theatre sections"
          className="px-4 border-b border-line flex items-center gap-3.5 overflow-x-auto shrink-0"
        >
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setTab(t.id);
                  setError(null);
                }}
                className={`py-2.5 text-[11px] border-b-2 whitespace-nowrap inline-flex items-center gap-1 cursor-pointer ${
                  active
                    ? 'border-amber-500 text-ink font-semibold'
                    : 'border-transparent text-ink-muted hover:text-ink'
                }`}
              >
                <Icon className="w-3 h-3" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Feedback */}
        {notice ? (
          <div
            role="status"
            className="mx-4 mt-2.5 px-3 py-2 border border-emerald-600/40 bg-emerald-500/10 text-[11px] text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2 shrink-0"
          >
            <span className="inline-flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5 shrink-0" />
              {notice}
            </span>
            <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss notice" className="cursor-pointer">
              <X className="w-3 h-3" />
            </button>
          </div>
        ) : null}
        {error ? (
          <div
            role="alert"
            className="mx-4 mt-2.5 px-3 py-2 border border-danger/50 bg-danger/10 text-[11px] text-danger flex items-center justify-between gap-2 shrink-0"
          >
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)} aria-label="Dismiss error" className="cursor-pointer">
              <X className="w-3 h-3" />
            </button>
          </div>
        ) : null}

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3" role="tabpanel">
          {loading ? (
            <div className="space-y-2.5">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-20 border border-line bg-canvas/50 animate-pulse" />
              ))}
            </div>
          ) : tab === 'stage' ? (
            !selectedEvent ? (
              <div className="p-5 border border-line bg-canvas/40 text-center space-y-2">
                <div className="text-xs font-medium text-ink">No scheduled events on stage</div>
                <p className="text-[11px] text-ink-secondary">
                  Host or browse community workshops, build circles, and talks in Network Events.
                </p>
                <button
                  type="button"
                  onClick={() => openRoute(COMMUNITY_THEATRE_ROUTE)}
                  className="h-7 px-3 border border-line hover:border-accent text-[11px] font-medium text-ink cursor-pointer"
                >
                  Open Network Events
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {/* Presentation viewing screen frame */}
                <div className="border border-amber-500/45 bg-ink text-canvas p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-amber-300 inline-flex items-center gap-1.5">
                      {selectedEvent.status === 'live' ? (
                        <Radio className="w-3 h-3 text-rose-400" />
                      ) : null}
                      {selectedEvent.status === 'live'
                        ? 'On Stage Now'
                        : formatEventTypeLabel(selectedEvent.eventType)}
                    </span>
                    <span className="font-mono text-[10px] text-canvas/70 uppercase">
                      {selectedEvent.status}
                    </span>
                  </div>
                  <h2 className="text-base font-semibold leading-snug text-canvas">
                    {selectedEvent.title}
                  </h2>
                  <p className="text-[11.5px] leading-relaxed text-canvas/85">
                    {selectedEvent.description || 'No presentation abstract provided yet.'}
                  </p>
                  <div className="pt-1 border-t border-canvas/15 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-canvas/80">
                    <span>
                      {formatEventSchedule(
                        selectedEvent.startsAt,
                        selectedEvent.endsAt,
                        selectedEvent.timezone,
                      )}
                    </span>
                    <span className="font-mono tabular-nums">
                      {selectedEvent.attendeeCount}
                      {selectedEvent.maxAttendees ? ` / ${selectedEvent.maxAttendees}` : ''} RSVP
                    </span>
                  </div>
                </div>

                {/* Host & metadata */}
                {selectedEvent.host ? (
                  <div className="border border-line bg-canvas/40 p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] font-mono uppercase tracking-wide text-ink-muted">
                        Presenter / Host
                      </div>
                      <div className="text-xs font-semibold text-ink truncate">
                        {selectedEvent.host.displayName}{' '}
                        <span className="font-mono text-[10px] font-normal text-ink-muted">
                          @{selectedEvent.host.username}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openRoute(`/u/${encodeURIComponent(selectedEvent.host!.username)}`)}
                      className="h-7 px-2.5 border border-line hover:border-accent text-[10.5px] font-medium text-ink inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <span>Profile</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                  </div>
                ) : null}

                {selectedEvent.tags.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {selectedEvent.tags.map((tag) => (
                      <span
                        key={tag}
                        className="px-1.5 py-0.5 text-[10px] border border-line bg-canvas/50 text-ink-secondary"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                ) : null}

                {/* Real RSVP actions + safe external meeting URL + linked project */}
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleRsvp(selectedEvent.id, 'going')}
                    className={`h-7 px-3 text-[10.5px] font-medium cursor-pointer ${
                      selectedEvent.myRegistration?.status === 'going'
                        ? 'bg-emerald-700 text-white'
                        : 'bg-accent-solid hover:bg-accent-solid-hover text-white'
                    }`}
                  >
                    {selectedEvent.myRegistration?.status === 'going' ? 'Going ✓' : 'RSVP Going'}
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleRsvp(selectedEvent.id, 'interested')}
                    className={`h-7 px-2.5 border text-[10.5px] font-medium cursor-pointer ${
                      selectedEvent.myRegistration?.status === 'interested'
                        ? 'border-accent text-ink bg-canvas'
                        : 'border-line hover:border-accent text-ink-secondary hover:text-ink'
                    }`}
                  >
                    {selectedEvent.myRegistration?.status === 'interested'
                      ? 'Interested ✓'
                      : 'Interested'}
                  </button>
                  {selectedEvent.myRegistration && selectedEvent.myRegistration.status !== 'cancelled' ? (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleRsvp(selectedEvent.id, 'cancelled')}
                      className="h-7 px-2.5 border border-line hover:border-danger text-[10.5px] text-ink-muted hover:text-danger cursor-pointer"
                    >
                      Cancel
                    </button>
                  ) : null}
                  {isSafeMeetingUrl(selectedEvent.meetingUrl) ? (
                    <a
                      href={selectedEvent.meetingUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-7 px-2.5 border border-line hover:border-accent text-[10.5px] font-medium text-ink inline-flex items-center gap-1"
                    >
                      <span>Join stream</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  ) : null}
                  {linkedProject ? (
                    <button
                      type="button"
                      onClick={() => openRoute(linkedProject.route)}
                      className="h-7 px-2.5 border border-line hover:border-accent text-[10.5px] font-medium text-ink inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>{linkedProject.name}</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                  ) : null}
                </div>

                {/* Honest backend capability note */}
                <div className="border border-line bg-canvas/40 p-2.5 text-[10.5px] text-ink-muted leading-relaxed">
                  Persistent slide decks, live stage cues, and recorded video playback are not yet part of Draftwork&apos;s event schema; this stage renders live data from <span className="font-mono">network_events</span>.
                </div>
              </div>
            )
          ) : tab === 'schedule' ? (
            <div className="space-y-2.5">
              <div className="flex gap-1.5">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search events, topics, or hosts..."
                    className="w-full pl-8 pr-2.5 py-1.5 border border-line bg-canvas text-xs text-ink placeholder:text-ink-muted focus:border-accent-solid focus:outline-none"
                  />
                </div>
                <select
                  aria-label="Filter events by status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
                  className="border border-line bg-canvas px-2 py-1.5 text-[11px] text-ink"
                >
                  <option value="all">All</option>
                  <option value="live">Live</option>
                  <option value="scheduled">Scheduled</option>
                  <option value="completed">Completed</option>
                </select>
              </div>
              {filteredEvents.length === 0 ? (
                <div className="p-4 border border-line bg-canvas/40 text-center text-[11px] text-ink-muted">
                  No matching events found.
                </div>
              ) : (
                filteredEvents.map((ev) => {
                  const active = ev.id === selectedEvent?.id;
                  return (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => {
                        setSelectedEventId(ev.id);
                        setTab('stage');
                      }}
                      className={`w-full text-left border p-3 space-y-1 cursor-pointer ${
                        active
                          ? 'border-amber-500 bg-canvas'
                          : 'border-line bg-canvas/40 hover:border-accent'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-semibold text-ink">{ev.title}</span>
                        <span className="font-mono text-[10px] text-ink-muted uppercase shrink-0">
                          {ev.status}
                        </span>
                      </div>
                      <div className="text-[10.5px] text-ink-muted">
                        {formatEventTypeLabel(ev.eventType)} ·{' '}
                        {formatEventSchedule(ev.startsAt, ev.endsAt, ev.timezone)}
                      </div>
                      <div className="flex items-center justify-between text-[10px] font-mono text-ink-muted">
                        <span>{ev.host ? `@${ev.host.username}` : 'Draftwork community'}</span>
                        <span className="tabular-nums">{ev.attendeeCount} RSVP</span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          ) : tab === 'attendees' ? (
            <div className="space-y-3">
              {/* Persistent RSVP count from network_event_registrations */}
              <div className="border border-line bg-canvas/40 p-3 space-y-1.5">
                <div className="text-[10px] font-mono uppercase tracking-wide text-ink-muted">
                  Persistent Event RSVPs
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xl font-semibold font-mono text-ink tabular-nums">
                    {attendeeSummary.rsvpCount}
                  </span>
                  {attendeeSummary.maxAttendees != null ? (
                    <span className="font-mono text-[10.5px] text-ink-muted tabular-nums">
                      {attendeeSummary.capacityRemaining} seats left of {attendeeSummary.maxAttendees}
                    </span>
                  ) : null}
                </div>
                {attendeeSummary.viewerStatus ? (
                  <div className="text-[10.5px] text-ink-secondary capitalize">
                    Your status: <span className="font-medium text-ink">{attendeeSummary.viewerStatus}</span>
                  </div>
                ) : null}
                <p className="text-[10.5px] text-ink-muted leading-relaxed pt-1 border-t border-line">
                  Individual event RSVP roster is not exposed by the current backend API; only the aggregate count and your own registration are returned.
                </p>
              </div>

              {/* Live real-time room presence in Theatre / Commons */}
              <div className="border border-line bg-canvas/40 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-mono uppercase tracking-wide text-ink-muted">
                    Live in Auditorium ({attendeeSummary.liveInTheatre.length})
                  </span>
                  <span className="text-[10px] font-mono text-ink-muted">
                    Commons: {attendeeSummary.liveInCommons.length}
                  </span>
                </div>
                {attendeeSummary.liveInCommons.length === 0 ? (
                  <div className="text-[11px] text-ink-muted">
                    {user
                      ? 'No other live participants connected to Commons right now.'
                      : 'Sign in to see live participants in the auditorium and chat.'}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {attendeeSummary.liveInCommons.map((peer) => (
                      <div
                        key={peer.userId}
                        className="p-2 border border-line bg-surface flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-ink truncate">
                            {peer.displayName}{' '}
                            <span className="font-mono text-[10px] text-ink-muted">
                              @{peer.username}
                            </span>
                          </div>
                          <div className="font-mono text-[10px] text-ink-muted truncate">
                            {peer.roomId === 'cm-events-pavilion' ? 'In Community Theatre' : 'In Commons'}
                          </div>
                        </div>
                        <div className="flex gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              window.dispatchEvent(
                                new CustomEvent<ApproachParticipantEventDetail>(
                                  NOCTURNE_APPROACH_PARTICIPANT_EVENT,
                                  {
                                    detail: {
                                      x: peer.x,
                                      y: peer.y,
                                      z: peer.z,
                                      districtId: peer.districtId,
                                      roomId: peer.roomId,
                                    },
                                  },
                                ),
                              );
                              onClose();
                            }}
                            className="px-2 py-0.5 border border-line hover:border-accent text-[10px] cursor-pointer"
                          >
                            Approach
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              window.dispatchEvent(
                                new CustomEvent<OpenCollabEventDetail>(NOCTURNE_OPEN_COLLAB_EVENT, {
                                  detail: { tab: 'room', prefill: `@${peer.username} ` },
                                }),
                              );
                              onClose();
                            }}
                            className="px-2 py-0.5 border border-line hover:border-accent text-[10px] cursor-pointer"
                          >
                            Chat
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {announcements.length === 0 ? (
                <div className="p-4 border border-line bg-canvas/40 text-center text-[11px] text-ink-muted">
                  No community announcements yet.
                </div>
              ) : (
                announcements.map((post) => {
                  const catLabel =
                    COMMUNITY_CATEGORIES.find((c) => c.id === post.category)?.label ??
                    post.category;
                  return (
                    <article key={post.id} className="border border-line bg-canvas/40 p-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] text-amber-600 dark:text-amber-400 uppercase">
                          {catLabel}
                        </span>
                        <span className="font-mono text-[10px] text-ink-muted">
                          @{post.username}
                        </span>
                      </div>
                      <h3 className="text-xs font-semibold text-ink">{post.title}</h3>
                      <p className="text-[11px] text-ink-secondary line-clamp-3">{post.content}</p>
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        {post.projectSlug ? (
                          <button
                            type="button"
                            onClick={() => openRoute(`/projects/${encodeURIComponent(post.projectSlug!)}`)}
                            className="text-[10.5px] text-accent hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                          >
                            <span>{post.projectName ?? post.projectSlug}</span>
                            <ArrowUpRight className="w-3 h-3" />
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => openRoute('/community')}
                          className="text-[10.5px] text-ink-secondary hover:text-ink inline-flex items-center gap-0.5 cursor-pointer"
                        >
                          <span>Read in Community</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Footer links */}
        <div className="px-4 py-2.5 border-t border-line bg-canvas/50 flex items-center justify-between gap-2 text-[10.5px] shrink-0">
          <button
            type="button"
            onClick={() => openRoute(COMMUNITY_THEATRE_ROUTE)}
            className="text-ink-secondary hover:text-ink inline-flex items-center gap-0.5 cursor-pointer"
          >
            <span>Network Events</span>
            <ArrowUpRight className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => openRoute('/community')}
            className="text-ink-secondary hover:text-ink inline-flex items-center gap-0.5 cursor-pointer"
          >
            <span>Community Dispatches</span>
            <ArrowUpRight className="w-3 h-3" />
          </button>
        </div>
      </aside>
    </>
  );
}
