// @vitest-environment node
/**
 * GET /api/decks/[id]/versions (Y10, WAVE4 D10): each version carries the
 * games played with it — History's "Played 3 · 2–1" — from the journal's
 * one grouped count, and the response names the newest version's
 * playable-list hash so the dialog can hash the screen and say "No card
 * changes since vN". A newest version from before the hash is hashed here
 * and never stamped (a GET writes nothing). Real drizzle builders over a
 * fake postgres.js client that answers by statement (the reads run side
 * by side).
 *
 * POST /api/decks/[id]/versions (LATER row 294): "Save version" at route
 * level. The editor sends NO body, and the route reads that as `{}` through
 * `parseJsonBody`'s `emptyBody` option; the helper's reading is pinned in
 * src/lib/api/json.test.ts and the call site here (with the option taken off
 * the call, the first POST case answers 400 where it expects 201). Also held:
 * the gate's order around the write (the IP bucket, the ownership proof, the
 * per-deck bucket, all before the body is read), the refusals, the 50 cap's
 * 409, and the write itself as one transaction (the row lock, the live list,
 * the count, the bump, the insert). The client's `begin` marks where a
 * transaction opens and how it ends, and the limiter's upsert is answered by
 * the in-memory counters table (src/test/rate-limit-table.ts), so the REAL
 * gate, limiter and `saveVersion` run.
 */
import { getTableColumns } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as schema from "@/db/schema";
import { GAME_ID } from "@/db/seed-data";
import type { FrozenCard } from "@/lib/decks/diff";
import { playableListHash } from "@/lib/decks/list-hash";
import { deckFormat } from "@/lib/decks/deck-format";
import type { DeckRow } from "@/lib/decks/serialize";
import { createRateLimitTable } from "@/test/rate-limit-table";

interface Statement {
  sql: string;
  params: unknown[];
}
let statements: Statement[] = [];
let answer: (sql: string, params: unknown[]) => unknown[][] = () => [];
const counters = createRateLimitTable();
const fakeClient = {
  options: { parsers: {}, serializers: {} },
  unsafe(sql: string, params: unknown[]) {
    statements.push({ sql, params });
    const rows = counters.handles(sql) ? counters.answer(params) : answer(sql, params);
    return { values: async () => rows, then: undefined };
  },
  // A transaction on the same client, its edges marked: BEGIN, then COMMIT or ROLLBACK.
  begin: async (fn: (client: unknown) => Promise<unknown>) => {
    statements.push({ sql: "BEGIN", params: [] });
    try {
      const result = await fn(fakeClient);
      statements.push({ sql: "COMMIT", params: [] });
      return result;
    } catch (err) {
      statements.push({ sql: "ROLLBACK", params: [] });
      throw err;
    }
  },
};
const fakeDb = drizzle(fakeClient as never, { schema });
vi.mock("@/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/db")>()),
  getDb: () => fakeDb,
}));
const OWNER = "0b5a4f8e-1111-4222-8333-944445555666";
/** Who the session says is asking; null is signed out. */
let sessionUser: string | null = OWNER;
vi.mock("@/lib/auth", () => ({ getSessionUserId: async () => sessionUser }));

const { GET, POST } = await import("./route");

const DECK = "33333333-3333-4333-8333-333333333333";
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const COLUMNS = Object.keys(getTableColumns(schema.decks)) as (keyof DeckRow)[];
const deck: Record<string, unknown> = {
  id: DECK,
  publicId: "abcdefgh2345",
  gameId: GAME_ID.mtg,
  formatId: 1,
  userId: OWNER,
  claimToken: null,
  createdIp: null,
  name: "Atraxa Superfriends",
  description: null,
  notes: null,
  visibility: "public",
  kind: "user",
  leaderIds: [],
  ciMask: 0,
  folderId: null,
  forkedFromDeckId: null,
  currentVersion: 3,
  likesCount: 0,
  goals: null,
  hiddenTokens: null,
  preconDeckId: null,
  ownsPrecon: null,
  createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt: "2026-10-01T12:00:00.000Z",
};
const deckRow = COLUMNS.map((c) => deck[c]);
const LIVE: FrozenCard[] = [
  { cardId: U(1), zone: "commander", qty: 1, tags: [], printingId: null },
  { cardId: U(2), zone: "main", qty: 2, tags: ["Ramp"], printingId: null },
];
const AT = "2026-10-10T20:00:00.000Z";

