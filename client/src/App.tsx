import React, { useCallback, useEffect, useRef, useState } from "react";
import { useWebRTC } from "./hooks/useWebRTC";
import { useAuth } from "./hooks/useAuth";
import { useRooms } from "./hooks/useRooms";
import { useProfiles } from "./hooks/useProfiles";
import { useSpeaking } from "./hooks/useSpeaking";
import {
  checkAdmission,
  useAdmission,
  useGuestRequests,
} from "./hooks/useLobby";
import { PreJoin } from "./components/PreJoin";
import { VideoTile } from "./components/VideoTile";
import { AuthGate } from "./components/AuthGate";
import { CallHistory } from "./components/CallHistory";
import { supabase } from "./lib/supabase";
import { clearInviteFromUrl, inviteLink, inviteToken } from "./lib/invite";
import "./App.css";

const Shell: React.FC = () => {
  const { user, signOut } = useAuth();
  const userId = user?.id ?? null;
  const isGuest = Boolean(user?.is_anonymous);
  const {
    rooms,
    loading: roomsLoading,
    createRoom,
    joinRoomMembership,
    renameRoom,
    refresh,
  } = useRooms(userId);
  const {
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
  } = useWebRTC({ userId, onRoomUpdate: refresh });

  const names = useProfiles([
    ...(userId ? [userId] : []),
    ...peers,
    ...messages.map((m) => m.from),
  ]);
  // Short id until the profile loads.
  const nameOf = (id: string) => names[id] ?? id.slice(0, 6);
  const roomName = rooms.find((r) => r.id === roomId)?.name;

  const speaking = useSpeaking({
    ...remoteStreams,
    ...(userId && localStream && micOn ? { [userId]: localStream } : {}),
  });
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const [lastSpeakerId, setLastSpeakerId] = useState<string | null>(null);
  const [panel, setPanel] = useState<"chat" | "people">("chat");

  // Follow the other people's voices; stay put while the current one talks.
  useEffect(() => {
    const others = speaking.filter((id) => id !== userId);
    if (others.length === 0) return;
    setLastSpeakerId((curr) =>
      curr && others.includes(curr) ? curr : others[0]
    );
  }, [speaking, userId]);

  const tiles = [
    ...(userId ? [{ id: userId, name: "you", stream: localStream }] : []),
    ...Object.entries(remoteStreams).map(([id, stream]) => ({
      id,
      name: nameOf(id),
      stream,
    })),
  ];
  const present = (id: string | null) => tiles.some((t) => t.id === id);
  // Two people sit side by side. Otherwise a pin wins, then the latest
  // speaker, then whoever else is here.
  const split = tiles.length === 2 && !present(pinnedId);
  const featuredId = split
    ? null
    : present(pinnedId)
    ? pinnedId
    : present(lastSpeakerId)
      ? lastSpeakerId
      : (tiles[1] ?? tiles[0])?.id;
  const speaker = tiles.find((t) => speaking.includes(t.id));
  const status = speaker
    ? speaker.id === userId
      ? "You are speaking"
      : `${speaker.name} is speaking`
    : "";

  const [invite, setInvite] = useState(inviteToken);
  // room picked, devices not yet confirmed
  const [preJoin, setPreJoin] = useState<string | null>(null);
  // room whose members have not let this guest in yet
  const [waitingFor, setWaitingFor] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [mobileChat, setMobileChat] = useState(false);
  const { requests, answer } = useGuestRequests(isGuest ? null : roomId);
  const waiting = requests.filter((r) => r.status === "pending");
  const guestIds = new Set(
    requests.filter((r) => r.status === "admitted").map((r) => r.user_id)
  );
  const canShare = Boolean(
    "getDisplayMedia" in (navigator.mediaDevices ?? {}) &&
      localStream?.getVideoTracks().length
  );

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 3000);
    return () => clearTimeout(timer);
  }, [notice]);
  const [shareLink, setShareLink] = useState<string | null>(null);

  const [newSlug, setNewSlug] = useState("");
  const [newName, setNewName] = useState("");
  // null while not editing the room name
  const [draftName, setDraftName] = useState<string | null>(null);
  const [chatInput, setChatInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const chatLogRef = useRef<HTMLDivElement>(null);

  // auto-scroll chat to bottom on new message
  useEffect(() => {
    const el = chatLogRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const inCall = Boolean(roomId);

  const handleSignOut = useCallback(async () => {
    try {
      if (roomId) await leaveRoom();
    } finally {
      await signOut();
    }
  }, [leaveRoom, roomId, signOut]);

  const messageOf = (err: unknown, fallback: string): string => {
    if (err instanceof Error) return err.message;
    if (err && typeof err === "object" && "message" in err) {
      const m = err.message;
      if (typeof m === "string") return m;
    }
    return fallback;
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const room = await createRoom(newSlug, newName);
      await joinRoomMembership(room.id);
      setPreJoin(room.id);
      setNewSlug("");
      setNewName("");
    } catch (err) {
      setError(messageOf(err, "create failed"));
    }
  };

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roomId || draftName === null) return;
    setError(null);
    try {
      await renameRoom(roomId, draftName);
      setDraftName(null);
    } catch (err) {
      setError(messageOf(err, "rename failed"));
    }
  };

  const dismissInvite = () => {
    clearInviteFromUrl();
    setInvite(null);
  };

  const handleAnswer = useCallback(
    async (room: string, result: "admitted" | "refused") => {
      setWaitingFor(null);
      if (result === "refused") {
        setError("The host did not let you in.");
        return;
      }
      await refresh();
      setPreJoin(room);
    },
    [refresh]
  );
  useAdmission(waitingFor, userId, handleAnswer);

  // A click is required, so a link alone never turns the camera on.
  const handleAcceptInvite = async () => {
    if (!invite) return;
    setError(null);
    try {
      const { data: room, error } = await supabase.rpc("redeem_invite", {
        _token: invite,
      });
      if (error) throw error;
      dismissInvite();
      const admission =
        isGuest && userId ? await checkAdmission(room, userId) : "admitted";
      if (admission === "waiting") setWaitingFor(room);
      else await handleAnswer(room, admission);
    } catch (err) {
      setError(messageOf(err, "could not join"));
    }
  };

  const handleInvite = async () => {
    if (!roomId || !userId) return;
    setError(null);
    const { data, error } = await supabase
      .from("room_invites")
      .insert({ room_id: roomId, created_by: userId })
      .select("token")
      .single();
    if (error) {
      setError(error.message);
      return;
    }
    const link = inviteLink(data.token);
    setShareLink(link);
    await copy(link);
  };

  // the link stays on screen in case the clipboard is blocked
  const copy = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      setNotice("Invite link copied");
    } catch {
      setNotice("Copy the link from the box");
    }
  };

  const handleRevoke = async () => {
    if (!roomId) return;
    const { data, error } = await supabase
      .from("room_invites")
      .delete()
      .eq("room_id", roomId)
      .select("token");
    // row-level security hides a refusal as "nothing deleted"
    if (error || !data?.length) {
      setError(error?.message ?? "Could not revoke the invite links.");
      return;
    }
    setShareLink(null);
    setNotice("All invite links for this room are revoked");
  };

  const handleGuestAnswer = async (id: string, admit: boolean) => {
    const failed = await answer(id, admit);
    if (failed) setError(failed.message);
  };

  const handleRemove = async (id: string) => {
    if (!roomId) return;
    const { error } = await supabase.rpc("remove_guest", {
      _room_id: roomId,
      _user_id: id,
    });
    if (error) setError(error.message);
    else announceRemoval(id);
  };

  const handleLeave = async () => {
    setShareLink(null);
    setDraftName(null);
    setError(null);
    setPinnedId(null);
    setLastSpeakerId(null);
    setPanel("chat");
    setMobileChat(false);
    await leaveRoom();
  };

  useEffect(() => {
    if (!removed) return;
    void handleLeave().then(() => {
      setError("You were removed from the room.");
      void refresh();
    });
    // handleLeave is recreated every render; `removed` is the only trigger
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [removed]);

  const handleJoin = async (id: string) => {
    setError(null);
    try {
      // a guest can only have got here by already being a member
      if (!isGuest) await joinRoomMembership(id);
      setPreJoin(id);
    } catch (err) {
      setError(messageOf(err, "join failed"));
    }
  };

  const handleEnter = async (stream: MediaStream) => {
    if (!preJoin) return;
    await joinRoom(preJoin, stream);
    setPreJoin(null);
    await refresh();
  };

  // until we know who this is, we cannot tell a guest from a member
  if (!user) return null;

  return (
    <div className={inCall ? "app app--call" : "app"}>
      {!inCall && (
        <header className="app__header">
          <h1>peerTalk</h1>
          <div className="muted">
            <strong>{(userId && names[userId]) ?? "…"}</strong>
            {" · "}
            <button className="link" type="button" onClick={handleSignOut}>
              sign out
            </button>
          </div>
        </header>
      )}

      {!inCall && preJoin && (
        <PreJoin
          roomName={rooms.find((r) => r.id === preJoin)?.name ?? "the call"}
          onJoin={handleEnter}
          onCancel={() => setPreJoin(null)}
        />
      )}

      {!inCall && !preJoin && waitingFor && (
        <section className="prejoin">
          <h2>Waiting to be let in…</h2>
          <p className="muted">Someone in the room has to admit you.</p>
          <button
            type="button"
            className="link"
            onClick={() => setWaitingFor(null)}
          >
            Stop waiting
          </button>
        </section>
      )}

      {!inCall && !preJoin && !waitingFor && (
        <section className="lobby">
          {invite && (
            <div className="invite">
              <h2>You've been invited to a call</h2>
              <button type="button" onClick={handleAcceptInvite}>
                Join call
              </button>
              <button type="button" className="link" onClick={dismissInvite}>
                Not now
              </button>
              {error && <p className="error">{error}</p>}
            </div>
          )}
          {isGuest && (
            <div>
              <p className="muted">
                You're a guest. A new account starts fresh, without this history.
              </p>
              <button type="button" onClick={handleSignOut}>
                Create account
              </button>
            </div>
          )}
          {!isGuest && (
          <div>
            <h2>Create a room</h2>
            <form className="lobby__create" onSubmit={handleCreate}>
              <input
                value={newSlug}
                onChange={(e) => setNewSlug(e.target.value)}
                placeholder="slug (e.g. demo)"
                required
              />
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="display name (optional)"
              />
              <button type="submit" disabled={!newSlug.trim()}>
                Create + join
              </button>
            </form>
          </div>
          )}
          {error && !invite && <p className="error">{error}</p>}

          <div>
            <h2>{isGuest ? "Your rooms" : "Available rooms"}</h2>
            {roomsLoading && <p className="muted">Loading rooms…</p>}
            {!roomsLoading && rooms.length === 0 && (
              <p className="muted">
                {isGuest
                  ? "open an invite link to join a room"
                  : "no rooms yet — create one above"}
              </p>
            )}
            <ul className="rooms">
              {rooms.map((r) => (
                <li key={r.id}>
                  <div>
                    <strong>{r.name}</strong>
                    <code>{r.slug}</code>
                  </div>
                  <button onClick={() => handleJoin(r.id)}>Join</button>
                </li>
              ))}
            </ul>
          </div>

          {userId && !isGuest && (
            <div>
              <h2>Recent calls</h2>
              <CallHistory userId={userId} />
            </div>
          )}
        </section>
      )}

      {inCall && (
        <section className="call">
          <div className="stage">
            <div className="stage__top">
              <div>
                <h1 className="stage__title">
                  {roomName ?? roomId?.slice(0, 8)}
                </h1>
                <div className="stage__status muted" aria-live="polite">
                  {isGuest && peers.length === 0
                    ? "Waiting for someone to join…"
                    : status}
                </div>
              </div>
              <div className="stage__actions">
                {!isGuest && (
                  <button className="pill" onClick={handleInvite}>
                    Invite
                  </button>
                )}
                {canShare && (
                  <button className="pill" onClick={toggleScreenShare}>
                    {screenSharing ? "Stop share" : "Share screen"}
                  </button>
                )}
                <button
                  className="pill only-mobile"
                  onClick={() => setMobileChat((v) => !v)}
                >
                  {mobileChat ? "Hide chat" : "Chat"}
                </button>
              </div>
            </div>
            {error && <p className="error">{error}</p>}
            {shareLink && (
              <div className="share">
                <span>Invite link, valid 24 hours</span>
                <input
                  aria-label="invite link"
                  readOnly
                  value={shareLink}
                  onFocus={(e) => e.target.select()}
                />
                <button className="link" onClick={() => copy(shareLink)}>
                  copy
                </button>
                <button className="link" onClick={handleRevoke}>
                  revoke
                </button>
                <button className="link" onClick={() => setShareLink(null)}>
                  close
                </button>
              </div>
            )}
            {waiting.length > 0 && (
              <ul className="requests" aria-label="waiting to join">
                {waiting.map((r) => (
                  <li key={r.user_id}>
                    <span>{r.display_name} wants to join</span>
                    <button onClick={() => handleGuestAnswer(r.user_id, true)}>
                      Admit
                    </button>
                    <button
                      className="secondary"
                      onClick={() => handleGuestAnswer(r.user_id, false)}
                    >
                      Deny
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div
              className={split ? "grid grid--split" : "grid"}
              style={
                {
                  // at least three columns, so a lone strip tile keeps its shape
                  "--strip": Math.max(tiles.length - 1, 3),
                } as React.CSSProperties
              }
            >
              {tiles.map((tile) => (
                <VideoTile
                  key={tile.id}
                  stream={tile.stream}
                  name={tile.name}
                  fullName={nameOf(tile.id)}
                  isSelf={tile.id === userId}
                  isScreen={tile.id === userId && screenSharing}
                  featured={tile.id === featuredId}
                  speaking={speaking.includes(tile.id)}
                  pinned={tile.id === pinnedId}
                  micOn={
                    tile.id === userId ? micOn : peerMedia[tile.id]?.mic
                  }
                  camOn={
                    tile.id === userId
                      ? camOn || screenSharing
                      : peerMedia[tile.id]?.cam
                  }
                  connection={connections[tile.id]}
                  onTogglePin={() =>
                    setPinnedId(tile.id === pinnedId ? null : tile.id)
                  }
                />
              ))}
            </div>

            {draftName === null ? (
              <div className="controls">
                <button className="pill" onClick={toggleMic}>
                  {micOn ? "Mute" : "Unmute"}
                </button>
                <button className="pill" onClick={toggleCam}>
                  {camOn ? "Camera off" : "Camera on"}
                </button>
                {!isGuest && (
                  <button
                    className="pill"
                    onClick={() => setDraftName(roomName ?? "")}
                  >
                    Rename room
                  </button>
                )}
                <button className="pill danger" onClick={handleLeave}>
                  Leave
                </button>
              </div>
            ) : (
              <form className="controls" onSubmit={handleRename}>
                <input
                  aria-label="room name"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  maxLength={80}
                  autoFocus
                />
                <button className="pill" type="submit" disabled={!draftName.trim()}>
                  Save
                </button>
                <button
                  className="pill"
                  type="button"
                  onClick={() => setDraftName(null)}
                >
                  Cancel
                </button>
              </form>
            )}
          </div>

          <aside className={mobileChat ? "chat chat--open" : "chat"}>
            <div className="chat__tabs">
              <button
                type="button"
                aria-pressed={panel === "chat"}
                onClick={() => setPanel("chat")}
              >
                Chat
              </button>
              <button
                type="button"
                aria-pressed={panel === "people"}
                onClick={() => setPanel("people")}
              >
                People ({tiles.length})
              </button>
            </div>
            {panel === "people" ? (
              <ul className="people">
                {tiles.map((tile) => (
                  <li key={tile.id}>
                    <span>{tile.name}</span>
                    <span className="muted">
                      {speaking.includes(tile.id) ? "speaking" : ""}
                    </span>
                    {guestIds.has(tile.id) && (
                      <button
                        className="link"
                        onClick={() => handleRemove(tile.id)}
                      >
                        Remove
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <>
            <div className="chat__log" ref={chatLogRef}>
              {messages.length === 0 && (
                <p className="muted">no messages yet</p>
              )}
              {messages.map((m) => (
                <div key={m.id} className="chat__msg">
                  <strong>
                    {m.from === userId ? "you" : nameOf(m.from)}
                  </strong>
                  {m.text}
                </div>
              ))}
            </div>
            <form
              className="chat__form"
              onSubmit={(e) => {
                e.preventDefault();
                void sendChat(chatInput);
                setChatInput("");
              }}
            >
              <input
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                aria-label="message"
                placeholder="Message everyone"
              />
              <button type="submit" disabled={!chatInput.trim()}>
                Send
              </button>
            </form>
              </>
            )}
            <div className="chat__me muted">
              <span>
                Signed in as <strong>{(userId && names[userId]) ?? "…"}</strong>
              </span>
              <button className="link" type="button" onClick={handleSignOut}>
                sign out
              </button>
            </div>
          </aside>
        </section>
      )}

      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}
    </div>
  );
};

const App: React.FC = () => (
  <AuthGate>
    <Shell />
  </AuthGate>
);

export default App;
