// @vitest-environment node
/**
 * Autofill's service over mocked IO (the two gathers, the tournament read,
 * the combo read, the fillers and the wires are stand-ins; the ranker, the
 * planner, the goals check and Magic's adapter are real). The route's own
 * test asks through HTTP and pins what a caller sees; these pin the seams it
 * cannot reach, because the route only ever hands this module Magic's real
 * adapter and never looks at a call's place among the others:
 *
 * - the reads are started in one order, the fillers before the plan only
 *   with a deck total and not at all for a full deck without one;
 * - nothing here rolls: the seed is the caller's, `Math.random` is not read,
 *   and the request's own rows are left as they were;
 * - what an adapter leaves undeclared is skipped, never guessed: no
 *   tournament signal, no brackets, no reach wording, no line about assumed
 *   fillers;
 * - a filler name with no row is a shortfall in the notes, never another
 *   card in its place;
 * - the adapter judges the list with same-card rows merged, and the answer's
 *   cards are the ones the list names, each once.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FORMAT_ID, GAME_ID } from "@/db/seed-data";
import type { MtgAttrs } from "@/lib/games/mtg/attrs";
import { mtgAdapter } from "@/lib/games/mtg/adapter";
import { card, type MtgCard } from "@/lib/games/mtg/test-fixtures";
import type { DeckSnapshot, GameAdapter } from "@/lib/games/types";
import type { AutofillEntryFacts, AutofillRequest } from "./autofill-service";
import type { CandidateCard } from "./types";

const mocks = vi.hoisted(() => ({
  loadFillerRows: vi.fn(),
  loadTournamentSignals: vi.fn(),
  gatherSignals: vi.fn(),
  loadCompleteCombos: vi.fn(),
  loadCardWires: vi.fn(),
}));

vi.mock("./queries", () => ({
  loadFillerRows: mocks.loadFillerRows,
  loadTournamentSignals: mocks.loadTournamentSignals,
}));
vi.mock("./engine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./engine")>()),
  gatherSignals: mocks.gatherSignals,
}));
vi.mock("@/lib/combos/queries", () => ({ loadCompleteCombos: mocks.loadCompleteCombos }));
vi.mock("@/lib/cards/wire", () => ({ loadCardWires: mocks.loadCardWires }));

const { planAutofill } = await import("./autofill-service");

const WU = 1 | 2;
const named = (
  name: string,
  over: Omit<Partial<MtgCard>, "attrs"> & { attrs?: Partial<MtgAttrs> } = {},
): MtgCard =>
  card({
    ciMask: 1,
    colorsMask: 1,
    cheapestUsd: 1,
    ...over,
    name,
    externalKey: `oracle-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    attrs: {
      type_line: `${over.primaryType ?? "Creature"} — Test`,
      oracle_text: "",
      ...over.attrs,
    },
  });

// A white-blue commander; a curve pool with three Game Changers at its top
// and a measured staple far down the popularity order; twelve ranked lands;
// the six fillers the adapter names.
const leader = named("Test Commander", { ciMask: WU, isLeaderCandidate: true, costValue: 3 });
const changers = [1, 2, 3].map((cv) =>
  named(`Changer ${cv}`, { costValue: cv, attrs: { game_changer: true } }),
);
const staple = named("Measured Staple", { costValue: 2 });
const plains = Array.from({ length: 70 }, (_, i) => named(`Plain ${i}`, { costValue: i % 8 }));
const curvePool = [...changers, ...plains, staple];
const popularity = new Map(curvePool.map((c, i) => [c.id, c === staple ? 5000 : i + 1]));
const lands = Array.from({ length: 12 }, (_, i) =>
  named(`Field ${i}`, { primaryType: "Land", costValue: null }),
);
const basics = ["Plains", "Island", "Swamp", "Mountain", "Forest", "Wastes"].map((n) =>
  named(n, { primaryType: "Land", costValue: null, ciMask: 0 }),
);
const basicNamed = (name: string) => basics.find((b) => b.name === name)!;
const every = new Map([leader, ...curvePool, ...lands, ...basics].map((c) => [c.id, c]));

const candidate = (c: MtgCard, rank: number): CandidateCard => ({
  id: c.id,
  name: c.name,
  primaryType: c.primaryType,
  costValue: c.costValue,
  ciMask: c.ciMask,
  cheapestUsd: "1.00",
  popularity: rank,
  externalKey: c.externalKey,
  flags: c.attrs.game_changer !== undefined ? { game_changer: c.attrs.game_changer } : {},
});

/** A client-sent card's facts as `loadEntryFacts` answers them. */
const factsOf = (c: MtgCard): AutofillEntryFacts => {
  const row = candidate(c, 1);
  return {
    primaryType: row.primaryType,
    costValue: row.costValue,
    name: row.name,
    externalKey: row.externalKey,
    colorsMask: c.colorsMask,
    ciMask: row.ciMask,
    isLeaderCandidate: c.isLeaderCandidate,
    isPreview: false,
    cheapestUsd: row.cheapestUsd,
    popularity: row.popularity,
    flags: row.flags,
  };
};

