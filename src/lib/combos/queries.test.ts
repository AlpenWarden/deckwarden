// @vitest-environment node
/**
 * The hub's combo list leaves out a combo that holds a removed piece (LATER
 * row 125), rendered without a database: the condition's own text, and the
 * list query's WHERE as `loadCombosForCard` builds it, with and without the
 * color-identity fit. That the statement runs, and what it costs, was read on
 * the Neon dev branch (REDESIGN.md's record).
 */
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const dialect = new PgDialect();
const wheres: string[] = [];

const mocks = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("@/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/db")>()),
  getDb: mocks.getDb,
}));

const { COMBO_HAS_NO_REMOVED_PIECE, loadCombosForCard } = await import("./queries");

const NO_REMOVED_PIECE =
  'NOT EXISTS (SELECT 1 FROM combo_pieces rp JOIN card_identities rc ON rc.id = rp.card_identity_id WHERE rp.combo_id = "combos"."id" AND rc.is_removed)';
const CARD = "54125e08-12ec-435c-b147-91768ee5007d";

beforeEach(() => {
  wheres.length = 0;
  // The list query's chain: every WHERE lands in `wheres`; no row comes back.
  const chain = {
    from: () => chain,
    innerJoin: () => chain,
    where: (condition: SQL) => {
      wheres.push(dialect.sqlToQuery(condition).sql);
      return chain;
    },
    orderBy: () => chain,
    limit: async () => [],
  };
  mocks.getDb.mockReturnValue({ select: () => chain });
});

describe("loadCombosForCard", () => {
  it("the condition: no piece of the combo is a removed card", () => {
    const q = dialect.sqlToQuery(COMBO_HAS_NO_REMOVED_PIECE);
    expect(q.sql).toBe(NO_REMOVED_PIECE);
    expect(q.params).toEqual([]);
  });

  it("the list asks for the card's combos that hold no removed piece", async () => {
    expect(await loadCombosForCard(CARD)).toEqual({ total: 0, combos: [] });
    expect(wheres).toEqual([`("combo_pieces"."card_identity_id" = $1 and ${NO_REMOVED_PIECE})`]);
  });

  it("the color-identity fit rides behind it, as before", async () => {
    await loadCombosForCard(CARD, { fitCiMask: 29 });
    expect(wheres).toEqual([
      `("combo_pieces"."card_identity_id" = $1 and ${NO_REMOVED_PIECE} and ("combos"."ci_mask" & ~$2::int) = 0)`,
    ]);
  });
});
