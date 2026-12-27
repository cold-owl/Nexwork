import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useAuth } from './AuthContext';
import { usePersonalization } from './PersonalizationContext';
import { getAuthToken } from '../services/api';
import type { MasterplanDistrictId } from '../lib/nocturneMasterplan';
import {
  NOCTURNE_WS_PATH,
  type ClientRealtimeMessage,
  type RemoteParticipant,
  type RoomChatMessage,
  type RoomInviteEvent,
  type ServerRealtimeMessage,
  type WorkspaceRealtimeEvent,
} from '../lib/nocturneRealtime';

export type RealtimeConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

interface RealtimeContextValue {
  status: RealtimeConnectionStatus;
  selfUserId: string | null;
  participants: RemoteParticipant[];
  onlineCount: number;
  currentRoomScope: string;
  roomMessages: RoomChatMessage[];
  roomError: string | null;
  pendingInvite: RoomInviteEvent | null;
  lastWorkspaceEvent: WorkspaceRealtimeEvent | null;
  joinRoom: (roomScope: string, districtId: MasterplanDistrictId, roomId: string) => void;
  sendChat: (text: string) => boolean;
  sendInvite: (targetUserId: string, roomScope: string, roomLabel: string, route: string) => void;
  dismissInvite: () => void;
  clearRoomError: () => void;
}

