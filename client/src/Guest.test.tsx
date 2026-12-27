import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeSupabase } from "./test/mockSupabase";

let fake: FakeSupabase;

vi.mock("./lib/supabase", () => ({
  get supabase() {
    return fake;
  },
}));

const guest = { user: { id: "g1", is_anonymous: true } };
const member = { user: { id: "u1", email: "a@x.com" } };

async function renderApp() {
  const { default: App } = await import("./App");
  return render(<App />);
}

const click = (name: RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));
const type = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

/** Confirm devices on the pre-join screen. */
async function joinNow() {
  const button = await screen.findByRole("button", { name: /join now/i });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
}

beforeEach(() => {
  fake = createFakeSupabase();
  fake.setTableResult("call_sessions", "insert", {
    data: { id: "c1" },
    error: null,
  });
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("guest access", () => {
  it("signs in as a guest with the typed name", async () => {
    window.history.replaceState(null, "", "/?invite=tok");
    await renderApp();
    await waitFor(() => screen.getByLabelText(/your name/i));
    type(/your name/i, "  Asha ");
    click(/continue as guest/i);
    await waitFor(() =>
      expect(fake.auth.signInAnonymously).toHaveBeenCalledWith({
        options: { data: { display_name: "Asha" } },
      })
    );
  });

  it("makes up a name when none is typed and reports failures", async () => {
    window.history.replaceState(null, "", "/?invite=tok");
    fake.auth.signInAnonymously.mockResolvedValue({
      error: { message: "anonymous sign-ins are disabled" },
    });
    await renderApp();
    await waitFor(() => screen.getByLabelText(/your name/i));
    click(/continue as guest/i);
    await waitFor(() => screen.getByText(/sign-ins are disabled/i));
    expect(
      fake.auth.signInAnonymously.mock.calls[0][0].options.data.display_name
    ).toMatch(/^Guest \d{4}$/);
  });

  it("joins from the invite only after a click, with no host controls", async () => {
    window.history.replaceState(null, "", "/?invite=tok");
    fake.authState.session = guest;
    await renderApp();
    await waitFor(() => screen.getByRole("button", { name: /join call/i }));
    expect(fake.rpc).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.queryByText("Create a room")).not.toBeInTheDocument()
    );

    fake.setTableResult("room_members", "select", {
      data: [{ user_id: "g1" }],
      error: null,
    });
    click(/join call/i);
    await joinNow();
    await waitFor(() => screen.getByRole("button", { name: /leave/i }));
    expect(fake.rpc).toHaveBeenCalledWith("redeem_invite", { _token: "tok" });
    expect(window.location.search).toBe("");
    expect(screen.getByText(/waiting for someone/i)).toBeInTheDocument();
    for (const name of [/^invite$/i, /rename room/i]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });

  it("shows why an invite cannot be used", async () => {
    window.history.replaceState(null, "", "/?invite=old");
    fake.authState.session = guest;
    fake.rpc.mockResolvedValue({
      data: null,
      error: { message: "invite is invalid or has expired" },
    });
    await renderApp();
    await waitFor(() => screen.getByRole("button", { name: /join call/i }));
    click(/join call/i);
    await waitFor(() => screen.getByText(/has expired/i));
    click(/not now/i);
    expect(window.location.search).toBe("");
  });

  it("lets a member create an invite link", async () => {
    fake.authState.session = member;
    fake.setTableResult("rooms", "select", {
      data: [{ id: "r1", slug: "old", name: "Old Room" }],
      error: null,
    });
    fake.setTableResult("room_invites", "insert", {
      data: { token: "abc" },
      error: null,
    });
    await renderApp();
    await waitFor(() => screen.getByRole("button", { name: /^join$/i }));
    click(/^join$/i);
    await joinNow();
    await waitFor(() => screen.getByRole("button", { name: /^invite$/i }));
    click(/^invite$/i);
    await waitFor(() =>
      expect(screen.getByLabelText(/invite link/i)).toHaveValue(
        `${window.location.origin}/?invite=abc`
      )
    );
  });

  it("sends a guest who wants an account to the sign-up form", async () => {
    fake.authState.session = guest;
    await renderApp();
    await waitFor(() => screen.getByRole("button", { name: /create account/i }));
    click(/create account/i);
    await waitFor(() => expect(fake.auth.signOut).toHaveBeenCalled());
    act(() => fake.fireAuthChange("SIGNED_OUT", null));
    expect(screen.getByPlaceholderText("username")).toBeInTheDocument();
  });
});
