// @vitest-environment node
/**
 * The card writer (the 2026-11-30 design-and-architecture review's finding
 * 6): ONE statement that brings deck_cards to the submitted list by its
 * keyed difference and stamps the deck row — through the REAL drizzle
 * builders over a fake postgres.js client (versions.test.ts's pattern). The
 * statement is pinned whole, whitespace aside: which rows it deletes,
 * updates, inserts and leaves alone IS its WHERE clauses, so a change to any
 * of them has to change this file. What the statement does on Postgres —
 * the stored rows equal the submitted list, against the delete-and-reinsert
 * it replaced — was read on the development branch (a fake client cannot run
 * SQL); the save and the restore that call it are the cards route's tests.
 */
import { drizzle } from "drizzle-orm/postgres-js";
import { beforeEach, describe, expect, it } from "vitest";

import type { Tx } from "@/db";
import * as schema from "@/db/schema";
import type { DeckCardInput } from "@/lib/decks/cards";
import { COMMANDER } from "@/lib/games/mtg/formats";

import { writeDeckCards } from "./save-cards";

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
const tx = drizzle(fakeClient as never, { schema }) as unknown as Tx;

beforeEach(() => {
  statements = [];
});

const DECK = "33333333-3333-4333-8333-333333333333";
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const flat = (sql: string) => sql.replace(/\s+/g, " ").trim();

/** The statement after its row source: `d` is the first of the four deck-id parameters. */
const difference = (d: number) =>
  `removed as ( delete from "deck_cards" live where live.deck_id = $${d} and not exists ( select 1 from submitted s where s.zone = live.zone and s.card_identity_id = live.card_identity_id ) ), ` +
  `changed as ( update "deck_cards" live set quantity = s.quantity, printing_id = s.printing_id, tags = s.tags from submitted s where live.deck_id = $${d + 1} and live.zone = s.zone and live.card_identity_id = s.card_identity_id and (live.quantity, live.printing_id, live.tags) is distinct from (s.quantity, s.printing_id, s.tags) ), ` +
  `added as ( insert into "deck_cards" (deck_id, zone, card_identity_id, quantity, printing_id, tags) select $${d + 2}, s.zone, s.card_identity_id, s.quantity, s.printing_id, s.tags from submitted s where not exists ( select 1 from "deck_cards" live where live.deck_id = $${d + 3} and live.zone = s.zone and live.card_identity_id = s.card_identity_id ) order by s.position ) ` +
  `update "decks" set leader_ids = $${d + 4}, ci_mask = $${d + 5}, updated_at = $${d + 6} where id = $${d + 7}`;

const SUBMITTED = `with submitted (zone, card_identity_id, quantity, printing_id, tags, position) as materialized`;

const LIST: DeckCardInput[] = [
  { cardId: U(1), zone: "commander", qty: 1, tags: [] },
  { cardId: U(2), zone: "main", qty: 3, tags: ["Ramp", 'He said "hi"'], printingId: U(9) },
];

