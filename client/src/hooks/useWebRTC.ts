import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import { getLocalMedia } from "../lib/media";
import type {
  ChatMessage,
  RemoteStreams,
  SignalData,
  SignalPayload,
} from "../types";

const MAX_CHAT_BYTES = 8 * 1024; // 8 KB ceiling for DataChannel chat payloads
const MAX_ICE_RESTARTS = 2;
// a connection that stays down this long is treated as gone
const GIVE_UP_MS = 30_000;

export type ConnectionStatus = "connecting" | "connected" | "reconnecting";
export type PeerMedia = { mic: boolean; cam: boolean };

function buildIceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = [
    { urls: "stun:stun.l.google.com:19302" },
  ];
  // several URLs (udp, tcp, tls) may be given, separated by commas
  const turnUrl = import.meta.env.VITE_TURN_URL;
  const turnUser = import.meta.env.VITE_TURN_USER;
  const turnCred = import.meta.env.VITE_TURN_CRED;
  if (turnUrl && turnUser && turnCred) {
    const urls = turnUrl.split(",").map((u: string) => u.trim());
    servers.push({
      urls: urls.length === 1 ? urls[0] : urls,
      username: turnUser,
      credential: turnCred,
    });
  }
  return servers;
}
const ICE_SERVERS = buildIceServers();

type PeerState = {
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  restarts: number;
  giveUp?: ReturnType<typeof setTimeout>;
  dataChannel?: RTCDataChannel;
};

type UseWebRTCArgs = {
  userId: string | null;
  onRoomUpdate?: () => void;
};

type UseWebRTCReturn = {
  roomId: string | null;
  peers: string[];
  localStream: MediaStream | null;
  remoteStreams: RemoteStreams;
  messages: ChatMessage[];
  micOn: boolean;
  camOn: boolean;
  screenSharing: boolean;
  connections: Record<string, ConnectionStatus>;
  peerMedia: Record<string, PeerMedia>;
  /** true once a member has removed us from the room */
  removed: boolean;
  announceRemoval: (userId: string) => void;
  joinRoom: (roomId: string, stream?: MediaStream) => Promise<void>;
  leaveRoom: () => Promise<void>;
  toggleMic: () => void;
  toggleCam: () => void;
  toggleScreenShare: () => Promise<void>;
  sendChat: (text: string) => Promise<void>;
};

