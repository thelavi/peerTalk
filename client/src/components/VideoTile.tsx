import React, { useEffect, useRef } from "react";

type Props = {
  stream: MediaStream | null;
  name: string;
  isSelf?: boolean;
  isScreen?: boolean;
  featured: boolean;
  speaking: boolean;
  pinned: boolean;
  onTogglePin: () => void;
};

export const VideoTile: React.FC<Props> = ({
  stream,
  name,
  isSelf = false,
  isScreen = false,
  featured,
  speaking,
  pinned,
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
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={classes}>
      <video ref={ref} autoPlay playsInline muted={isSelf}>
        <track kind="captions" />
      </video>
      <span className="tile__label">
        {name}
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
