// @vitest-environment node
/**
 * GET /api/cards/search (X4a's pins): the statements it sends and the body it
 * answers, through the REAL drizzle builders over a fake postgres.js client
 * (X2's pattern). Without `set` the SQL is pinned VERBATIM as it was before
 * X4a (captured from 69636a4's route) and the rows carry no `printingId` —
 * with the byte comparison of live responses, this is the "without a set,
 * nothing changes" contract. With a set: the in-set printing's derived
 * table, the translator's EXISTS, `sort=number`, `printingId` on the wire,
 * and the one extra statement that words an empty answer's warning.
 *
 * CARD-FLIP-EDITOR moved the verbatim pins by one column: every statement
 * also reads the joined printing's `has_back`, after `image_override`, and a
 * row whose printing has a back carries `hasBack: true` after `image`. A row
 * without one has the keys it had (the list below is unchanged).
 */
import { drizzle } from "drizzle-orm/postgres-js";
import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as schema from "@/db/schema";
import { TOKEN_DOC } from "@/lib/cards/tokens";

interface Statement {
  sql: string;
  params: unknown[];
}
let statements: Statement[] = [];
let answers: unknown[][][] = [];

const fakeClient = {
  options: { parsers: {}, serializers: {} },
  unsafe(sql: string, params: unknown[]) {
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

// The limiter at its seam (S4, M6): its keys and order are pinned below; the
// counting itself is src/lib/rate-limit-enforce.test.ts's.
const limiter = { calls: [] as string[][], answer: null as NextResponse | null };
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limit")>()),
  enforceRateLimit: async (limits: { key: string }[]) => {
    limiter.calls.push(limits.map((l) => l.key));
    return limiter.answer;
  },
}));

const { GET } = await import("./route");

const SELECT_CARD = `select "card_identities"."id", "card_identities"."name", "card_identities"."external_key", "card_identities"."primary_type", "card_identities"."cost_value", "card_identities"."colors_mask", "card_identities"."ci_mask", "card_identities"."cheapest_usd", "card_identities"."popularity", "card_identities"."is_leader_candidate", "card_identities"."is_preview", "card_identities"."attrs"`;

/**
 * /cards' first request before X4a — 69636a4's statement, verbatim, plus
 * `has_back` (CARD-FLIP-EDITOR) and the unique last key (DESIGN-ARCH finding 7).
 */
const CARDS_FIRST_PAGE = `${SELECT_CARD}, "card_printings"."id", "card_printings"."image_override", "card_printings"."has_back", count(*) over()::int from "card_identities" left join "card_printings" on ("card_printings"."card_identity_id" = "card_identities"."id" and "card_printings"."is_default" = $1) where ("card_identities"."game_id" = $2 and "card_identities"."is_removed" = $3 and NOT ("card_identities"."attrs" @> $4::jsonb)) order by "card_identities"."popularity" ASC NULLS LAST, "card_identities"."name_norm", "card_identities"."external_key" limit $5`;

/** The editor's One Piece id pass (`OP01-02`) before X4a, verbatim, plus `has_back` (CARD-FLIP-EDITOR). */
const OP_ID_PASS = `${SELECT_CARD}, "card_printings"."id", "card_printings"."image_override", "card_printings"."has_back", count(*) over()::int from "card_identities" left join "card_printings" on ("card_printings"."card_identity_id" = "card_identities"."id" and "card_printings"."is_default" = $1) where ("card_identities"."game_id" = $2 and "card_identities"."is_removed" = $3 and NOT ("card_identities"."attrs" @> $4::jsonb) and "card_identities"."external_key" LIKE $5) order by "card_identities"."external_key" ASC, "card_identities"."name_norm" limit $6`;

/** The token search's namesake order (DECK-TOKENS): P/T, then colors. */
const TOKEN_NAMESAKES = `("card_identities"."attrs"->>'power_num')::int ASC NULLS LAST, ("card_identities"."attrs"->>'toughness_num')::int ASC NULLS LAST, "card_identities"."colors_mask" ASC`;

const PRINTING = "f791876a-f3fb-45b8-90a9-af846d8b8f74";

/** A card row in the select's column order. */
function row(r: {
  id: string;
  name: string;
  popularity?: number | null;
  printingId?: string | null;
  hasBack?: boolean | null;
  total?: number;
}): unknown[] {
  return [
    r.id,
    r.name,
    `key-${r.id}`,
    "Land",
    0,
    0,
    0,
    "0.25",
    r.popularity ?? null,
    false,
    false,
    { type_line: "Basic Land — Forest" },
    r.printingId ?? null,
    null,
    r.hasBack ?? (r.printingId ? false : null),
    r.total ?? 1,
  ];
}

async function get(query: string, headers: Record<string, string> = {}) {
  const res = await GET(new NextRequest(`http://localhost/api/cards/search?${query}`, { headers }));
  return { res, body: await res.json() };
}