export function useWebRTC({
  userId,
  onRoomUpdate,
}: UseWebRTCArgs): UseWebRTCReturn {
  // Held in a ref so the channel handler always calls the latest callback.
  const onRoomUpdateRef = useRef(onRoomUpdate);
  onRoomUpdateRef.current = onRoomUpdate;
  const channelRef = useRef<RealtimeChannel | null>(null);
  const peersRef = useRef<Map<string, PeerState>>(new Map());
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenTrackRef = useRef<MediaStreamTrack | null>(null);
  const camTrackRef = useRef<MediaStreamTrack | null>(null);
  const callIdRef = useRef<string | null>(null);
  const callJoinedAtRef = useRef<number>(0);
  // removed peers are ignored even if they linger on the channel
  const blockedRef = useRef<Set<string>>(new Set());
  // said goodbye; ignored until they join the channel again
  const goneRef = useRef<Set<string>>(new Set());

  const [roomId, setRoomId] = useState<string | null>(null);
  const [peers, setPeers] = useState<string[]>([]);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<RemoteStreams>({});
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [screenSharing, setScreenSharing] = useState(false);
  const [connections, setConnections] = useState<
    Record<string, ConnectionStatus>
  >({});
  const [peerMedia, setPeerMedia] = useState<Record<string, PeerMedia>>({});
  const [removed, setRemoved] = useState(false);

  // ---- helpers ----------------------------------------------------------

  const removePeer = useCallback((peerId: string) => {
    const state = peersRef.current.get(peerId);
    if (!state) return; // already cleaned up (presence vs onconnectionstatechange race)
    clearTimeout(state.giveUp);
    state.dataChannel?.close();
    state.pc.close();
    peersRef.current.delete(peerId);
    setPeers((curr) => curr.filter((id) => id !== peerId));
    setRemoteStreams((curr) => {
      if (!(peerId in curr)) return curr;
      const next = { ...curr };
      delete next[peerId];
      return next;
    });
    setConnections((curr) => {
      const next = { ...curr };
      delete next[peerId];
      return next;
    });
  }, []);

  const attachDataChannel = useCallback(
    (peerId: string, dc: RTCDataChannel) => {
      const state = peersRef.current.get(peerId);
      // Don't overwrite an already-attached channel: both sides may try in a
      // simultaneous-open race. First one wins.
      if (state && !state.dataChannel) state.dataChannel = dc;
      dc.onmessage = (e) => {
        if (typeof e.data !== "string" || e.data.length > MAX_CHAT_BYTES) return;
        try {
          const raw = JSON.parse(e.data) as {
            id?: unknown;
            text?: unknown;
            ts?: unknown;
          };
          const { id, text, ts } = raw;
          if (
            typeof id !== "string" ||
            typeof text !== "string" ||
            typeof ts !== "number"
          )
            return;
          const safeText = text.slice(0, 2000);
          setMessages((m) =>
            m.some((msg) => msg.id === id)
              ? m
              : [...m, { id, from: peerId, text: safeText, ts }]
          );
        } catch {
          // ignore malformed
        }
      };
    },
    []
  );

  const sendSignal = useCallback((to: string, data: SignalData) => {
    if (!channelRef.current || !userId) return;
    const payload: SignalPayload = { to, from: userId, data };
    channelRef.current.send({
      type: "broadcast",
      event: "signal",
      payload,
    });
  }, [userId]);

  const createPeer = useCallback(
    (peerId: string, initiator: boolean): PeerState => {
      const existing = peersRef.current.get(peerId);
      if (existing) return existing;
      if (!userId) throw new Error("createPeer: userId required");

      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      const polite = userId < peerId;

      const state: PeerState = {
        pc,
        polite,
        makingOffer: false,
        ignoreOffer: false,
        restarts: 0,
      };
      peersRef.current.set(peerId, state);
      setPeers((curr) => (curr.includes(peerId) ? curr : [...curr, peerId]));

      localStreamRef.current?.getTracks().forEach((track) => {
        const outgoing =
          track.kind === "video" ? screenTrackRef.current ?? track : track;
        pc.addTrack(outgoing, localStreamRef.current!);
      });

      pc.onnegotiationneeded = async () => {
        try {
          state.makingOffer = true;
          await pc.setLocalDescription();
          if (pc.localDescription) {
            sendSignal(peerId, { description: pc.localDescription });
          }
        } catch (err) {
          console.error("[onnegotiationneeded]", err);
        } finally {
          state.makingOffer = false;
        }
      };

      pc.onicecandidate = ({ candidate }) => {
        // Skip end-of-candidates marker (null). Trickle real candidates only.
        if (!candidate) return;
        sendSignal(peerId, { candidate: candidate.toJSON() });
      };

      pc.ontrack = ({ streams: [stream] }) => {
        setRemoteStreams((curr) => ({ ...curr, [peerId]: stream }));
      };

      const mark = (status: ConnectionStatus) => {
        setConnections((curr) => ({ ...curr, [peerId]: status }));
        if (status === "connected") {
          clearTimeout(state.giveUp);
          state.giveUp = undefined;
        } else {
          // not restarted on every change, or a flapping peer would never expire
          state.giveUp ??= setTimeout(() => removePeer(peerId), GIVE_UP_MS);
        }
      };
      mark("connecting");

      pc.onconnectionstatechange = () => {
        switch (pc.connectionState) {
          case "connected":
            state.restarts = 0;
            mark("connected");
            break;
          case "disconnected":
            mark("reconnecting");
            break;
          case "failed":
            // gather fresh candidates (network change, expired NAT mapping)
            if (state.restarts < MAX_ICE_RESTARTS) {
              state.restarts += 1;
              mark("reconnecting");
              pc.restartIce();
            } else {
              removePeer(peerId);
            }
            break;
          case "closed":
            removePeer(peerId);
            break;
        }
      };

      if (initiator) {
        const dc = pc.createDataChannel("chat");
        attachDataChannel(peerId, dc);
      } else {
        pc.ondatachannel = (e) => attachDataChannel(peerId, e.channel);
      }

      return state;
    },
    [attachDataChannel, removePeer, sendSignal, userId]
  );

  const handleDescription = useCallback(
    async (
      from: string,
      state: PeerState,
      description: RTCSessionDescriptionInit
    ) => {
      const { pc } = state;
      const offerCollision =
        description.type === "offer" &&
        (state.makingOffer || pc.signalingState !== "stable");
      state.ignoreOffer = !state.polite && offerCollision;
      if (state.ignoreOffer) return;
      await pc.setRemoteDescription(description);
      if (description.type === "offer") {
        await pc.setLocalDescription();
        if (pc.localDescription) {
          sendSignal(from, { description: pc.localDescription });
        }
      }
    },
    [sendSignal]
  );

  const handleCandidate = useCallback(
    async (state: PeerState, candidate: RTCIceCandidateInit | null) => {
      try {
        if (candidate) await state.pc.addIceCandidate(candidate);
      } catch (err) {
        if (!state.ignoreOffer) throw err;
      }
    },
    []
  );

  const handleSignal = useCallback(
    async (from: string, data: SignalData) => {
      // late signals must not bring back someone who has left
      if (blockedRef.current.has(from) || goneRef.current.has(from)) return;
      const state = createPeer(from, false);
      try {
        if ("description" in data && data.description) {
          await handleDescription(from, state, data.description);
        } else if ("candidate" in data) {
          await handleCandidate(state, data.candidate);
        }
      } catch (err) {
        console.error("[handleSignal]", err);
      }
    },
    [createPeer, handleDescription, handleCandidate]
  );

  // ---- media helpers ----------------------------------------------------

  const adoptStream = useCallback((stream: MediaStream) => {
    localStreamRef.current = stream;
    camTrackRef.current = stream.getVideoTracks()[0] ?? null;
    setLocalStream(stream);
    setMicOn(stream.getAudioTracks()[0]?.enabled ?? false);
    setCamOn(stream.getVideoTracks()[0]?.enabled ?? false);
  }, []);

  // `prepared` comes from the pre-join screen, already set up by the user.
  const ensureLocalStream = useCallback(
    async (prepared?: MediaStream): Promise<MediaStream> => {
      if (localStreamRef.current) return localStreamRef.current;
      const stream = prepared ?? (await getLocalMedia()).stream;
      adoptStream(stream);
      return stream;
    },
    [adoptStream]
  );

  const stopLocalMedia = useCallback(() => {
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    if (screenTrackRef.current) screenTrackRef.current.onended = null;
    screenTrackRef.current?.stop();
    localStreamRef.current = null;
    camTrackRef.current = null;
    screenTrackRef.current = null;
  }, []);

  // ---- chat persistence -------------------------------------------------

  const loadChatHistory = useCallback(async (room: string) => {
    const { data, error } = await supabase
      .from("messages")
      .select("id, sender_id, body, created_at")
      .eq("room_id", room)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      console.error("[loadChatHistory]", error);
      return;
    }
    setMessages(
      [...data].reverse().map((row) => ({
        id: row.id,
        from: row.sender_id,
        text: row.body,
        ts: new Date(row.created_at).getTime(),
        fromDB: true,
      }))
    );
  }, []);

  // ---- call history -----------------------------------------------------

  const startCallSession = useCallback(
    async (room: string) => {
      if (!userId) return;
      const { data, error } = await supabase
        .from("call_sessions")
        .insert({ room_id: room, initiator_id: userId })
        .select("id")
        .single();
      if (error) {
        console.error("[startCallSession]", error);
        return;
      }
      callIdRef.current = data.id;
      callJoinedAtRef.current = Date.now();
      await supabase
        .from("call_participants")
        .insert({ call_id: data.id, user_id: userId });
    },
    [userId]
  );

  const endCallSession = useCallback(async () => {
    if (!callIdRef.current || !userId) return;
    const callId = callIdRef.current;
    const durationSeconds = Math.round(
      (Date.now() - callJoinedAtRef.current) / 1000
    );
    await supabase
      .from("call_participants")
      .update({ left_at: new Date().toISOString(), duration_seconds: durationSeconds })
      .eq("call_id", callId)
      .eq("user_id", userId);
    await supabase
      .from("call_sessions")
      .update({ ended_at: new Date().toISOString() })
      .eq("id", callId)
      .is("ended_at", null);
    callIdRef.current = null;
  }, [userId]);

  // ---- room lifecycle ---------------------------------------------------

  const joinRoom = useCallback(
    async (room: string, prepared?: MediaStream) => {
      if (!userId) throw new Error("not authenticated");
      const stream = await ensureLocalStream(prepared);
      blockedRef.current = new Set();
      goneRef.current = new Set();
      setRemoved(false);
      await loadChatHistory(room);
      await startCallSession(room);

      const topic = `room:${room}`;
      // Defensive: kill any stale channel for this topic (StrictMode / re-join races).
      for (const existing of supabase.getChannels()) {
        if (existing.topic === `realtime:${topic}` || existing.topic === topic) {
          await supabase.removeChannel(existing);
        }
      }

      // Private channel: Realtime checks room membership through RLS on join,
      // so the socket needs the user's JWT before subscribing.
      await supabase.realtime.setAuth();
      const channel = supabase.channel(topic, {
        config: { private: true, presence: { key: userId } },
      });
      channelRef.current = channel;

      channel.on("presence", { event: "sync" }, () => {
        const state = channel.presenceState();
        const present = Object.keys(state).filter(
          (id) =>
            id !== userId &&
            !blockedRef.current.has(id) &&
            !goneRef.current.has(id)
        );
        const media: Record<string, PeerMedia> = {};
        present.forEach((id) => {
          const entry = state[id] as unknown;
          const meta = (Array.isArray(entry) ? entry.at(-1) : undefined) as
            | Partial<PeerMedia>
            | undefined;
          media[id] = { mic: meta?.mic ?? true, cam: meta?.cam ?? true };
        });
        setPeerMedia(media);
        present.forEach((peerId) => {
          if (!peersRef.current.has(peerId)) {
            createPeer(peerId, userId < peerId);
          }
        });
        peersRef.current.forEach((_, peerId) => {
          if (!present.includes(peerId)) removePeer(peerId);
        });
      });

      channel.on("presence", { event: "join" }, ({ key }) => {
        goneRef.current.delete(key);
      });

      // Don't wait for the server to notice: phones are often slow to drop.
      channel.on("broadcast", { event: "bye" }, ({ payload }) => {
        const from = (payload as { userId?: unknown }).userId;
        if (typeof from !== "string" || from === userId) return;
        goneRef.current.add(from);
        removePeer(from);
      });

      channel.on("broadcast", { event: "signal" }, ({ payload }) => {
        const sig = payload as SignalPayload;
        if (sig.to !== userId) return;
        handleSignal(sig.from, sig.data);
      });

      // Anyone on the channel can send this, so the database decides.
      channel.on("broadcast", { event: "removed" }, async ({ payload }) => {
        const target = (payload as { userId?: unknown }).userId;
        if (typeof target !== "string") return;
        const { data, error } = await supabase
          .from("room_members")
          .select("user_id")
          .eq("room_id", room)
          .eq("user_id", target);
        if (error || data.length > 0) return;
        if (target === userId) {
          setRemoved(true);
          return;
        }
        blockedRef.current.add(target);
        removePeer(target);
      });

      channel.on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `room_id=eq.${room}`,
        },
        (change) => {
          const row = change.new as {
            id: string;
            sender_id: string;
            body: string;
            created_at: string;
          };
          if (row.sender_id === userId) return;
          setMessages((curr) => {
            if (curr.some((m) => m.id === row.id)) return curr;
            return [
              ...curr,
              {
                id: row.id,
                from: row.sender_id,
                text: row.body,
                ts: new Date(row.created_at).getTime(),
                fromDB: true,
              },
            ];
          });
        }
      );

      channel.on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "rooms",
          filter: `id=eq.${room}`,
        },
        () => onRoomUpdateRef.current?.()
      );

      channel.subscribe((status) => {
        if (status === "SUBSCRIBED") {
          void channel.track({
            online_at: new Date().toISOString(),
            mic: stream.getAudioTracks()[0]?.enabled ?? false,
            cam: stream.getVideoTracks()[0]?.enabled ?? false,
          });
        }
      });

      setRoomId(room);
    },
    [
      createPeer,
      ensureLocalStream,
      handleSignal,
      loadChatHistory,
      removePeer,
      startCallSession,
      userId,
    ]
  );

  const sayGoodbye = useCallback(async () => {
    await channelRef.current?.send({
      type: "broadcast",
      event: "bye",
      payload: { userId },
    });
  }, [userId]);

  // closing the tab never reaches leaveRoom
  useEffect(() => {
    const onPageHide = () => void sayGoodbye();
    window.addEventListener("pagehide", onPageHide);
    return () => window.removeEventListener("pagehide", onPageHide);
  }, [sayGoodbye]);

  const leaveRoom = useCallback(async () => {
    await sayGoodbye();
    await endCallSession();
    if (channelRef.current) {
      await supabase.removeChannel(channelRef.current);
      channelRef.current = null;
    }
    peersRef.current.forEach((state) => {
      clearTimeout(state.giveUp);
      state.pc.close();
    });
    peersRef.current.clear();
    setPeers([]);
    setRemoteStreams({});
    setMessages([]);
    setRoomId(null);
    stopLocalMedia();
    setLocalStream(null);
    setMicOn(true);
    setCamOn(true);
    setScreenSharing(false);
    setConnections({});
    setPeerMedia({});
    setRemoved(false);
  }, [endCallSession, sayGoodbye, stopLocalMedia]);

  useEffect(() => {
    return () => {
      void endCallSession();
      if (channelRef.current) void supabase.removeChannel(channelRef.current);
      peersRef.current.forEach((s) => {
        clearTimeout(s.giveUp);
        s.pc.close();
      });
      stopLocalMedia();
    };
  }, [endCallSession, stopLocalMedia]);

  // ---- media controls ---------------------------------------------------

  const toggleMic = useCallback(() => {
    const track = localStreamRef.current?.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    setMicOn(track.enabled);
  }, []);

  const toggleCam = useCallback(() => {
    const track = localStreamRef.current?.getVideoTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    setCamOn(track.enabled);
  }, []);

  const replaceVideoTrackOnPeers = useCallback((newTrack: MediaStreamTrack) => {
    peersRef.current.forEach((state) => {
      const sender = state.pc
        .getSenders()
        .find((s) => s.track?.kind === "video");
      sender?.replaceTrack(newTrack);
    });
  }, []);

  const stopScreenShare = useCallback(() => {
    const camTrack = camTrackRef.current;
    if (camTrack) replaceVideoTrackOnPeers(camTrack);
    const screenTrack = screenTrackRef.current;
    screenTrackRef.current = null;
    if (screenTrack) {
      screenTrack.onended = null;
      screenTrack.stop();
    }
    setLocalStream(localStreamRef.current);
    setScreenSharing(false);
  }, [replaceVideoTrackOnPeers]);

  const toggleScreenShare = useCallback(async () => {
    if (screenSharing) {
      stopScreenShare();
      return;
    }
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const track = display.getVideoTracks()[0];
      if (!track) throw new Error("no video track from getDisplayMedia");
      screenTrackRef.current = track;
      replaceVideoTrackOnPeers(track);
      // Fired when the user ends sharing from the browser's own UI.
      track.onended = stopScreenShare;
      const audio = localStreamRef.current?.getAudioTracks() ?? [];
      setLocalStream(new MediaStream([track, ...audio]));
      setScreenSharing(true);
    } catch (err) {
      // User denied prompt or no source picked. Stay in cam mode.
      console.warn("[toggleScreenShare]", err);
      stopScreenShare();
    }
  }, [replaceVideoTrackOnPeers, screenSharing, stopScreenShare]);

  // Tell the others what to draw on our tile.
  useEffect(() => {
    if (!roomId) return;
    void channelRef.current?.track({
      online_at: new Date().toISOString(),
      mic: micOn,
      cam: camOn || screenSharing,
    });
  }, [roomId, micOn, camOn, screenSharing]);

  // Call after the database has removed them.
  const announceRemoval = useCallback(
    (target: string) => {
      blockedRef.current.add(target);
      removePeer(target);
      void channelRef.current?.send({
        type: "broadcast",
        event: "removed",
        payload: { userId: target },
      });
    },
    [removePeer]
  );

  // ---- chat send (DC fast path + DB durable) ----------------------------

  const sendChat = useCallback(
    async (text: string) => {
      const trimmed = text.trim().slice(0, 2000);
      if (!trimmed || !userId || !roomId) return;
      const ts = Date.now();
      // Shared by the DataChannel and DB copies so receivers can dedupe them.
      const id = crypto.randomUUID();

      // 1. optimistic local
      setMessages((m) => [...m, { id, from: userId, text: trimmed, ts }]);

      // 2. DataChannel push to online peers (cap payload size as defense)
      const dcPayload = JSON.stringify({ id, text: trimmed, ts });
      if (dcPayload.length <= MAX_CHAT_BYTES) {
        peersRef.current.forEach((state) => {
          if (state.dataChannel?.readyState === "open") {
            state.dataChannel.send(dcPayload);
          }
        });
      }

      // 3. DB persist (also triggers postgres_changes for offline peers)
      const { error } = await supabase
        .from("messages")
        .insert({ id, room_id: roomId, sender_id: userId, body: trimmed });
      if (error) console.error("[sendChat persist]", error);
    },
    [roomId, userId]
  );

  return {
    roomId,
    peers,
    localStream,
    remoteStreams,
    messages,
    micOn,
    camOn,
    screenSharing,
    connections,
    peerMedia,
    removed,
    announceRemoval,
    joinRoom,
    leaveRoom,
    toggleMic,
    toggleCam,
    toggleScreenShare,
    sendChat,
  };
}