const COMMANDER = mtgAdapter.formats.find((f) => f.code === "commander")!;

/** A checked ask as the route builds one: Magic's adapter and the leader alone unless said otherwise. */
function ask(
  over: Partial<Pick<AutofillRequest, "keep" | "goals" | "seed">> &
    Pick<Partial<AutofillRequest>, "budgetUsd" | "totalUsd" | "ownedBy"> & {
      adapter?: GameAdapter;
    } = {},
): AutofillRequest {
  const adapter = over.adapter ?? mtgAdapter;
  const meta = adapter.recommend!;
  const leaderZone = COMMANDER.zones.find((z) => z.isLeaderZone)!;
  const mainZone = COMMANDER.zones.find((z) => z.countsTowardSize && !z.isLeaderZone)!;
  const leaderIds = [leader.id];
  const keep = over.keep ?? [];
  const entries = [
    ...leaderIds.map((id) => ({ cardId: id, zone: leaderZone.id, qty: 1, tags: [] })),
    ...keep.map((k) => ({ cardId: k.cardId, zone: k.zone, qty: k.qty, tags: [] })),
  ];
  const ids = [...new Set(entries.map((e) => e.cardId))];
  return {
    adapter,
    meta,
    autofill: meta.autofill!,
    curve: meta.curve!,
    gameId: GAME_ID.mtg,
    formatId: FORMAT_ID.commander,
    format: COMMANDER,
    leaderZone,
    mainZone,
    leaderIds,
    keep,
    entries,
    ids,
    facts: new Map(ids.map((id) => [id, factsOf(every.get(id)!)])),
    goals: over.goals ?? null,
    seed: over.seed ?? 1_234_567,
    budgetUsd: over.budgetUsd,
    totalUsd: over.totalUsd,
    ownedBy: over.ownedBy,
  };
}

/** The reads in the order they were started. */
let reads: string[] = [];

beforeEach(() => {
  for (const m of Object.values(mocks)) m.mockReset();
  reads = [];
  mocks.gatherSignals.mockImplementation(
    async (_snapshot: unknown, opts: { scope?: { op: string } }) => {
      reads.push(opts.scope?.op === "eq" ? "base gather" : "curve gather");
      return {
        candidates:
          opts.scope?.op === "eq"
            ? lands.map((c, i) => candidate(c, i + 1))
            : curvePool.map((c) => candidate(c, popularity.get(c.id)!)),
        combosByCandidate: new Map(),
        combosTruncated: false,
      };
    },
  );
  mocks.loadTournamentSignals.mockImplementation(async () => {
    reads.push("tournaments");
    return {
      context: { commanderNames: ["Test Commander"], lists: 10, since: null },
      byCandidate: new Map([[staple.id, { lists: 9, top4: 3 }]]),
    };
  });
  mocks.loadCompleteCombos.mockImplementation(async () => {
    reads.push("combos");
    return [];
  });
  mocks.loadFillerRows.mockImplementation(async () => {
    reads.push("fillers");
    return basics.map((c) => candidate(c, 1));
  });
  mocks.loadCardWires.mockImplementation(async (ids: string[]) => {
    reads.push("wires");
    return [...new Set(ids)]
      .filter((id) => every.has(id))
      .map((id) => ({ ...every.get(id)!, image: null }));
  });
});

