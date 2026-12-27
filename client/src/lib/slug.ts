const MAX = 40;
const ID_LENGTH = 6;

/**
 * "Team Sync!" becomes something like "team-sync-3f9a1c". The random id keeps
 * slugs unique even when two rooms share a name. Always 3 to 40 of a-z, 0-9
 * and dash.
 */
export function slugFor(name: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "") // é becomes e
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX - ID_LENGTH - 1)
    .replace(/-+$/, "");
  const id = crypto.randomUUID().slice(0, ID_LENGTH);
  // nothing usable when the name is all emoji or another script
  return `${base || "room"}-${id}`;
}