const RealtimeContext = createContext<RealtimeContextValue | null>(null);

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { prefs } = usePersonalization();
  const [status, setStatus] = useState<RealtimeConnectionStatus>('disconnected');
  const [selfUserId, setSelfUserId] = useState<string | null>(null);
  const [participantsMap, setParticipantsMap] = useState<Map<string, RemoteParticipant>>(
    () => new Map(),
  );
  const [currentRoomScope, setCurrentRoomScope] = useState<string>('public:central-nexus');
  const [roomMessages, setRoomMessages] = useState<RoomChatMessage[]>([]);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [pendingInvite, setPendingInvite] = useState<RoomInviteEvent | null>(null);
  const [lastWorkspaceEvent, setLastWorkspaceEvent] = useState<WorkspaceRealtimeEvent | null>(null);

  const socketRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const backoffMsRef = useRef(1000);
  const activeRoomRef = useRef<{ roomScope: string; districtId: MasterplanDistrictId; roomId: string }>({
    roomScope: 'public:central-nexus',
    districtId: 'central-nexus',
    roomId: 'cn-arrival-atrium',
  });
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const selfUserIdRef = useRef<string | null>(null);
  selfUserIdRef.current = selfUserId;

  const sendRaw = useCallback((msg: ClientRealtimeMessage): boolean => {
    const ws = socketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }, []);

  // Push remote participant updates out to the 3D scene via DOM event (never triggers 60Hz React rerenders)
  useEffect(() => {
    const remotes = Array.from(participantsMap.values()).filter((p) => p.userId !== selfUserId);
    window.dispatchEvent(new CustomEvent('nocturne:remote-participants', { detail: remotes }));
  }, [participantsMap, selfUserId]);

  // Listen for throttled local player movement events emitted by SpatialWorldCanvas
  useEffect(() => {
    const onLocalMove = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        x: number;
        y: number;
        z: number;
        yaw: number;
        districtId: MasterplanDistrictId;
        roomId: string;
      }>).detail;
      if (!detail) return;
      sendRaw({
        type: 'presence:move',
        x: detail.x,
        y: detail.y,
        z: detail.z,
        yaw: detail.yaw,
        districtId: detail.districtId,
        roomId: detail.roomId,
      });
    };
    window.addEventListener('nocturne:local-move', onLocalMove);
    return () => window.removeEventListener('nocturne:local-move', onLocalMove);
  }, [sendRaw]);

  // Broadcast presence status/privacy/avatar color changes immediately
  useEffect(() => {
    sendRaw({
      type: 'presence:status',
      availability: prefs.availability,
      visibility: prefs.presenceVisibility,
      statusMessage: prefs.statusMessage,
      avatarColorHex: prefs.avatarColorHex,
    });
  }, [prefs.availability, prefs.presenceVisibility, prefs.statusMessage, prefs.avatarColorHex, sendRaw]);

  // Establish single authenticated WebSocket connection per signed-in user session
  useEffect(() => {
    if (!user) {
      if (socketRef.current) {
        socketRef.current.close();
        socketRef.current = null;
      }
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      setStatus('disconnected');
      setSelfUserId(null);
      setParticipantsMap(new Map());
      setRoomMessages([]);
      setRoomError(null);
      setPendingInvite(null);
      return;
    }

    let disposed = false;

    const connect = () => {
      if (disposed) return;
      setStatus((prev) => (prev === 'disconnected' ? 'connecting' : 'reconnecting'));

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const token = getAuthToken();
      const qs = token ? `?token=${encodeURIComponent(token)}` : '';
      const ws = new WebSocket(`${proto}//${window.location.host}${NOCTURNE_WS_PATH}${qs}`);
      socketRef.current = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        backoffMsRef.current = 1000;
        setStatus('connected');
        setRoomError(null);

        // Immediately push current presence preferences & active room scope
        const p = prefsRef.current;
        ws.send(
          JSON.stringify({
            type: 'presence:status',
            availability: p.availability,
            visibility: p.presenceVisibility,
            statusMessage: p.statusMessage,
            avatarColorHex: p.avatarColorHex,
          } satisfies ClientRealtimeMessage),
        );
        ws.send(
          JSON.stringify({
            type: 'room:join',
            ...activeRoomRef.current,
          } satisfies ClientRealtimeMessage),
        );
      };

      ws.onmessage = (ev) => {
        let msg: ServerRealtimeMessage;
        try {
          msg = JSON.parse(String(ev.data)) as ServerRealtimeMessage;
        } catch {
          return;
        }
        if (msg.type === 'presence:snapshot') {
          setSelfUserId(msg.selfUserId);
          const next = new Map<string, RemoteParticipant>();
          for (const p of msg.participants) {
            next.set(p.userId, p);
          }
          setParticipantsMap(next);
          return;
        }
        if (msg.type === 'presence:update') {
          setParticipantsMap((prev) => {
            const next = new Map(prev);
            next.set(msg.participant.userId, msg.participant);
            return next;
          });
          return;
        }
        if (msg.type === 'presence:leave') {
          setParticipantsMap((prev) => {
            if (!prev.has(msg.userId)) return prev;
            const next = new Map(prev);
            next.delete(msg.userId);
            return next;
          });
          return;
        }
        if (msg.type === 'room:history') {
          if (msg.roomScope === activeRoomRef.current.roomScope) {
            setRoomMessages(msg.messages);
            setRoomError(null);
          }
          return;
        }
        if (msg.type === 'room:chat') {
          if (msg.message.roomScope === activeRoomRef.current.roomScope) {
            setRoomMessages((prev) => {
              if (prev.some((m) => m.id === msg.message.id)) return prev;
              return [...prev, msg.message].slice(-40);
            });
          }
          return;
        }
        if (msg.type === 'room:error') {
          setRoomError(msg.message);
          return;
        }
        if (msg.type === 'room:invite') {
          setPendingInvite(msg.invite);
          return;
        }
        if (msg.type === 'workspace:event') {
          setLastWorkspaceEvent(msg.event);
          window.dispatchEvent(new CustomEvent('nocturne:workspace-update', { detail: msg.event }));
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        socketRef.current = null;
        setStatus('reconnecting');
        const delay = backoffMsRef.current;
        backoffMsRef.current = Math.min(15_000, backoffMsRef.current * 1.8);
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        // Close triggers exponential reconnect
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (socketRef.current) {
        socketRef.current.close();
        socketRef.current = null;
      }
    };
  }, [user]);

  const joinRoom = useCallback(
    (roomScope: string, districtId: MasterplanDistrictId, roomId: string) => {
      activeRoomRef.current = { roomScope, districtId, roomId };
      setCurrentRoomScope(roomScope);
      setRoomError(null);
      setRoomMessages([]);
      sendRaw({ type: 'room:join', roomScope, districtId, roomId });
    },
    [sendRaw],
  );

  const sendChat = useCallback(
    (text: string): boolean => {
      const trimmed = text.trim();
      if (!trimmed) return false;
      return sendRaw({
        type: 'room:chat',
        roomScope: activeRoomRef.current.roomScope,
        text: trimmed,
      });
    },
    [sendRaw],
  );

  const sendInvite = useCallback(
    (targetUserId: string, roomScope: string, roomLabel: string, route: string) => {
      sendRaw({ type: 'room:invite', targetUserId, roomScope, roomLabel, route });
    },
    [sendRaw],
  );

  const dismissInvite = useCallback(() => setPendingInvite(null), []);
  const clearRoomError = useCallback(() => setRoomError(null), []);

  const participants = useMemo(
    () => Array.from(participantsMap.values()).sort((a, b) => a.displayName.localeCompare(b.displayName)),
    [participantsMap],
  );

  const onlineCount = useMemo(
    () => participants.filter((p) => p.visibility !== 'invisible').length,
    [participants],
  );

  const value = useMemo<RealtimeContextValue>(
    () => ({
      status,
      selfUserId,
      participants,
      onlineCount,
      currentRoomScope,
      roomMessages,
      roomError,
      pendingInvite,
      lastWorkspaceEvent,
      joinRoom,
      sendChat,
      sendInvite,
      dismissInvite,
      clearRoomError,
    }),
    [
      status,
      selfUserId,
      participants,
      onlineCount,
      currentRoomScope,
      roomMessages,
      roomError,
      pendingInvite,
      lastWorkspaceEvent,
      joinRoom,
      sendChat,
      sendInvite,
      dismissInvite,
      clearRoomError,
    ],
  );

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export function useRealtime(): RealtimeContextValue {
  const ctx = useContext(RealtimeContext);
  if (!ctx) {
    throw new Error('useRealtime must be used within RealtimeProvider');
  }
  return ctx;
}
