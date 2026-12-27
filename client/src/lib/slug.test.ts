import { describe, expect, it } from "vitest";
import { slugFor } from "./slug";

describe("slugFor", () => {
  it("turns a name into a slug with a random id", () => {
    expect(slugFor("  Team Sync! ")).toMatch(/^team-sync-[0-9a-f]{6}$/);
    expect(slugFor("Café Déjà")).toMatch(/^cafe-deja-[0-9a-f]{6}$/);
  });

  it("gives the same name a different slug each time", () => {
    expect(slugFor("demo")).not.toBe(slugFor("demo"));
  });

  it("stays valid for short, long and non-latin names", () => {
    for (const name of ["a", "⚡⚡", "बैठक", "x".repeat(80), "ab ".repeat(30)]) {
      expect(slugFor(name)).toMatch(/^[a-z0-9-]{3,40}$/);
    }
  });
});
