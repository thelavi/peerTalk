import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";

const POLL_MS = 2500;

export type GuestRequest = {
  user_id: string;
  display_name: string;
  status: "pending" | "admitted" | "denied" | "removed";
};

export type Admission = "waiting" | "admitted" | "refused";

/** Guest side: where do I stand with this room? */
export async function checkAdmission(
  roomId: string,
  userId: string
): Promise<Admission> {
  const member = await supabase
    .from("room_members")
    .select("user_id")
    .eq("room_id", roomId)
    .eq("user_id", userId);
  if (member.data?.length) return "admitted";
  const request = await supabase
    .from("join_requests")
    .select("status")
    .eq("room_id", roomId)
    .eq("user_id", userId);
  const status = request.data?.[0]?.status;
  return status === "denied" || status === "removed" ? "refused" : "waiting";
}

/** Guest side: keep asking while we wait in the lobby. */
export function useAdmission(
  roomId: string | null,
  userId: string | null,
  onAnswer: (roomId: string, answer: "admitted" | "refused") => void
) {
  useEffect(() => {
    if (!roomId || !userId) return;
    const timer = setInterval(async () => {
      const answer = await checkAdmission(roomId, userId);
      if (answer === "waiting") return;
      clearInterval(timer);
      onAnswer(roomId, answer);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [roomId, userId, onAnswer]);
}

/** Member side: who is waiting, and which of the people here are guests. */
export function useGuestRequests(roomId: string | null) {
  const [requests, setRequests] = useState<GuestRequest[]>([]);

  const refresh = useCallback(async () => {
    if (!roomId) return;
    const { data, error } = await supabase
      .from("join_requests")
      .select("user_id, display_name, status")
      .eq("room_id", roomId);
    if (!error && data) setRequests(data as GuestRequest[]);
  }, [roomId]);

  useEffect(() => {
    setRequests([]);
    if (!roomId) return;
    void refresh();
    const timer = setInterval(refresh, POLL_MS);
    return () => clearInterval(timer);
  }, [roomId, refresh]);

  const answer = useCallback(
    async (userId: string, admit: boolean) => {
      if (!roomId) return null;
      const { error } = await supabase.rpc("answer_join_request", {
        _room_id: roomId,
        _user_id: userId,
        _admit: admit,
      });
      await refresh();
      return error;
    },
    [roomId, refresh]
  );

  return { requests, answer };
}
