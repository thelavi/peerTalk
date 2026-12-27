export type DeviceChoice = { audioId?: string; videoId?: string };

export type LocalMedia = { stream: MediaStream; warning: string | null };

const pick = (deviceId?: string) =>
  deviceId ? { deviceId: { exact: deviceId } } : true;

function explain(err: unknown): string {
  const name = err instanceof Error || err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError") {
    return "Camera and microphone are blocked. Allow them from the address bar, then try again.";
  }
  if (name === "NotFoundError") return "No camera or microphone found.";
  if (name === "NotReadableError") {
    return "Your camera or microphone is being used by another app.";
  }
  return "Could not start your camera or microphone.";
}

/** Camera and mic if possible, otherwise whichever one works. */
export async function getLocalMedia({
  audioId,
  videoId,
}: DeviceChoice = {}): Promise<LocalMedia> {
  const audio = pick(audioId);
  const video = pick(videoId);
  const attempts = [
    { constraints: { audio, video }, warning: null },
    {
      constraints: { audio, video: false },
      warning: "Camera unavailable, joining with audio only.",
    },
    {
      constraints: { audio: false, video },
      warning: "Microphone unavailable, joining with video only.",
    },
  ];
  let firstError: unknown;
  for (const { constraints, warning } of attempts) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      return { stream, warning };
    } catch (err) {
      firstError ??= err;
    }
  }
  throw new Error(explain(firstError));
}
