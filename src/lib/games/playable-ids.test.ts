// @vitest-environment node
/**
 * The one list of playable games (playable-ids.ts) and the registry agree.
 * The compiler holds the real guard: the registry's adapter map must satisfy
 * `Record<PlayableGameId, GameAdapter>`, so an id in the tuple with no
 * adapter, or an adapter under an id the tuple does not name, fails
 * `pnpm typecheck`. These tests hold what a type cannot: the order the two
 * are served in, that each adapter sits under its own id, where azuki stands,
 * and that the tuple's module stays free of runtime imports.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { GAME_ID } from "@/db/seed-data";

import { PLAYABLE_GAME_IDS } from "./playable-ids";
import { findAdapter, getAdapter, hasAdapter, listAdapters } from "./registry";

describe("the playable games and the registry", () => {
  it("the tuple is Magic then One Piece, the order the registry lists its adapters in", () => {
    expect(PLAYABLE_GAME_IDS).toEqual(["mtg", "optcg"]);
    expect(listAdapters().map((a) => a.id)).toEqual([...PLAYABLE_GAME_IDS]);
  });

  it("every id in the tuple has an adapter, registered under its own id", () => {
    for (const id of PLAYABLE_GAME_IDS) {
      expect(hasAdapter(id), id).toBe(true);
      expect(getAdapter(id).id, id).toBe(id);
      expect(findAdapter(id), id).toBe(getAdapter(id));
    }
  });

  it("every playable game is a seeded one", () => {
    for (const id of PLAYABLE_GAME_IDS) expect(GAME_ID[id], id).toBeTypeOf("number");
  });

  it("azuki is seeded and typed, and not playable: outside the tuple and without an adapter", () => {
    expect(GAME_ID.azuki).toBeTypeOf("number");
    expect((PLAYABLE_GAME_IDS as readonly string[]).includes("azuki")).toBe(false);
    expect(hasAdapter("azuki")).toBe(false);
    expect(() => getAdapter("azuki")).toThrow(/azuki/);
  });
});

describe("playable-ids.ts as a module", () => {
  // The routes that only check a `game` load this file through the shared
  // schema. One runtime import here and they would load whatever it names.
  it("imports nothing at runtime: its one import is a type", () => {
    const source = readFileSync(join(process.cwd(), "src/lib/games/playable-ids.ts"), "utf8");
    const imports = [...source.matchAll(/^import\s+(type\s+)?[^;]*?from\s+"([^"]+)";$/gm)].map(
      (m) => ({ typeOnly: m[1] !== undefined, from: m[2] }),
    );
    expect(imports).toEqual([{ typeOnly: true, from: "./types" }]);
    // No other way in: no side-effect import, no `import()`, no `require`, no re-export.
    expect(source).not.toMatch(/^import\s+"/m);
    expect(source).not.toMatch(/\bimport\(|\brequire\(|^export\s+.*\sfrom\s/m);
  });
});