beforeEach(() => {
  statements = [];
  answers = [];
  limiter.calls = [];
  limiter.answer = null;
});

describe("GET /api/cards/search — the limiter and the bounds (S4, M6)", () => {
  it("consumes the caller's IP buckets before the query string is even parsed; a 429 runs nothing", async () => {
    limiter.answer = NextResponse.json({ error: "Too many requests" }, { status: 429 });
    const { res } = await get("game=mtg&limit=nope", { "x-forwarded-for": "203.0.113.9" });
    expect(res.status).toBe(429);
    expect(limiter.calls).toEqual([
      ["card-search:ip:203.0.113.9", "card-search:ip-hour:203.0.113.9"],
    ]);
    expect(statements).toEqual([]);
  });

  it("every honest request passes through the same buckets, once", async () => {
    await get("game=mtg&limit=60", { "x-forwarded-for": "203.0.113.9" });
    expect(limiter.calls).toEqual([
      ["card-search:ip:203.0.113.9", "card-search:ip-hour:203.0.113.9"],
    ]);
    expect(statements).toHaveLength(1);
  });

  it("a 300-character name is a 400 naming the bound, with no statement", async () => {
    const { res, body } = await get(`game=mtg&name=${"a".repeat(300)}&limit=60`);
    expect(res.status).toBe(400);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(body).toEqual({
      error: "Invalid query",
      issues: ["name: 300 characters, the limit is 200"],
    });
    expect(statements).toEqual([]);
  });

  it("21 types is a 400; 20 run", async () => {
    const twenty = Array.from({ length: 20 }, (_, i) => `T${i}`);
    const { res } = await get(`game=mtg&type=${[...twenty, "T20"].join(",")}`);
    expect(res.status).toBe(400);
    expect(statements).toEqual([]);
    const ok = await get(`game=mtg&type=${twenty.join(",")}`);
    expect(ok.res.status).toBe(200);
    expect(statements).toHaveLength(1);
  });

  it("a One Piece id-shaped name never reaches the translator, so it cannot be refused", async () => {
    const { res } = await get("game=optcg&name=OP01-02&limit=20");
    expect(res.status).toBe(200);
  });
});

