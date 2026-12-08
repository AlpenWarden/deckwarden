// @vitest-environment node
/**
 * The import's transaction, statement by statement (LATER row 511): it ends
 * with `ANALYZE collections`, after the last write and after the summary's
 * read, so the planner knows the player's new rows from the commit on and
 * the statement's lock is held for the commit alone. No database here: the
 * transaction is a recorder that renders what `execute` is handed, and the
 * timing on the Neon dev branch is in REDESIGN.md's record.
 */
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CollectionRow } from "./types";

const statements: string[] = [];
const dialect = new PgDialect();

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  resolveCollectionRows: vi.fn(),
  collectionSummary: vi.fn(),
}));

vi.mock("@/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/db")>()),
  getDb: mocks.getDb,
}));
vi.mock("./resolve", () => ({ resolveCollectionRows: mocks.resolveCollectionRows }));
vi.mock("./owned", () => ({ collectionSummary: mocks.collectionSummary }));

const { importCollection } = await import("./store");

const USER = "0d7b2b7d-2f2c-4d1c-9c8f-4b2a8f9f2e11";
const printing = (n: number) => `${n.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`;
const rows = (count: number): CollectionRow[] =>
  Array.from({ length: count }, (_, i) => ({
    scryfallId: printing(i + 1),
    name: `Card ${i + 1}`,
    finish: "nonfoil" as const,
    quantity: 1,
  }));

/** The transaction the store is handed: every statement lands in `statements`, in order. */
function recorder(held: { printingId: string; finish: string }[]) {
  return {
    execute: async (query: SQL) => {
      statements.push(dialect.sqlToQuery(query).sql);
      return [];
    },
    select: () => ({
      from: () => ({
        where: async () => {
          statements.push("select held");
          return held;
        },
      }),
    }),
    delete: () => ({
      where: () => ({
        returning: async () => {
          statements.push("delete");
          return held.map(({ printingId }) => ({ printingId }));
        },
      }),
    }),
    insert: () => ({
      values: (values: unknown[]) => ({
        onConflictDoUpdate: () => ({
          returning: async () => {
            statements.push(`insert ${values.length}`);
            return values.map(() => ({ inserted: true }));
          },
        }),
      }),
    }),
  };
}

function db(held: { printingId: string; finish: string }[] = []) {
  const tx = recorder(held);
  mocks.getDb.mockReturnValue({
    transaction: async (run: (tx: unknown) => Promise<unknown>) => {
      statements.push("begin");
      const result = await run(tx);
      statements.push("commit");
      return result;
    },
  });
}

beforeEach(() => {
  statements.length = 0;
  mocks.getDb.mockReset();
  mocks.resolveCollectionRows.mockReset().mockImplementation(async (_db, _game, given) => ({
    resolved: (given as CollectionRow[]).map((row, index) => ({
      index,
      by: "scryfallId",
      printingId: row.scryfallId,
      finishes: ["nonfoil"],
    })),
    unresolved: [],
  }));
  mocks.collectionSummary.mockReset().mockImplementation(async () => {
    statements.push("summary");
    return { rows: 0, printings: 0, identities: 0, updatedAt: null };
  });
});

describe("importCollection's transaction (LATER row 511)", () => {
  it("a merge ends with ANALYZE collections: after the write and the summary, right before the commit", async () => {
    db();
    const report = await importCollection(USER, rows(3), "merge");
    expect(report.inserted).toBe(3);
    expect(statements).toEqual([
      "begin",
      'select 1 from "users" where "users"."id" = $1 for update',
      "select held",
      "insert 3",
      "summary",
      'analyze "collections"',
      "commit",
    ]);
  });

  it("a replace, and an import over several insert chunks, end the same way", async () => {
    db([{ printingId: printing(9001), finish: "nonfoil" }]);
    const report = await importCollection(USER, rows(4500), "replace");
    expect(report.deleted).toBe(1);
    expect(report.inserted).toBe(4500);
    expect(statements).toEqual([
      "begin",
      'select 1 from "users" where "users"."id" = $1 for update',
      "select held",
      "delete",
      "insert 2000",
      "insert 2000",
      "insert 500",
      "summary",
      'analyze "collections"',
      "commit",
    ]);
  });

  it("runs it once an import, as the statement before the commit", async () => {
    db();
    await importCollection(USER, rows(1), "merge");
    expect(statements.filter((s) => s.startsWith("analyze"))).toEqual(['analyze "collections"']);
    expect(statements.at(-2)).toBe('analyze "collections"');
  });
});
