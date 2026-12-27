import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeSupabase } from "./test/mockSupabase";
import {
  FakeMediaStream,
  FakeMediaStreamTrack,
  FakeRTCPeerConnection,
} from "./test/setup";
import { getLocalMedia } from "./lib/media";

let fake: FakeSupabase;

vi.mock("./lib/supabase", () => ({
  get supabase() {
    return fake;
  },
}));

const media = () => vi.mocked(navigator.mediaDevices.getUserMedia);
const named = (name: string) =>
  Object.assign(new Error(name), { name }) as Error;
const click = (name: RegExp | string) =>
  fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  fake = createFakeSupabase();
  fake.authState.session = { user: { id: "u1", email: "a@x.com" } };
  fake.setTableResult("call_sessions", "insert", {
    data: { id: "c1" },
    error: null,
  });
  fake.setTableResult("rooms", "select", {
    data: [{ id: "r1", slug: "old", name: "Old Room" }],
    error: null,
  });
});

async function openPreJoin() {
  const { default: App } = await import("./App");
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /^join$/i }));
  await screen.findByText(/ready to join old room/i);
}

async function enterCall() {
  await openPreJoin();
  const join = screen.getByRole("button", { name: /join now/i });
  await waitFor(() => expect(join).toBeEnabled());
  fireEvent.click(join);
  await screen.findByRole("button", { name: /leave/i });
}

describe("camera and mic problems", () => {
  it("falls back to audio only", async () => {
    const audio = new FakeMediaStream([new FakeMediaStreamTrack("audio")]);
    media()
      .mockRejectedValueOnce(named("NotReadableError"))
      .mockResolvedValueOnce(audio as unknown as MediaStream);
    const result = await getLocalMedia();
    expect(result.stream).toBe(audio);
    expect(result.warning).toMatch(/audio only/);
  });

  it("explains a blocked permission and lets the user retry", async () => {
    media().mockRejectedValue(named("NotAllowedError"));
    await openPreJoin();
    await screen.findByText(/are blocked/i);
    media().mockResolvedValue(
      new FakeMediaStream() as unknown as MediaStream
    );
    click(/try again/i);
    await screen.findByRole("button", { name: /join now/i });
  });
});

describe("pre-join", () => {
  it("enters the call muted when muted beforehand", async () => {
    await openPreJoin();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^mute$/i })).toBeEnabled()
    );
    click(/^mute$/i);
    click(/join now/i);
    await screen.findByRole("button", { name: /leave/i });
    expect(screen.getByRole("button", { name: /unmute/i })).toBeInTheDocument();
    expect(screen.getByLabelText("you muted")).toBeInTheDocument();
  });

  it("turns the devices off when cancelled", async () => {
    const track = new FakeMediaStreamTrack("video");
    media().mockResolvedValue(
      new FakeMediaStream([track]) as unknown as MediaStream
    );
    await openPreJoin();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /join now/i })).toBeEnabled()
    );
    click(/cancel/i);
    expect(track.readyState).toBe("ended");
  });
});

