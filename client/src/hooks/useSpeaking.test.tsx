import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSpeaking } from "./useSpeaking";
import { FakeMediaStream, FakeMediaStreamTrack } from "../test/setup";

// Loudness each fake stream reports, as a sample offset from silence (128).
const levels = new Map<unknown, number>();

class FakeAudioContext {
  resume = () => Promise.resolve();
  close = () => Promise.resolve();
  createMediaStreamSource(stream: unknown) {
    return {
      connect: (analyser: { stream: unknown }) => (analyser.stream = stream),
      disconnect: () => undefined,
    };
  }
  createAnalyser() {
    return {
      fftSize: 0,
      stream: null as unknown,
      getByteTimeDomainData(samples: Uint8Array) {
        samples.fill(128 + (levels.get(this.stream) ?? 0));
      },
    };
  }
}

const audioStream = () =>
  new FakeMediaStream([new FakeMediaStreamTrack("audio")]) as unknown as MediaStream;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("AudioContext", FakeAudioContext);
  levels.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useSpeaking", () => {
  it("reports loud streams and drops them after the hold time", () => {
    const streams = { alice: audioStream(), bob: audioStream() };
    levels.set(streams.bob, 40);
    const { result } = renderHook(() => useSpeaking(streams));

    act(() => vi.advanceTimersByTime(200));
    expect(result.current).toEqual(["bob"]);

    levels.set(streams.bob, 0);
    act(() => vi.advanceTimersByTime(500));
    expect(result.current).toEqual(["bob"]);
    act(() => vi.advanceTimersByTime(1500));
    expect(result.current).toEqual([]);
  });

  it("ignores streams without audio and forgets removed ones", () => {
    const silent = new FakeMediaStream([]) as unknown as MediaStream;
    const bob = audioStream();
    levels.set(bob, 40);
    const { result, rerender } = renderHook((s) => useSpeaking(s), {
      initialProps: { silent, bob } as Record<string, MediaStream>,
    });
    act(() => vi.advanceTimersByTime(200));
    expect(result.current).toEqual(["bob"]);
    rerender({ silent });
    act(() => vi.advanceTimersByTime(200));
    expect(result.current).toEqual([]);
  });
});