const qty = (picks: { qty: number; tier: string }[], tier?: string) =>
  picks.filter((p) => tier === undefined || p.tier === tier).reduce((n, p) => n + p.qty, 0);

describe("planAutofill — the order of the reads", () => {
  it("no target, no total: the curve gather, the base gather, one tournament read, the fillers after the plan, then the wires", async () => {
    const plan = await planAutofill(ask());
    expect(reads).toEqual(["curve gather", "base gather", "tournaments", "fillers", "wires"]);
    expect(qty(plan.picks)).toBe(99);
    // The tournament read is asked once, over both pools together, for the leaders as given.
    expect(mocks.loadTournamentSignals).toHaveBeenCalledTimes(1);
    expect(mocks.loadTournamentSignals).toHaveBeenCalledWith(
      [leader.id],
      [...curvePool, ...lands].map((c) => c.id),
    );
  });

  it("a target adds one combo read, started beside the tournament read and after it, over the kept list and both pools", async () => {
    await planAutofill(ask({ goals: { v: 1, targetLevel: 2 } }));
    expect(reads).toEqual([
      "curve gather",
      "base gather",
      "tournaments",
      "combos",
      "fillers",
      "wires",
    ]);
    expect(mocks.loadCompleteCombos).toHaveBeenCalledWith([
      leader.id,
      ...[...curvePool, ...lands].map((c) => c.id),
    ]);
  });

  it("a full deck reads no fillers; with a deck total it reads them once, ahead of the plan, for their price", async () => {
    const keep = [{ cardId: basicNamed("Island").id, zone: "main", qty: 99 }];
    const full = await planAutofill(ask({ keep }));
    expect(full.picks).toEqual([]);
    expect(reads).toEqual(["curve gather", "base gather", "tournaments", "wires"]);

    reads = [];
    const totalled = await planAutofill(ask({ keep, totalUsd: 500 }));
    expect(totalled.picks).toEqual([]);
    expect(reads).toEqual(["curve gather", "base gather", "tournaments", "fillers", "wires"]);
    expect(mocks.loadFillerRows).toHaveBeenCalledTimes(1);
    expect(mocks.loadFillerRows).toHaveBeenCalledWith(
      GAME_ID.mtg,
      FORMAT_ID.commander,
      mtgAdapter.recommend!.autofill!.base.fillerNames,
    );
    expect(totalled.deck?.totalUsd).toBe(500);
  });

  it("the wires are asked for the list's own ids, then the picks, then every filler row read", async () => {
    const plan = await planAutofill(ask());
    const [ids, formatId] = mocks.loadCardWires.mock.calls[0] as [string[], number];
    expect(formatId).toBe(FORMAT_ID.commander);
    const ranked = plan.picks.filter((p) => p.tier !== "filler").map((p) => p.cardId);
    expect(ids).toEqual([leader.id, ...ranked, ...basics.map((b) => b.id)]);
  });
});

