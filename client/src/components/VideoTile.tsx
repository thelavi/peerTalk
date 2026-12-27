import React, { useEffect, useRef } from "react";
import type { ConnectionStatus } from "../hooks/useWebRTC";

type Props = {
  stream: MediaStream | null;
  name: string;
  /** real name for the avatar, when the label says "you" */
  fullName?: string;
  isSelf?: boolean;
  isScreen?: boolean;
  featured: boolean;
  speaking: boolean;
  pinned: boolean;
  micOn?: boolean;
  camOn?: boolean;
  connection?: ConnectionStatus;
  onTogglePin: () => void;
};

export const VideoTile: React.FC<Props> = ({
  stream,
  name,
  fullName,
  isSelf = false,
  isScreen = false,
  featured,
  speaking,
  pinned,
  micOn = true,
  camOn = true,
  connection,
  onTogglePin,
}) => {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el && el.srcObject !== stream) el.srcObject = stream;
  }, [stream]);

  const classes = [
    "tile",
    isSelf && "tile--self",
    isScreen && "tile--screen",
    featured && "tile--featured",
    speaking && "tile--speaking",
    !camOn && "tile--nocam",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={classes}>
      <video ref={ref} autoPlay playsInline muted={isSelf}>
        <track kind="captions" />
      </video>
      {!camOn && (
        // the video stays mounted underneath: it also plays the audio
        <span className="tile__avatar" aria-hidden="true">
          {(fullName ?? name).trim().slice(0, 2).toUpperCase()}
        </span>
      )}
      {connection && connection !== "connected" && (
        <span className="tile__status" role="status">
          {connection === "connecting" ? "Connecting…" : "Reconnecting…"}
        </span>
      )}
      <span className="tile__label">
        {name}
        {!micOn && (
          <svg
            className="tile__muted"
            viewBox="0 0 24 24"
            role="img"
            aria-label={`${name} muted`}
          >
            <path d="M9 9v3a3 3 0 0 0 5 2.2M15 10V5a3 3 0 0 0-5.7-1.3M5 11a7 7 0 0 0 11 5.7M19 11a7 7 0 0 1-.6 2.8M12 18v3M3 3l18 18" />
          </svg>
        )}
        {speaking && (
          <span className="tile__bars" role="img" aria-label={`${name} speaking`}>
            <i />
            <i />
            <i />
          </span>
        )}
      </span>
      <button
        type="button"
        className="tile__pin"
        aria-pressed={pinned}
        aria-label={`${pinned ? "Unpin" : "Pin"} ${name}`}
        onClick={onTogglePin}
      >
        {pinned ? "Unpin" : "Pin"}
      </button>
    </div>
  );
};
