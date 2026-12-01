// @vitest-environment node
/**
 * The shared `game` validator (playable-game.ts): what it takes, the one
 * issue it refuses everything else with, and how a route's default sits on
 * it. The issue's bytes are the ones each route answered with while it
 * spelled its own enum; what each route wraps them in is pinned route by
 * route in src/app/api/game-field.test.ts.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import { PLAYABLE_GAME_IDS } from "@/lib/games/playable-ids";

import { playableGameSchema } from "./playable-game";

/** The refusal, as JSON: one issue, zod's own words for an enum that has no such option. */
const REFUSED =
  '[{"code":"invalid_value","values":["mtg","optcg"],"path":[],"message":"Invalid option: expected one of \\"mtg\\"|\\"optcg\\""}]';

describe("playableGameSchema", () => {
  it("takes exactly the playable ids, and answers the id it was given", () => {
    expect(playableGameSchema.options).toEqual([...PLAYABLE_GAME_IDS]);
    for (const id of PLAYABLE_GAME_IDS) expect(playableGameSchema.parse(id)).toBe(id);
  });

  it.each(["azuki", "pokemon", "", "MTG", " mtg", null, undefined, 7, ["mtg"], { game: "mtg" }])(
    "refuses %j with the one issue",
    (value) => {
      const parsed = playableGameSchema.safeParse(value);
      expect(parsed.success).toBe(false);
      expect(JSON.stringify(parsed.error?.issues)).toBe(REFUSED);
    },
  );

  it("inside a route's object the issue names the field, and nothing else changes", () => {
    const parsed = z.object({ game: playableGameSchema }).safeParse({ game: "azuki" });
    expect(JSON.stringify(parsed.error?.issues)).toBe(
      REFUSED.replace('"path":[]', '"path":["game"]'),
    );
    // A required field left out is the same refusal, not a second kind of issue.
    const missing = z.object({ game: playableGameSchema }).safeParse({});
    expect(JSON.stringify(missing.error?.issues)).toBe(
      REFUSED.replace('"path":[]', '"path":["game"]'),
    );
  });

  it("a route's default sits on it: left out is the default, anything else is still checked", () => {
    const defaulted = z.object({ game: playableGameSchema.default("mtg") });
    expect(defaulted.parse({})).toEqual({ game: "mtg" });
    expect(defaulted.parse({ game: "optcg" })).toEqual({ game: "optcg" });
    for (const value of ["azuki", "", null]) {
      expect(defaulted.safeParse({ game: value }).success, String(value)).toBe(false);
    }
    // Adding a default makes a new schema: the shared one is still required.
    expect(playableGameSchema.safeParse(undefined).success).toBe(false);
  });
});

describe("playable-game.ts as a module", () => {
  // Two of the routes that use it import no adapter (cards/suggest and
  // cards/resolve). That holds only while this file brings none with it.
  it("imports zod and the tuple, nothing else", () => {
    const source = readFileSync(join(process.cwd(), "src/lib/api/playable-game.ts"), "utf8");
    const imports = [...source.matchAll(/^import\s+(type\s+)?[^;]*?from\s+"([^"]+)";$/gm)].map(
      (m) => m[2],
    );
    expect(imports).toEqual(["zod", "@/lib/games/playable-ids"]);
    expect(source).not.toMatch(/^import\s+"/m);
    expect(source).not.toMatch(/\bimport\(|\brequire\(|^export\s+.*\sfrom\s/m);
  });
});
