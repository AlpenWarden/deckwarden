// @vitest-environment node
/**
 * The `game` field, route by route: what each of the eleven routes that take
 * one answers for every spelling of it. Written against the routes while
 * each still spelled its own `z.enum(["mtg", "optcg"])` and unchanged since,
 * so it is the record that moving them onto one list of playable games
 * (src/lib/games/playable-ids.ts) changed no answer:
 *
 * - both playable games reach the handler, and the handler acts on the one
 *   that was sent;
 * - where the field has a default, leaving it out is Magic, statement for
 *   statement; where it is required, leaving it out is the refusal;
 * - any other spelling is the 400 the route always sent, byte for byte, and
 *   under the cache header it always carried (four of the routes send that
 *   400 with none). `azuki` is among them: it is seeded and typed
 *   (`GameId`) and has no adapter, so no route takes it.
 *
 * Through the REAL drizzle builders over a fake postgres.js client that
 * answers no rows (the X5 pattern); the session and the limiter are
 * stand-ins at their module seams. No database is read, so "accepted" shows
 * as whatever the handler does next with nothing found.
 */
import { drizzle } from "drizzle-orm/postgres-js";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import * as schema from "@/db/schema";
import { GAME_ID } from "@/db/seed-data";

interface Statement {
  sql: string;
  params: unknown[];
}
let statements: Statement[] = [];

const fakeClient = {
  options: { parsers: {}, serializers: {} },
  unsafe(sql: string, params: unknown[]) {
    statements.push({ sql, params });
    return { values: async () => [], then: undefined };
  },
};
const fakeDb = drizzle(fakeClient as never, { schema });

vi.mock("@/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/db")>()),
  getDb: () => fakeDb,
}));
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limit")>()),
  enforceRateLimit: async () => null,
}));
vi.mock("@/lib/auth", () => ({ getSessionUserId: async () => null }));

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";

/** Leaves the field out of the request. */
const MISSING = Symbol("missing");
type GameInput = string | number | null | typeof MISSING;

/**
 * The refusal's one issue as zod words it, and the body around it: the bytes
 * every one of these routes sends for a game it does not take.
 */
const ISSUE =
  '{"code":"invalid_value","values":["mtg","optcg"],"path":["game"],"message":"Invalid option: expected one of \\"mtg\\"|\\"optcg\\""}';
const refusal = (error: "Invalid query" | "Invalid body") =>
  `{"error":"${error}","issues":[${ISSUE}]}`;

type Handler = (request: NextRequest) => Promise<Response>;

interface Accepted {
  status: number;
  /** The whole body, or how it begins where the rest is not the game's to pin. */
  body: string | RegExp;
  /** Statements sent before the answer. */
  statements: number;
}

interface RouteCase {
  name: string;
  method: "GET" | "POST";
  path: string;
  load: () => Promise<Handler>;
  /** The rest of a request the route would otherwise accept. */
  rest: Record<string, unknown>;
  /** Whether the field has a default (always Magic) or is required. */
  defaulted: boolean;
  /** The refusal's `error` and the `Cache-Control` it is sent under (null = none). */
  refused: { error: "Invalid query" | "Invalid body"; cache: string | null };
  mtg: Accepted;
  optcg: Accepted;
}

