import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { escapeArbiter } from '../../lib/inputArbitration';
import {
  ArrowLeft,
  Briefcase,
  Coffee,
  Compass,
  FolderGit2,
  Lock,
  MapPin,
  MessageSquare,
  MicOff,
  Presentation,
  Search,
  Send,
  Shield,
  Sparkles,
  Trees,
  User,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../app/AuthContext';
import { usePersonalization } from '../../app/PersonalizationContext';
import { useRealtime } from '../../app/RealtimeContext';
import { useWorld } from '../../app/WorldContext';
import { useWorldAvailability } from '../../hooks/useWorldAvailability';
import { ApiError, apiRequest } from '../../services/api';
import {
  AVATAR_COAT_PALETTE,
  type PresenceAvailability,
  type PresenceVisibility,
} from '../../lib/nocturnePersonalization';
import { isPublicRoomScope, type PresencePositionUpdate, type RemoteParticipant } from '../../lib/nocturneRealtime';
import { NOCTURNE_OPEN_CUSTOMIZATION_EVENT } from '../../lib/nocturneEvents';
import { resolveParticipantLocationTarget } from '../../lib/worldLocationIdentity';
import {
  NOCTURNE_APPROACH_PARTICIPANT_EVENT,
  NOCTURNE_REMOTE_POSITION_EVENT,
  NOCTURNE_ATLAS_COMMAND_EVENT,
  NOCTURNE_ENTER_CAFETERIA_EVENT,
  NOCTURNE_ENTER_PARK_EVENT,
  NOCTURNE_OPEN_HIRING_HALL_EVENT,
  NOCTURNE_OPEN_SQUAD_STATION_EVENT,
  NOCTURNE_OPEN_THEATRE_EVENT,
  type ApproachParticipantEventDetail,
  type AtlasCommandDetail,
  type OpenHiringHallEventDetail,
  type OpenSquadStationEventDetail,
  type OpenTheatreEventDetail,
} from '../../lib/nocturneEvents';
import {
  DRAFTWORK_CAFETERIA_ROOM_SCOPE,
  sortParticipantsByProximity,
} from '../../lib/draftworkCafeteria';
import {
  buildDiscoveryList,
  buildPortfolioRoute,
  buildProfileRoute,
  extractRelevantSkills,
  formatAvailabilityLabel,
  formatPresenceVisibilityLabel,
  formatProfileAvailabilityLabel,
  normalizeProfileSnapshot,
  resolveParticipantRelevantProject,
  type DiscoveryParticipantItem,
  type ParticipantProfileEntry,
  type SocialDiscoveryFilter,
} from '../../lib/socialDiscovery';
import { WorldServersTab } from './WorldServersTab';

interface NocturneCollaborationPanelProps {
  open: boolean;
  onClose: () => void;
  roomLabel: string;
  currentRoute: string;
  initialTab?: 'room' | 'people' | 'servers' | 'me';
  initialPrefill?: string | null;
  initialSelectedUserId?: string | null;
  initialSelectedUsername?: string | null;
  notice?: string | null;
  playerPos?: { x: number; y: number; z: number } | null;
}

const AVAILABILITY_DOT: Record<PresenceAvailability, string> = {
  available: 'bg-emerald-400',
  focusing: 'bg-violet-400',
  busy: 'bg-rose-400',
  away: 'bg-amber-400',
};

const PROFILE_CACHE_TTL_MS = 5 * 60 * 1000;
const PARTICIPANT_POSITION_UI_INTERVAL_MS = 250;
const MAIN_TABS: readonly ('room' | 'people' | 'servers' | 'me')[] = ['room', 'people', 'servers', 'me'];

const FOCUS_RING =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent';

export function NocturneCollaborationPanel({
  open,
  onClose,
  roomLabel,
  currentRoute,
  initialTab,
  initialPrefill,
  initialSelectedUserId = null,
  initialSelectedUsername = null,
  notice,
  playerPos = null,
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

  const [tab, setTab] = useState<'room' | 'people' | 'servers' | 'me'>(initialTab ?? 'room');
  const [draft, setDraft] = useState(initialPrefill ?? '');
  const [invitedIds, setInvitedIds] = useState<Set<string>>(() => new Set());
  const [discoveryFilter, setDiscoveryFilter] = useState<SocialDiscoveryFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(initialSelectedUserId);
  const [selectedUsername, setSelectedUsername] = useState<string | null>(initialSelectedUsername);
  const [profilesByUsername, setProfilesByUsername] = useState<
    Record<string, ParticipantProfileEntry>
  >({});
  const [positionOverrides, setPositionOverrides] = useState<Map<string, PresencePositionUpdate>>(
    () => new Map(),
  );

  const panelRef = useRef<HTMLElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const tabButtonRefs = useRef<Record<'room' | 'people' | 'servers' | 'me', HTMLButtonElement | null>>({
    room: null,
    people: null,
    servers: null,
    me: null,
  });
  const backButtonRef = useRef<HTMLButtonElement | null>(null);
  const mountedRef = useRef(true);
  const inflightProfilesRef = useRef<Set<string>>(new Set());
  const pendingPositionsRef = useRef<Map<string, PresencePositionUpdate>>(new Map());
  const positionFlushTimerRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!open) return;

    const flushPendingPositions = () => {
      positionFlushTimerRef.current = null;
      if (pendingPositionsRef.current.size === 0) return;
      const updates = pendingPositionsRef.current;
      pendingPositionsRef.current = new Map();
      setPositionOverrides((previous) => {
        let next: Map<string, PresencePositionUpdate> | null = null;
        for (const [userId, update] of updates) {
          const existing = (next ?? previous).get(userId);
          if (existing && existing.updatedAt >= update.updatedAt) continue;
          next ??= new Map(previous);
          next.set(userId, update);
        }
        return next ?? previous;
      });
    };

    const onRemotePosition = (event: Event) => {
      const update = (event as CustomEvent<PresencePositionUpdate>).detail;
      if (
        !update ||
        update.type !== 'presence:position' ||
        typeof update.userId !== 'string' ||
        !Number.isFinite(update.x) ||
        !Number.isFinite(update.y) ||
        !Number.isFinite(update.z) ||
        !Number.isFinite(update.yaw) ||
        !Number.isFinite(update.updatedAt)
      ) {
        return;
      }

      const pending = pendingPositionsRef.current.get(update.userId);
      if (!pending || update.updatedAt > pending.updatedAt) {
        pendingPositionsRef.current.set(update.userId, update);
      }
      if (positionFlushTimerRef.current === null) {
        positionFlushTimerRef.current = window.setTimeout(
          flushPendingPositions,
          PARTICIPANT_POSITION_UI_INTERVAL_MS,
        );
      }
    };

    window.addEventListener(NOCTURNE_REMOTE_POSITION_EVENT, onRemotePosition);
    return () => {
      window.removeEventListener(NOCTURNE_REMOTE_POSITION_EVENT, onRemotePosition);
      if (positionFlushTimerRef.current !== null) {
        window.clearTimeout(positionFlushTimerRef.current);
        positionFlushTimerRef.current = null;
      }
      pendingPositionsRef.current.clear();
    };
  }, [open]);

  useEffect(() => {
    if (positionOverrides.size === 0) return;
    const activeIds = new Set(participants.map((participant) => participant.userId));
    setPositionOverrides((previous) => {
      let next: Map<string, PresencePositionUpdate> | null = null;
      for (const userId of previous.keys()) {
        if (activeIds.has(userId)) continue;
        next ??= new Map(previous);
        next.delete(userId);
      }
      return next ?? previous;
    });
  }, [participants, positionOverrides.size]);

  // Capture & restore focus cleanly when the panel opens/closes
  useEffect(() => {
    if (open) {
      if (document.activeElement instanceof HTMLElement) {
        returnFocusRef.current = document.activeElement;
      }
      requestAnimationFrame(() => {
        if (initialSelectedUserId || initialSelectedUsername) {
          backButtonRef.current?.focus();
        } else {
          closeButtonRef.current?.focus();
        }
      });
    } else if (returnFocusRef.current) {
      const prev = returnFocusRef.current;
      returnFocusRef.current = null;
      if (document.body.contains(prev)) {
        prev.focus();
      }
    }
  }, [open, initialSelectedUserId, initialSelectedUsername]);

  // Sync external triggers (e.g. clicking a 3D avatar or room prompt)
  useEffect(() => {
    if (!open) return;
    if (initialTab) setTab(initialTab);
    if (initialPrefill) setDraft(initialPrefill);
    if (initialSelectedUserId || initialSelectedUsername) {
      setSelectedUserId(initialSelectedUserId ?? null);
      setSelectedUsername(initialSelectedUsername ?? null);
      if (!initialTab) setTab('people');
    }
  }, [open, initialTab, initialPrefill, initialSelectedUserId, initialSelectedUsername]);

  const fetchParticipantProfile = useCallback(
    async (rawUsername: string, force = false) => {
      const username = rawUsername.trim();
      if (!username) return;
      const key = username.toLowerCase();
      if (inflightProfilesRef.current.has(key)) return;

      const existing = profilesByUsername[key];
      if (
        !force &&
        existing &&
        (existing.status === 'loading' ||
          (existing.fetchedAtMs && Date.now() - existing.fetchedAtMs < PROFILE_CACHE_TTL_MS))
      ) {
        return;
      }

      inflightProfilesRef.current.add(key);
      setProfilesByUsername((prev) => ({
        ...prev,
        [key]: { status: 'loading', profile: prev[key]?.profile ?? null },
      }));

      try {
        const [userResult, portfolioResult] = await Promise.all([
          apiRequest<unknown>(`/api/users/${encodeURIComponent(username)}`).then(
            (data) => ({ ok: true as const, data }),
            (err: unknown) => ({
              ok: false as const,
              status: err instanceof ApiError ? err.status : 0,
              message: err instanceof Error ? err.message : 'Unable to load profile.',
            }),
          ),
          apiRequest<unknown>(`/api/portfolio/${encodeURIComponent(username)}`).then(
            (data) => ({ ok: true as const, data }),
            (err: unknown) => ({
              ok: false as const,
              status: err instanceof ApiError ? err.status : 0,
            }),
          ),
        ]);

        if (!mountedRef.current) return;

        if (!userResult.ok) {
          const nextStatus =
            userResult.status === 403
              ? 'private'
              : userResult.status === 404
                ? 'not-found'
                : 'error';
          setProfilesByUsername((prev) => ({
            ...prev,
            [key]: {
              status: nextStatus,
              profile: null,
              error:
                nextStatus === 'private'
                  ? 'This profile is private.'
                  : nextStatus === 'not-found'
                    ? 'Profile not found.'
                    : userResult.message,
              fetchedAtMs: Date.now(),
            },
          }));
          return;
        }

        const normalized = normalizeProfileSnapshot(userResult.data, portfolioResult);
        if (!normalized) {
          setProfilesByUsername((prev) => ({
            ...prev,
            [key]: {
              status: 'error',
              profile: null,
              error: 'Profile details could not be read.',
              fetchedAtMs: Date.now(),
            },
          }));
          return;
        }

        setProfilesByUsername((prev) => ({
          ...prev,
          [key]: {
            status: 'loaded',
            profile: normalized,
            fetchedAtMs: Date.now(),
          },
        }));
      } finally {
        inflightProfilesRef.current.delete(key);
      }
    },
    [profilesByUsername],
  );

  // Apply the panel's low-frequency movement snapshot so proximity and
  // "approach" actions use current positions without rerendering the whole app
  // at the network's 13 Hz movement cadence.
  const participantsWithCurrentPositions = useMemo(
    () =>
      participants.map((participant) => {
        const position = positionOverrides.get(participant.userId);
        if (!position || position.updatedAt <= participant.updatedAt) return participant;
        return {
          ...participant,
          districtId: position.districtId,
          roomId: position.roomId,
          locationKind: position.locationKind ?? undefined,
          buildingId: position.buildingId ?? undefined,
          stationId: position.stationId ?? undefined,
          x: position.x,
          y: position.y,
          z: position.z,
          yaw: position.yaw,
          updatedAt: position.updatedAt,
        };
      }),
    [participants, positionOverrides],
  );

  // Sort & filter visible participants with privacy rules applied
  const sortedParticipants = useMemo(
    () => sortParticipantsByProximity(participantsWithCurrentPositions, selfUserId, playerPos, currentRoomScope),
    [participantsWithCurrentPositions, selfUserId, playerPos, currentRoomScope],
  );

  const discovery = useMemo(
    () =>
      buildDiscoveryList(sortedParticipants, {
        selfUserId,
        currentRoomScope,
        worldEligible,
        realtimeConnected: status === 'connected',
        filter: discoveryFilter,
        query: searchQuery,
        viewerSkills: user?.skills ?? [],
        profilesByUsername,
      }),
    [
      sortedParticipants,
      selfUserId,
      currentRoomScope,
      worldEligible,
      status,
      discoveryFilter,
      searchQuery,
      user?.skills,
      profilesByUsername,
    ],
  );

  const allUnfilteredDiscovery = useMemo(
    () =>
      buildDiscoveryList(sortedParticipants, {
        selfUserId,
        currentRoomScope,
        worldEligible,
        realtimeConnected: status === 'connected',
        filter: 'all',
        query: '',
        viewerSkills: user?.skills ?? [],
        profilesByUsername,
      }),
    [
      sortedParticipants,
      selfUserId,
      currentRoomScope,
      worldEligible,
      status,
      user?.skills,
      profilesByUsername,
    ],
  );

  const selectedItem: DiscoveryParticipantItem | null = useMemo(() => {
    if (!selectedUserId && !selectedUsername) return null;
    return (
      allUnfilteredDiscovery.items.find(
        (item) =>
          (selectedUserId && item.participant.userId === selectedUserId) ||
          (selectedUsername &&
            item.participant.username.toLowerCase() === selectedUsername.toLowerCase()),
      ) ?? null
    );
  }, [allUnfilteredDiscovery.items, selectedUserId, selectedUsername]);

  const activeSelectedUsername =
    selectedItem?.participant.username ?? selectedUsername ?? null;

  // Automatically fetch real profile & portfolio data when a participant is selected
  useEffect(() => {
    if (!open || !user || !activeSelectedUsername) return;
    void fetchParticipantProfile(activeSelectedUsername);
  }, [open, user, activeSelectedUsername, fetchParticipantProfile]);

  // Pre-warm visible nearby/online peers' public profiles (bounded to first 6) when People tab is active
  useEffect(() => {
    if (!open || !user || tab !== 'people') return;
    const targets = allUnfilteredDiscovery.items
      .filter((item) => !item.isSelf)
      .slice(0, 6);
    for (const item of targets) {
      const key = item.participant.username.toLowerCase();
      if (!profilesByUsername[key]) {
        void fetchParticipantProfile(item.participant.username);
      }
    }
  }, [open, user, tab, allUnfilteredDiscovery.items, profilesByUsername, fetchParticipantProfile]);

  // Keyboard Escape handling via authoritative arbiter: back out of detail view first, otherwise close panel
  useEffect(() => {
    if (!open) return;
    return escapeArbiter.register({
      id: 'nocturne-collaboration-panel',
      priority: 'modal-dialog',
      isModalDialog: true,
      allowInEditable: true,
      handle: () => {
        if (tab === 'people' && (selectedUserId || selectedUsername)) {
          setSelectedUserId(null);
          setSelectedUsername(null);
          return true;
        }
        onClose();
        return true;
      },
    });
  }, [open, tab, selectedUserId, selectedUsername, onClose]);

  if (!open) return null;

  const sameRoomCount = allUnfilteredDiscovery.items.filter((i) => i.isSameRoom).length;
  const isInCafeteriaScope = currentRoomScope === DRAFTWORK_CAFETERIA_ROOM_SCOPE;

  const handleTabKeyDown = (ev: KeyboardEvent<HTMLButtonElement>, currentIdx: number) => {
    let nextIdx: number | null = null;
    if (ev.key === 'ArrowRight') nextIdx = (currentIdx + 1) % MAIN_TABS.length;
    else if (ev.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + MAIN_TABS.length) % MAIN_TABS.length;
    else if (ev.key === 'Home') nextIdx = 0;
    else if (ev.key === 'End') nextIdx = MAIN_TABS.length - 1;
    if (nextIdx === null) return;
    ev.preventDefault();
    const nextTab = MAIN_TABS[nextIdx];
    setTab(nextTab);
    tabButtonRefs.current[nextTab]?.focus();
  };

  const handleSend = (e: FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    if (sendChat(draft)) {
      setDraft('');
    }
  };

  const handleNavigateRoute = (route: string | null) => {
    if (!route || !route.startsWith('/') || route.startsWith('//')) return;
    beginInAppNavigation(route);
    navigate(route);
    onClose();
  };

  const handleJoinPeer = (participant: RemoteParticipant) => {
    const target = resolveParticipantLocationTarget(participant);
    if (!target.ok) return;
    if (!isPublicRoomScope(participant.roomScope) && participant.roomScope !== currentRoomScope) {
      return;
    }
    if (!worldEligible) {
      if (!target.route) return;
      handleNavigateRoute(target.route);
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
    if (status !== 'connected') return;
    sendInvite(targetUserId, currentRoomScope, roomLabel, currentRoute);
    setInvitedIds((prev) => {
      const next = new Set(prev);
      next.add(targetUserId);
      return next;
    });
  };

  const handleSelectParticipant = (item: DiscoveryParticipantItem) => {
    setSelectedUserId(item.participant.userId);
    setSelectedUsername(item.participant.username);
    setTab('people');
    requestAnimationFrame(() => {
      backButtonRef.current?.focus();
    });
  };

  const handleClearSelection = () => {
    setSelectedUserId(null);
    setSelectedUsername(null);
  };

  const handleEnterCafeteria = () => {
    window.dispatchEvent(new CustomEvent(NOCTURNE_ENTER_CAFETERIA_EVENT));
    onClose();
  };

  const handleEnterPark = () => {
    window.dispatchEvent(new CustomEvent(NOCTURNE_ENTER_PARK_EVENT));
    onClose();
  };

  const handleOpenAtlas = () => {
    window.dispatchEvent(
      new CustomEvent<AtlasCommandDetail>(NOCTURNE_ATLAS_COMMAND_EVENT, {
        detail: { type: 'return-atlas' },
      }),
    );
    onClose();
  };

  const handleOpenSquadStation = () => {
    window.dispatchEvent(
      new CustomEvent<OpenSquadStationEventDetail>(NOCTURNE_OPEN_SQUAD_STATION_EVENT, {
        detail: { tab: 'roles' },
      }),
    );
    onClose();
  };

  const handleOpenHiringHall = () => {
    window.dispatchEvent(
      new CustomEvent<OpenHiringHallEventDetail>(NOCTURNE_OPEN_HIRING_HALL_EVENT, {
        detail: { tab: 'opportunities' },
      }),
    );
    onClose();
  };

  const handleOpenTheatre = () => {
    window.dispatchEvent(
      new CustomEvent<OpenTheatreEventDetail>(NOCTURNE_OPEN_THEATRE_EVENT, {
        detail: { tab: 'stage' },
      }),
    );
    onClose();
  };

  const handleApproachPeer = (participant: RemoteParticipant) => {
    window.dispatchEvent(
      new CustomEvent<ApproachParticipantEventDetail>(NOCTURNE_APPROACH_PARTICIPANT_EVENT, {
        detail: {
          x: participant.x,
          y: participant.y,
          z: participant.z,
          districtId: participant.districtId,
          roomId: participant.roomId,
        },
      }),
    );
    onClose();
  };

  const handleStartChatWithPeer = (participant: RemoteParticipant) => {
    setDraft(`@${participant.username} `);
    setTab('room');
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

  const isDetailOpen = Boolean(selectedUserId || selectedUsername);
  const selectedProfileEntry = activeSelectedUsername
    ? (profilesByUsername[activeSelectedUsername.toLowerCase()] ?? null)
    : null;
  const selectedProfile =
    selectedProfileEntry?.status === 'loaded' ? selectedProfileEntry.profile : null;
  const selectedProfileRoute = buildProfileRoute(activeSelectedUsername);
  const selectedPortfolioRoute = buildPortfolioRoute(activeSelectedUsername);
  const selectedRelevantProject = selectedItem
    ? selectedItem.relevantProject
    : selectedProfile
      ? resolveParticipantRelevantProject(
          {
            userId: '',
            username: selectedProfile.username,
            displayName: selectedProfile.displayName,
            avatarColorHex: 0,
            availability: 'available',
            visibility: 'everyone',
            statusMessage: '',
            districtId: 'central-nexus',
            roomId: '',
            roomScope: currentRoomScope,
            x: 0,
            y: 0,
            z: 0,
            yaw: 0,
            updatedAt: 0,
          },
          selectedProfile,
          currentRoomScope,
        )
      : null;
  const selectedSkills = selectedItem
    ? { skills: selectedItem.displaySkills, sharedSkills: selectedItem.sharedSkills }
    : extractRelevantSkills(selectedProfile, user?.skills ?? [], 8);

  return (
    <>
      <div
        aria-hidden="true"
        onClick={onClose}
        className="pointer-events-auto fixed inset-0 top-[44px] bg-black/30 z-40"
      />
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="false"
        aria-labelledby="collaboration-panel-title"
        data-testid="collaboration-panel"
        className="pointer-events-auto fixed top-[44px] right-0 bottom-0 w-[min(410px,100vw)] bg-surface border-l border-line-strong flex flex-col text-ink shadow-2xl z-50"
      >
        <div className="h-12 px-4 border-b border-line flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Users className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
            <h2 id="collaboration-panel-title" className="text-[12.5px] font-semibold truncate">
              People
            </h2>
            <span className="font-mono text-[10.5px] text-ink-muted tabular-nums truncate">
              {user
                ? status === 'unavailable'
                  ? 'Realtime unavailable'
                  : `${onlineCount} online · ${statusLabel}`
                : 'Sign in required'}
            </span>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            className={`w-9 h-9 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer shrink-0 ${FOCUS_RING}`}
            aria-label="Close people panel"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!user ? (
          <div className="p-6 space-y-4 overflow-y-auto">
            <h3 className="text-sm font-semibold text-ink">Join live social discovery</h3>
            <p className="text-xs leading-relaxed text-ink-secondary">
              Sign in to discover nearby collaborators, view their skills and portfolios, invite teammates to your room, and chat live across the city.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  navigate('/login');
                }}
                className={`min-h-[38px] px-4 bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-medium cursor-pointer ${FOCUS_RING}`}
              >
                Sign in
              </button>
              {worldEligible ? (
                <>
                  <button
                    type="button"
                    data-testid="enter-cafeteria-button"
                    onClick={handleEnterCafeteria}
                    className={`min-h-[38px] px-3.5 border border-line hover:bg-canvas text-ink text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${FOCUS_RING}`}
                  >
                    <Coffee className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span>Enter Cafeteria</span>
                  </button>
                  <button
                    type="button"
                    data-testid="enter-park-button"
                    onClick={handleEnterPark}
                    className={`min-h-[38px] px-3.5 border border-line hover:bg-canvas text-ink text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${FOCUS_RING}`}
                  >
                    <Trees className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>Enter Park</span>
                  </button>
                  <button
                    type="button"
                    data-testid="open-squad-station-button"
                    onClick={handleOpenSquadStation}
                    className={`min-h-[38px] px-3.5 border border-line hover:bg-canvas text-ink text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${FOCUS_RING}`}
                  >
                    <Shield className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span>Squad Station</span>
                  </button>
                  <button
                    type="button"
                    data-testid="open-hiring-hall-button"
                    onClick={handleOpenHiringHall}
                    className={`min-h-[38px] px-3.5 border border-line hover:bg-canvas text-ink text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${FOCUS_RING}`}
                  >
                    <Briefcase className="w-3.5 h-3.5 text-accent shrink-0" />
                    <span>Hiring Hall</span>
                  </button>
                  <button
                    type="button"
                    data-testid="open-theatre-button"
                    onClick={handleOpenTheatre}
                    className={`min-h-[38px] px-3.5 border border-line hover:bg-canvas text-ink text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${FOCUS_RING}`}
                  >
                    <Presentation className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span>Theatre</span>
                  </button>
                </>
              ) : null}
            </div>
          </div>
        ) : (
          <>
            <div
              className="px-4 border-b border-line flex items-center gap-4 overflow-x-auto shrink-0"
              role="tablist"
              aria-label="People panel sections"
            >
              {(
                [
                  { id: 'room', label: `Room (${sameRoomCount})` },
                  { id: 'people', label: `People (${allUnfilteredDiscovery.counts.all})` },
                  { id: 'servers', label: 'Servers' },
                  { id: 'me', label: 'Presence' },
                ] as const
              ).map((t, idx) => (
                <button
                  key={t.id}
                  id={`collab-tab-${t.id}`}
                  ref={(el) => {
                    tabButtonRefs.current[t.id] = el;
                  }}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  aria-controls={`collab-tabpanel-${t.id}`}
                  tabIndex={tab === t.id ? 0 : -1}
                  onClick={() => setTab(t.id)}
                  onKeyDown={(ev) => handleTabKeyDown(ev, idx)}
                  className={`relative min-h-[40px] py-2 text-[11.5px] font-medium cursor-pointer transition-colors ${FOCUS_RING} ${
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

            {worldEligible && !(tab === 'people' && isDetailOpen) ? (
              <div className="px-4 py-2 border-b border-line bg-canvas/40 flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleEnterCafeteria}
                  className={`min-h-[32px] px-2.5 border border-line hover:border-accent text-[10.5px] font-medium text-ink-secondary hover:text-ink inline-flex items-center gap-1.5 cursor-pointer shrink-0 ${FOCUS_RING}`}
                  data-testid="enter-cafeteria-button"
                >
                  <Coffee className="w-3 h-3 text-amber-500 shrink-0" />
                  <span>{isInCafeteriaScope ? 'Cafeteria bar' : 'Cafeteria'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleEnterPark}
                  className={`min-h-[32px] px-2.5 border border-line hover:border-accent text-[10.5px] font-medium text-ink-secondary hover:text-ink inline-flex items-center gap-1.5 cursor-pointer shrink-0 ${FOCUS_RING}`}
                  data-testid="enter-park-button"
                >
                  <Trees className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>Park</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenSquadStation}
                  className={`min-h-[32px] px-2.5 border border-line hover:border-accent text-[10.5px] font-medium text-ink-secondary hover:text-ink inline-flex items-center gap-1.5 cursor-pointer shrink-0 ${FOCUS_RING}`}
                  data-testid="open-squad-station-button"
                >
                  <Shield className="w-3 h-3 text-amber-500 shrink-0" />
                  <span>Squad Station</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenHiringHall}
                  className={`min-h-[32px] px-2.5 border border-line hover:border-accent text-[10.5px] font-medium text-ink-secondary hover:text-ink inline-flex items-center gap-1.5 cursor-pointer shrink-0 ${FOCUS_RING}`}
                  data-testid="open-hiring-hall-button"
                >
                  <Briefcase className="w-3 h-3 text-accent shrink-0" />
                  <span>Hiring Hall</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenTheatre}
                  className={`min-h-[32px] px-2.5 border border-line hover:border-accent text-[10.5px] font-medium text-ink-secondary hover:text-ink inline-flex items-center gap-1.5 cursor-pointer shrink-0 ${FOCUS_RING}`}
                  data-testid="open-theatre-button"
                >
                  <Presentation className="w-3 h-3 text-amber-500 shrink-0" />
                  <span>Theatre</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenAtlas}
                  className={`min-h-[32px] px-2.5 border border-line hover:border-accent text-[10.5px] font-medium text-ink-secondary hover:text-ink inline-flex items-center gap-1.5 cursor-pointer shrink-0 ${FOCUS_RING}`}
                  data-testid="open-atlas-button"
                >
                  <Compass className="w-3 h-3 text-ink-muted shrink-0" />
                  <span>Destinations</span>
                </button>
              </div>
            ) : null}

            {tab === 'room' ? (
              <div
                id="collab-tabpanel-room"
                role="tabpanel"
                aria-labelledby="collab-tab-room"
                className="flex-1 flex flex-col min-h-0"
              >
                <div className="px-4 py-2.5 border-b border-line bg-canvas/50 shrink-0">
                  <div className="text-[11.5px] font-medium text-ink truncate">{roomLabel}</div>
                  <div className="font-mono text-[10px] text-ink-muted truncate">
                    {isPublicRoomScope(currentRoomScope)
                      ? 'Public room channel'
                      : 'Project-member room channel'}{' '}
                    · {currentRoomScope}
                  </div>
                  {notice ? (
                    <div className="mt-1.5 text-[11px] text-amber-600 dark:text-amber-400">
                      {notice}
                    </div>
                  ) : null}
                </div>

                {roomError ? (
                  <div
                    role="alert"
                    className="mx-4 mt-3 px-3 py-2 border border-danger/50 bg-danger/10 text-[11.5px] text-danger flex items-start justify-between gap-2"
                  >
                    <span>{roomError}</span>
                    <button
                      type="button"
                      onClick={clearRoomError}
                      aria-label="Dismiss room error"
                      className={`shrink-0 cursor-pointer ${FOCUS_RING}`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : null}

                <div
                  className="flex-1 overflow-y-auto px-4 py-3 space-y-3"
                  data-testid="room-chat-messages"
                >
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
                            <span
                              className={`text-[11.5px] font-medium ${isSelf ? 'text-accent' : 'text-ink'}`}
                            >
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
                  <MicOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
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
                    className="flex-1 min-h-[38px] px-3 bg-canvas border border-line text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent disabled:opacity-50"
                  />
                  <button
                    type="submit"
                    disabled={status !== 'connected' || !draft.trim() || Boolean(roomError)}
                    aria-label="Send message"
                    className={`min-h-[38px] px-3.5 bg-accent-solid hover:bg-accent-solid-hover text-white disabled:opacity-40 cursor-pointer flex items-center justify-center ${FOCUS_RING}`}
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>
                </form>
              </div>
            ) : null}

            {tab === 'people' ? (
              <div
                id="collab-tabpanel-people"
                role="tabpanel"
                aria-labelledby="collab-tab-people"
                className="flex-1 flex flex-col min-h-0"
              >
                {isDetailOpen ? (
                  <div
                    className="flex-1 overflow-y-auto px-4 py-3 space-y-4"
                    data-testid="participant-detail-card"
                  >
                    <button
                      ref={backButtonRef}
                      type="button"
                      onClick={handleClearSelection}
                      className={`min-h-[36px] px-2.5 -ml-1 border border-line hover:border-accent text-[11.5px] font-medium text-ink-secondary hover:text-ink inline-flex items-center gap-1.5 cursor-pointer ${FOCUS_RING}`}
                    >
                      <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                      Back to people
                    </button>

                    <div className="p-3.5 border border-line bg-canvas/50 space-y-3">
                      <div className="flex items-start gap-3">
                        <div
                          className="w-10 h-10 shrink-0 border border-line flex items-center justify-center text-xs font-semibold text-white uppercase"
                          style={{
                            backgroundColor: selectedItem
                              ? `#${selectedItem.participant.avatarColorHex.toString(16).padStart(6, '0')}`
                              : '#4f46e5',
                          }}
                          aria-hidden="true"
                        >
                          {(
                            selectedItem?.participant.displayName ??
                            selectedProfile?.displayName ??
                            activeSelectedUsername ??
                            '?'
                          )
                            .slice(0, 2)
                            .toUpperCase()}
                        </div>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-[13.5px] font-semibold text-ink truncate">
                              {selectedItem?.participant.displayName ??
                                selectedProfile?.displayName ??
                                activeSelectedUsername}
                              {selectedItem?.isSelf ? ' (you)' : ''}
                            </h3>
                            {selectedItem?.visibilityBadge ? (
                              <span className="px-1.5 py-0.5 border border-line font-mono text-[9.5px] text-ink-muted inline-flex items-center gap-1">
                                <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                                {selectedItem.visibilityBadge}
                              </span>
                            ) : null}
                          </div>
                          {activeSelectedUsername ? (
                            <div className="font-mono text-[10.5px] text-ink-muted truncate">
                              @{activeSelectedUsername}
                            </div>
                          ) : null}
                          {selectedItem ? (
                            <div className="pt-0.5 flex items-center gap-2 flex-wrap text-[11px] text-ink-secondary">
                              <span className="inline-flex items-center gap-1.5">
                                <span
                                  className={`w-2 h-2 rounded-full ${AVAILABILITY_DOT[selectedItem.participant.availability]}`}
                                  aria-hidden="true"
                                />
                                {formatAvailabilityLabel(selectedItem.participant.availability)}
                              </span>
                              <span className="text-ink-muted">·</span>
                              <span className="font-mono text-[10px] text-ink-muted">
                                {formatPresenceVisibilityLabel(selectedItem.participant.visibility)} presence
                              </span>
                            </div>
                          ) : (
                            <div className="pt-0.5 text-[11px] text-ink-muted">
                              Not currently visible in live presence.
                            </div>
                          )}
                        </div>
                      </div>

                      {selectedItem ? (
                        <div className="pt-2 border-t border-line/70 space-y-1">
                          <div className="flex items-center gap-1.5 text-[11.5px] text-ink">
                            <MapPin className="w-3.5 h-3.5 text-accent shrink-0" aria-hidden="true" />
                            <span className="truncate">{selectedItem.locationLabel}</span>
                          </div>
                          <div className="pl-5 font-mono text-[10px] text-ink-muted">
                            {selectedItem.participant.inWorld === false
                              ? 'Currently browsing workspace view'
                              : selectedItem.isNearby
                                ? selectedItem.distanceM !== null
                                  ? `Nearby · ${selectedItem.distanceM}m away`
                                  : 'Nearby in this space'
                                : selectedItem.distanceM !== null
                                  ? `${selectedItem.distanceM}m away`
                                  : selectedItem.isSameRoom
                                    ? 'In your current room'
                                    : 'Elsewhere in World'}
                          </div>
                          {selectedItem.participant.statusMessage ? (
                            <p className="pl-5 text-[11.5px] text-ink-secondary">
                              “{selectedItem.participant.statusMessage}”
                            </p>
                          ) : null}
                        </div>
                      ) : null}
                    </div>

                    {/* Real Profile, Skills, Privacy & Relevant Project */}
                    <div className="space-y-3">
                      {selectedProfileEntry?.status === 'loading' ? (
                        <p className="text-xs text-ink-muted">Loading public profile…</p>
                      ) : selectedProfileEntry?.status === 'private' ? (
                        <div className="p-3 border border-line bg-canvas/40 text-xs text-ink-secondary flex items-center gap-2">
                          <Lock className="w-3.5 h-3.5 text-ink-muted shrink-0" aria-hidden="true" />
                          <span>This participant’s profile details are private.</span>
                        </div>
                      ) : selectedProfileEntry?.status === 'error' ? (
                        <div className="p-3 border border-line bg-canvas/40 text-xs text-ink-secondary space-y-2">
                          <p>{selectedProfileEntry.error ?? 'Could not load profile details right now.'}</p>
                          {activeSelectedUsername ? (
                            <button
                              type="button"
                              onClick={() => void fetchParticipantProfile(activeSelectedUsername, true)}
                              className={`min-h-[34px] px-3 border border-line hover:border-accent text-[11px] font-medium text-ink cursor-pointer ${FOCUS_RING}`}
                            >
                              Retry
                            </button>
                          ) : null}
                        </div>
                      ) : selectedProfileEntry?.status === 'not-found' ? (
                        <p className="text-xs text-ink-muted">
                          No public profile record is available for this user.
                        </p>
                      ) : selectedProfile ? (
                        <div className="space-y-3">
                          {selectedProfile.portfolioHeadline || selectedProfile.bio ? (
                            <div className="space-y-1">
                              {selectedProfile.portfolioHeadline ? (
                                <p className="text-xs font-medium text-ink">
                                  {selectedProfile.portfolioHeadline}
                                </p>
                              ) : null}
                              {selectedProfile.bio ? (
                                <p className="text-xs leading-relaxed text-ink-secondary">
                                  {selectedProfile.bio}
                                </p>
                              ) : null}
                            </div>
                          ) : null}

                          {formatProfileAvailabilityLabel(selectedProfile.availability) ? (
                            <div className="text-[11px] text-ink-secondary">
                              Collaboration:{' '}
                              <span className="font-medium text-ink">
                                {formatProfileAvailabilityLabel(selectedProfile.availability)}
                              </span>
                              {selectedProfile.location ? ` · ${selectedProfile.location}` : ''}
                            </div>
                          ) : null}

                          {selectedSkills.skills.length > 0 ? (
                            <div className="space-y-1.5">
                              <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.1em] text-ink-muted">
                                <Sparkles className="w-3 h-3 text-accent" aria-hidden="true" />
                                <span>
                                  Relevant skills
                                  {selectedSkills.sharedSkills.length > 0
                                    ? ` · ${selectedSkills.sharedSkills.length} shared`
                                    : ''}
                                </span>
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {selectedSkills.skills.map((skill) => {
                                  const isShared = selectedSkills.sharedSkills.some(
                                    (s) => s.toLowerCase() === skill.toLowerCase(),
                                  );
                                  return (
                                    <span
                                      key={skill}
                                      className={`px-2 py-0.5 text-[10.5px] border ${
                                        isShared
                                          ? 'border-accent bg-accent-soft text-ink font-medium'
                                          : 'border-line bg-canvas text-ink-secondary'
                                      }`}
                                    >
                                      {skill}
                                    </span>
                                  );
                                })}
                              </div>
                            </div>
                          ) : (
                            <p className="text-[11px] text-ink-muted">
                              No public skills listed yet.
                            </p>
                          )}

                          {selectedProfile.portfolioStatus === 'private' ? (
                            <div className="text-[11px] text-ink-muted inline-flex items-center gap-1.5">
                              <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
                              <span>Portfolio is set to private.</span>
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>

                    {/* Primary Spatial & Social Actions */}
                    <div className="pt-2 border-t border-line grid grid-cols-2 gap-2">
                      {selectedItem && !selectedItem.isSelf ? (
                        selectedItem.canApproach ? (
                          <button
                            type="button"
                            onClick={() => handleApproachPeer(selectedItem.participant)}
                            className={`min-h-[38px] px-3 bg-accent-solid hover:bg-accent-solid-hover text-white text-[11.5px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer ${FOCUS_RING}`}
                          >
                            <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>Approach</span>
                          </button>
                        ) : selectedItem.canJoin ? (
                          <button
                            type="button"
                            onClick={() => handleJoinPeer(selectedItem.participant)}
                            className={`min-h-[38px] px-3 bg-accent-solid hover:bg-accent-solid-hover text-white text-[11.5px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer ${FOCUS_RING}`}
                          >
                            <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>Join location</span>
                          </button>
                        ) : null
                      ) : null}

                      {selectedItem && !selectedItem.isSelf ? (
                        <button
                          type="button"
                          onClick={() => handleInvite(selectedItem.participant.userId)}
                          disabled={
                            !selectedItem.canInvite ||
                            invitedIds.has(selectedItem.participant.userId)
                          }
                          className={`min-h-[38px] px-3 border border-line hover:border-accent text-[11.5px] font-medium text-ink disabled:opacity-50 inline-flex items-center justify-center gap-1.5 cursor-pointer ${FOCUS_RING}`}
                        >
                          <UserPlus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            {invitedIds.has(selectedItem.participant.userId)
                              ? 'Invite sent'
                              : 'Invite here'}
                          </span>
                        </button>
                      ) : null}

                      {selectedItem?.canChat ? (
                        <button
                          type="button"
                          onClick={() => handleStartChatWithPeer(selectedItem.participant)}
                          className={`min-h-[38px] px-3 border border-line hover:border-accent text-[11.5px] font-medium text-ink inline-flex items-center justify-center gap-1.5 cursor-pointer ${FOCUS_RING}`}
                        >
                          <MessageSquare className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>Message in room</span>
                        </button>
                      ) : null}

                      {selectedProfileRoute &&
                      selectedProfileEntry?.status !== 'not-found' ? (
                        <button
                          type="button"
                          onClick={() => handleNavigateRoute(selectedProfileRoute)}
                          className={`min-h-[38px] px-3 border border-line hover:border-accent text-[11.5px] font-medium text-ink inline-flex items-center justify-center gap-1.5 cursor-pointer ${FOCUS_RING}`}
                        >
                          <User className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>View profile</span>
                        </button>
                      ) : null}

                      {selectedPortfolioRoute &&
                      (selectedProfile?.portfolioPublic || selectedItem?.isSelf) ? (
                        <button
                          type="button"
                          onClick={() => handleNavigateRoute(selectedPortfolioRoute)}
                          className={`min-h-[38px] px-3 border border-line hover:border-accent text-[11.5px] font-medium text-ink inline-flex items-center justify-center gap-1.5 cursor-pointer ${FOCUS_RING}`}
                        >
                          <Briefcase className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>Open portfolio</span>
                        </button>
                      ) : null}

                      {selectedRelevantProject ? (
                        <button
                          type="button"
                          onClick={() => handleNavigateRoute(selectedRelevantProject.route)}
                          className={`min-h-[38px] px-3 border border-line hover:border-accent text-[11.5px] font-medium text-ink inline-flex items-center justify-center gap-1.5 cursor-pointer col-span-2 ${FOCUS_RING}`}
                        >
                          <FolderGit2 className="w-3.5 h-3.5 shrink-0 text-accent" aria-hidden="true" />
                          <span className="truncate">
                            {selectedRelevantProject.source === 'active-room'
                              ? `Open room project: ${selectedRelevantProject.name}`
                              : `Open project: ${selectedRelevantProject.name}`}
                          </span>
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : (
                  <>
                    {/* Context-aware Discovery Filters & Search */}
                    <div className="px-4 py-2.5 border-b border-line space-y-2 shrink-0 bg-canvas/30">
                      <div className="relative">
                        <Search
                          className="w-3.5 h-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                        <input
                          type="search"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Search name, skill, location, or project…"
                          aria-label="Filter people"
                          data-testid="people-discovery-search"
                          className="w-full min-h-[36px] pl-8 pr-3 bg-surface border border-line text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
                        />
                      </div>
                      <div
                        className="flex items-center gap-1.5 flex-wrap"
                        role="group"
                        aria-label="Filter participants by location"
                      >
                        {(
                          [
                            { id: 'all', label: `All (${allUnfilteredDiscovery.counts.all})` },
                            { id: 'nearby', label: `Nearby (${allUnfilteredDiscovery.counts.nearby})` },
                            {
                              id: 'same-room',
                              label: `Same room (${allUnfilteredDiscovery.counts.sameRoom})`,
                            },
                            {
                              id: 'in-world',
                              label: `In World (${allUnfilteredDiscovery.counts.inWorld})`,
                            },
                          ] as const
                        ).map((f) => {
                          const active = discoveryFilter === f.id;
                          return (
                            <button
                              key={f.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() => setDiscoveryFilter(f.id)}
                              className={`min-h-[32px] px-2.5 border text-[10.5px] font-medium cursor-pointer transition-colors ${FOCUS_RING} ${
                                active
                                  ? 'border-accent bg-accent-soft text-ink'
                                  : 'border-line text-ink-secondary hover:text-ink hover:border-line-strong'
                              }`}
                            >
                              {f.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex-1 overflow-y-auto divide-y divide-line">
                      {discovery.items.map((item) => {
                        const p = item.participant;
                        const profileRoute = buildProfileRoute(p.username);
                        const portfolioRoute = buildPortfolioRoute(p.username);
                        const portfolioPublic =
                          item.profileEntry?.status === 'loaded' &&
                          Boolean(item.profileEntry.profile?.portfolioPublic);

                        return (
                          <div
                            key={p.userId}
                            className="px-4 py-3 space-y-2.5 hover:bg-canvas/40 transition-colors"
                            data-testid={`participant-row-${p.username}`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => handleSelectParticipant(item)}
                                className={`min-w-0 flex-1 text-left space-y-0.5 cursor-pointer ${FOCUS_RING}`}
                                aria-label={`Inspect ${p.displayName}'s profile and location`}
                              >
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span
                                    className={`w-2 h-2 rounded-full shrink-0 ${AVAILABILITY_DOT[p.availability]}`}
                                    aria-hidden="true"
                                  />
                                  <span className="text-[12.5px] font-medium text-ink truncate">
                                    {p.displayName}
                                    {item.isSelf ? ' (you)' : ''}
                                  </span>
                                  <span className="font-mono text-[10px] text-ink-muted">
                                    {formatAvailabilityLabel(p.availability)}
                                  </span>
                                  {item.isNearby ? (
                                    <span className="px-1.5 py-0.5 bg-emerald-500/10 border border-emerald-500/30 font-mono text-[9.5px] text-emerald-700 dark:text-emerald-300">
                                      Nearby
                                    </span>
                                  ) : null}
                                  {item.visibilityBadge ? (
                                    <span className="px-1.5 py-0.5 border border-line font-mono text-[9.5px] text-ink-muted inline-flex items-center gap-1">
                                      <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                                      {item.visibilityBadge}
                                    </span>
                                  ) : null}
                                </div>
                                <div className="font-mono text-[10.5px] text-ink-muted truncate">
                                  {item.locationLabel}
                                  {!item.isSelf && item.distanceM !== null
                                    ? ` · ${item.distanceM}m away`
                                    : ''}
                                </div>
                                {p.statusMessage ? (
                                  <p className="text-[11.5px] text-ink-secondary truncate">
                                    {p.statusMessage}
                                  </p>
                                ) : null}
                              </button>
                            </div>

                            {item.displaySkills.length > 0 ? (
                              <div className="flex flex-wrap gap-1">
                                {item.displaySkills.slice(0, 4).map((skill) => {
                                  const isShared = item.sharedSkills.some(
                                    (s) => s.toLowerCase() === skill.toLowerCase(),
                                  );
                                  return (
                                    <span
                                      key={skill}
                                      className={`px-1.5 py-0.5 text-[10px] border ${
                                        isShared
                                          ? 'border-accent/60 bg-accent-soft text-ink'
                                          : 'border-line text-ink-muted'
                                      }`}
                                    >
                                      {skill}
                                    </span>
                                  );
                                })}
                              </div>
                            ) : null}

                            <div className="flex items-center gap-1.5 flex-wrap">
                              {!item.isSelf ? (
                                item.canApproach ? (
                                  <button
                                    type="button"
                                    onClick={() => handleApproachPeer(p)}
                                    className={`min-h-[34px] px-2.5 border border-line hover:border-accent text-[11px] text-ink-secondary hover:text-ink inline-flex items-center gap-1 cursor-pointer ${FOCUS_RING}`}
                                    title="Walk over next to this participant"
                                  >
                                    <MapPin className="w-3 h-3" aria-hidden="true" />
                                    Approach
                                  </button>
                                ) : item.canJoin ? (
                                  <button
                                    type="button"
                                    onClick={() => handleJoinPeer(p)}
                                    className={`min-h-[34px] px-2.5 border border-line hover:border-accent text-[11px] text-ink-secondary hover:text-ink inline-flex items-center gap-1 cursor-pointer ${FOCUS_RING}`}
                                    title={
                                      item.locationTarget.ok && item.locationTarget.kind === 'room'
                                        ? 'Go to their room'
                                        : 'Go to their district location'
                                    }
                                  >
                                    <MapPin className="w-3 h-3" aria-hidden="true" />
                                    Join
                                  </button>
                                ) : null
                              ) : null}

                              {item.canInvite ? (
                                <button
                                  type="button"
                                  onClick={() => handleInvite(p.userId)}
                                  disabled={invitedIds.has(p.userId)}
                                  className={`min-h-[34px] px-2.5 border border-line hover:border-accent text-[11px] text-ink-secondary hover:text-ink disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer ${FOCUS_RING}`}
                                  title="Invite to your current room"
                                >
                                  <UserPlus className="w-3 h-3" aria-hidden="true" />
                                  {invitedIds.has(p.userId) ? 'Sent' : 'Invite'}
                                </button>
                              ) : null}

                              {item.canChat ? (
                                <button
                                  type="button"
                                  onClick={() => handleStartChatWithPeer(p)}
                                  className={`min-h-[34px] px-2.5 border border-line hover:border-accent text-[11px] text-ink-secondary hover:text-ink inline-flex items-center gap-1 cursor-pointer ${FOCUS_RING}`}
                                  title="Start a conversation in room chat"
                                >
                                  <MessageSquare className="w-3 h-3" aria-hidden="true" />
                                  Chat
                                </button>
                              ) : null}

                              {profileRoute ? (
                                <button
                                  type="button"
                                  onClick={() => handleNavigateRoute(profileRoute)}
                                  className={`min-h-[34px] px-2.5 border border-line hover:border-accent text-[11px] text-ink-secondary hover:text-ink inline-flex items-center gap-1 cursor-pointer ${FOCUS_RING}`}
                                  aria-label={`Open ${p.displayName}'s profile`}
                                >
                                  <User className="w-3 h-3" aria-hidden="true" />
                                  Profile
                                </button>
                              ) : null}

                              {portfolioRoute && (portfolioPublic || item.isSelf) ? (
                                <button
                                  type="button"
                                  onClick={() => handleNavigateRoute(portfolioRoute)}
                                  className={`min-h-[34px] px-2.5 border border-line hover:border-accent text-[11px] text-ink-secondary hover:text-ink inline-flex items-center gap-1 cursor-pointer ${FOCUS_RING}`}
                                  aria-label={`Open ${p.displayName}'s portfolio`}
                                >
                                  <Briefcase className="w-3 h-3" aria-hidden="true" />
                                  Portfolio
                                </button>
                              ) : null}

                              {item.relevantProject ? (
                                <button
                                  type="button"
                                  onClick={() => handleNavigateRoute(item.relevantProject!.route)}
                                  className={`min-h-[34px] px-2.5 border border-line hover:border-accent text-[11px] text-ink-secondary hover:text-ink inline-flex items-center gap-1 cursor-pointer ${FOCUS_RING}`}
                                  title={`Open ${item.relevantProject.name}`}
                                >
                                  <FolderGit2 className="w-3 h-3 text-accent" aria-hidden="true" />
                                  Project
                                </button>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}

                      {discovery.items.length === 0 ? (
                        <div className="px-4 py-8 text-center space-y-2">
                          <p className="text-xs text-ink-muted">
                            {searchQuery.trim()
                              ? 'No visible participants match your search.'
                              : discoveryFilter === 'nearby'
                                ? 'No other participants are nearby right now.'
                                : discoveryFilter === 'same-room'
                                  ? 'No other participants are in this room yet.'
                                  : discoveryFilter === 'in-world'
                                    ? 'No visible participants are currently walking the World.'
                                    : 'No participants are visible yet.'}
                          </p>
                          {(searchQuery.trim() || discoveryFilter !== 'all') ? (
                            <button
                              type="button"
                              onClick={() => {
                                setSearchQuery('');
                                setDiscoveryFilter('all');
                              }}
                              className={`min-h-[34px] px-3 border border-line hover:border-accent text-[11px] font-medium text-ink cursor-pointer ${FOCUS_RING}`}
                            >
                              Clear filters
                            </button>
                          ) : null}
                        </div>
                      ) : allUnfilteredDiscovery.totalVisibleOthers === 0 &&
                        discoveryFilter === 'all' &&
                        !searchQuery.trim() ? (
                        <p className="px-4 py-6 text-xs text-ink-muted text-center">
                          Only you are currently visible. Open another signed-in session or invite teammates to collaborate live.
                        </p>
                      ) : null}
                    </div>
                  </>
                )}
              </div>
            ) : null}

            {tab === 'servers' ? (
              <WorldServersTab
                currentRoomScope={currentRoomScope}
                currentRoomLabel={roomLabel}
                currentRoute={currentRoute}
              />
            ) : null}

            {tab === 'me' ? (
              <div
                id="collab-tabpanel-me"
                role="tabpanel"
                aria-labelledby="collab-tab-me"
                className="flex-1 overflow-y-auto px-4 py-4 space-y-5"
              >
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
                        className={`min-h-[36px] border text-[11px] font-medium capitalize cursor-pointer transition-colors ${FOCUS_RING} ${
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
                        className={`min-h-[36px] px-2.5 border text-[11px] font-medium capitalize flex items-center gap-2 cursor-pointer transition-colors ${FOCUS_RING} ${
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
                    className="w-full min-h-[38px] px-3 bg-canvas border border-line text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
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
                            className={`w-8 h-8 border cursor-pointer transition-transform ${FOCUS_RING} ${
                              active ? 'border-accent scale-105' : 'border-line hover:scale-105'
                            }`}
                            style={{ backgroundColor: css }}
                          />
                        );
                      })}
                    </div>
                    <div className="pt-2 grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        data-testid="open-avatar-customization-btn"
                        onClick={() =>
                          window.dispatchEvent(
                            new CustomEvent(NOCTURNE_OPEN_CUSTOMIZATION_EVENT, {
                              detail: { tab: 'character' },
                            }),
                          )
                        }
                        className={`min-h-[34px] px-2.5 border border-line bg-canvas text-[11px] font-medium text-ink hover:border-accent flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${FOCUS_RING}`}
                      >
                        <Sparkles className="w-3.5 h-3.5 text-accent" />
                        Customize Avatar
                      </button>
                      <button
                        type="button"
                        data-testid="open-vehicle-customization-btn"
                        onClick={() =>
                          window.dispatchEvent(
                            new CustomEvent(NOCTURNE_OPEN_CUSTOMIZATION_EVENT, {
                              detail: { tab: 'vehicle' },
                            }),
                          )
                        }
                        className={`min-h-[34px] px-2.5 border border-line bg-canvas text-[11px] font-medium text-ink hover:border-accent flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${FOCUS_RING}`}
                      >
                        <Sparkles className="w-3.5 h-3.5 text-accent" />
                        Customize Vehicle
                      </button>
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