describe("planAutofill — nothing here rolls", () => {
  it("the seed is the caller's: `Math.random` is never read, the same ask plans the same list and another seed another", async () => {
    const random = vi.spyOn(Math, "random");
    try {
      const first = await planAutofill(ask({ seed: 7 }));
      const again = await planAutofill(ask({ seed: 7 }));
      const other = await planAutofill(ask({ seed: 8 }));
      expect(random).not.toHaveBeenCalled();
      expect(first.seed).toBe(7);
      expect(again).toEqual(first);
      expect(other.seed).toBe(8);
      expect(other.picks.map((p) => p.cardId)).not.toEqual(first.picks.map((p) => p.cardId));
    } finally {
      random.mockRestore();
    }
  });

  it("the request is left as it was handed in: the merge for the adapter's verdict copies its rows", async () => {
    const request = ask({ keep: [{ cardId: basicNamed("Plains").id, zone: "main", qty: 5 }] });
    const before = structuredClone({
      entries: request.entries,
      keep: request.keep,
      ids: request.ids,
      leaderIds: request.leaderIds,
    });
    await planAutofill(request);
    expect({
      entries: request.entries,
      keep: request.keep,
      ids: request.ids,
      leaderIds: request.leaderIds,
    }).toEqual(before);
  });
});

describe("planAutofill — what an adapter leaves undeclared is skipped", () => {
  it("no tournament signal: no tournament read, and no staple is locked", async () => {
    const declared = await planAutofill(ask());
    expect(declared.picks.some((p) => p.tier === "locked")).toBe(true);
    expect(mocks.loadTournamentSignals).toHaveBeenCalledTimes(1);

    reads = [];
    mocks.loadTournamentSignals.mockClear();
    const adapter: GameAdapter = {
      ...mtgAdapter,
      recommend: { ...mtgAdapter.recommend!, tournaments: undefined },
    };
    const plan = await planAutofill(ask({ adapter }));
    expect(reads).toEqual(["curve gather", "base gather", "fillers", "wires"]);
    expect(mocks.loadTournamentSignals).not.toHaveBeenCalled();
    expect(plan.picks.some((p) => p.tier === "locked")).toBe(false);
    expect(qty(plan.picks)).toBe(99);
  });

  it("no brackets: a target in the goals changes nothing, with no combo read and no note", async () => {
    const plain = await planAutofill(ask());
    reads = [];
    const adapter: GameAdapter = { ...mtgAdapter, brackets: undefined };
    const plan = await planAutofill(ask({ adapter, goals: { v: 1, targetLevel: 2 } }));
    expect(mocks.loadCompleteCombos).not.toHaveBeenCalled();
    expect(reads).toEqual(["curve gather", "base gather", "tournaments", "fillers", "wires"]);
    expect(plan.picks).toEqual(plain.picks);
    expect(plan.notes).toEqual([]);
    // The lock tier stays on: with no brackets there is no target to turn it off.
    expect(plan.picks.some((p) => p.tier === "locked")).toBe(true);
  });

  it("no reach wording: the build-up still runs, the target's other notes are said and nothing is made up for it", async () => {
    // A pool with no Game Changer: a target of 4 stays four short.
    mocks.gatherSignals.mockImplementation(
      async (_snapshot: unknown, opts: { scope?: { op: string } }) => ({
        candidates:
          opts.scope?.op === "eq"
            ? lands.map((c, i) => candidate(c, i + 1))
            : [...plains, staple].map((c) => candidate(c, popularity.get(c.id)!)),
        combosByCandidate: new Map(),
        combosTruncated: false,
      }),
    );
    const goals = { v: 1 as const, targetLevel: 4 };
    const worded = await planAutofill(ask({ goals }));
    expect(worded.notes).toEqual([
      "Still 4 Game Changers short of Bracket 4. Autofill had no more to bring in (Wizards' list)",
    ]);
    const adapter: GameAdapter = {
      ...mtgAdapter,
      brackets: { ...mtgAdapter.brackets!, reachNotes: undefined },
    };
    const plan = await planAutofill(ask({ adapter, goals }));
    expect(plan.notes).toEqual([]);
    expect(plan.picks).toEqual(worded.picks);
  });

  it("no line about assumed fillers: a list from a collection leads its notes with the adapter's line only where it declares one", async () => {
    const PLAYER = "11111111-1111-4111-8111-111111111111";
    const said = await planAutofill(ask({ ownedBy: PLAYER }));
    expect(said.notes).toEqual([mtgAdapter.recommend!.autofill!.base.collectionNote]);

    const autofill = mtgAdapter.recommend!.autofill!;
    const adapter: GameAdapter = {
      ...mtgAdapter,
      recommend: {
        ...mtgAdapter.recommend!,
        autofill: { ...autofill, base: { ...autofill.base, collectionNote: undefined } },
      },
    };
    const plan = await planAutofill(ask({ adapter, ownedBy: PLAYER }));
    expect(plan.notes).toEqual([]);
    expect(plan.picks).toEqual(said.picks);
    expect(qty(plan.picks, "filler")).toBeGreaterThan(0);
  });
});

