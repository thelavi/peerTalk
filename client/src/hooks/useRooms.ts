import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { slugFor } from "../lib/slug";
import type { Database } from "../types/database";

export type Room = Database["public"]["Tables"]["rooms"]["Row"];

// Mirror server check constraint `^[a-z0-9-]{3,40}$` exactly — no /i flag.

export function useRooms(userId: string | null) {
  const [rooms, setRooms] = useState<Room[]>([]);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    const { data, error } = await supabase
      .from("rooms")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(50);
    setLoading(false);
    if (error) {
      console.error("[useRooms.refresh]", error);
      return;
    }
    setRooms(data ?? []);
  }, [userId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const createRoom = useCallback(
    async (name: string, isPrivate = false) => {
      if (!userId) throw new Error("not authenticated");
      const trimmed = name.trim();
      if (!trimmed || trimmed.length > 80) {
        throw new Error("room name must be 1-80 characters");
      }
      const insert = () =>
        supabase
          .from("rooms")
          .insert({
            slug: slugFor(trimmed),
            name: trimmed,
            owner_id: userId,
            is_private: isPrivate,
          })
          .select("*")
          .single();

      let { data, error } = await insert();
      // 23505: the random id collided, so draw another
      if (error?.code === "23505") {
        ({ data, error } = await insert());
      }
      if (error || !data) throw error ?? new Error("create failed");
      await refresh();
      return data;
    },
    [refresh, userId]
  );

  const joinRoomMembership = useCallback(
    async (roomId: string) => {
      if (!userId) throw new Error("not authenticated");
      const { error } = await supabase
        .from("room_members")
        .upsert(
          { room_id: roomId, user_id: userId, role: "member" },
          { onConflict: "room_id,user_id" }
        );
      if (error && error.code !== "23505") {
        console.error("[joinRoomMembership]", error);
      }
    },
    [userId]
  );

  const renameRoom = useCallback(
    async (roomId: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed || trimmed.length > 80) {
        throw new Error("room name must be 1-80 characters");
      }
      // single() turns "no row updated" (blocked by RLS) into an error.
      const { error } = await supabase
        .from("rooms")
        .update({ name: trimmed })
        .eq("id", roomId)
        .select("id")
        .single();
      if (error) throw error;
      await refresh();
    },
    [refresh]
  );

  return { rooms, loading, refresh, createRoom, joinRoomMembership, renameRoom };
}