describe("GET /api/cards/search — without a set, what it was", () => {
  it("/cards' first request: the same statement, the same params, one statement", async () => {
    await get("game=mtg&limit=60");
    expect(statements).toHaveLength(1);
    expect(statements[0].sql).toBe(CARDS_FIRST_PAGE);
    expect(statements[0].params).toEqual([true, 1, false, TOKEN_DOC, 60]);
  });

  it("never a token (DECK-TOKENS); tokens=1 asks for the catalog instead, ties broken by P/T, colors and id", async () => {
    await get("game=mtg&limit=12&tokens=1");
    expect(statements[0].sql).toBe(
      CARDS_FIRST_PAGE.replace(
        'NOT ("card_identities"."attrs" @> $4::jsonb)',
        '"card_identities"."attrs" @> $4::jsonb',
      ).replace(
        '"card_identities"."name_norm", "card_identities"."external_key" limit $5',
        `"card_identities"."name_norm", ${TOKEN_NAMESAKES}, "card_identities"."id" limit $5`,
      ),
    );
    expect(statements[0].params).toEqual([true, 1, false, TOKEN_DOC, 12]);
    const bad = await get("game=mtg&tokens=yes");
    expect(bad.res.status).toBe(400);
  });

  it("a named token search (sort=best) orders namesakes by P/T and colors ahead of the card number, and nothing after", async () => {
    await get("game=mtg&limit=12&tokens=1&name=elemental&sort=best");
    expect(statements[0].sql).toContain(
      `"card_identities"."name_norm" ASC, ${TOKEN_NAMESAKES}, "card_identities"."external_key" ASC, "card_identities"."name_norm" limit $`,
    );
    // A card search's best order is the name matcher's own, untouched.
    await get("game=mtg&limit=12&name=elemental&sort=best");
    expect(statements.at(-1)?.sql).toContain(
      `"card_identities"."name_norm" ASC, "card_identities"."external_key" ASC, "card_identities"."name_norm" limit $`,
    );
  });

  it("the One Piece id pass, with or without a `set` (One Piece declares no set field)", async () => {
    await get("game=optcg&format=standard&name=OP01-02&limit=20");
    await get("game=optcg&format=standard&name=OP01-02&limit=20&set=op01");
    expect(statements.map((s) => s.sql)).toEqual([OP_ID_PASS, OP_ID_PASS]);
    expect(statements[1].params).toEqual([true, 2, false, TOKEN_DOC, "OP01-02%", 20]);
  });

  it("the rows carry no printingId; the image is the default printing's", async () => {
    answers = [[row({ id: "forest", name: "Forest", printingId: PRINTING })]];
    const { body, res } = await get("game=mtg&limit=60");
    expect(res.headers.get("cache-control")).toBe(
      "public, s-maxage=300, stale-while-revalidate=3600",
    );
    expect(Object.keys(body.results[0])).toEqual([
      "id",
      "name",
      "externalKey",
      "primaryType",
      "costValue",
      "colorsMask",
      "ciMask",
      "popularity",
      "isLeaderCandidate",
      "isPreview",
      "attrs",
      "cheapestUsd",
      "legality",
      "image",
    ]);
    expect(body.results[0].image).toBe(
      `https://cards.scryfall.io/normal/front/f/7/${PRINTING}.jpg`,
    );
    expect(body).not.toHaveProperty("warnings");
  });

  it("a printing with a back says so after image, and only then: no key on a single-faced card or a card with no printing (CARD-FLIP-EDITOR)", async () => {
    answers = [
      [
        row({ id: "etali", name: "Etali, Primal Conqueror", printingId: PRINTING, hasBack: true }),
        row({ id: "forest", name: "Forest", printingId: PRINTING, hasBack: false }),
        row({ id: "ghost", name: "No Printing", printingId: null }),
      ],
    ];
    const { body } = await get("game=mtg&limit=60");
    const [etali, forest, ghost] = body.results;
    expect(Object.keys(etali).slice(-2)).toEqual(["image", "hasBack"]);
    expect(etali.hasBack).toBe(true);
    for (const plain of [forest, ghost]) {
      expect(plain).not.toHaveProperty("hasBack");
      expect(Object.keys(plain).at(-1)).toBe("image");
    }
    expect(ghost.image).toBeNull();
    // The single-faced row is, byte for byte, the row the wire always sent.
    expect(JSON.stringify(forest)).toBe(
      JSON.stringify({
        id: "forest",
        name: "Forest",
        externalKey: "key-forest",
        primaryType: "Land",
        costValue: 0,
        colorsMask: 0,
        ciMask: 0,
        popularity: null,
        isLeaderCandidate: false,
        isPreview: false,
        attrs: { type_line: "Basic Land — Forest" },
        cheapestUsd: 0.25,
        legality: [],
        image: `https://cards.scryfall.io/normal/front/f/7/${PRINTING}.jpg`,
      }),
    );
  });

  it("every order ends on a key that is unique in a game (DESIGN-ARCH finding 7)", async () => {
    // The search statement is the request's first (an empty scoped answer sends one more).
    const tail = async (query: string) => {
      statements = [];
      await get(query);
      return statements[0].sql.match(/order by (.*) limit \$\d+(?: offset \$\d+)?$/)![1];
    };
    const NAME = `"card_identities"."name_norm"`;
    const KEY = `"card_identities"."external_key"`;
    // The name, then the printed card id: namesakes hold one place.
    for (const query of [
      "game=mtg",
      "game=mtg&sort=name&dir=desc",
      "game=mtg&sort=mv",
      "game=mtg&sort=price&dir=desc",
      "game=mtg&sort=pop",
      "game=mtg&text=draw+a+card",
      "game=optcg&sort=name&offset=60",
      "game=optcg&name=luffy",
      "game=mtg&set=blb&sort=number",
    ]) {
      expect(await tail(query), query).toMatch(new RegExp(`, ${NAME}, ${KEY}$`));
    }
    // Already unique, so nothing is added: the id pass and `best` end on the
    // printed card id themselves, a token request on the id.
    expect(await tail("game=optcg&name=OP01-02")).toBe(`${KEY} ASC, ${NAME}`);
    expect(await tail("game=mtg&name=opt&sort=best")).toMatch(new RegExp(`${KEY} ASC, ${NAME}$`));
    expect(await tail("game=mtg&tokens=1&sort=name")).toMatch(/"card_identities"\."id"$/);
  });

  it("sort=number with no set is the default order (it needs a set's printing to mean anything)", async () => {
    await get("game=mtg&limit=60&sort=number");
    expect(statements[0].sql).toBe(CARDS_FIRST_PAGE);
  });
});