describe("planAutofill — the fillers and the adapter's verdict", () => {
  it("a filler name with no row is a shortfall in the notes, never another card in its place", async () => {
    const whole = await planAutofill(ask());
    const islands = whole.picks.find((p) => p.cardId === basicNamed("Island").id)!;
    expect(islands.qty).toBeGreaterThan(0);

    mocks.loadFillerRows.mockImplementation(async () =>
      basics.filter((c) => c.name !== "Island").map((c) => candidate(c, 1)),
    );
    const plan = await planAutofill(ask());
    expect(plan.picks.some((p) => p.cardId === basicNamed("Island").id)).toBe(false);
    // Every other pick is what it was, the Plains among them at their own count.
    expect(plan.picks).toEqual(whole.picks.filter((p) => p !== islands));
    expect(qty(plan.picks)).toBe(99 - islands.qty);
    expect(plan.notes).toEqual([`Filled ${99 - islands.qty} of 99. Too few candidates in Lands.`]);
  });

  it("the adapter judges the list with same-card rows merged: kept basics and the fillers of the same name are one row", async () => {
    const seen: DeckSnapshot[] = [];
    const verdict = [
      { code: "TEST", severity: "warning" as const, message: "as the adapter said" },
    ];
    const adapter: GameAdapter = {
      ...mtgAdapter,
      validate: (deck) => {
        seen.push(deck);
        return verdict;
      },
    };
    const kept = basicNamed("Plains");
    const plan = await planAutofill(
      ask({ adapter, keep: [{ cardId: kept.id, zone: "main", qty: 5 }] }),
    );
    // Asked once, about the whole list, and answered with what it said.
    expect(seen).toHaveLength(1);
    expect(plan.issues).toBe(verdict);
    const [deck] = seen;
    expect(deck.gameId).toBe("mtg");
    expect(deck.formatCode).toBe("commander");
    expect(deck.zones.commander).toEqual([{ cardId: leader.id, qty: 1, tags: [] }]);
    const filled = plan.picks.find((p) => p.cardId === kept.id)!;
    expect(filled.tier).toBe("filler");
    const rows = deck.zones.main.filter((e) => e.cardId === kept.id);
    expect(rows).toEqual([{ cardId: kept.id, qty: 5 + filled.qty, tags: [] }]);
    // The whole deck: the commander, the five kept and the 94 planned.
    expect(deck.zones.main.reduce((n, e) => n + e.qty, 0)).toBe(99);
    // The answer still lists the fillers as their own pick, beside the kept copies.
    expect(qty(plan.picks)).toBe(94);
  });

  it("the answer's cards are the ones the list names, each once: a filler row that was read and not used is left out", async () => {
    const kept = basicNamed("Plains");
    const plan = await planAutofill(ask({ keep: [{ cardId: kept.id, zone: "main", qty: 5 }] }));
    const listed = new Set([leader.id, kept.id, ...plan.picks.map((p) => p.cardId)]);
    expect(plan.cards.map((c) => c.id).sort()).toEqual([...listed].sort());
    // Read for the white-blue deck and used by none of it.
    for (const name of ["Swamp", "Mountain", "Forest", "Wastes"]) {
      expect(
        plan.cards.some((c) => c.id === basicNamed(name).id),
        name,
      ).toBe(false);
    }
  });
});
