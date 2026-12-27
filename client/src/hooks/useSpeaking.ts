import { useEffect, useRef, useState } from "react";

const POLL_MS = 150;
const THRESHOLD = 0.04; // RMS of the waveform, 0..1
const HOLD_MS = 1500; // bridges the pauses between words

type Meter = {
  stream: MediaStream;
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  lastLoud: number;
};

/** Ids of the streams that currently carry speech, measured locally. */
export function useSpeaking(streams: Record<string, MediaStream>): string[] {
  const streamsRef = useRef(streams);
  streamsRef.current = streams;
  const [speaking, setSpeaking] = useState<string[]>([]);
  const active = Object.keys(streams).length > 0;

  useEffect(() => {
    if (!active || typeof AudioContext === "undefined") return;
    const context = new AudioContext();
    void context.resume();
    const meters = new Map<string, Meter>();

    const timer = setInterval(() => {
      const current = streamsRef.current;
      meters.forEach((meter, id) => {
        if (current[id] !== meter.stream) {
          meter.source.disconnect();
          meters.delete(id);
        }
      });
      const now = Date.now();
      const loud: string[] = [];
      Object.entries(current).forEach(([id, stream]) => {
        let meter = meters.get(id);
        if (!meter) {
          if (stream.getAudioTracks().length === 0) return;
          const source = context.createMediaStreamSource(stream);
          const analyser = context.createAnalyser();
          analyser.fftSize = 512;
          source.connect(analyser);
          meter = { stream, source, analyser, lastLoud: 0 };
          meters.set(id, meter);
        }
        const samples = new Uint8Array(meter.analyser.fftSize);
        meter.analyser.getByteTimeDomainData(samples);
        const power = samples.reduce((sum, v) => sum + ((v - 128) / 128) ** 2, 0);
        if (Math.sqrt(power / samples.length) > THRESHOLD) meter.lastLoud = now;
        if (now - meter.lastLoud < HOLD_MS) loud.push(id);
      });
      setSpeaking((prev) => (prev.join() === loud.join() ? prev : loud));
    }, POLL_MS);

    return () => {
      clearInterval(timer);
      void context.close();
      setSpeaking([]);
    };
  }, [active]);

  return speaking;
}
