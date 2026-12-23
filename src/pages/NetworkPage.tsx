import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Archive,
  Calendar,
  Compass,
  Hash,
  MessageSquare,
  MicOff,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings2,
  Shield,
  Sparkles,
  Users,
  VolumeX,
} from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import { updatePageSeo } from '../lib/seo';
import {
  CHANNEL_CATEGORIES,
  EVENT_TYPES,
  NETWORKING_GOALS,
  NETWORKING_MODES,
  PERSONAL_INTEREST_OPTIONS,
  SPACE_TYPES,
  TECHNICAL_INTEREST_OPTIONS,
  type NetworkMatchExplanation,
  type NetworkProfileData,
  type RealtimeVoiceProviderStatus,
} from '../lib/ecoNetwork';
import { formatRelativeDate } from '../lib/format';
import { Button, LinkButton } from '../components/ui/Button';

type NetworkTab = 'overview' | 'discover' | 'connections' | 'messages' | 'spaces' | 'events' | 'preferences';

interface MiniUser {
  id: string;
  username: string;
  displayName: string;
  bio: string;
  skills: string[];
  presence: string;
  isDemo: boolean;
}

interface DiscoveryPerson {
  user: MiniUser & { availability: string };
  networkProfile: {
    technicalInterests: string[];
    personalInterests: string[];
    currentExplorations: string;
    projectsToBuild: string;
    canHelpWith: string[];
    needsHelpWith: string[];
    networkingGoals: string[];
    networkingModes: string[];
    preferredTimezone: string;
    workingStyle: string;
    remotePreferred: boolean;
    allowConnectionRequests: boolean;
  };
  relationship: {
    connectionStatus: string;
    following: boolean;
    mutualConnections: number;
  } | null;
  match: NetworkMatchExplanation | null;
}

interface SpaceItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  spaceType: string;
  visibility: string;
  tags: string[];
  rulesText: string;
  welcomeMessage: string;
  memberCount: number;
  channelCount: number;
  myRole: string | null;
  myStatus: string | null;
}

interface SpaceChannel {
  id: string;
  slug: string;
  name: string;
  category: string;
  description: string;
  isPrivate: boolean;
  voiceProviderStatus: string;
}

interface ChannelMsg {
  id: string;
  channelId: string;
  senderId: string;
  threadRootId: string | null;
  body: string;
  isPinned: boolean;
  isDeleted: boolean;
  reactions: Record<string, string[]>;
  createdAt: string;
  sender: MiniUser | null;
  threadReplyCount: number;
}

interface DmConversationSummary {
  id: string;
  kind: string;
  title: string;
  muted: boolean;
  archived: boolean;
  participants: MiniUser[];
  lastMessage: { body: string; senderId: string; createdAt: string } | null;
  unreadCount: number;
}

interface DmMessageItem {
  id: string;
  conversationId: string;
  senderId: string;
  body: string;
  isPinned: boolean;
  isEdited: boolean;
  isDeleted: boolean;
  reactions: Record<string, string[]>;
  createdAt: string;
  sender: MiniUser | null;
}

interface EventItem {
  id: string;
  slug: string;
  title: string;
  description: string;
  eventType: string;
  tags: string[];
  startsAt: string;
  timezone: string;
  attendeeCount: number;
  status?: string;
  myRegistration: { status: string; reminderEnabled: boolean } | null;
  matchesInterests: string[];
  host: MiniUser | null;
}

const PRESENCE_LABEL: Record<string, string> = {
  online: 'Online',
  idle: 'Idle',
  dnd: 'Do not disturb',
  offline: 'Offline',
  invisible: 'Invisible',
};

function DimensionBar({ label, value }: { label: string; value: number }) {
  return (
    <div className="space-y-0.5">
      <div className="flex items-center justify-between text-[11px] font-mono text-ink-muted">
        <span>{label}</span>
        <span className="tabular-nums text-ink-secondary">{value}%</span>
      </div>
      <div className="h-1.5 w-full rounded bg-canvas-subtle border border-line overflow-hidden">
        <div className="h-full bg-accent transition-all" style={{ width: `${Math.max(2, Math.min(100, value))}%` }} />
      </div>
    </div>
  );
}

function toggleArrayItem(list: string[], item: string): string[] {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}