/** Answers by statement: the deck, the versions list, the journal's counts, one version's cards. */
function answers(rows: {
  versions: unknown[][];
  cells: unknown[][];
  detail?: unknown[][];
}): (sql: string) => unknown[][] {
  return (sql) => {
    if (sql.includes('from "decks"')) return [deckRow];
    if (sql.includes("group by")) return rows.cells;
    if (sql.includes("jsonb_array_elements")) return rows.versions;
    if (sql.includes('from "deck_versions"')) return rows.detail ?? [];
    return [];
  };
}
const get = async () =>
  GET(new NextRequest(`http://localhost:3000/api/decks/${DECK}/versions`), {
    params: Promise.resolve({ id: DECK }),
  });

beforeEach(() => {
  statements = [];
  answer = () => [];
  counters.reset();
  sessionUser = OWNER;
});

describe("GET versions (Y10)", () => {
  it("each version's record from one grouped count; the newest version's hash; no per-row hash on the wire", async () => {
    answer = answers({
      versions: [
        [3, "Played Oct 10, 2026", "played", AT, 100, "h1:aaa"],
        [2, "post-FNM", "saved", AT, 100, "h1:bbb"],
        [1, null, "saved", AT, 99, "h1:ccc"],
      ],
      cells: [
        [3, 4, "win", 2],
        [3, 3, "loss", 1],
        [2, 4, "draw", 1],
        [null, 4, "win", 1],
      ],
    });
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const json = await res.json();
    expect(json.versions.map((v: { record: unknown }) => v.record)).toEqual([
      { games: 3, win: 2, loss: 1, draw: 0 },
      { games: 1, win: 0, loss: 0, draw: 1 },
      null,
    ]);
    expect(Object.keys(json.versions[0])).toEqual([
      "version",
      "note",
      "kind",
      "createdAt",
      "cardCount",
      "record",
    ]);
    expect(json).toMatchObject({
      currentVersion: 3,
      cap: 50,
      playedAllowance: 100,
      latestListHash: "h1:aaa",
    });
    // The deck, the versions list, the counts — and nothing written.
    expect(statements).toHaveLength(3);
    const cells = statements.find((s) => s.sql.includes("group by"))!;
    expect(cells.sql).toMatch(/from "deck_games" where "deck_games"\."deck_id" = \$1 group by/);
    expect(cells.params).toEqual([DECK]);
  });

  it("a newest version from before the hash is hashed here from its cards — never stamped", async () => {
    answer = answers({
      versions: [[1, null, "saved", AT, 3, null]],
      cells: [],
      detail: [[1, null, "saved", AT, LIVE]],
    });
    const json = await (await get()).json();
    expect(json.latestListHash).toBe(playableListHash(LIVE));
    expect(json.versions[0].record).toBeNull();
    expect(statements.some((s) => /^(update|insert|delete)/.test(s.sql))).toBe(false);
    expect(statements).toHaveLength(4);
  });

  it("an unhashed newest version is hashed with the deck's format: its Maybe rows left out (MAYBE-LIST, the owner's decision 2)", async () => {
    const parked = [
      ...LIVE,
      {
        cardId: "00000000-0000-4000-8000-000000000044",
        zone: "maybeboard",
        qty: 1,
        tags: [],
        printingId: null,
      },
    ];
    answer = answers({
      versions: [[1, null, "saved", AT, 3, null]],
      cells: [],
      detail: [[1, null, "saved", AT, parked]],
    });
    expect((await (await get()).json()).latestListHash).toBe(playableListHash(LIVE));
  });

  it("an older hash prefix counts as unhashed too", async () => {
    answer = answers({
      versions: [[2, null, "saved", AT, 3, "h0:old"]],
      cells: [],
      detail: [[2, null, "saved", AT, LIVE]],
    });
    expect((await (await get()).json()).latestListHash).toBe(playableListHash(LIVE));
  });

  it("no versions: no hash, and only the two reads", async () => {
    answer = answers({ versions: [], cells: [] });
    const json = await (await get()).json();
    expect(json).toMatchObject({ versions: [], latestListHash: null });
    expect(statements).toHaveLength(3);
  });
});