describe("GET /api/cards/search — a set scope", () => {
  it("one statement: the in-set printing LEFT JOINed, the translator's EXISTS, collector-number order; rows carry printingId", async () => {
    answers = [
      [
        row({ id: "banishing", name: "Banishing Light", printingId: "p-001", total: 279 }),
        row({ id: "forest", name: "Forest", printingId: PRINTING, total: 279 }),
      ],
    ];
    const { body } = await get("game=mtg&limit=60&set=BLB&sort=number");
    expect(statements).toHaveLength(1);
    const [s] = statements;
    expect(s.sql).toContain(`left join (select distinct on ("in_set_printing"."card_identity_id")`);
    expect(s.sql).toContain(`) "in_set" on "in_set"."card_identity_id" = "card_identities"."id"`);
    expect(s.sql).toContain(
      `"in_set"."id", "in_set"."image_override", "in_set"."has_back", count(*) over()::int`,
    );
    expect(s.sql).toContain(`exists (select 1 from "card_printings" "set_printing"`);
    expect(s.sql).not.toContain(`"card_printings"."is_default"`);
    expect(s.sql).toMatch(
      /order by \(substring\("in_set"\."collector_number" from '\^\[0-9\]\+'\)\)::numeric ASC NULLS LAST, "in_set"\."collector_number" ASC, "in_set"\."id" ASC, "card_identities"\."name_norm", "card_identities"\."external_key" limit \$\d+$/,
    );
    // Every value bound; the code lowercased on both sides of the join.
    expect(s.params.filter((p) => p === "blb")).toHaveLength(2);
    expect(s.sql).not.toContain("blb");
    expect(body.total).toBe(279);
    expect(body.results.map((r: { printingId: string }) => r.printingId)).toEqual([
      "p-001",
      PRINTING,
    ]);
    expect(Object.keys(body.results[1]).at(-1)).toBe("printingId");
    expect(body.results[1].image).toBe(
      `https://cards.scryfall.io/normal/front/f/7/${PRINTING}.jpg`,
    );
    expect(body).not.toHaveProperty("warnings");
  });

  it("the in-set printing's back, not the default's: hasBack sits between image and printingId (CARD-FLIP-EDITOR)", async () => {
    answers = [
      [
        row({ id: "sol", name: "Sol Ring", printingId: PRINTING, hasBack: true, total: 2 }),
        row({ id: "forest", name: "Forest", printingId: "p-002", hasBack: false, total: 2 }),
      ],
    ];
    const { body } = await get("game=mtg&limit=60&set=sld");
    expect(Object.keys(body.results[0]).slice(-3)).toEqual(["image", "hasBack", "printingId"]);
    expect(body.results[0].hasBack).toBe(true);
    expect(Object.keys(body.results[1]).slice(-2)).toEqual(["image", "printingId"]);
  });

  it("the strip's request: sort=pop, limit 12, still the set's printing", async () => {
    await get("game=mtg&limit=12&set=emn&sort=pop");
    expect(statements[0].sql).toContain(`"in_set"."id"`);
    expect(statements[0].sql).toMatch(
      /order by "card_identities"\."popularity" ASC NULLS LAST, "card_identities"\."name_norm", "card_identities"\."external_key" limit \$\d+$/,
    );
    expect(statements[0].params.at(-1)).toBe(12);
  });

  it("a set and a name: the name's filter and the dropdown's order (sort=best), inside the set", async () => {
    await get("game=mtg&limit=60&name=for&set=blb&sort=best");
    const [s] = statements;
    expect(s.sql).toContain(`"card_identities"."name_norm" LIKE $`);
    expect(s.sql).toContain(`exists (select 1 from "card_printings" "set_printing"`);
    expect(s.sql).toContain(`order by CASE WHEN "card_identities"."name_norm" = $`);
  });

  it("an empty answer asks the sets table why: unknown, digital-only, unreleased — or says nothing for a released set", async () => {
    const cases: [unknown[][], string[] | undefined][] = [
      [[], [`set: no set has the code "zzz"`]],
      [[[true, false]], [`set: "zzz" is a digital-only set`]],
      [[[false, false]], [`set: "zzz" is not released yet`]],
      [[[false, null]], [`set: "zzz" is not released yet`]],
      [[[false, true]], undefined],
    ];
    for (const [status, warnings] of cases) {
      statements = [];
      answers = [[], status];
      const { body } = await get("game=mtg&limit=60&set=zzz");
      expect(statements).toHaveLength(2);
      expect(statements[1].sql).toBe(
        `select "digital", (NOT "sets"."digital" AND "sets"."released_at" <= (now() AT TIME ZONE 'UTC')::date) from "sets" where ("sets"."game_id" = $1 and "sets"."code" = $2) limit $3`,
      );
      expect(statements[1].params).toEqual([1, "zzz", 1]);
      expect(body).toMatchObject({ results: [], total: 0 });
      expect(body.warnings).toEqual(warnings);
    }
  });

  it("a malformed code: one statement that matches nothing, and a warning — never every card", async () => {
    const { body } = await get("game=mtg&limit=60&set=bl%25b");
    expect(statements).toHaveLength(1);
    expect(statements[0].sql).toContain(
      `"card_identities"."is_removed" = $3 and NOT ("card_identities"."attrs" @> $4::jsonb) and false)`,
    );
    expect(statements[0].sql).not.toContain("in_set");
    expect(body.warnings).toEqual([`set: "bl%b" is not a set code`]);
    expect(body.results[0] ?? null).toBeNull();
  });
});