export default function NetworkPage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = (searchParams.get('tab') as NetworkTab) || 'overview';
  const [tab, setTab] = useState<NetworkTab>(
    ['overview', 'discover', 'connections', 'messages', 'spaces', 'events', 'preferences'].includes(initialTab)
      ? initialTab
      : 'overview',
  );

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [voiceStatus, setVoiceStatus] = useState<RealtimeVoiceProviderStatus | null>(null);

  // Dashboard
  const [dashboard, setDashboard] = useState<{
    counts: { connections: number; incomingRequests: number; unreadConversations: number; joinedSpaces: number };
    incomingRequests: Array<{ id: string; introMessage: string; user: MiniUser | null; createdAt: string }>;
    recentConnections: MiniUser[];
    recommendedSpaces: Array<{ id: string; slug: string; name: string; description: string; tags: string[]; memberCount: number }>;
    upcomingEvents: Array<{ id: string; slug: string; title: string; startsAt: string; timezone: string; tags: string[] }>;
  } | null>(null);

  // Discover
  const [discoverMode, setDiscoverMode] = useState('all');
  const [discoverQuery, setDiscoverQuery] = useState('');
  const [discoverInterest, setDiscoverInterest] = useState('');
  const [discoverGoal, setDiscoverGoal] = useState('');
  const [people, setPeople] = useState<DiscoveryPerson[]>([]);
  const [personalizationOn, setPersonalizationOn] = useState(true);
  const [introModalUser, setIntroModalUser] = useState<DiscoveryPerson | null>(null);
  const [introText, setIntroText] = useState('');

  // Connections
  const [connectionsData, setConnectionsData] = useState<{
    accepted: Array<{ id: string; user: MiniUser; mutualConnections: number }>;
    incoming: Array<{ id: string; introMessage: string; user: MiniUser; mutualConnections: number }>;
    outgoing: Array<{ id: string; introMessage: string; user: MiniUser }>;
    following: MiniUser[];
    blocked: Array<{ userId: string; username: string; displayName: string }>;
  } | null>(null);

  // Messages
  const [conversations, setConversations] = useState<DmConversationSummary[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(searchParams.get('conv'));
  const [dmMessages, setDmMessages] = useState<DmMessageItem[]>([]);
  const [dmDraft, setDmDraft] = useState('');
  const [dmSearch, setDmSearch] = useState('');
  const [newDmUsername, setNewDmUsername] = useState('');
  const [newDmTitle, setNewDmTitle] = useState('');

  // Spaces
  const [spaces, setSpaces] = useState<SpaceItem[]>([]);
  const [activeSpaceSlug, setActiveSpaceSlug] = useState<string | null>(null);
  const [activeSpaceDetail, setActiveSpaceDetail] = useState<{
    space: SpaceItem;
    myRole: string | null;
    channels: SpaceChannel[];
    members: Array<{ role: string; user: MiniUser }>;
  } | null>(null);
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [channelMsgs, setChannelMsgs] = useState<ChannelMsg[]>([]);
  const [channelDraft, setChannelDraft] = useState('');
  const [threadRoot, setThreadRoot] = useState<ChannelMsg | null>(null);
  const [threadReplies, setThreadReplies] = useState<ChannelMsg[]>([]);
  const [threadDraft, setThreadDraft] = useState('');
  const [showCreateSpace, setShowCreateSpace] = useState(false);
  const [newSpaceName, setNewSpaceName] = useState('');
  const [newSpaceDesc, setNewSpaceDesc] = useState('');
  const [newSpaceType, setNewSpaceType] = useState('technology');
  const [newSpaceTags, setNewSpaceTags] = useState('');
  const [newChannelName, setNewChannelName] = useState('');
  const [newChannelCategory, setNewChannelCategory] = useState('technical');

  // Events
  const [events, setEvents] = useState<EventItem[]>([]);
  const [showCreateEvent, setShowCreateEvent] = useState(false);
  const [evTitle, setEvTitle] = useState('');
  const [evDesc, setEvDesc] = useState('');
  const [evType, setEvType] = useState('open_source_meetup');
  const [evStarts, setEvStarts] = useState('');
  const [evTags, setEvTags] = useState('');

  // Preferences
  const [profile, setProfile] = useState<NetworkProfileData | null>(null);
  const [nlPrompt, setNlPrompt] = useState('');
  const [savingPrefs, setSavingPrefs] = useState(false);

  // Safety reporting & space invites
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [reportTarget, setReportTarget] = useState<{
    targetType: 'user' | 'dm_message' | 'channel_message' | 'space' | 'event' | 'match';
    targetId: string;
    label: string;
  } | null>(null);
  const [reportReason, setReportReason] = useState('Harassment or unsafe behavior');
  const [reportDetails, setReportDetails] = useState('');
  const [reportBusy, setReportBusy] = useState(false);

  const selectTab = (next: NetworkTab) => {
    setTab(next);
    setNotice(null);
    setError(null);
    const copy = new URLSearchParams(searchParams);
    copy.set('tab', next);
    setSearchParams(copy, { replace: true });
  };

  useEffect(() => {
    updatePageSeo({
      title: 'Draftwork Network — Find Your People & Communities',
      description: 'Discover developers by shared and complementary interests, form meaningful connections, join technical spaces, and attend events.',
    });
    apiRequest<RealtimeVoiceProviderStatus>('/api/network/voice/status')
      .then(setVoiceStatus)
      .catch(() => null);
  }, []);

  const loadDiscover = useCallback(async () => {
    const qs = new URLSearchParams();
    if (discoverMode) qs.set('mode', discoverMode);
    if (discoverQuery.trim()) qs.set('q', discoverQuery.trim());
    if (discoverInterest.trim()) qs.set('interest', discoverInterest.trim());
    if (discoverGoal.trim()) qs.set('goal', discoverGoal.trim());
    const res = await apiRequest<{ people: DiscoveryPerson[]; personalizationEnabled: boolean }>(`/api/network/discover?${qs.toString()}`);
    setPeople(res.people);
    setPersonalizationOn(res.personalizationEnabled);
  }, [discoverMode, discoverQuery, discoverInterest, discoverGoal]);

  const loadSpaces = useCallback(async () => {
    const res = await apiRequest<{ spaces: SpaceItem[] }>('/api/network/spaces');
    setSpaces(res.spaces);
    if (!activeSpaceSlug && res.spaces[0]) {
      setActiveSpaceSlug(res.spaces[0].slug);
    }
  }, [activeSpaceSlug]);

  const loadSpaceDetail = useCallback(async (slug: string) => {
    const detail = await apiRequest<{
      space: SpaceItem;
      myRole: string | null;
      channels: SpaceChannel[];
      members: Array<{ role: string; user: MiniUser }>;
    }>(`/api/network/spaces/${slug}`);
    setActiveSpaceDetail(detail);
    if (detail.channels.length > 0 && !detail.channels.some((c) => c.id === activeChannelId)) {
      setActiveChannelId(detail.channels[0].id);
    }
  }, [activeChannelId]);

  const loadChannelMsgs = useCallback(async (channelId: string) => {
    const res = await apiRequest<{ messages: ChannelMsg[] }>(`/api/network/channels/${channelId}/messages`);
    setChannelMsgs(res.messages);
  }, []);

  const loadThread = useCallback(async (channelId: string, rootId: string) => {
    const res = await apiRequest<{ messages: ChannelMsg[] }>(`/api/network/channels/${channelId}/messages?threadRootId=${rootId}`);
    setThreadReplies(res.messages);
  }, []);

  const loadEvents = useCallback(async () => {
    const res = await apiRequest<{ events: EventItem[] }>('/api/network/events');
    setEvents(res.events);
  }, []);

  const loadConnections = useCallback(async () => {
    if (!user) return;
    const res = await apiRequest<typeof connectionsData>('/api/network/connections');
    setConnectionsData(res);
  }, [user]);

  const loadConversations = useCallback(async () => {
    if (!user) return;
    const res = await apiRequest<{ conversations: DmConversationSummary[] }>('/api/network/conversations');
    setConversations(res.conversations);
    if (!activeConvId && res.conversations[0]) {
      setActiveConvId(res.conversations[0].id);
    }
  }, [user, activeConvId]);

  const loadDmMsgs = useCallback(async (convId: string) => {
    if (!user) return;
    const qs = dmSearch.trim() ? `?q=${encodeURIComponent(dmSearch.trim())}` : '';
    const res = await apiRequest<{ messages: DmMessageItem[] }>(`/api/network/conversations/${convId}/messages${qs}`);
    setDmMessages(res.messages);
  }, [user, dmSearch]);

  useEffect(() => {
    setError(null);
    if (tab === 'overview' && user) {
      apiRequest<NonNullable<typeof dashboard>>('/api/network/dashboard').then(setDashboard).catch((e) => setError(e.message));
      loadDiscover().catch(() => null);
    } else if (tab === 'overview' && !user) {
      loadSpaces().catch(() => null);
      loadEvents().catch(() => null);
    } else if (tab === 'discover') {
      loadDiscover().catch((e) => setError(e.message));
    } else if (tab === 'connections' && user) {
      loadConnections().catch((e) => setError(e.message));
    } else if (tab === 'messages' && user) {
      loadConversations().catch((e) => setError(e.message));
    } else if (tab === 'spaces') {
      loadSpaces().catch((e) => setError(e.message));
    } else if (tab === 'events') {
      loadEvents().catch((e) => setError(e.message));
    } else if (tab === 'preferences' && user) {
      apiRequest<{ profile: NetworkProfileData }>('/api/network/profile/me')
        .then((res) => setProfile(res.profile))
        .catch((e) => setError(e.message));
    }
  }, [tab, user, loadDiscover, loadConnections, loadConversations, loadSpaces, loadEvents]);

  useEffect(() => {
    if (tab === 'spaces' && activeSpaceSlug) {
      loadSpaceDetail(activeSpaceSlug).catch((e) => setError(e.message));
    }
  }, [tab, activeSpaceSlug, loadSpaceDetail]);

  useEffect(() => {
    if (tab === 'spaces' && activeChannelId) {
      setThreadRoot(null);
      setThreadReplies([]);
      loadChannelMsgs(activeChannelId).catch((e) => setError(e.message));
    }
  }, [tab, activeChannelId, loadChannelMsgs]);

  useEffect(() => {
    if (tab === 'messages' && user && activeConvId) {
      loadDmMsgs(activeConvId).catch((e) => setError(e.message));
    }
  }, [tab, user, activeConvId, loadDmMsgs]);

  // Actions
  const handleSendConnectionRequest = async (e: FormEvent) => {
    e.preventDefault();
    if (!introModalUser) return;
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/api/network/connections/request', {
        method: 'POST',
        body: JSON.stringify({
          username: introModalUser.user.username,
          introMessage: introText,
          context: introModalUser.match?.reasons[0] ?? 'Shared interests on Draftwork',
        }),
      });
      setNotice(`Connection request sent to ${introModalUser.user.displayName}.`);
      setIntroModalUser(null);
      setIntroText('');
      await loadDiscover();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send request.');
    }
  };

  const handleToggleFollow = async (username: string) => {
    try {
      const res = await apiRequest<{ following: boolean }>(`/api/network/follow/${username}`, { method: 'POST' });
      setNotice(res.following ? `Now following @${username}.` : `Unfollowed @${username}.`);
      await loadDiscover();
      if (user) await loadConnections().catch(() => null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update follow.');
    }
  };

  const handleHideRec = async (targetUserId: string) => {
    try {
      await apiRequest(`/api/network/recommendations/${targetUserId}/hide`, { method: 'POST' });
      setPeople((prev) => prev.filter((p) => p.user.id !== targetUserId));
      setNotice('Recommendation hidden.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not hide recommendation.');
    }
  };

  const handleRespondConnection = async (id: string, action: 'accept' | 'decline' | 'withdraw' | 'remove') => {
    try {
      await apiRequest(`/api/network/connections/${id}/respond`, { method: 'POST', body: JSON.stringify({ action }) });
      setNotice(`Connection updated (${action}).`);
      await loadConnections();
      if (tab === 'overview') {
        apiRequest<NonNullable<typeof dashboard>>('/api/network/dashboard').then(setDashboard).catch(() => null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update connection.');
    }
  };

  const handleStartConversation = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const list = newDmUsername.split(',').map((s) => s.trim()).filter(Boolean);
    if (list.length === 0) return;
    try {
      const res = await apiRequest<{ conversation: { id: string } }>('/api/network/conversations', {
        method: 'POST',
        body: JSON.stringify({
          kind: list.length > 1 ? 'group' : 'direct',
          title: newDmTitle.trim(),
          participantUsernames: list,
        }),
      });
      setNewDmUsername('');
      setNewDmTitle('');
      await loadConversations();
      setActiveConvId(res.conversation.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start conversation.');
    }
  };

  const handleSendDm = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeConvId || !dmDraft.trim()) return;
    try {
      await apiRequest(`/api/network/conversations/${activeConvId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ body: dmDraft.trim(), clientMessageId: `dm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` }),
      });
      setDmDraft('');
      await loadDmMsgs(activeConvId);
      await loadConversations();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send message.');
    }
  };

  const handleCreateSpace = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiRequest<{ space: SpaceItem }>('/api/network/spaces', {
        method: 'POST',
        body: JSON.stringify({
          name: newSpaceName,
          description: newSpaceDesc,
          spaceType: newSpaceType,
          tags: newSpaceTags.split(',').map((s) => s.trim()).filter(Boolean),
        }),
      });
      setShowCreateSpace(false);
      setNewSpaceName('');
      setNewSpaceDesc('');
      setNewSpaceTags('');
      await loadSpaces();
      setActiveSpaceSlug(res.space.slug);
      setNotice(`Created space “${res.space.name}”.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create space.');
    }
  };

  const handleJoinSpace = async (slug: string) => {
    try {
      await apiRequest(`/api/network/spaces/${slug}/join`, { method: 'POST', body: JSON.stringify({}) });
      setNotice('Joined space.');
      await loadSpaces();
      await loadSpaceDetail(slug);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not join space.');
    }
  };

  const handleCreateChannel = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeSpaceSlug || !newChannelName.trim()) return;
    try {
      const res = await apiRequest<{ channel: SpaceChannel }>(`/api/network/spaces/${activeSpaceSlug}/channels`, {
        method: 'POST',
        body: JSON.stringify({ name: newChannelName.trim(), category: newChannelCategory }),
      });
      setNewChannelName('');
      await loadSpaceDetail(activeSpaceSlug);
      setActiveChannelId(res.channel.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create channel.');
    }
  };

  const handleSendChannelMsg = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeChannelId || !channelDraft.trim()) return;
    try {
      await apiRequest(`/api/network/channels/${activeChannelId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ body: channelDraft.trim(), clientMessageId: `ch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` }),
      });
      setChannelDraft('');
      await loadChannelMsgs(activeChannelId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not post message.');
    }
  };

  const handleSendThreadReply = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeChannelId || !threadRoot || !threadDraft.trim()) return;
    try {
      await apiRequest(`/api/network/channels/${activeChannelId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ body: threadDraft.trim(), threadRootId: threadRoot.id }),
      });
      setThreadDraft('');
      await loadThread(activeChannelId, threadRoot.id);
      await loadChannelMsgs(activeChannelId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not post thread reply.');
    }
  };

  const handleCreateEvent = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/network/events', {
        method: 'POST',
        body: JSON.stringify({
          title: evTitle,
          description: evDesc,
          eventType: evType,
          startsAt: new Date(evStarts).toISOString(),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
          tags: evTags.split(',').map((s) => s.trim()).filter(Boolean),
        }),
      });
      setShowCreateEvent(false);
      setEvTitle('');
      setEvDesc('');
      setEvStarts('');
      setEvTags('');
      await loadEvents();
      setNotice('Event created.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create event.');
    }
  };

  const handleRsvp = async (eventId: string, status: 'going' | 'interested' | 'cancelled') => {
    try {
      await apiRequest(`/api/network/events/${eventId}/register`, { method: 'POST', body: JSON.stringify({ status }) });
      await loadEvents();
      setNotice(`RSVP updated: ${status}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update RSVP.');
    }
  };

  const handleParseNaturalLanguage = async () => {
    if (!nlPrompt.trim() || !profile) return;
    try {
      const parsed = await apiRequest<{
        technicalInterests: string[];
        personalInterests: string[];
        suggestedGoals: string[];
        engineeringHints: Partial<NetworkProfileData['engineeringPreferences']>;
      }>('/api/network/parse-interests', { method: 'POST', body: JSON.stringify({ text: nlPrompt }) });
      setProfile({
        ...profile,
        naturalLanguageIntro: nlPrompt,
        technicalInterests: [...new Set([...profile.technicalInterests, ...parsed.technicalInterests])],
        personalInterests: [...new Set([...profile.personalInterests, ...parsed.personalInterests])],
        networkingGoals: [...new Set([...profile.networkingGoals, ...parsed.suggestedGoals])],
        engineeringPreferences: { ...profile.engineeringPreferences, ...parsed.engineeringHints },
      });
      setNotice('Extracted editable interests and goals from your description. Review and save below.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not parse description.');
    }
  };

  const handleSavePreferences = async (e: FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSavingPrefs(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ profile: NetworkProfileData }>('/api/network/profile/me', {
        method: 'PUT',
        body: JSON.stringify(profile),
      });
      setProfile(res.profile);
      setNotice('Networking preferences saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save preferences.');
    } finally {
      setSavingPrefs(false);
    }
  };

  const tabs: Array<{ id: NetworkTab; label: string; icon: typeof Compass; auth?: boolean }> = [
    { id: 'overview', label: 'Network home', icon: Compass },
    { id: 'discover', label: 'Discover people', icon: Sparkles },
    { id: 'connections', label: 'My network', icon: Users, auth: true },
    { id: 'messages', label: 'Messages', icon: MessageSquare, auth: true },
    { id: 'spaces', label: 'Spaces', icon: Hash },
    { id: 'events', label: 'Events', icon: Calendar },
    { id: 'preferences', label: 'Preferences', icon: Settings2, auth: true },
  ];

  const activeChannel = activeSpaceDetail?.channels.find((c) => c.id === activeChannelId) ?? null;
  const activeConv = conversations.find((c) => c.id === activeConvId) ?? null;

  return (
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-10 lg:py-12 space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-line">
        <div>
          <p className="text-xs font-mono text-ink-muted">Draftwork Network</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight text-ink">Find your people &amp; communities</h1>
          <p className="mt-1.5 max-w-2xl text-sm text-ink-secondary">
            Discover developers by shared curiosity or complementary skills, connect directly, join technical Spaces, and build projects together. Every match explains why it appears — no black-box scores.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {user ? (
            <Button variant="secondary" size="sm" onClick={() => selectTab('preferences')}>
              Edit interests
            </Button>
          ) : (
            <LinkButton to="/login?next=/network" variant="primary" size="sm">
              Sign in to connect
            </LinkButton>
          )}
        </div>
      </div>

      {/* Sub-navigation */}
      <nav aria-label="Network sections" className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-line">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => selectTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-t-md border-b-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                active ? 'border-accent text-ink' : 'border-transparent text-ink-secondary hover:text-ink'
              }`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              {t.label}
              {t.id === 'connections' && dashboard?.counts.incomingRequests ? (
                <span className="ml-1 font-mono text-[11px] text-accent">({dashboard.counts.incomingRequests})</span>
              ) : null}
              {t.id === 'messages' && dashboard?.counts.unreadConversations ? (
                <span className="ml-1 font-mono text-[11px] text-accent">({dashboard.counts.unreadConversations})</span>
              ) : null}
            </button>
          );
        })}
      </nav>

      {notice ? (
        <div role="status" className="rounded-md border border-line-strong bg-surface px-4 py-2.5 text-sm text-ink">
          {notice}
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="rounded-md border border-danger/50 bg-surface px-4 py-2.5 text-sm text-danger">
          {error}
        </div>
      ) : null}

      {/* Require auth prompt for private tabs */}
      {!user && (tab === 'connections' || tab === 'messages' || tab === 'preferences') ? (
        <div className="rounded-lg border border-line bg-surface p-10 text-center space-y-3">
          <h2 className="text-lg font-semibold text-ink">Sign in to access {tab}</h2>
          <p className="text-sm text-ink-secondary max-w-md mx-auto">
            Private connections, direct messages, and personalized networking preferences are protected for signed-in members.
          </p>
          <LinkButton to={`/login?next=/network?tab=${tab}`} variant="primary" size="sm">Sign in</LinkButton>
        </div>
      ) : null}

      {/* OVERVIEW */}
      {tab === 'overview' ? (
        <div className="space-y-8">
          {user && dashboard ? (
            <dl className="grid grid-cols-2 md:grid-cols-4 gap-4 tabular-nums">
              {[
                ['Connections', dashboard.counts.connections, 'connections'],
                ['Incoming requests', dashboard.counts.incomingRequests, 'connections'],
                ['Unread conversations', dashboard.counts.unreadConversations, 'messages'],
                ['Joined Spaces', dashboard.counts.joinedSpaces, 'spaces'],
              ].map(([label, val, dest]) => (
                <button
                  key={String(label)}
                  type="button"
                  onClick={() => selectTab(dest as NetworkTab)}
                  className="text-left rounded-lg border border-line bg-surface p-4 hover:border-line-strong transition-colors cursor-pointer"
                >
                  <dt className="text-xs text-ink-muted">{label}</dt>
                  <dd className="mt-1 text-2xl font-semibold font-mono text-ink">{val}</dd>
                </button>
              ))}
            </dl>
          ) : null}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-7 space-y-6">
              <section className="rounded-lg border border-line bg-surface p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-ink">Recommended developers</h2>
                  <button type="button" onClick={() => selectTab('discover')} className="text-xs text-accent hover:underline cursor-pointer">
                    Explore all matches
                  </button>
                </div>
                {people.length === 0 ? (
                  <p className="text-sm text-ink-secondary py-4">
                    {user
                      ? 'Add technical or personal interests in Preferences to unlock explainable developer matches.'
                      : 'Sign in and choose your interests to see explainable collaborator recommendations here, or browse public Spaces and events.'}
                  </p>
                ) : null}
                {people.slice(0, 3).map((person) => (
                  <div key={person.user.id} className="pt-3 border-t border-line first:border-t-0 first:pt-0 space-y-1.5">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <Link to={`/u/${person.user.username}`} className="text-sm font-semibold text-ink hover:text-accent">
                          {person.user.displayName}
                        </Link>
                        <span className="ml-2 font-mono text-xs text-ink-muted">@{person.user.username}</span>
                        <p className="text-xs text-ink-secondary mt-0.5 line-clamp-2">
                          {person.networkProfile.currentExplorations || person.user.bio || 'Developer on Draftwork'}
                        </p>
                      </div>
                      {user ? (
                        <Button size="sm" variant="secondary" onClick={() => { setIntroModalUser(person); setIntroText(person.match?.icebreakers[0]?.text ?? ''); }}>
                          Connect
                        </Button>
                      ) : null}
                    </div>
                    {person.match?.reasons[0] ? (
                      <p className="text-xs font-mono text-ink-muted">{person.match.reasons[0]}</p>
                    ) : null}
                  </div>
                ))}
              </section>

              {user && dashboard && dashboard.incomingRequests.length > 0 ? (
                <section className="rounded-lg border border-line bg-surface p-5 space-y-3">
                  <h2 className="text-base font-semibold text-ink">Incoming connection requests</h2>
                  {dashboard.incomingRequests.map((req) => (
                    <div key={req.id} className="pt-3 border-t border-line first:border-t-0 first:pt-0 flex items-center justify-between gap-3">
                      <div className="text-sm">
                        <p className="font-medium text-ink">{req.user?.displayName ?? 'Member'}</p>
                        {req.introMessage ? <p className="text-xs text-ink-secondary mt-0.5">“{req.introMessage}”</p> : null}
                      </div>
                      <div className="flex gap-2 shrink-0">
                        <Button size="sm" onClick={() => handleRespondConnection(req.id, 'accept')}>Accept</Button>
                        <Button size="sm" variant="secondary" onClick={() => handleRespondConnection(req.id, 'decline')}>Decline</Button>
                      </div>
                    </div>
                  ))}
                </section>
              ) : null}
            </div>

            <aside className="lg:col-span-5 space-y-6">
              <section className="rounded-lg border border-line bg-surface p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-ink">Communities you may enjoy</h2>
                  <button type="button" onClick={() => selectTab('spaces')} className="text-xs text-accent hover:underline cursor-pointer">
                    All Spaces
                  </button>
                </div>
                {(dashboard?.recommendedSpaces ?? spaces).slice(0, 3).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => { setActiveSpaceSlug(s.slug); selectTab('spaces'); }}
                    className="block w-full text-left pt-3 border-t border-line first:border-t-0 first:pt-0 hover:opacity-85 cursor-pointer"
                  >
                    <p className="text-sm font-medium text-ink">{s.name}</p>
                    <p className="text-xs text-ink-secondary mt-0.5 line-clamp-2">{s.description}</p>
                    <p className="text-[11px] font-mono text-ink-muted mt-1">{s.memberCount} members</p>
                  </button>
                ))}
              </section>

              <section className="rounded-lg border border-line bg-surface p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-ink">Upcoming networking events</h2>
                  <button type="button" onClick={() => selectTab('events')} className="text-xs text-accent hover:underline cursor-pointer">
                    All events
                  </button>
                </div>
                {(dashboard?.upcomingEvents ?? events).slice(0, 3).map((ev) => (
                  <div key={ev.id} className="pt-3 border-t border-line first:border-t-0 first:pt-0">
                    <p className="text-sm font-medium text-ink">{ev.title}</p>
                    <p className="text-[11px] font-mono text-ink-muted mt-0.5">
                      {new Date(ev.startsAt).toLocaleString()} · {ev.timezone}
                    </p>
                  </div>
                ))}
              </section>

              {voiceStatus ? (
                <section className="rounded-lg border border-line bg-canvas-subtle p-4 space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                    <MicOff className="w-3.5 h-3.5 text-ink-muted" aria-hidden="true" />
                    Voice &amp; live sessions: {voiceStatus.status}
                  </div>
                  <p className="text-xs text-ink-secondary leading-relaxed">{voiceStatus.message}</p>
                </section>
              ) : null}
            </aside>
          </div>
        </div>
      ) : null}

      {/* DISCOVER PEOPLE */}
      {tab === 'discover' ? (
        <div className="space-y-6">
          <div className="rounded-lg border border-line bg-surface p-4 flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-ink-muted" aria-hidden="true" />
              <input
                type="text"
                value={discoverQuery}
                onChange={(e) => setDiscoverQuery(e.target.value)}
                placeholder="Search interests, skills, explorations…"
                aria-label="Search developers"
                className="w-full bg-transparent text-sm text-ink placeholder:text-ink-muted focus:outline-none"
              />
            </div>
            <select aria-label="Match focus" value={discoverMode} onChange={(e) => setDiscoverMode(e.target.value)} className="h-9 rounded-md border border-line bg-canvas px-2.5 text-xs text-ink">
              <option value="all">All match dimensions</option>
              <option value="similar">Similar interests</option>
              <option value="complementary">Complementary skills</option>
              <option value="collaborators">Project collaborators</option>
              <option value="mentors">Mentors &amp; helpers</option>
              <option value="goals">Shared goals</option>
            </select>
            <input
              type="text"
              value={discoverInterest}
              onChange={(e) => setDiscoverInterest(e.target.value)}
              placeholder="Filter interest (e.g. Robotics)"
              aria-label="Filter by interest"
              className="h-9 rounded-md border border-line bg-canvas px-2.5 text-xs text-ink"
            />
            <select aria-label="Filter by goal" value={discoverGoal} onChange={(e) => setDiscoverGoal(e.target.value)} className="h-9 rounded-md border border-line bg-canvas px-2.5 text-xs text-ink">
              <option value="">Any goal</option>
              {NETWORKING_GOALS.map((g) => (
                <option key={g.id} value={g.id}>{g.label}</option>
              ))}
            </select>
            <Button variant="secondary" size="sm" onClick={() => loadDiscover()}>
              <RefreshCw className="w-3.5 h-3.5 mr-1" aria-hidden="true" />
              Refresh
            </Button>
          </div>

          {!personalizationOn && user ? (
            <p className="text-xs font-mono text-ink-muted">
              Personalization is currently turned off in your Networking Preferences. Showing directory order without match ranking.
            </p>
          ) : null}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {people.map((person) => (
              <article key={person.user.id} className="rounded-lg border border-line bg-surface p-5 flex flex-col gap-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Link to={`/u/${person.user.username}`} className="text-base font-semibold text-ink hover:text-accent">
                        {person.user.displayName}
                      </Link>
                      {person.user.isDemo ? <span className="text-[10px] font-mono text-ink-muted border border-line px-1.5 py-0.5 rounded">sample</span> : null}
                    </div>
                    <p className="text-xs font-mono text-ink-muted">
                      @{person.user.username} · {PRESENCE_LABEL[person.user.presence] ?? 'Offline'} · {person.networkProfile.preferredTimezone} ·{' '}
                      <Link to={`/u/${person.user.username}/portfolio`} className="text-accent hover:underline font-sans">
                        Portfolio
                      </Link>
                    </p>
                  </div>
                  <div className="flex gap-1.5 shrink-0">
                    {user ? (
                      <>
                        <Button
                          size="sm"
                          variant={person.relationship?.connectionStatus === 'accepted' ? 'secondary' : 'primary'}
                          disabled={person.relationship?.connectionStatus === 'pending' || person.relationship?.connectionStatus === 'accepted'}
                          onClick={() => {
                            setIntroModalUser(person);
                            setIntroText(person.match?.icebreakers[0]?.text ?? '');
                          }}
                        >
                          {person.relationship?.connectionStatus === 'accepted'
                            ? 'Connected'
                            : person.relationship?.connectionStatus === 'pending'
                            ? 'Pending'
                            : 'Connect'}
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => handleToggleFollow(person.user.username)}>
                          {person.relationship?.following ? 'Following' : 'Follow'}
                        </Button>
                      </>
                    ) : null}
                  </div>
                </div>

                <p className="text-sm text-ink-secondary leading-relaxed">
                  {person.networkProfile.currentExplorations || person.user.bio || 'Exploring engineering projects on Draftwork.'}
                </p>

                {person.networkProfile.technicalInterests.length > 0 || person.networkProfile.personalInterests.length > 0 ? (
                  <p className="text-[11px] font-mono text-ink-muted leading-relaxed">
                    {[
                      ...person.networkProfile.technicalInterests.slice(0, 6),
                      ...person.networkProfile.personalInterests.slice(0, 3),
                    ].join(' · ')}
                  </p>
                ) : null}

                {person.match ? (
                  <div className="rounded-md border border-line bg-canvas-subtle p-3.5 space-y-2.5">
                    <p className="text-xs font-semibold text-ink">Why this match appears</p>
                    <ul className="space-y-1 text-xs text-ink-secondary">
                      {person.match.reasons.slice(0, 3).map((r) => (
                        <li key={r}>&bull; {r}</li>
                      ))}
                    </ul>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-2 pt-1">
                      <DimensionBar label="Interest similarity" value={person.match.dimensions.interestSimilarity} />
                      <DimensionBar label="Skill complementarity" value={person.match.dimensions.skillComplementarity} />
                      <DimensionBar label="Goal compatibility" value={person.match.dimensions.goalCompatibility} />
                      <DimensionBar label="Collaboration fit" value={person.match.dimensions.collaborationFit} />
                    </div>
                  </div>
                ) : null}

                {user ? (
                  <div className="mt-auto pt-2 border-t border-line flex items-center justify-between text-xs text-ink-muted">
                    <span>{person.relationship?.mutualConnections ?? 0} mutual connections</span>
                    <button type="button" onClick={() => handleHideRec(person.user.id)} className="hover:text-ink cursor-pointer">
                      Hide suggestion
                    </button>
                  </div>
                ) : null}
              </article>
            ))}
          </div>
          {people.length === 0 ? (
            <p className="text-sm text-ink-muted py-10 text-center">No discoverable developers matched those filters.</p>
          ) : null}
        </div>
      ) : null}

      {/* CONNECTIONS */}
      {tab === 'connections' && user && connectionsData ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 space-y-6">
            <section className="rounded-lg border border-line bg-surface p-5 space-y-3">
              <h2 className="text-base font-semibold text-ink">Incoming requests ({connectionsData.incoming.length})</h2>
              {connectionsData.incoming.length === 0 ? (
                <p className="text-xs text-ink-muted">No pending incoming connection requests.</p>
              ) : (
                connectionsData.incoming.map((c) => (
                  <div key={c.id} className="pt-3 border-t border-line first:border-t-0 first:pt-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <Link to={`/u/${c.user.username}`} className="text-sm font-semibold text-ink hover:text-accent">{c.user.displayName}</Link>
                      <span className="ml-2 font-mono text-xs text-ink-muted">@{c.user.username} · {c.mutualConnections} mutual</span>
                      {c.introMessage ? <p className="text-xs text-ink-secondary mt-1">“{c.introMessage}”</p> : null}
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => handleRespondConnection(c.id, 'accept')}>Accept</Button>
                      <Button size="sm" variant="secondary" onClick={() => handleRespondConnection(c.id, 'decline')}>Decline</Button>
                    </div>
                  </div>
                ))
              )}
            </section>

            <section className="rounded-lg border border-line bg-surface p-5 space-y-3">
              <h2 className="text-base font-semibold text-ink">Accepted connections ({connectionsData.accepted.length})</h2>
              {connectionsData.accepted.length === 0 ? (
                <p className="text-xs text-ink-muted">Use Discover people to send a thoughtful introduction.</p>
              ) : (
                connectionsData.accepted.map((c) => (
                  <div key={c.id} className="pt-3 border-t border-line first:border-t-0 first:pt-0 flex items-center justify-between gap-3">
                    <div>
                      <Link to={`/u/${c.user.username}`} className="text-sm font-semibold text-ink hover:text-accent">{c.user.displayName}</Link>
                      <p className="text-xs font-mono text-ink-muted">@{c.user.username} · {PRESENCE_LABEL[c.user.presence] ?? 'Offline'}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="secondary" onClick={() => { setNewDmUsername(c.user.username); selectTab('messages'); }}>
                        Message
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => handleRespondConnection(c.id, 'remove')}>
                        Remove
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          try {
                            await apiRequest(`/api/network/block/${encodeURIComponent(c.user.username)}`, { method: 'POST' });
                            setNotice(`Blocked @${c.user.username}.`);
                            loadConnections();
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Unable to block user.');
                          }
                        }}
                      >
                        Block
                      </Button>
                      <button
                        type="button"
                        onClick={() => setReportTarget({ targetType: 'user', targetId: c.user.id, label: `@${c.user.username}` })}
                        className="text-xs text-ink-muted hover:text-danger px-1.5 cursor-pointer"
                      >
                        Report
                      </button>
                    </div>
                  </div>
                ))
              )}
            </section>
          </div>

          <aside className="lg:col-span-4 space-y-6">
            <section className="rounded-lg border border-line bg-surface p-5 space-y-3">
              <h3 className="text-sm font-semibold text-ink">Sent requests ({connectionsData.outgoing.length})</h3>
              {connectionsData.outgoing.map((c) => (
                <div key={c.id} className="flex items-center justify-between text-xs pt-2 border-t border-line first:border-t-0 first:pt-0">
                  <span className="text-ink">@{c.user.username}</span>
                  <button type="button" onClick={() => handleRespondConnection(c.id, 'withdraw')} className="text-ink-muted hover:text-ink cursor-pointer">
                    Withdraw
                  </button>
                </div>
              ))}
              {connectionsData.outgoing.length === 0 ? <p className="text-xs text-ink-muted">None pending.</p> : null}
            </section>

            <section className="rounded-lg border border-line bg-surface p-5 space-y-2">
              <h3 className="text-sm font-semibold text-ink">Following ({connectionsData.following.length})</h3>
              {connectionsData.following.map((f) => (
                <div key={f.id} className="flex items-center justify-between text-xs">
                  <Link to={`/u/${f.username}`} className="text-ink hover:text-accent">@{f.username}</Link>
                  <button type="button" onClick={() => handleToggleFollow(f.username)} className="text-ink-muted hover:text-ink cursor-pointer">Unfollow</button>
                </div>
              ))}
              {connectionsData.following.length === 0 ? <p className="text-xs text-ink-muted">Not following anyone yet.</p> : null}
            </section>

            <section className="rounded-lg border border-line bg-surface p-5 space-y-2">
              <h3 className="text-sm font-semibold text-ink">Blocked accounts ({connectionsData.blocked.length})</h3>
              {connectionsData.blocked.map((b) => (
                <div key={b.userId} className="flex items-center justify-between text-xs">
                  <span className="font-mono text-ink-secondary">@{b.username}</span>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiRequest(`/api/network/block/${b.username}`, { method: 'DELETE' });
                      loadConnections();
                    }}
                    className="text-accent hover:underline cursor-pointer"
                  >
                    Unblock
                  </button>
                </div>
              ))}
              {connectionsData.blocked.length === 0 ? <p className="text-xs text-ink-muted">No blocked accounts.</p> : null}
            </section>
          </aside>
        </div>
      ) : null}

      {/* MESSAGES */}
      {tab === 'messages' && user ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[540px]">
          <aside className="lg:col-span-4 rounded-lg border border-line bg-surface flex flex-col">
            <form onSubmit={handleStartConversation} className="p-3 border-b border-line space-y-2">
              <p className="text-xs font-semibold text-ink">Start direct or group message</p>
              <input
                type="text"
                value={newDmUsername}
                onChange={(e) => setNewDmUsername(e.target.value)}
                placeholder="Usernames (comma-separated)"
                className="w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newDmTitle}
                  onChange={(e) => setNewDmTitle(e.target.value)}
                  placeholder="Optional group title"
                  className="flex-1 rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink"
                />
                <Button type="submit" size="sm">Start</Button>
              </div>
            </form>
            <div className="divide-y divide-line overflow-y-auto flex-1">
              {conversations.length === 0 ? (
                <p className="p-4 text-xs text-ink-muted">No conversations yet. Message a connection above.</p>
              ) : (
                conversations.map((conv) => {
                  const others = conv.participants.filter((p) => p.id !== user.id);
                  const label = conv.title || others.map((o) => o.displayName).join(', ') || 'Conversation';
                  return (
                    <button
                      key={conv.id}
                      type="button"
                      onClick={() => setActiveConvId(conv.id)}
                      className={`w-full text-left p-3 hover:bg-canvas-subtle cursor-pointer ${activeConvId === conv.id ? 'bg-canvas-subtle' : ''}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-medium text-ink truncate">{label}</p>
                        {conv.unreadCount > 0 ? <span className="font-mono text-[11px] text-accent">{conv.unreadCount} new</span> : null}
                      </div>
                      <p className="text-xs text-ink-muted truncate mt-0.5">{conv.lastMessage?.body || 'No messages yet'}</p>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          <section className="lg:col-span-8 rounded-lg border border-line bg-surface flex flex-col">
            {activeConv ? (
              <>
                <div className="p-3.5 border-b border-line flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-ink">
                      {activeConv.title || activeConv.participants.filter((p) => p.id !== user.id).map((o) => o.displayName).join(', ')}
                    </h2>
                    <p className="text-[11px] font-mono text-ink-muted">
                      {activeConv.kind} · {activeConv.participants.length} participants
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={dmSearch}
                      onChange={(e) => setDmSearch(e.target.value)}
                      placeholder="Search messages…"
                      aria-label="Search conversation messages"
                      className="h-8 rounded-md border border-line bg-canvas px-2.5 text-xs text-ink"
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label="Mute conversation"
                      onClick={async () => {
                        await apiRequest(`/api/network/conversations/${activeConv.id}/preferences`, { method: 'PATCH', body: JSON.stringify({ muted: !activeConv.muted }) });
                        loadConversations();
                      }}
                    >
                      <VolumeX className={`w-3.5 h-3.5 ${activeConv.muted ? 'text-accent' : ''}`} />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label="Archive conversation"
                      onClick={async () => {
                        await apiRequest(`/api/network/conversations/${activeConv.id}/preferences`, { method: 'PATCH', body: JSON.stringify({ archived: !activeConv.archived }) });
                        loadConversations();
                      }}
                    >
                      <Archive className={`w-3.5 h-3.5 ${activeConv.archived ? 'text-accent' : ''}`} />
                    </Button>
                  </div>
                </div>
                <div className="flex-1 p-4 space-y-3 overflow-y-auto max-h-[420px]">
                  {dmMessages.map((m) => (
                    <div key={m.id} className="rounded-md border border-line bg-canvas p-3 space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-ink">
                          {m.sender?.displayName ?? 'Member'}
                          {m.isPinned ? <Pin className="inline w-3 h-3 ml-1.5 text-accent" aria-label="Pinned" /> : null}
                        </span>
                        <span className="font-mono text-ink-muted">{formatRelativeDate(m.createdAt)}</span>
                      </div>
                      <p className="text-sm text-ink-secondary whitespace-pre-wrap">{m.isDeleted ? '[Message deleted]' : m.body}</p>
                      {!m.isDeleted ? (
                        <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
                          {['👍', '🚀', '💡'].map((em) => (
                            <button
                              key={em}
                              type="button"
                              onClick={async () => {
                                await apiRequest(`/api/network/messages/${m.id}/react`, { method: 'POST', body: JSON.stringify({ emoji: em }) });
                                loadDmMsgs(activeConv.id);
                              }}
                              className="rounded border border-line px-1.5 py-0.5 hover:bg-surface-hover cursor-pointer"
                            >
                              {em} {m.reactions[em]?.length || ''}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/api/network/messages/${m.id}/pin`, { method: 'POST' });
                              loadDmMsgs(activeConv.id);
                            }}
                            className="text-ink-muted hover:text-ink cursor-pointer"
                          >
                            {m.isPinned ? 'Unpin' : 'Pin'}
                          </button>
                          {m.senderId === user.id ? (
                            <button
                              type="button"
                              onClick={async () => {
                                await apiRequest(`/api/network/messages/${m.id}`, { method: 'DELETE' });
                                loadDmMsgs(activeConv.id);
                              }}
                              className="text-ink-muted hover:text-danger cursor-pointer"
                            >
                              Delete
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ))}
                  {dmMessages.length === 0 ? <p className="text-xs text-ink-muted text-center py-8">No messages in this conversation yet.</p> : null}
                </div>
                <form onSubmit={handleSendDm} className="p-3 border-t border-line flex gap-2">
                  <input
                    type="text"
                    value={dmDraft}
                    onChange={(e) => setDmDraft(e.target.value)}
                    placeholder="Write a message (Markdown, code snippets, @mentions supported)…"
                    className="flex-1 rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink"
                  />
                  <Button type="submit" size="sm">
                    <Send className="w-3.5 h-3.5 mr-1" aria-hidden="true" />
                    Send
                  </Button>
                </form>
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center p-10 text-sm text-ink-muted">
                Select or start a conversation. Attachments remain disabled until object storage (R2) is configured.
              </div>
            )}
          </section>
        </div>
      ) : null}

      {/* SPACES (Discord-like communities) */}
      {tab === 'spaces' ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-ink-secondary">Topic, research, project, and hobby communities with channels and threads.</p>
            {user ? (
              <Button size="sm" variant="secondary" onClick={() => setShowCreateSpace((v) => !v)}>
                <Plus className="w-3.5 h-3.5 mr-1" aria-hidden="true" />
                Create Space
              </Button>
            ) : null}
          </div>

          {showCreateSpace ? (
            <form onSubmit={handleCreateSpace} className="rounded-lg border border-line bg-surface p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
              <input required value={newSpaceName} onChange={(e) => setNewSpaceName(e.target.value)} placeholder="Space name" className="rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink" />
              <select value={newSpaceType} onChange={(e) => setNewSpaceType(e.target.value)} className="rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink">
                {SPACE_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
              <input value={newSpaceDesc} onChange={(e) => setNewSpaceDesc(e.target.value)} placeholder="Description" className="md:col-span-2 rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink" />
              <input value={newSpaceTags} onChange={(e) => setNewSpaceTags(e.target.value)} placeholder="Topic tags (comma-separated)" className="rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink" />
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={() => setShowCreateSpace(false)}>Cancel</Button>
                <Button type="submit" size="sm">Create</Button>
              </div>
            </form>
          ) : null}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[560px]">
            {/* Space & channel rail */}
            <aside className="lg:col-span-3 rounded-lg border border-line bg-surface p-3 space-y-4">
              <div>
                <p className="text-[11px] font-mono uppercase tracking-wider text-ink-muted px-1 mb-1.5">Spaces</p>
                <div className="space-y-1">
                  {spaces.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setActiveSpaceSlug(s.slug)}
                      className={`w-full text-left px-2.5 py-2 rounded-md text-sm cursor-pointer ${activeSpaceSlug === s.slug ? 'bg-canvas-subtle font-semibold text-ink' : 'text-ink-secondary hover:bg-canvas-subtle'}`}
                    >
                      {s.name}
                    </button>
                  ))}
                </div>
              </div>

              {activeSpaceDetail ? (
                <div className="pt-3 border-t border-line space-y-1">
                  <p className="text-[11px] font-mono uppercase tracking-wider text-ink-muted px-1 mb-1.5">Channels</p>
                  {activeSpaceDetail.channels.map((ch) => (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => setActiveChannelId(ch.id)}
                      className={`w-full flex items-center gap-1.5 text-left px-2.5 py-1.5 rounded-md text-xs font-mono cursor-pointer ${activeChannelId === ch.id ? 'bg-canvas-subtle text-ink font-semibold' : 'text-ink-secondary hover:bg-canvas-subtle'}`}
                    >
                      {ch.category === 'voice' ? <MicOff className="w-3 h-3 shrink-0" /> : <Hash className="w-3 h-3 shrink-0" />}
                      <span className="truncate">{ch.name}</span>
                    </button>
                  ))}
                  {activeSpaceDetail.myRole && ['owner', 'admin'].includes(activeSpaceDetail.myRole) ? (
                    <form onSubmit={handleCreateChannel} className="pt-2 space-y-1.5">
                      <input value={newChannelName} onChange={(e) => setNewChannelName(e.target.value)} placeholder="New channel name" className="w-full rounded border border-line bg-canvas px-2 py-1 text-xs text-ink" />
                      <div className="flex gap-1">
                        <select value={newChannelCategory} onChange={(e) => setNewChannelCategory(e.target.value)} className="flex-1 rounded border border-line bg-canvas px-1.5 py-1 text-[11px] text-ink">
                          {CHANNEL_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                        </select>
                        <Button type="submit" size="sm">Add</Button>
                      </div>
                    </form>
                  ) : null}
                </div>
              ) : null}
            </aside>

            {/* Channel feed */}
            <section className="lg:col-span-6 rounded-lg border border-line bg-surface flex flex-col">
              {activeSpaceDetail && activeChannel ? (
                <>
                  <div className="p-3.5 border-b border-line flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="text-sm font-semibold text-ink font-mono">#{activeChannel.name}</h2>
                      <p className="text-xs text-ink-secondary">{activeChannel.description}</p>
                      {inviteCode ? (
                        <p className="mt-1 text-[11px] font-mono text-ink-secondary">
                          Invite code: <span className="text-ink select-all">{inviteCode}</span>
                        </p>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {user && !activeSpaceDetail.myRole ? (
                        <Button size="sm" onClick={() => handleJoinSpace(activeSpaceDetail.space.slug)}>Join Space</Button>
                      ) : null}
                      {user && activeSpaceDetail.myRole && ['owner', 'admin', 'moderator'].includes(activeSpaceDetail.myRole) ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={async () => {
                            try {
                              const res = await apiRequest<{ invite?: { code: string }; code?: string }>(
                                `/api/network/spaces/${encodeURIComponent(activeSpaceDetail.space.slug)}/invites`,
                                { method: 'POST', body: JSON.stringify({}) },
                              );
                              const code = res.invite?.code ?? res.code ?? null;
                              setInviteCode(code);
                              setNotice(code ? 'Invite code generated.' : 'Invite created.');
                            } catch (err) {
                              setError(err instanceof Error ? err.message : 'Unable to generate invite.');
                            }
                          }}
                        >
                          Invite
                        </Button>
                      ) : null}
                      {user && activeSpaceDetail.myRole && activeSpaceDetail.myRole !== 'owner' ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            try {
                              await apiRequest(
                                `/api/network/spaces/${encodeURIComponent(activeSpaceDetail.space.slug)}/leave`,
                                { method: 'POST' },
                              );
                              setInviteCode(null);
                              setNotice(`Left ${activeSpaceDetail.space.name}.`);
                              loadSpaceDetail(activeSpaceDetail.space.slug);
                            } catch (err) {
                              setError(err instanceof Error ? err.message : 'Unable to leave space.');
                            }
                          }}
                        >
                          Leave
                        </Button>
                      ) : null}
                      {user ? (
                        <button
                          type="button"
                          onClick={() => setReportTarget({ targetType: 'space', targetId: activeSpaceDetail.space.id, label: activeSpaceDetail.space.name })}
                          className="text-[11px] text-ink-muted hover:text-danger cursor-pointer px-1"
                        >
                          Report
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {activeChannel.category === 'voice' ? (
                    <div className="p-6 m-4 rounded-lg border border-line bg-canvas-subtle space-y-2">
                      <p className="text-sm font-semibold text-ink flex items-center gap-2">
                        <MicOff className="w-4 h-4 text-ink-muted" />
                        Voice room unavailable (WebRTC transport not configured)
                      </p>
                      <p className="text-xs text-ink-secondary leading-relaxed">
                        {voiceStatus?.message || 'Configure Cloudflare Calls or LiveKit plus Durable Objects before enabling live voice sessions.'}
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="flex-1 p-4 space-y-3 overflow-y-auto max-h-[420px]">
                        {channelMsgs.map((m) => (
                          <div key={m.id} className="rounded-md border border-line bg-canvas p-3 space-y-1.5">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-semibold text-ink">
                                {m.sender?.displayName ?? 'Member'}
                                {m.isPinned ? <Pin className="inline w-3 h-3 ml-1.5 text-accent" /> : null}
                              </span>
                              <span className="font-mono text-ink-muted">{formatRelativeDate(m.createdAt)}</span>
                            </div>
                            <p className="text-sm text-ink-secondary whitespace-pre-wrap">{m.body}</p>
                            <div className="flex items-center gap-3 text-[11px]">
                              <button
                                type="button"
                                onClick={async () => {
                                  if (!user) return;
                                  await apiRequest(`/api/network/channel-messages/${m.id}/react`, { method: 'POST', body: JSON.stringify({ emoji: '👍' }) });
                                  loadChannelMsgs(activeChannel.id);
                                }}
                                className="rounded border border-line px-1.5 py-0.5 hover:bg-surface-hover cursor-pointer"
                              >
                                👍 {m.reactions['👍']?.length || ''}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setThreadRoot(m);
                                  loadThread(activeChannel.id, m.id);
                                }}
                                className="text-accent hover:underline cursor-pointer"
                              >
                                Thread ({m.threadReplyCount})
                              </button>
                              {user && activeSpaceDetail.myRole && ['owner', 'admin', 'moderator'].includes(activeSpaceDetail.myRole) ? (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      await apiRequest(`/api/network/channel-messages/${encodeURIComponent(m.id)}/pin`, { method: 'POST' });
                                      loadChannelMsgs(activeChannel.id);
                                    } catch (err) {
                                      setError(err instanceof Error ? err.message : 'Unable to toggle pin.');
                                    }
                                  }}
                                  className="text-ink-muted hover:text-ink cursor-pointer"
                                >
                                  {m.isPinned ? 'Unpin' : 'Pin'}
                                </button>
                              ) : null}
                              {user ? (
                                <button
                                  type="button"
                                  onClick={() => setReportTarget({ targetType: 'channel_message', targetId: m.id, label: `message in #${activeChannel.name}` })}
                                  className="text-ink-muted hover:text-danger cursor-pointer"
                                >
                                  Report
                                </button>
                              ) : null}
                            </div>
                          </div>
                        ))}
                      </div>
                      <form onSubmit={handleSendChannelMsg} className="p-3 border-t border-line flex gap-2">
                        <input
                          type="text"
                          value={channelDraft}
                          onChange={(e) => setChannelDraft(e.target.value)}
                          disabled={!user || !activeSpaceDetail.myRole}
                          placeholder={
                            !user
                              ? 'Sign in to post in this channel'
                              : !activeSpaceDetail.myRole
                              ? 'Join this Space to participate'
                              : `Message #${activeChannel.name}…`
                          }
                          className="flex-1 rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink disabled:opacity-60"
                        />
                        <Button type="submit" size="sm" disabled={!user || !activeSpaceDetail.myRole}>Post</Button>
                      </form>
                    </>
                  )}
                </>
              ) : (
                <p className="p-8 text-sm text-ink-muted">Choose a Space and channel to view discussions.</p>
              )}
            </section>

            {/* Thread / Members & rules rail */}
            <aside className="lg:col-span-3 rounded-lg border border-line bg-surface p-3.5 space-y-4">
              {threadRoot ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-ink">Thread</p>
                    <button type="button" onClick={() => setThreadRoot(null)} className="text-xs text-ink-muted hover:text-ink cursor-pointer">Close</button>
                  </div>
                  <div className="rounded border border-line bg-canvas-subtle p-2.5 text-xs text-ink-secondary">{threadRoot.body}</div>
                  <div className="space-y-2 max-h-60 overflow-y-auto">
                    {threadReplies.map((r) => (
                      <div key={r.id} className="rounded border border-line bg-canvas p-2 text-xs">
                        <p className="font-semibold text-ink">{r.sender?.displayName}</p>
                        <p className="text-ink-secondary mt-0.5">{r.body}</p>
                      </div>
                    ))}
                  </div>
                  {user && activeSpaceDetail?.myRole ? (
                    <form onSubmit={handleSendThreadReply} className="flex gap-1.5">
                      <input value={threadDraft} onChange={(e) => setThreadDraft(e.target.value)} placeholder="Reply in thread…" className="flex-1 rounded border border-line bg-canvas px-2 py-1.5 text-xs text-ink" />
                      <Button type="submit" size="sm">Reply</Button>
                    </form>
                  ) : null}
                </div>
              ) : activeSpaceDetail ? (
                <>
                  <div>
                    <p className="text-xs font-semibold text-ink">Rules</p>
                    <p className="mt-1 text-xs text-ink-secondary leading-relaxed">{activeSpaceDetail.space.rulesText}</p>
                  </div>
                  <div className="pt-3 border-t border-line space-y-1.5">
                    <p className="text-xs font-semibold text-ink">Members ({activeSpaceDetail.members.length})</p>
                    {activeSpaceDetail.members.map((m) => (
                      <div key={m.user.id} className="flex items-center justify-between text-xs">
                        <Link to={`/u/${m.user.username}`} className="text-ink hover:text-accent truncate">{m.user.displayName}</Link>
                        <span className="font-mono text-[10px] text-ink-muted">{m.role}</span>
                      </div>
                    ))}
                  </div>
                </>
              ) : null}
            </aside>
          </div>
        </div>
      ) : null}

      {/* EVENTS */}
      {tab === 'events' ? (
        <div className="space-y-6">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-ink-secondary">Interest-based meetups, study groups, hackathons, and project-building circles.</p>
            {user ? (
              <Button size="sm" variant="secondary" onClick={() => setShowCreateEvent((v) => !v)}>
                <Plus className="w-3.5 h-3.5 mr-1" aria-hidden="true" />
                Host event
              </Button>
            ) : null}
          </div>

          {showCreateEvent ? (
            <form onSubmit={handleCreateEvent} className="rounded-lg border border-line bg-surface p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
              <input required value={evTitle} onChange={(e) => setEvTitle(e.target.value)} placeholder="Event title" className="rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink" />
              <select value={evType} onChange={(e) => setEvType(e.target.value)} className="rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink">
                {EVENT_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
              <input required type="datetime-local" value={evStarts} onChange={(e) => setEvStarts(e.target.value)} className="rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink" />
              <input value={evTags} onChange={(e) => setEvTags(e.target.value)} placeholder="Interests/tags (comma-separated)" className="rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink" />
              <textarea value={evDesc} onChange={(e) => setEvDesc(e.target.value)} rows={2} placeholder="What will people build or discuss?" className="md:col-span-2 rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink" />
              <div className="md:col-span-2 flex justify-end gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={() => setShowCreateEvent(false)}>Cancel</Button>
                <Button type="submit" size="sm">Create event</Button>
              </div>
            </form>
          ) : null}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {events.map((ev) => (
              <article key={ev.id} className="rounded-lg border border-line bg-surface p-5 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-ink">{ev.title}</h2>
                    <p className="text-xs font-mono text-ink-muted mt-0.5">
                      {new Date(ev.startsAt).toLocaleString()} · {ev.timezone} · {ev.attendeeCount} registered
                    </p>
                  </div>
                </div>
                <p className="text-sm text-ink-secondary">{ev.description}</p>
                {ev.tags.length > 0 ? (
                  <p className="text-[11px] font-mono text-ink-muted">{ev.tags.join(' · ')}</p>
                ) : null}
                {user ? (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-line">
                    {ev.status !== 'cancelled' ? (
                      <>
                        <Button size="sm" variant={ev.myRegistration?.status === 'going' ? 'primary' : 'secondary'} onClick={() => handleRsvp(ev.id, 'going')}>
                          {ev.myRegistration?.status === 'going' ? 'Going' : 'Register'}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => handleRsvp(ev.id, 'interested')}>
                          Interested
                        </Button>
                      </>
                    ) : (
                      <span className="text-xs font-mono text-danger">Cancelled</span>
                    )}
                    {ev.host?.id === user.id || user.platformRole === 'admin' ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          const nextStatus = ev.status === 'cancelled' ? 'scheduled' : 'cancelled';
                          try {
                            await apiRequest(`/api/network/events/${encodeURIComponent(ev.id)}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ status: nextStatus }),
                            });
                            setNotice(nextStatus === 'cancelled' ? 'Event cancelled.' : 'Event reopened.');
                            loadEvents();
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Unable to update event status.');
                          }
                        }}
                      >
                        {ev.status === 'cancelled' ? 'Reopen' : 'Cancel event'}
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        </div>
      ) : null}

      {/* PREFERENCES */}
      {tab === 'preferences' && user && profile ? (
        <form onSubmit={handleSavePreferences} className="space-y-6">
          <section className="rounded-lg border border-line bg-surface p-5 space-y-3">
            <h2 className="text-base font-semibold text-ink">Describe what you enjoy (natural language → editable tags)</h2>
            <p className="text-xs text-ink-secondary">
              Write casually about what you are exploring. Draftwork extracts structured, editable preferences transparently — no hidden profiling.
            </p>
            <textarea
              rows={3}
              value={nlPrompt}
              onChange={(e) => setNlPrompt(e.target.value)}
              placeholder="Example: I'm currently experimenting with ESP32, embedded AI, custom robotics and Linux kernel development. Looking for open-source collaborators and friends to build unusual hardware projects."
              className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink"
            />
            <Button type="button" variant="secondary" size="sm" onClick={handleParseNaturalLanguage}>
              Extract editable preferences
            </Button>
          </section>

          <section className="rounded-lg border border-line bg-surface p-5 space-y-4">
            <h2 className="text-base font-semibold text-ink">Technical interests</h2>
            <div className="flex flex-wrap gap-1.5">
              {TECHNICAL_INTEREST_OPTIONS.map((opt) => {
                const active = profile.technicalInterests.includes(opt);
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setProfile({ ...profile, technicalInterests: toggleArrayItem(profile.technicalInterests, opt) })}
                    className={`rounded border px-2.5 py-1 text-xs cursor-pointer ${active ? 'border-accent bg-accent/10 text-ink font-medium' : 'border-line text-ink-secondary hover:bg-canvas-subtle'}`}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>

            <h3 className="text-sm font-semibold text-ink pt-2">Personal &amp; creative interests</h3>
            <div className="flex flex-wrap gap-1.5">
              {PERSONAL_INTEREST_OPTIONS.map((opt) => {
                const active = profile.personalInterests.includes(opt);
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setProfile({ ...profile, personalInterests: toggleArrayItem(profile.personalInterests, opt) })}
                    className={`rounded border px-2.5 py-1 text-xs cursor-pointer ${active ? 'border-accent bg-accent/10 text-ink font-medium' : 'border-line text-ink-secondary hover:bg-canvas-subtle'}`}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>
          </section>

          <section className="rounded-lg border border-line bg-surface p-5 space-y-4">
            <h2 className="text-base font-semibold text-ink">Goals &amp; networking modes</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
              {NETWORKING_GOALS.map((g) => (
                <label key={g.id} className="flex items-center gap-2 text-xs text-ink-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={profile.networkingGoals.includes(g.id)}
                    onChange={() => setProfile({ ...profile, networkingGoals: toggleArrayItem(profile.networkingGoals, g.id) })}
                  />
                  {g.label}
                </label>
              ))}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-3 border-t border-line">
              {NETWORKING_MODES.map((m) => (
                <label key={m.id} className="flex items-start gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={profile.networkingModes.includes(m.id)}
                    onChange={() => setProfile({ ...profile, networkingModes: toggleArrayItem(profile.networkingModes, m.id) })}
                  />
                  <span>
                    <strong className="text-ink">{m.label}</strong>
                    <span className="block text-ink-muted">{m.description}</span>
                  </span>
                </label>
              ))}
            </div>
          </section>

          <section className="rounded-lg border border-line bg-surface p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-ink-muted" aria-hidden="true" />
              <h2 className="text-base font-semibold text-ink">Privacy, presence &amp; safety controls</h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-ink-muted">Who can message you</span>
                <select
                  value={profile.allowMessagesFrom}
                  onChange={(e) => setProfile({ ...profile, allowMessagesFrom: e.target.value as NetworkProfileData['allowMessagesFrom'] })}
                  className="w-full rounded-md border border-line bg-canvas px-2.5 py-2 text-ink"
                >
                  <option value="connections">Accepted connections only</option>
                  <option value="everyone">Everyone (adults only)</option>
                  <option value="none">No direct messages</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-ink-muted">Presence status</span>
                <select
                  value={profile.presenceStatus}
                  onChange={(e) => setProfile({ ...profile, presenceStatus: e.target.value as NetworkProfileData['presenceStatus'] })}
                  className="w-full rounded-md border border-line bg-canvas px-2.5 py-2 text-ink"
                >
                  <option value="online">Online</option>
                  <option value="idle">Idle</option>
                  <option value="dnd">Do not disturb</option>
                  <option value="invisible">Invisible</option>
                  <option value="offline">Offline</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-ink-muted">Age safety setting</span>
                <select
                  value={profile.ageTier}
                  onChange={(e) => setProfile({ ...profile, ageTier: e.target.value as NetworkProfileData['ageTier'] })}
                  className="w-full rounded-md border border-line bg-canvas px-2.5 py-2 text-ink"
                >
                  <option value="unset">Not specified (safer defaults)</option>
                  <option value="minor">Under 18 (stricter DM protections)</option>
                  <option value="adult">18 or older</option>
                </select>
              </label>
            </div>
            <div className="flex flex-wrap gap-5 pt-2 text-xs text-ink-secondary">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={profile.discoverable} onChange={(e) => setProfile({ ...profile, discoverable: e.target.checked })} />
                Appear in People Discovery
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={profile.personalizationEnabled} onChange={(e) => setProfile({ ...profile, personalizationEnabled: e.target.checked })} />
                Enable explainable personalized matching
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={profile.allowConnectionRequests} onChange={(e) => setProfile({ ...profile, allowConnectionRequests: e.target.checked })} />
                Accept connection requests
              </label>
            </div>
            <div className="pt-2">
              <Button type="submit" disabled={savingPrefs}>
                {savingPrefs ? 'Saving…' : 'Save networking preferences'}
              </Button>
            </div>
          </section>
        </form>
      ) : null}

      {/* Connect intro modal */}
      {introModalUser ? (
        <div role="dialog" aria-modal="true" aria-label={`Connect with ${introModalUser.user.displayName}`} className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setIntroModalUser(null)}>
          <form onSubmit={handleSendConnectionRequest} onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-lg border border-line-strong bg-surface p-5 space-y-4">
            <div>
              <h3 className="text-base font-semibold text-ink">Connect with {introModalUser.user.displayName}</h3>
              <p className="text-xs text-ink-muted">Optional conversation starter — edit freely before sending.</p>
            </div>
            {introModalUser.match?.icebreakers.length ? (
              <div className="space-y-1.5">
                <p className="text-[11px] font-mono text-ink-muted">Template suggestions (shared interests):</p>
                {introModalUser.match.icebreakers.map((ib) => (
                  <button
                    key={ib.label}
                    type="button"
                    onClick={() => setIntroText(ib.text)}
                    className="block w-full text-left rounded border border-line bg-canvas-subtle px-2.5 py-1.5 text-xs text-ink-secondary hover:border-line-strong cursor-pointer"
                  >
                    <strong className="text-ink">{ib.label}:</strong> {ib.text}
                  </button>
                ))}
              </div>
            ) : null}
            <textarea
              rows={3}
              value={introText}
              onChange={(e) => setIntroText(e.target.value)}
              placeholder="Write a short introduction…"
              className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink"
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setIntroModalUser(null)}>Cancel</Button>
              <Button type="submit" size="sm">Send request</Button>
            </div>
          </form>
        </div>
      ) : null}
      {/* Safety report modal */}
      {reportTarget ? (
        <div role="dialog" aria-modal="true" aria-label={`Report ${reportTarget.label}`} className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setReportTarget(null)}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setReportBusy(true);
              setError(null);
              try {
                await apiRequest('/api/network/reports', {
                  method: 'POST',
                  body: JSON.stringify({
                    targetType: reportTarget.targetType,
                    targetId: reportTarget.targetId,
                    reason: reportReason,
                    details: reportDetails.trim(),
                  }),
                });
                setNotice('Safety report submitted for moderator review.');
                setReportTarget(null);
                setReportDetails('');
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Unable to submit report.');
              } finally {
                setReportBusy(false);
              }
            }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-lg border border-line-strong bg-surface p-5 space-y-4"
          >
            <div>
              <h3 className="text-base font-semibold text-ink">Report {reportTarget.label}</h3>
              <p className="text-xs text-ink-muted">Submitted reports go directly to Draftwork moderators.</p>
            </div>
            <label className="block space-y-1 text-xs">
              <span className="text-ink-muted">Reason</span>
              <select
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                className="w-full rounded-md border border-line bg-canvas px-2.5 py-2 text-ink"
              >
                <option value="Harassment or unsafe behavior">Harassment or unsafe behavior</option>
                <option value="Spam or impersonation">Spam or impersonation</option>
                <option value="Inappropriate content">Inappropriate content</option>
                <option value="Minor safety concern">Minor safety concern</option>
                <option value="Other policy violation">Other policy violation</option>
              </select>
            </label>
            <textarea
              rows={3}
              value={reportDetails}
              onChange={(e) => setReportDetails(e.target.value)}
              placeholder="Optional context for moderators…"
              className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink"
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setReportTarget(null)}>Cancel</Button>
              <Button type="submit" variant="danger" size="sm" disabled={reportBusy}>
                {reportBusy ? 'Submitting…' : 'Submit report'}
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
