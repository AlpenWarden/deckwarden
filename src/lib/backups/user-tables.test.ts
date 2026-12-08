/**
 * @vitest-environment node
 *
 * The nightly backup dumps a hand-kept list of tables
 * (`USER_TABLES` in scripts/backup-user-tables.sh). A table added to the
 * schema and not to that list is simply not backed up, and nothing says so:
 * `deck_baselines` (migration 0022, live 2026-11-26) was missing from it until
 * 2026-12-08. This pins the list against the schema, so a new table fails here
 * until it is placed: in the backup, or in `NOT_DUMPED` below with its reason.
 * It also pins the restore drill's two checks for the tables that carry
 * references a restore has to prove (the journal and the first full list).
 */
import { getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import * as schema from "@/db/schema";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

/** Every table the schema declares, by its database name. */
const schemaTables = (Object.values(schema) as unknown[])
  .filter((value): value is PgTable => is(value, PgTable))
  .map((table) => getTableName(table))
  .sort();

/** The list the backup script hands to pg_dump. */
function backupTables(): string[] {
  const match = /^USER_TABLES="([^"]+)"$/m.exec(read("scripts/backup-user-tables.sh"));
  if (!match) throw new Error("USER_TABLES not found in scripts/backup-user-tables.sh");
  return match[1]!.split(/\s+/).filter(Boolean);
}

/**
 * Tables the dump leaves out on purpose. A new table belongs here only when a
 * lost database can get its rows back some other way, or does not need them.
 */
const NOT_DUMPED: Record<string, string> = {
  // Seeded by the migrations.
  games: "seeded by a migration",
  // Rebuilt by the nightly ingests from their sources.
  sets: "re-ingested from Scryfall and punk-records",
  formats: "re-ingested with the card data",
  card_identities: "re-ingested; the identity map CSV carries the id remap",
  card_printings: "re-ingested; a printing's id is its source id",
  legalities: "re-ingested with the card data",
  combos: "re-ingested from Commander Spellbook",
  combo_pieces: "re-ingested from Commander Spellbook",
  tournaments: "re-ingested from Topdeck and Limitless",
  tournament_standings: "re-ingested from Topdeck and Limitless",
  commander_card_stats: "rebuilt from the tournament ingest",
  commander_stats: "rebuilt from the tournament ingest",
  ingest_runs: "run history of the ingests, not user data",
  // Short-lived, or saved another way.
  rate_limit_counters: "counters that expire within a day",
  sessions: "people sign in again after a restore",
  verifications: "short-lived OAuth state",
  accounts: "saved as the account-links CSV, without the OAuth tokens",
};

describe("the nightly backup's table list", () => {
  it("places every table of the schema: in the dump, or left out with a reason", () => {
    const dumped = new Set(backupTables());
    const unplaced = schemaTables.filter((name) => !dumped.has(name) && !(name in NOT_DUMPED));
    expect(unplaced).toEqual([]);
  });

  it("names no table twice and none that is also left out", () => {
    const dumped = backupTables();
    expect(new Set(dumped).size).toBe(dumped.length);
    expect(dumped.filter((name) => name in NOT_DUMPED)).toEqual([]);
  });

  it("names only tables the schema has", () => {
    const known = new Set(schemaTables);
    expect(backupTables().filter((name) => !known.has(name))).toEqual([]);
    expect(Object.keys(NOT_DUMPED).filter((name) => !known.has(name))).toEqual([]);
  });

  it("holds the user tables, the first full list among them", () => {
    expect(backupTables()).toEqual([
      "users",
      "decks",
      "deck_folders",
      "deck_cards",
      "deck_versions",
      "deck_likes",
      "deck_bookmarks",
      "collections",
      "precon_products",
      "deck_games",
      "deck_baselines",
    ]);
  });
});

describe("the restore drill", () => {
  const drill = read(".github/workflows/restore-drill.yml");

  it("checks the journal and the first full list when the dump holds them", () => {
    expect(drill).toContain("to_regclass('public.deck_games')");
    expect(drill).toContain("to_regclass('public.deck_baselines')");
  });

  it("proves a first list's deck and its cards against the identity map, and fails on a dangling one", () => {
    const start = drill.indexOf("to_regclass('public.deck_baselines')");
    const block = drill.slice(start, drill.indexOf("restore drill PASSED", start));
    expect(block).toContain("LEFT JOIN decks d ON d.id = b.deck_id");
    expect(block).toContain("jsonb_array_elements(b.cards)");
    expect(block).toContain("LEFT JOIN identity_map m ON m.id = f.cid");
    expect(block).toMatch(
      /\[ "\$BASELINE_DANGLING" = "0" \] \|\| \{ echo "FAIL: [^"]+"; exit 1; \}/,
    );
  });
});
