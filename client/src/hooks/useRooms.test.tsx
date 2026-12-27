import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeSupabase } from "../test/mockSupabase";

let fake: FakeSupabase;

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return fake;
  },
}));

beforeEach(() => {
  fake = createFakeSupabase();
});

describe("useRooms", () => {
  it("does nothing when userId is null", async () => {
    const { useRooms } = await import("./useRooms");
    const { result } = renderHook(() => useRooms(null));
    expect(result.current.rooms).toEqual([]);
    expect(fake.from).not.toHaveBeenCalled();
  });

  it("loads rooms via select on mount", async () => {
    fake.setTableResult("rooms", "select", {
      data: [{ id: "r1", slug: "demo", name: "Demo" }],
      error: null,
    });
    const { useRooms } = await import("./useRooms");
    const { result } = renderHook(() => useRooms("u1"));
    await waitFor(() => expect(result.current.rooms.length).toBe(1));
    expect(result.current.rooms[0].slug).toBe("demo");
  });

  it("rejects an empty or oversized name", async () => {
    const { useRooms } = await import("./useRooms");
    const { result } = renderHook(() => useRooms("u1"));
    for (const name of ["   ", "x".repeat(81)]) {
      await expect(result.current.createRoom(name)).rejects.toThrow(/1-80/);
    }
  });

  it("retries once when the slug is taken", async () => {
    fake.setTableResult("rooms", "insert", {
      data: null,
      error: { code: "23505", message: "duplicate" },
    });
    const { useRooms } = await import("./useRooms");
    const { result } = renderHook(() => useRooms("u1"));
    await expect(result.current.createRoom("Demo")).rejects.toMatchObject({
      code: "23505",
    });
    // the list on mount, the first try, the retry
    expect(fake.from).toHaveBeenCalledTimes(3);
  });

  it("rejects createRoom when not authenticated", async () => {
    const { useRooms } = await import("./useRooms");
    const { result } = renderHook(() => useRooms(null));
    await expect(result.current.createRoom("n")).rejects.toThrow(
      /authenticated/
    );
  });

  it("createRoom inserts and returns room", async () => {
    fake.setTableResult("rooms", "insert", {
      data: { id: "r2", slug: "demo2", name: "Demo2", owner_id: "u1" },
      error: null,
    });
    const { useRooms } = await import("./useRooms");
    const { result } = renderHook(() => useRooms("u1"));
    let created: unknown;
    await act(async () => {
      created = await result.current.createRoom("demo2");
    });
    expect((created as { slug: string }).slug).toBe("demo2");
  });

  it("createRoom propagates DB error", async () => {
    fake.setTableResult("rooms", "insert", {
      data: null,
      error: { message: "boom" },
    });
    const { useRooms } = await import("./useRooms");
    const { result } = renderHook(() => useRooms("u1"));
    await expect(result.current.createRoom("good-slug")).rejects.toBeDefined();
  });

  it("joinRoomMembership throws if not authed", async () => {
    const { useRooms } = await import("./useRooms");
    const { result } = renderHook(() => useRooms(null));
    await expect(result.current.joinRoomMembership("r1")).rejects.toThrow(
      /authenticated/
    );
  });

  it("joinRoomMembership upserts membership", async () => {
    const { useRooms } = await import("./useRooms");
    const { result } = renderHook(() => useRooms("u1"));
    await act(async () => {
      await result.current.joinRoomMembership("r1");
    });
    expect(fake.from).toHaveBeenCalledWith("room_members");
  });

  it("joinRoomMembership ignores duplicate (23505)", async () => {
    fake.setTableResult("room_members", "upsert", {
      data: null,
      error: { code: "23505", message: "duplicate" },
    });
    const { useRooms } = await import("./useRooms");
    const { result } = renderHook(() => useRooms("u1"));
    await act(async () => {
      await result.current.joinRoomMembership("r1");
    });
    // no throw
  });

  it("joinRoomMembership logs other errors", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    fake.setTableResult("room_members", "upsert", {
      data: null,
      error: { code: "other", message: "bad" },
    });
    const { useRooms } = await import("./useRooms");
    const { result } = renderHook(() => useRooms("u1"));
    await act(async () => {
      await result.current.joinRoomMembership("r1");
    });
    expect(spy).toHaveBeenCalled();
  });

  it("refresh logs on select error", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    fake.setTableResult("rooms", "select", {
      data: null,
      error: { message: "rls denied" },
    });
    const { useRooms } = await import("./useRooms");
    renderHook(() => useRooms("u1"));
    await waitFor(() => expect(spy).toHaveBeenCalled());
  });

  it("renameRoom trims and saves the new name", async () => {
    fake.setTableResult("rooms", "update", { data: { id: "r1" }, error: null });
    const { useRooms } = await import("./useRooms");
    const { result } = renderHook(() => useRooms("u1"));
    await act(async () => {
      await result.current.renameRoom("r1", "  Standup  ");
    });
    const updates = fake.from.mock.results
      .map((r) => r.value.update)
      .filter((u) => u.mock.calls.length);
    expect(updates[0]).toHaveBeenCalledWith({ name: "Standup" });
  });

  it("renameRoom rejects blank or over-long names and DB errors", async () => {
    fake.setTableResult("rooms", "update", {
      data: null,
      error: { message: "denied" },
    });
    const { useRooms } = await import("./useRooms");
    const { result } = renderHook(() => useRooms("u1"));
    await expect(result.current.renameRoom("r1", "   ")).rejects.toThrow(/1-80/);
    await expect(result.current.renameRoom("r1", "x".repeat(81))).rejects.toThrow(
      /1-80/
    );
    await expect(result.current.renameRoom("r1", "ok")).rejects.toBeDefined();
  });
});
