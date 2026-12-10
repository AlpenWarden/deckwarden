// @vitest-environment node
/**
 * GET /api/cards/[id]/printings: the capped list as it has been since W5,
 * and the one-printing lookup behind `?id=` (LATER row 88: a `?printing=`
 * deep link to a printing past the cap had nowhere to come from). The real
 * drizzle builders run over a fake postgres.js client, so what each request
 * reads, in which order and under which cache header is what is pinned.
 */
import { drizzle } from "drizzle-orm/postgres-js";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as schema from "@/db/schema";
import { API_PRINTINGS_CAP } from "@/lib/cards/printings";

let statements: { sql: string; params: unknown[] }[] = [];
let answers: unknown[][][] = [];

const fakeClient = {
  options: { parsers: {}, serializers: {} },
  unsafe(sql: string, params: unknown[] = []) {
    statements.push({ sql, params });
    const rows = answers.shift() ?? [];
    return { values: async () => rows, then: undefined };
  },
};
const fakeDb = drizzle(fakeClient as never, { schema });

vi.mock("@/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/db")>()),
  getDb: () => fakeDb,
}));

const { GET } = await import("./route");

const CARD = "11111111-1111-4111-8111-111111111111";
const ALPHA = "22222222-2222-4222-8222-222222222222";
const NEWEST = "33333333-3333-4333-8333-333333333333";
const HIT = "public, s-maxage=3600, stale-while-revalidate=86400";
const MISS = "public, s-maxage=3600, stale-while-revalidate=3600";

function call(id = CARD, query = "") {
  const request = new NextRequest(`http://localhost/api/cards/${id}/printings${query}`);
  return GET(request, { params: Promise.resolve({ id }) });
}

/** A printing select's row, in column order. */
function printingRow(id: string, setCode: string, setName: string, number: string, date: string) {
  return [id, setCode, setName, number, "common", date, false, false, { usd: "1.50" }, null];
}

const alphaRow = () => printingRow(ALPHA, "lea", "Limited Edition Alpha", "294", "1993-08-05");
const ALPHA_SLIM = {
  id: ALPHA,
  setCode: "lea",
  setName: "Limited Edition Alpha",
  collectorNumber: "294",
  rarity: "common",
  year: 1993,
  isDefault: false,
  hasBack: false,
  usd: "1.50",
  usdFoil: null,
};

beforeEach(() => {
  statements = [];
  answers = [];
});

describe("GET /api/cards/[id]/printings, the capped list", () => {
  it("answers the newest rows up to the cap, the whole count and the truncated flag, for the CDN to keep an hour", async () => {
    answers = [
      [[CARD]],
      [printingRow(NEWEST, "fdn", "Foundations", "280", "2024-11-15"), alphaRow()],
      [[837]],
    ];
    const res = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(HIT);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(["printings", "total", "truncated"]);
    expect(body.total).toBe(837);
    expect(body.truncated).toBe(true);
    expect(body.printings).toHaveLength(2);
    expect(body.printings[1]).toEqual(ALPHA_SLIM);

    // The card, then the capped window and the count: three reads, and the
    // window is the card's own printings, newest first, never one id's.
    expect(statements).toHaveLength(3);
    const window = statements[1];
    expect(window.sql).toContain('"card_printings"."card_identity_id" = ');
    expect(window.sql).toContain('"card_printings"."is_removed" = ');
    expect(window.sql).toMatch(/order by .*"released_at" desc nulls last/);
    expect(window.sql).not.toContain('"card_printings"."id" = ');
    expect(window.params).toContain(API_PRINTINGS_CAP);
  });

  it("a card with fewer printings than the cap is not truncated", async () => {
    answers = [[[CARD]], [alphaRow()], [[1]]];
    const body = await (await call()).json();
    expect(body).toEqual({ printings: [ALPHA_SLIM], total: 1, truncated: false });
  });

  it("a malformed card id is a 400 with no cache header and no read", async () => {
    const res = await call("not-a-card");
    expect(res.status).toBe(400);
    expect(res.headers.get("cache-control")).toBeNull();
    expect(statements).toEqual([]);
  });

  it("an unknown or removed card is a 404 under the miss cache, after one read", async () => {
    answers = [[]];
    const res = await call();
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe(MISS);
    expect(statements).toHaveLength(1);
    expect(statements[0].sql).toContain('"card_identities"."is_removed" = ');
  });
});

describe("GET /api/cards/[id]/printings?id=, one printing (LATER row 88)", () => {
  it("answers the one printing when it is this card's, under the list's cache header, in two reads", async () => {
    answers = [[[CARD]], [alphaRow()]];
    const res = await call(CARD, `?id=${ALPHA}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(HIT);
    await expect(res.json()).resolves.toEqual({ printing: ALPHA_SLIM });

    expect(statements).toHaveLength(2);
    const lookup = statements[1];
    // Ownership is the statement's own condition: the printing's id AND the
    // card's id AND not removed, so another card's printing is never a row.
    expect(lookup.sql).toContain('"card_printings"."id" = ');
    expect(lookup.sql).toContain('"card_printings"."card_identity_id" = ');
    expect(lookup.sql).toContain('"card_printings"."is_removed" = ');
    expect(lookup.params).toEqual(expect.arrayContaining([ALPHA, CARD, false]));
    expect(lookup.sql).not.toContain("count(");
  });

  it("a printing the card does not own, a removed one or an unknown one is a 404 under the miss cache", async () => {
    answers = [[[CARD]], []];
    const res = await call(CARD, `?id=${NEWEST}`);
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe(MISS);
    const body = await res.json();
    expect(body).toEqual({ error: "Printing not found for this card" });
    expect(statements).toHaveLength(2);
    expect(statements[1].params).toEqual(expect.arrayContaining([NEWEST, CARD]));
  });

  it("an unknown card is the list's 404, before any printing is read", async () => {
    answers = [[]];
    const res = await call(CARD, `?id=${ALPHA}`);
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe(MISS);
    await expect(res.json()).resolves.toEqual({ error: "Card not found" });
    expect(statements).toHaveLength(1);
  });

  it.each(["?id=", "?id=lea-294", `?id=${ALPHA}'--`])(
    "%s is a 400 with no cache header and no read",
    async (query) => {
      const res = await call(CARD, query);
      expect(res.status).toBe(400);
      expect(res.headers.get("cache-control")).toBeNull();
      expect(statements).toEqual([]);
    },
  );
});
