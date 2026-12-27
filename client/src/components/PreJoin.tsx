import { useEffect, useRef, useState } from "react";
import { getLocalMedia, type DeviceChoice } from "../lib/media";

type Props = {
  roomName: string;
  onJoin: (stream: MediaStream) => Promise<void>;
  onCancel: () => void;
};

/** Camera preview and device choice before anyone else can see or hear you. */
export const PreJoin: React.FC<Props> = ({ roomName, onJoin, onCancel }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [choice, setChoice] = useState<DeviceChoice>({});
  const [attempt, setAttempt] = useState(0);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [mic, setMic] = useState(true);
  const [cam, setCam] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  // the call takes over the stream, so it must not be stopped on unmount
  const handedOff = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let opened: MediaStream | null = null;
    setStream(null);
    setError(null);
    setWarning(null);
    getLocalMedia(choice)
      .then(async (media) => {
        opened = media.stream;
        if (cancelled) {
          opened.getTracks().forEach((t) => t.stop());
          return;
        }
        setStream(media.stream);
        setWarning(media.warning);
        // labels are only filled in once permission has been granted
        const found = await navigator.mediaDevices.enumerateDevices?.();
        if (!cancelled && found) setDevices(found);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
      if (!handedOff.current) opened?.getTracks().forEach((t) => t.stop());
    };
  }, [choice, attempt]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream;
  }, [stream]);

  useEffect(() => {
    stream?.getAudioTracks().forEach((t) => (t.enabled = mic));
    stream?.getVideoTracks().forEach((t) => (t.enabled = cam));
  }, [stream, mic, cam]);

  const hasMic = Boolean(stream?.getAudioTracks().length);
  const hasCam = Boolean(stream?.getVideoTracks().length);

  const join = async () => {
    if (!stream) return;
    setJoining(true);
    setError(null);
    handedOff.current = true;
    try {
      await onJoin(stream);
    } catch (err) {
      handedOff.current = false;
      setError(err instanceof Error ? err.message : "Could not join");
      setJoining(false);
    }
  };

  const select = (
    kind: MediaDeviceKind,
    key: keyof DeviceChoice,
    label: string
  ) => {
    const options = devices.filter((d) => d.kind === kind && d.deviceId);
    if (options.length < 2) return null;
    return (
      <label className="prejoin__device">
        {label}
        <select
          value={choice[key] ?? ""}
          onChange={(e) =>
            setChoice((c) => ({ ...c, [key]: e.target.value || undefined }))
          }
        >
          <option value="">Default</option>
          {options.map((d, i) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || `${label} ${i + 1}`}
            </option>
          ))}
        </select>
      </label>
    );
  };

  return (
    <section className="prejoin">
      <h2>Ready to join {roomName}?</h2>
      <div className="prejoin__preview">
        <video ref={videoRef} autoPlay playsInline muted>
          <track kind="captions" />
        </video>
        {(!hasCam || !cam) && (
          <span className="prejoin__off">
            {stream ? "Camera is off" : error ? "No preview" : "Starting…"}
          </span>
        )}
      </div>
      <div className="prejoin__row">
        <button
          type="button"
          className="secondary"
          disabled={!hasMic}
          onClick={() => setMic((v) => !v)}
        >
          {mic && hasMic ? "Mute" : "Unmute"}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={!hasCam}
          onClick={() => setCam((v) => !v)}
        >
          {cam && hasCam ? "Camera off" : "Camera on"}
        </button>
      </div>
      {select("audioinput", "audioId", "Microphone")}
      {select("videoinput", "videoId", "Camera")}
      {warning && <p className="muted">{warning}</p>}
      {error && <p className="error">{error}</p>}
      <div className="prejoin__row">
        {error && !stream ? (
          <button type="button" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        ) : (
          <button type="button" onClick={join} disabled={!stream || joining}>
            {joining ? "Joining…" : "Join now"}
          </button>
        )}
        <button type="button" className="link" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </section>
  );
};