describe("POST versions — Save version (LATER row 294)", () => {
  const IP = "198.51.100.7";
  const TOKEN = "7a9b2c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6d";
  const IP_KEY = `deck-version:ip:${IP}`;
  const DECK_KEY = `deck-version:deck:${DECK}`;
  const FORMAT = deckFormat({ gameId: GAME_ID.mtg, formatId: 1 })!.format;

  /** The write's answers by statement; `row` is what the gate reads, `saved` the count the cap checks. */
  function writes(
    opts: { row?: Record<string, unknown> | null; saved?: number } = {},
  ): (sql: string, params: unknown[]) => unknown[][] {
    const row = opts.row === undefined ? deck : opts.row;
    return (sql) => {
      if (sql.endsWith("for update")) return [[DECK]];
      if (sql.includes('from "decks" where "decks"."id" = $1 limit $2')) {
        return row ? [COLUMNS.map((c) => row[c])] : [];
      }
      if (sql.includes('from "deck_cards" where "deck_cards"."deck_id" = $1 order by')) {
        return LIVE.map((c) => [c.cardId, c.zone, c.qty, c.tags, c.printingId]);
      }
      if (sql.startsWith('select count(*)::int from "deck_versions"')) return [[opts.saved ?? 3]];
      if (sql.startsWith('update "decks" set "current_version"')) return [[4, GAME_ID.mtg, 1]];
      if (sql.startsWith('insert into "deck_versions"')) return [];
      throw new Error(`unexpected statement: ${sql}`);
    };
  }
  /** One POST. `body` undefined sends none at all, as the editor's Save version does. */
  function post(
    opts: { id?: string; body?: string; headers?: Record<string, string> } = {},
  ): Promise<Response> {
    const id = opts.id ?? DECK;
    return POST(
      new NextRequest(`http://localhost:3000/api/decks/${id}/versions`, {
        method: "POST",
        headers: { "x-forwarded-for": IP, ...opts.headers },
        ...(opts.body === undefined ? {} : { body: opts.body }),
      }),
      { params: Promise.resolve({ id }) },
    );
  }
  /** Each statement as a short name, in the order it ran. */
  const steps = () =>
    statements.map(({ sql, params }) => {
      if (counters.handles(sql)) return `counter ${String(params[0]).split(":")[1]}`;
      if (sql.endsWith("for update")) return "lock";
      if (sql.includes('from "decks" where')) return "deck";
      if (sql.includes('from "deck_cards"')) return "live";
      if (sql.startsWith("select count(*)")) return "count";
      if (sql.startsWith('update "decks"')) return "bump";
      if (sql.startsWith('insert into "deck_versions"')) return "insert";
      return sql;
    });
  const inserted = () => statements.find((s) => s.sql.startsWith('insert into "deck_versions"'));

  it("no body at all is a plain save: 201, the version and its count, the cap, and one transaction", async () => {
    answer = writes();
    const res = await post();
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ version: 4, cardCount: 3, cap: 50 });
    // The IP bucket, the proof, the per-deck bucket; then the lock first
    // inside the transaction, the live list, the cap's count, the bump and
    // the frozen row.
    expect(steps()).toEqual([
      "counter ip",
      "deck",
      "counter deck",
      "BEGIN",
      "lock",
      "live",
      "count",
      "bump",
      "insert",
      "COMMIT",
    ]);
    // The frozen row: this deck, the bumped number, no note, the live list
    // as it stood, its playable-list hash by the deck's format, kind saved.
    const { params } = inserted()!;
    expect(params).toEqual([
      DECK,
      4,
      null,
      JSON.stringify(LIVE),
      playableListHash(LIVE, FORMAT),
      "saved",
    ]);
  });

  it("a JSON body's note is read and trimmed; a blank note is no note", async () => {
    answer = writes();
    const res = await post({
      body: JSON.stringify({ note: "  post-FNM  " }),
      headers: { "content-type": "application/json" },
    });
    expect(res.status).toBe(201);
    expect(inserted()!.params[2]).toBe("post-FNM");

    statements = [];
    expect((await post({ body: JSON.stringify({ note: "   " }) })).status).toBe(201);
    expect(inserted()!.params[2]).toBeNull();

    statements = [];
    expect((await post({ body: "{}" })).status).toBe(201);
    expect(inserted()!.params[2]).toBeNull();
  });

  it("a body that is not JSON is a 400 after both buckets, and nothing is written", async () => {
    answer = writes();
    for (const body of ["not json", "{", " "]) {
      statements = [];
      const res = await post({ body });
      expect(res.status).toBe(400);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toEqual({ error: "Body must be JSON" });
      // Every bucket runs before the body is read (P1.8): malformed spam spends quota.
      expect(steps()).toEqual(["counter ip", "deck", "counter deck"]);
    }
    expect(counters.count(IP_KEY)).toBe(3);
    expect(counters.count(DECK_KEY)).toBe(3);
  });

  it("a body the schema refuses is a 400 with its issues: a note past 200 characters, a note that is no string", async () => {
    answer = writes();
    const long = await post({ body: JSON.stringify({ note: "x".repeat(201) }) });
    expect(long.status).toBe(400);
    const json = await long.json();
    expect(json.error).toBe("Invalid body");
    expect(json.issues).toHaveLength(1);
    expect(json.issues[0]).toMatchObject({ code: "too_big", path: ["note"], maximum: 200 });

    const typed = await post({ body: JSON.stringify({ note: 7 }) });
    expect(typed.status).toBe(400);
    expect((await typed.json()).issues[0]).toMatchObject({ path: ["note"] });

    // 200 characters is inside the bound.
    expect((await post({ body: JSON.stringify({ note: "x".repeat(200) }) })).status).toBe(201);
    expect(statements.filter((s) => s.sql === "BEGIN")).toHaveLength(1);
  });

  it("at the 50 cap: 409 naming the fix and the cap, the transaction rolled back before any bump", async () => {
    answer = writes({ saved: 50 });
    const res = await post();
    expect(res.status).toBe(409);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      error: "This deck already has 50 versions. Delete an old one to save another.",
      cap: 50,
    });
    expect(steps().slice(3)).toEqual(["BEGIN", "lock", "live", "count", "ROLLBACK"]);

    // One under the cap still saves.
    statements = [];
    answer = writes({ saved: 49 });
    expect((await post()).status).toBe(201);
  });

  it("a guest's deck saves with its key and no session; without the key it is a 403", async () => {
    sessionUser = null;
    const guestDeck = { ...deck, userId: null, claimToken: TOKEN };
    answer = writes({ row: guestDeck });
    expect((await post({ headers: { "x-deck-token": TOKEN } })).status).toBe(201);

    statements = [];
    const res = await post();
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "You don't have edit access to this deck" });
    // A stranger spends their own address's bucket and never the deck's.
    expect(steps()).toEqual(["counter ip", "deck"]);
    expect(counters.count(DECK_KEY)).toBe(1);
    expect(counters.count(IP_KEY)).toBe(2);
  });

  it("someone else's deck: 403 when it is public, the unknown id's 404 when it is private or does not exist", async () => {
    sessionUser = "9c1d2e3f-aaaa-4bbb-8ccc-dddddddddddd";
    answer = writes();
    expect((await post()).status).toBe(403);

    answer = writes({ row: { ...deck, visibility: "private" } });
    const hidden = await post();
    expect(hidden.status).toBe(404);
    expect(await hidden.json()).toEqual({ error: "Deck not found" });

    answer = writes({ row: null });
    const missing = await post();
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "Deck not found" });

    expect(statements.some((s) => s.sql === "BEGIN")).toBe(false);
    expect(counters.keys()).toEqual([IP_KEY]);
  });

  it("an id that cannot be a deck is a 404 before any counter or statement", async () => {
    answer = writes();
    for (const id of ["not-a-uuid", "33333333-3333-4333-8333-33333333333"]) {
      const res = await post({ id });
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "Deck not found" });
    }
    expect(statements).toEqual([]);
    expect(counters.keys()).toEqual([]);
  });

  it("the limiter: at the address's cap the deck row is never read; at the deck's cap nothing is written", async () => {
    answer = writes();
    counters.seed(IP_KEY, 90, 60);
    const byAddress = await post();
    expect(byAddress.status).toBe(429);
    expect(steps()).toEqual(["counter ip"]);

    counters.reset();
    statements = [];
    counters.seed(DECK_KEY, 30, 60);
    const byDeck = await post();
    expect(byDeck.status).toBe(429);
    expect(steps()).toEqual(["counter ip", "deck", "counter deck"]);

    // One under each cap saves.
    counters.reset();
    counters.seed(IP_KEY, 89, 60);
    counters.seed(DECK_KEY, 29, 60);
    expect((await post()).status).toBe(201);
  });
});