const ROUTES: RouteCase[] = [
  {
    name: "GET /api/combos/complete",
    method: "GET",
    path: "/api/combos/complete",
    load: async () => (await import("./combos/complete/route")).GET,
    rest: { ids: A },
    defaulted: false,
    refused: { error: "Invalid query", cache: "no-store" },
    // The freshness half carries the time of the read; the game's part is that there is one.
    mtg: { status: 200, body: /^\{"combos":\[\],"freshness":\{"readAt":"/, statements: 2 },
    optcg: { status: 400, body: '{"error":"No bracket read for this game"}', statements: 0 },
  },
  {
    name: "GET /api/cards/suggest",
    method: "GET",
    path: "/api/cards/suggest",
    load: async () => (await import("./cards/suggest/route")).GET,
    rest: { q: "sol" },
    defaulted: true,
    refused: { error: "Invalid query", cache: null },
    mtg: { status: 200, body: '{"q":"sol","results":[]}', statements: 1 },
    optcg: { status: 200, body: '{"q":"sol","results":[]}', statements: 1 },
  },
  {
    name: "GET /api/cards/options",
    method: "GET",
    path: "/api/cards/options",
    load: async () => (await import("./cards/options/route")).GET,
    rest: { field: "traits" },
    defaulted: true,
    refused: { error: "Invalid query", cache: null },
    // Traits are One Piece's field: Magic declares none by that name.
    mtg: { status: 404, body: '{"error":"No distinct-options field \\"traits\\""}', statements: 0 },
    optcg: { status: 200, body: '{"options":[]}', statements: 1 },
  },
  {
    name: "POST /api/cards/resolve",
    method: "POST",
    path: "/api/cards/resolve",
    load: async () => (await import("./cards/resolve/route")).POST,
    rest: { names: ["Sol Ring"] },
    defaulted: true,
    refused: { error: "Invalid body", cache: "no-store" },
    mtg: {
      status: 200,
      body: '{"results":[{"input":"Sol Ring","match":null,"suggestions":[]}]}',
      statements: 3,
    },
    optcg: {
      status: 200,
      body: '{"results":[{"input":"Sol Ring","match":null,"suggestions":[]}]}',
      statements: 3,
    },
  },
  {
    name: "GET /api/cards/search",
    method: "GET",
    path: "/api/cards/search",
    load: async () => (await import("./cards/search/route")).GET,
    rest: { name: "sol" },
    defaulted: true,
    refused: { error: "Invalid query", cache: null },
    mtg: { status: 200, body: '{"results":[],"total":0,"limit":50,"offset":0}', statements: 1 },
    optcg: { status: 200, body: '{"results":[],"total":0,"limit":50,"offset":0}', statements: 1 },
  },
  {
    name: "POST /api/recommendations",
    method: "POST",
    path: "/api/recommendations",
    load: async () => (await import("./recommendations/route")).POST,
    rest: { format: "commander", leaderIds: [A] },
    defaulted: false,
    refused: { error: "Invalid body", cache: "no-store" },
    mtg: {
      status: 400,
      body: `{"error":"Unknown card ids for this game","issues":["${A}"]}`,
      statements: 1,
    },
    optcg: { status: 400, body: '{"error":"No recommendations for optcg"}', statements: 0 },
  },
  {
    name: "POST /api/decks",
    method: "POST",
    path: "/api/decks",
    load: async () => (await import("./decks/route")).POST,
    rest: { format: "nope" },
    defaulted: false,
    refused: { error: "Invalid body", cache: "no-store" },
    mtg: {
      status: 400,
      body: '{"error":"Unknown format \\"nope\\" for game \\"mtg\\""}',
      statements: 0,
    },
    optcg: {
      status: 400,
      body: '{"error":"Unknown format \\"nope\\" for game \\"optcg\\""}',
      statements: 0,
    },
  },
  {
    name: "POST /api/decks/autofill",
    method: "POST",
    path: "/api/decks/autofill",
    load: async () => (await import("./decks/autofill/route")).POST,
    rest: { format: "nope", leaderIds: [A] },
    defaulted: false,
    refused: { error: "Invalid body", cache: "no-store" },
    mtg: { status: 400, body: '{"error":"Unknown format \\"nope\\" for mtg"}', statements: 0 },
    optcg: { status: 400, body: '{"error":"No autofill for optcg"}', statements: 0 },
  },
  {
    name: "GET /api/leaders/random",
    method: "GET",
    path: "/api/leaders/random",
    load: async () => (await import("./leaders/random/route")).GET,
    rest: {},
    defaulted: false,
    refused: { error: "Invalid query", cache: "no-store" },
    mtg: { status: 404, body: '{"error":"No legal leaders to sample for mtg"}', statements: 1 },
    optcg: { status: 404, body: '{"error":"No legal leaders to sample for optcg"}', statements: 1 },
  },
  {
    name: "GET /api/sets",
    method: "GET",
    path: "/api/sets",
    load: async () => (await import("./sets/route")).GET,
    rest: {},
    defaulted: true,
    refused: { error: "Invalid query", cache: null },
    mtg: { status: 200, body: '{"sets":[]}', statements: 1 },
    // One Piece declares no set field: the same empty list, with nothing read.
    optcg: { status: 200, body: '{"sets":[]}', statements: 0 },
  },
  {
    name: "POST /api/alternatives",
    method: "POST",
    path: "/api/alternatives",
    load: async () => (await import("./alternatives/route")).POST,
    rest: { format: "nope", leaderIds: [A], cardId: B, entries: [{ cardId: B, qty: 1 }] },
    defaulted: false,
    refused: { error: "Invalid body", cache: "no-store" },
    mtg: { status: 400, body: '{"error":"Unknown format \\"nope\\" for mtg"}', statements: 0 },
    optcg: { status: 400, body: '{"error":"No alternatives for optcg"}', statements: 0 },
  },
];

function request(route: RouteCase, game: GameInput): NextRequest {
  if (route.method === "GET") {
    const params = new URLSearchParams();
    if (game !== MISSING) params.set("game", String(game));
    for (const [key, value] of Object.entries(route.rest)) params.set(key, String(value));
    return new NextRequest(`http://localhost${route.path}?${params.toString()}`);
  }
  return new NextRequest(`http://localhost${route.path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(game === MISSING ? route.rest : { game, ...route.rest }),
  });
}

async function ask(route: RouteCase, game: GameInput) {
  const handler = await route.load();
  statements = [];
  const res = await handler(request(route, game));
  return {
    status: res.status,
    cache: res.headers.get("cache-control"),
    body: await res.text(),
    statements: [...statements],
  };
}

/** Spellings no route takes. A query string can only send text; a JSON body can send anything. */
const NOT_PLAYABLE: GameInput[] = ["azuki", "pokemon", "", "MTG"];
const NOT_TEXT: GameInput[] = [null, 7];

describe.each(ROUTES)("the `game` field of $name", (route) => {
  it.each(["mtg", "optcg"] as const)("takes %s, and the handler acts on it", async (game) => {
    const answer = await ask(route, game);
    const expected = route[game];
    expect(answer.status).toBe(expected.status);
    if (typeof expected.body === "string") expect(answer.body).toBe(expected.body);
    else expect(answer.body).toMatch(expected.body);
    expect(answer.statements).toHaveLength(expected.statements);
    expect(answer.body).not.toContain('"path":["game"]');
  });

  it("answers One Piece as One Piece: its words or its statements differ from Magic's", async () => {
    const mtg = await ask(route, "mtg");
    const optcg = await ask(route, "optcg");
    expect({ body: optcg.body, statements: optcg.statements }).not.toEqual({
      body: mtg.body,
      statements: mtg.statements,
    });
    // Where both read the database, each binds its own game's id.
    if (mtg.statements.length > 0 && optcg.statements.length > 0) {
      expect(mtg.statements.some((s) => s.params.includes(GAME_ID.mtg))).toBe(true);
      expect(optcg.statements.some((s) => s.params.includes(GAME_ID.optcg))).toBe(true);
    }
  });

  if (route.defaulted) {
    it("left out, the game is Magic: the same answer, statement for statement", async () => {
      const missing = await ask(route, MISSING);
      const mtg = await ask(route, "mtg");
      expect(missing).toEqual(mtg);
      expect(missing.status).toBe(route.mtg.status);
    });
  } else {
    it("left out, the game is refused: the field is required", async () => {
      const answer = await ask(route, MISSING);
      expect(answer.status).toBe(400);
      expect(answer.body).toBe(refusal(route.refused.error));
      expect(answer.cache).toBe(route.refused.cache);
      expect(answer.statements).toHaveLength(0);
    });
  }

  it.each(route.method === "POST" ? [...NOT_PLAYABLE, ...NOT_TEXT] : NOT_PLAYABLE)(
    "refuses %j with the 400 it always sent, before any statement",
    async (game) => {
      const answer = await ask(route, game);
      expect(answer.status).toBe(400);
      expect(answer.body).toBe(refusal(route.refused.error));
      expect(answer.cache).toBe(route.refused.cache);
      expect(answer.statements).toHaveLength(0);
    },
  );
});