describe("writeDeckCards — one statement, the keyed difference", () => {
  it("delete what left the list, update what differs, insert what is new, stamp the deck — pinned", async () => {
    await writeDeckCards(tx, DECK, LIST, COMMANDER, new Map([[U(1), 5]]));
    expect(statements).toHaveLength(1);
    expect(flat(statements[0].sql)).toBe(
      `${SUBMITTED} ( values ($1::text, $2::uuid, $3::smallint, $4::uuid, $5::text[], $6::int), ($7::text, $8::uuid, $9::smallint, $10::uuid, $11::text[], $12::int) ), ${difference(13)}`,
    );
  });

  it("an empty list is the same statement over no rows: every row goes, the deck is still stamped", async () => {
    const saved = await writeDeckCards(tx, DECK, [], COMMANDER, new Map());
    expect(statements).toHaveLength(1);
    expect(flat(statements[0].sql)).toBe(
      `${SUBMITTED} ( select null::text, null::uuid, null::smallint, null::uuid, null::text[], null::int where false ), ${difference(1)}`,
    );
    expect(statements[0].params).toEqual([
      DECK,
      DECK,
      DECK,
      DECK,
      "{}",
      0,
      saved.updatedAt.toISOString(),
      DECK,
    ]);
    expect(saved).toMatchObject({ leaderIds: [], ciMask: 0 });
  });

  it("one statement whatever the list's size", async () => {
    const hundred: DeckCardInput[] = Array.from({ length: 100 }, (_, i) => ({
      cardId: U(i + 1),
      zone: i === 0 ? "commander" : "main",
      qty: 1,
      tags: [],
    }));
    await writeDeckCards(tx, DECK, hundred, COMMANDER, new Map());
    expect(statements).toHaveLength(1);
    expect(statements[0].sql.match(/::text\[\], \$\d+::int\)/g)).toHaveLength(100);
    // Six values a row, the deck id four times, the three denorms and the deck id again.
    expect(statements[0].params).toHaveLength(100 * 6 + 8);
    // Each row's place in the list, the sixth value: new rows are inserted in that order.
    expect(statements[0].params.filter((_, i) => i < 600 && i % 6 === 5)).toEqual(
      Array.from({ length: 100 }, (_, i) => i),
    );
  });

  it("binds one parameter per value, in the submitted order, as the INSERT it replaced did", async () => {
    await writeDeckCards(tx, DECK, LIST, COMMANDER, new Map([[U(1), 5]]));
    expect(statements[0].params.slice(0, 12)).toEqual([
      // zone, card, quantity, the chosen printing (NULL = the default one), tags as an array
      // literal, and the row's place in the submitted list
      "commander",
      U(1),
      1,
      null,
      "{}",
      0,
      "main",
      U(2),
      3,
      U(9),
      '{"Ramp","He said \\"hi\\""}',
      1,
    ]);
    expect(statements[0].params.slice(12, 16)).toEqual([DECK, DECK, DECK, DECK]);
  });

  it("the deck row: leader_ids in the submitted order, ci_mask the leaders' OR, updated_at the returned stamp", async () => {
    const before = Date.now();
    const saved = await writeDeckCards(
      tx,
      DECK,
      [
        { cardId: U(7), zone: "commander", qty: 1, tags: [] },
        { cardId: U(3), zone: "commander", qty: 1, tags: [] },
        { cardId: U(2), zone: "main", qty: 1, tags: [] },
      ],
      COMMANDER,
      new Map([
        [U(7), 0b00011],
        [U(3), 0b10000],
        [U(2), 0b01000],
      ]),
    );
    expect(saved.leaderIds).toEqual([U(7), U(3)]);
    expect(saved.ciMask).toBe(0b10011);
    expect(saved.updatedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(statements[0].params.slice(-4)).toEqual([
      `{"${U(7)}","${U(3)}"}`,
      0b10011,
      saved.updatedAt.toISOString(),
      DECK,
    ]);
  });

  it("the same card in two zones is two keys, and saves", async () => {
    await writeDeckCards(
      tx,
      DECK,
      [
        { cardId: U(2), zone: "main", qty: 1, tags: [] },
        { cardId: U(2), zone: "maybeboard", qty: 1, tags: [] },
      ],
      COMMANDER,
      new Map(),
    );
    expect(statements).toHaveLength(1);
  });

  it("a list naming a (zone, card) key twice is refused before any statement — the primary key used to refuse it", async () => {
    const twice: DeckCardInput[] = [
      { cardId: U(2), zone: "main", qty: 1, tags: [] },
      { cardId: U(2), zone: "main", qty: 2, tags: [] },
    ];
    await expect(writeDeckCards(tx, DECK, twice, COMMANDER, new Map())).rejects.toThrow(
      /more than once/,
    );
    // Postgres reads a uuid in either case as one key.
    const cased: DeckCardInput[] = [
      { cardId: "0000000a-0000-4000-8000-000000000002", zone: "main", qty: 1, tags: [] },
      { cardId: "0000000A-0000-4000-8000-000000000002", zone: "main", qty: 1, tags: [] },
    ];
    await expect(writeDeckCards(tx, DECK, cased, COMMANDER, new Map())).rejects.toThrow(
      /more than once/,
    );
    expect(statements).toEqual([]);
  });
});