describe("call view", () => {
  it("shows what others have turned off and their connection", async () => {
    await enterCall();
    act(() =>
      fake.channels[0].firePresenceSync({
        u1: [{}],
        bob: [{ mic: false, cam: false }],
      })
    );
    const pc = FakeRTCPeerConnection.instances[0];
    act(() => pc.fireTrack(new FakeMediaStream()));
    expect(await screen.findByText("Connecting…")).toBeInTheDocument();
    expect(document.querySelector(".tile__avatar")).not.toBeNull();
    expect(screen.getByLabelText(/bob muted/i)).toBeInTheDocument();
    act(() => pc.fireConnectionState("connected"));
    expect(screen.queryByText("Connecting…")).not.toBeInTheDocument();
  });

  it("lets a member admit a waiting guest and revoke the link", async () => {
    fake.setTableResult("join_requests", "select", {
      data: [{ user_id: "g1", display_name: "Asha", status: "pending" }],
      error: null,
    });
    fake.setTableResult("room_invites", "insert", {
      data: { token: "abc" },
      error: null,
    });
    fake.setTableResult("room_invites", "delete", {
      data: [{ token: "abc" }],
      error: null,
    });
    await enterCall();
    await screen.findByText("Asha wants to join");
    click(/admit/i);
    await waitFor(() =>
      expect(fake.rpc).toHaveBeenCalledWith("answer_join_request", {
        _room_id: "r1",
        _user_id: "g1",
        _admit: true,
      })
    );
    click(/^invite$/i);
    fireEvent.click(await screen.findByRole("button", { name: /revoke/i }));
    await screen.findByText(/links for this room are revoked/i);
    expect(screen.queryByLabelText(/invite link/i)).not.toBeInTheDocument();
  });

  it("removes a guest and tells the others", async () => {
    fake.setTableResult("join_requests", "select", {
      data: [{ user_id: "g1", display_name: "Asha", status: "admitted" }],
      error: null,
    });
    await enterCall();
    act(() => fake.channels[0].firePresenceSync({ u1: [{}], g1: [{}] }));
    const pc = FakeRTCPeerConnection.instances[0];
    act(() => pc.fireTrack(new FakeMediaStream()));
    click(/people \(2\)/i);
    fireEvent.click(await screen.findByRole("button", { name: /^remove$/i }));
    await waitFor(() => expect(pc.closed).toBe(true));
    expect(fake.channels[0].sent).toContainEqual({
      event: "removed",
      payload: { userId: "g1" },
    });
  });

  it("leaves when the database confirms we were removed", async () => {
    await enterCall();
    await act(async () => {
      fake.channels[0].handlers.broadcast.forEach((handler) =>
        handler({ payload: { userId: "u1" } })
      );
    });
    await screen.findByText(/you were removed/i);
  });
});

describe("guest lobby", () => {
  async function ask() {
    window.history.replaceState(null, "", "/?invite=tok");
    fake.authState.session = { user: { id: "g1", is_anonymous: true } };
    const { default: App } = await import("./App");
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /join call/i }));
    await screen.findByText(/waiting to be let in/i);
  }

  it("moves on to pre-join once admitted", async () => {
    await ask();
    fake.setTableResult("room_members", "select", {
      data: [{ user_id: "g1" }],
      error: null,
    });
    await screen.findByText(/ready to join/i, {}, { timeout: 4000 });
  });

  it("says so when refused", async () => {
    await ask();
    fake.setTableResult("join_requests", "select", {
      data: [{ status: "denied" }],
      error: null,
    });
    await screen.findByText(/did not let you in/i, {}, { timeout: 4000 });
  });

  it("can stop waiting", async () => {
    await ask();
    click(/stop waiting/i);
    expect(screen.getByText("Your rooms")).toBeInTheDocument();
  });
});

describe("captcha", () => {
  it("blocks sign-in until solved, then sends the token", async () => {
    vi.stubEnv("VITE_TURNSTILE_SITE_KEY", "site");
    let solve: (token: string) => void = () => undefined;
    const remove = vi.fn();
    window.turnstile = {
      render: (_el, options) => {
        solve = options.callback as (token: string) => void;
        return "w1";
      },
      remove,
    };
    fake.authState.session = null;
    fake.authState.signInResult = { data: null, error: new Error("nope") };
    const { default: App } = await import("./App");
    render(<App />);
    const button = await screen.findByRole("button", { name: /^sign in$/i });
    expect(button).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText("email"), {
      target: { value: "a@x.com" },
    });
    fireEvent.change(screen.getByPlaceholderText("password"), {
      target: { value: "test-password" },
    });
    act(() => solve("token-1"));
    fireEvent.click(button);
    await screen.findByText("nope");
    expect(fake.auth.signInWithPassword).toHaveBeenCalledWith(
      expect.objectContaining({ options: { captchaToken: "token-1" } })
    );
    // the used token is thrown away
    expect(remove).toHaveBeenCalledWith("w1");
    delete window.turnstile;
  });
});
