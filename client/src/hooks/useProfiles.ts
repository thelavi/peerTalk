import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";

/** Display names for the given user ids, keyed by id. */
export function useProfiles(ids: string[]): Record<string, string> {
  const [names, setNames] = useState<Record<string, string>>({});
  // A string key, so a new array with the same ids doesn't refetch.
  const key = [...new Set(ids)].sort().join(",");

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, display_name")
        .in("id", key.split(","));
      if (cancelled) return;
      if (error) {
        console.error("[useProfiles]", error);
        return;
      }
      setNames((curr) => ({
        ...curr,
        ...Object.fromEntries(data.map((p) => [p.id, p.display_name])),
      }));
    })();
    return () => {
      cancelled = true;
    };
  }, [key]);

  return names;
}
