import { describe, expect, it } from "vitest";

import { COMMANDER } from "@/lib/games/mtg/formats";
import {
  addCard,
  captureUndo,
  deckSizeCount,
  enteredDeck,
  leaveMaybe,
  MAX_ENTRIES,
  MAX_ENTRIES_ERROR,
  maybeCardIds,
  MAX_QTY,
  playableQty,
  restoreRows,
  MAX_TAGS,
  mergeEntries,
  normalizeTags,
  parseQuickAdd,
  removeCard,
  replaceLeader,
  restoreEntry,
  setPrinting,
  setQty,
  setTags,
  singleQtyIncrease,
  swapCard,
  toSavePayload,
  zoneQty,
  type EditorEntry,
} from "./editor-state";
import { optcgAdapter } from "@/lib/games/optcg/adapter";

const entry = (over: Partial<EditorEntry> & { cardId: string }): EditorEntry => ({
  zone: "main",
  qty: 1,
  tags: [],
  ...over,
});

describe("parseQuickAdd", () => {
  it("parses the `4 Sol Ring` quantity prefix", () => {
    expect(parseQuickAdd("4 Sol Ring")).toEqual({ qty: 4, query: "Sol Ring" });
  });

  it("accepts an x after the count (`4x sol ring`, `10X forest`)", () => {
    expect(parseQuickAdd("4x sol ring")).toEqual({ qty: 4, query: "sol ring" });
    expect(parseQuickAdd("10X forest")).toEqual({ qty: 10, query: "forest" });
    expect(parseQuickAdd("4 x Sol Ring")).toEqual({ qty: 4, query: "Sol Ring" });
  });

  it("accepts the sim-style spaceless `4xOP01-025` without eating names that start with x (P4.8)", () => {
    // The One Piece sim-export token: qty, an x, no space, the card number.
    expect(parseQuickAdd("4xOP01-025")).toEqual({ qty: 4, query: "OP01-025" });
    // A name after a plain space keeps its leading x — never "enagos".
    expect(parseQuickAdd("4 xenagos")).toEqual({ qty: 4, query: "xenagos" });
    // Known, disclosed edge: "4xenagos" (no space, name starting with x) is
    // not a promised syntax and parses as qty 4 / "enagos".
    expect(parseQuickAdd("4xenagos")).toEqual({ qty: 4, query: "enagos" });
  });

  it("treats plain text as qty 1", () => {
    expect(parseQuickAdd("Sol Ring")).toEqual({ qty: 1, query: "Sol Ring" });
    expect(parseQuickAdd("  Arcane Signet  ")).toEqual({ qty: 1, query: "Arcane Signet" });
  });

  it("leaves 3+ digit leading numbers as part of the query", () => {
    expect(parseQuickAdd("1996 World Champion")).toEqual({
      qty: 1,
      query: "1996 World Champion",
    });
  });

  it("keeps a bare number as a query, and clamps qty 0 up to 1", () => {
    expect(parseQuickAdd("4")).toEqual({ qty: 1, query: "4" });
    expect(parseQuickAdd("0 Sol Ring")).toEqual({ qty: 1, query: "Sol Ring" });
  });
});

describe("addCard", () => {
  it("appends a new entry with the requested qty", () => {
    const { entries, error } = addCard([], COMMANDER, "main", "a", 4);
    expect(error).toBeUndefined();
    expect(entries).toEqual([{ cardId: "a", zone: "main", qty: 4, tags: [] }]);
  });

  it("increments an existing (zone, card) entry instead of duplicating", () => {
    const start = [entry({ cardId: "a", qty: 2 })];
    const { entries } = addCard(start, COMMANDER, "main", "a", 3);
    expect(entries).toEqual([entry({ cardId: "a", qty: 5 })]);
  });

  it("caps quantities at MAX_QTY", () => {
    const start = [entry({ cardId: "a", qty: 98 })];
    const { entries } = addCard(start, COMMANDER, "main", "a", 5);
    expect(entries[0].qty).toBe(MAX_QTY);
  });

  it("rejects additions past a zone's card-count maximum", () => {
    const start = [
      entry({ cardId: "a", zone: "commander" }),
      entry({ cardId: "b", zone: "commander" }),
    ];
    const { entries, error } = addCard(start, COMMANDER, "commander", "c", 1);
    expect(error).toMatch(/full/i);
    expect(entries).toHaveLength(2);
  });

  it("rejects unknown zones", () => {
    const { error } = addCard([], COMMANDER, "sideboard", "a", 1);
    expect(error).toMatch(/unknown zone/i);
  });
});

describe("setQty / removeCard", () => {
  it("sets a quantity in place", () => {
    const start = [entry({ cardId: "a", qty: 1 })];
    const { entries } = setQty(start, COMMANDER, "main", "a", 7);
    expect(entries[0].qty).toBe(7);
  });

  it("removes the entry at qty <= 0", () => {
    const start = [entry({ cardId: "a" }), entry({ cardId: "b" })];
    const { entries } = setQty(start, COMMANDER, "main", "a", 0);
    expect(entries).toEqual([entry({ cardId: "b" })]);
  });

  it("respects zone maximums on increase", () => {
    const start = [entry({ cardId: "a", zone: "commander" })];
    const { entries, error } = setQty(start, COMMANDER, "commander", "a", 3);
    expect(error).toMatch(/full/i);
    expect(entries[0].qty).toBe(1);
  });

  it("removeCard drops only the (zone, card) pair", () => {
    const start = [entry({ cardId: "a" }), entry({ cardId: "a", zone: "commander" })];
    expect(removeCard(start, "main", "a")).toEqual([entry({ cardId: "a", zone: "commander" })]);
  });
});

describe("counts and payload", () => {
  it("zoneQty sums quantities per zone", () => {
    const start = [
      entry({ cardId: "a", qty: 4 }),
      entry({ cardId: "b", qty: 2 }),
      entry({ cardId: "c", zone: "commander" }),
    ];
    expect(zoneQty(start, "main")).toBe(6);
    expect(zoneQty(start, "commander")).toBe(1);
  });

  it("deckSizeCount counts countsTowardSize zones (commander included)", () => {
    const start = [entry({ cardId: "a", qty: 99 }), entry({ cardId: "b", zone: "commander" })];
    expect(deckSizeCount(start, COMMANDER)).toBe(100);
  });

  it("toSavePayload matches the PUT body and omits absent printingId", () => {
    const start = [
      entry({ cardId: "a", qty: 2, tags: ["Ramp"] }),
      entry({ cardId: "b", printingId: "p1" }),
    ];
    expect(toSavePayload(start)).toEqual([
      { cardId: "a", zone: "main", qty: 2, tags: ["Ramp"] },
      { cardId: "b", zone: "main", qty: 1, tags: [], printingId: "p1" },
    ]);
    expect("printingId" in toSavePayload(start)[0]).toBe(false);
  });
});

describe("tags", () => {
  it("normalizeTags trims, drops empties, and dedupes case-insensitively", () => {
    expect(normalizeTags([" Ramp ", "ramp", "", "  ", "Draw"])).toEqual(["Ramp", "Draw"]);
  });

  it("normalizeTags enforces the PUT route's bounds", () => {
    const long = "x".repeat(60);
    expect(normalizeTags([long])[0]).toHaveLength(40);
    const many = Array.from({ length: 30 }, (_, i) => `t${i}`);
    expect(normalizeTags(many)).toHaveLength(MAX_TAGS);
  });

  it("setTags replaces exactly the addressed entry's tags", () => {
    const start = [entry({ cardId: "a" }), entry({ cardId: "b", tags: ["keep"] })];
    const next = setTags(start, "main", "a", ["Ramp", "ramp "]);
    expect(next.find((e) => e.cardId === "a")?.tags).toEqual(["Ramp"]);
    expect(next.find((e) => e.cardId === "b")?.tags).toEqual(["keep"]);
    // unknown entry → structural no-op
    expect(setTags(start, "commander", "a", ["x"])).toEqual(start);
  });
});

describe("setPrinting (W6 — the pane's printing choice)", () => {
  it("sets the printing on EVERY entry of the card — per card, not per (zone, card)", () => {
    const start = [
      entry({ cardId: "krenko", zone: "commander" }),
      entry({ cardId: "krenko", qty: 1 }),
      entry({ cardId: "b" }),
    ];
    const next = setPrinting(start, "krenko", "sld-2783");
    expect(next.filter((e) => e.cardId === "krenko").map((e) => e.printingId)).toEqual([
      "sld-2783",
      "sld-2783",
    ]);
    expect("printingId" in next.find((e) => e.cardId === "b")!).toBe(false);
  });

  it("replaces an earlier choice and rides the save payload", () => {
    const start = setPrinting([entry({ cardId: "a" })], "a", "cmm-410");
    const next = setPrinting(start, "a", "sld-2783");
    expect(toSavePayload(next)).toEqual([
      { cardId: "a", zone: "main", qty: 1, tags: [], printingId: "sld-2783" },
    ]);
  });

  it("null clears back to the default printing — the key is dropped, so the PUT omits it", () => {
    const start = [entry({ cardId: "a", printingId: "sld-2783" })];
    const next = setPrinting(start, "a", null);
    expect("printingId" in next[0]).toBe(false);
    expect(toSavePayload(next)).toEqual([{ cardId: "a", zone: "main", qty: 1, tags: [] }]);
  });

  it("is a no-op for a card with no entries", () => {
    const start = [entry({ cardId: "a" })];
    expect(setPrinting(start, "ghost", "x")).toEqual(start);
  });
});

const STANDARD = optcgAdapter.formats[0];

describe("replaceLeader (R3 — the max-1 leader zone swap)", () => {
  it("adds into an empty leader zone with nothing replaced", () => {
    const result = replaceLeader([entry({ cardId: "op01-025" })], STANDARD, "leader", "enel");
    expect(result.error).toBeUndefined();
    expect(result.replaced).toBeNull();
    expect(result.entries).toEqual([
      entry({ cardId: "op01-025" }),
      { cardId: "enel", zone: "leader", qty: 1, tags: [] },
    ]);
  });

  it("swaps the occupant out and names it, leaving the main zone alone", () => {
    const before = [
      entry({ cardId: "enel", zone: "leader" }),
      entry({ cardId: "op01-025", qty: 4 }),
    ];
    const result = replaceLeader(before, STANDARD, "leader", "nami");
    expect(result.replaced).toBe("enel");
    expect(result.entries).toEqual([
      entry({ cardId: "op01-025", qty: 4 }),
      { cardId: "nami", zone: "leader", qty: 1, tags: [] },
    ]);
    // Undo = the same call with the previous id.
    const undone = replaceLeader(result.entries, STANDARD, "leader", "enel");
    expect(undone.replaced).toBe("nami");
    expect(undone.entries.filter((e) => e.zone === "leader").map((e) => e.cardId)).toEqual([
      "enel",
    ]);
  });

  it("is a no-op when the same card already leads", () => {
    const before = [entry({ cardId: "enel", zone: "leader" })];
    const result = replaceLeader(before, STANDARD, "leader", "enel");
    expect(result.replaced).toBeNull();
    expect(result.entries).toEqual(before);
  });

  it("refuses Magic's two-commander zone (partners keep addCard's full message)", () => {
    const before = [entry({ cardId: "thrasios", zone: "commander" })];
    const result = replaceLeader(before, COMMANDER, "commander", "tymna");
    expect(result.error).toBe("Commander is not a single-card zone");
    expect(result.entries).toEqual(before);
    expect(addCard(before, COMMANDER, "commander", "tymna", 1).error).toBeUndefined();
    const two = addCard(before, COMMANDER, "commander", "tymna", 1).entries;
    expect(addCard(two, COMMANDER, "commander", "kraum", 1).error).toBe(
      "Commander is full (max 2 cards)",
    );
  });

  it("refuses an unknown zone", () => {
    expect(replaceLeader([], STANDARD, "sideboard", "x").error).toBe('Unknown zone "sideboard"');
  });
});

describe("swapCard (Y7a — Swap Lab's one-for-one)", () => {
  const list = () => [
    entry({ cardId: "kenrith", zone: "commander" }),
    entry({ cardId: "sol", tags: ["Ramp"], printingId: "p1" }),
    entry({ cardId: "bolt" }),
  ];

  it("replaces a single copy in place — the new card takes the row, without its tags or printing", () => {
    const result = swapCard(list(), COMMANDER, "main", "sol", "signet");
    expect(result.error).toBeUndefined();
    expect(result.entries).toEqual([
      entry({ cardId: "kenrith", zone: "commander" }),
      { cardId: "signet", zone: "main", qty: 1, tags: [] },
      entry({ cardId: "bolt" }),
    ]);
    expect(deckSizeCount(result.entries, COMMANDER)).toBe(deckSizeCount(list(), COMMANDER));
  });

  it("with more copies, one leaves and one joins — an existing row of the new card increments", () => {
    const many = [entry({ cardId: "rats", qty: 3 }), entry({ cardId: "seer", qty: 1 })];
    expect(swapCard(many, COMMANDER, "main", "rats", "bolt").entries).toEqual([
      entry({ cardId: "rats", qty: 2 }),
      entry({ cardId: "seer" }),
      { cardId: "bolt", zone: "main", qty: 1, tags: [] },
    ]);
    expect(swapCard(many, COMMANDER, "main", "rats", "seer").entries).toEqual([
      entry({ cardId: "rats", qty: 2 }),
      entry({ cardId: "seer", qty: 2 }),
    ]);
  });

  it("undoes exactly: the new card back to its quantity, the old row restored at its index", () => {
    const before = list();
    const swapped = swapCard(before, COMMANDER, "main", "sol", "signet").entries;
    const back = setQty(swapped, COMMANDER, "main", "signet", 0).entries;
    expect(restoreEntry(back, COMMANDER, before[1], 1).entries).toEqual(before);
  });

  it("refuses a card that left meanwhile, and a swap for itself changes nothing", () => {
    expect(swapCard(list(), COMMANDER, "main", "gone", "signet").error).toBe(
      "That card isn't in the deck anymore",
    );
    expect(swapCard(list(), COMMANDER, "commander", "sol", "signet").error).toBeDefined();
    expect(swapCard(list(), COMMANDER, "main", "sol", "sol").entries).toEqual(list());
  });
});

describe("singleQtyIncrease (the badge pop)", () => {
  it("names the one row whose quantity grew — a new entry or an increment", () => {
    const a = [entry({ cardId: "sol" })];
    expect(singleQtyIncrease([], a)).toBe("main:sol");
    expect(singleQtyIncrease(a, [entry({ cardId: "sol", qty: 4 })])).toBe("main:sol");
  });

  it("is null for decreases, no change, or several changes at once (imports)", () => {
    const a = [entry({ cardId: "sol", qty: 4 })];
    expect(singleQtyIncrease(a, [entry({ cardId: "sol", qty: 3 })])).toBeNull();
    expect(singleQtyIncrease(a, a)).toBeNull();
    expect(
      singleQtyIncrease(a, [entry({ cardId: "sol", qty: 5 }), entry({ cardId: "sig" })]),
    ).toBeNull();
  });
});

describe("mergeEntries (W9b — the whole-list swap's dedupe)", () => {
  it("merges duplicate (zone, card) rows, quantities added and capped, first row's tags/printing kept", () => {
    const merged = mergeEntries([
      entry({ cardId: "wastes", qty: 2, tags: ["ramp"], printingId: "p1" }),
      entry({ cardId: "sol" }),
      entry({ cardId: "wastes", qty: 11 }),
      entry({ cardId: "sol", zone: "command" }),
    ]);
    expect(merged).toEqual([
      { cardId: "wastes", zone: "main", qty: 13, tags: ["ramp"], printingId: "p1" },
      { cardId: "sol", zone: "main", qty: 1, tags: [] },
      { cardId: "sol", zone: "command", qty: 1, tags: [] },
    ]);
    expect(
      mergeEntries([entry({ cardId: "sol", qty: 98 }), entry({ cardId: "sol", qty: 98 })])[0].qty,
    ).toBe(MAX_QTY);
  });

  it("returns an already-merged list with unchanged rows", () => {
    const a = [entry({ cardId: "sol" }), entry({ cardId: "sig" })];
    expect(mergeEntries(a)).toEqual(a);
  });
});

describe("restoreEntry (Y2a — Undo for a removal)", () => {
  const tagged = entry({ cardId: "b", qty: 3, tags: ["ramp"], printingId: "p-1" });
  const list = [entry({ cardId: "a" }), tagged, entry({ cardId: "c" })];

  it("puts the entry back where it was, quantity, tags and printing intact", () => {
    const removed = removeCard(list, "main", "b");
    const { entries, error } = restoreEntry(removed, COMMANDER, tagged, 1);
    expect(error).toBeUndefined();
    expect(entries).toEqual(list);
  });

  it("clamps a stale index and replaces a re-added copy in place", () => {
    expect(restoreEntry([], COMMANDER, tagged, 7).entries).toEqual([tagged]);
    const readded = [entry({ cardId: "a" }), entry({ cardId: "c" }), entry({ cardId: "b" })];
    expect(
      restoreEntry(readded, COMMANDER, tagged, 1).entries.map((e) => [e.cardId, e.qty]),
    ).toEqual([
      ["a", 1],
      ["c", 1],
      ["b", 3],
    ]);
  });

  it("refuses when the zone filled meanwhile (a new Leader), like addCard", () => {
    const standard = optcgAdapter.formats[0];
    const luffy = entry({ cardId: "luffy", zone: "leader" });
    const now = [entry({ cardId: "zoro", zone: "leader" })];
    const result = restoreEntry(now, standard, luffy, 0);
    expect(result.error).toBe("Leader is full (max 1 card)");
    expect(result.entries).toEqual(now);
  });
});

describe("the Maybe rule (MAYBE-LIST)", () => {
  const maybe = (cardId: string, over: Partial<EditorEntry> = {}) =>
    entry({ cardId, zone: "maybeboard", ...over });
  const STANDARD = optcgAdapter.formats[0];

  it("a Maybe card counts toward nothing: the size and the in-deck count read the deck alone", () => {
    const list = [
      entry({ cardId: "cmd", zone: "commander" }),
      entry({ cardId: "a", qty: 99 }),
      maybe("a"),
      maybe("b", { qty: 3 }),
      entry({ cardId: "t", zone: "tokens", qty: 2 }),
    ];
    expect(deckSizeCount(list, COMMANDER)).toBe(100);
    expect([...playableQty(list, COMMANDER)]).toEqual([
      ["cmd", 1],
      ["a", 99],
    ]);
    expect([...maybeCardIds(list, COMMANDER)]).toEqual(["a", "b"]);
    expect(maybeCardIds(list, STANDARD).size).toBe(0);
  });

  it("leaveMaybe takes the named cards' Maybe rows out and says where each stood", () => {
    const tagged = maybe("b", { tags: ["Ramp"], printingId: "p" });
    const list = [entry({ cardId: "a" }), tagged, entry({ cardId: "b" }), maybe("c")];
    const { entries, left } = leaveMaybe(list, COMMANDER, ["b", "x"]);
    expect(entries).toEqual([list[0], list[2], list[3]]);
    expect(left).toEqual([{ entry: tagged, index: 1 }]);
    // Nothing named, or a format with no Maybe zone: nothing moves.
    expect(leaveMaybe(list, COMMANDER, []).entries).toEqual(list);
    expect(leaveMaybe(list, STANDARD, ["b"]).left).toEqual([]);
  });

  it("restoreRows puts rows back in starting order, whichever was taken first", () => {
    // A swap: "out" at 1 left the deck and its incoming card's Maybe row at 3 left Maybe.
    const before = [
      entry({ cardId: "a" }),
      entry({ cardId: "out" }),
      entry({ cardId: "b" }),
      maybe("in"),
      entry({ cardId: "c" }),
    ];
    const taken = [
      { entry: before[1], index: 1 },
      { entry: before[3], index: 3 },
    ];
    const without = [before[0], before[2], before[4]];
    expect(restoreRows(without, COMMANDER, taken).entries).toEqual(before);
    expect(restoreRows(without, COMMANDER, [...taken].reverse()).entries).toEqual(before);
    // The Maybe row stood first this time.
    const before2 = [maybe("in"), entry({ cardId: "a" }), entry({ cardId: "out" })];
    expect(
      restoreRows([before2[1]], COMMANDER, [
        { entry: before2[2], index: 2 },
        { entry: before2[0], index: 0 },
      ]).entries,
    ).toEqual(before2);
  });

  it("restoreRows stops at a refusal and leaves the list as it was", () => {
    const now = [entry({ cardId: "zoro", zone: "leader" })];
    const result = restoreRows(now, STANDARD, [
      { entry: entry({ cardId: "luffy", zone: "leader" }), index: 0 },
    ]);
    expect(result.error).toBe("Leader is full (max 1 card)");
    expect(result.entries).toEqual(now);
  });

  it("enteredDeck names the cards whose copies in the deck rose, Maybe and Tokens aside", () => {
    const before = [
      entry({ cardId: "a" }),
      maybe("b"),
      maybe("c"),
      entry({ cardId: "t", zone: "tokens" }),
    ];
    const after = [
      entry({ cardId: "a" }),
      entry({ cardId: "b" }),
      maybe("b"),
      maybe("c", { qty: 4 }),
      entry({ cardId: "cmd", zone: "commander" }),
      entry({ cardId: "t", zone: "tokens", qty: 5 }),
    ];
    expect([...enteredDeck(before, after, COMMANDER)].sort()).toEqual(["b", "cmd"]);
    expect(enteredDeck(after, before, COMMANDER).size).toBe(0);
  });

  it("addCard refuses a new row past the save route's 500, and still grows an existing one", () => {
    const full = Array.from({ length: MAX_ENTRIES }, (_, i) => maybe(`m${i}`));
    const refused = addCard(full, COMMANDER, "main", "new", 1);
    expect(refused.error).toBe(MAX_ENTRIES_ERROR);
    expect(refused.entries).toEqual(full);
    expect(addCard(full, COMMANDER, "maybeboard", "m0", 1).entries[0].qty).toBe(2);
    expect(addCard(full.slice(1), COMMANDER, "main", "new", 1).error).toBeUndefined();
    expect(MAX_ENTRIES_ERROR).toBe("A deck can hold 500 lines at most, Maybe and Tokens included");
  });
});

describe("guarded row inverses", () => {
  const swamp = { cardId: "swamp", qty: 1, zone: "main", printingId: "a", tags: ["land"] };
  const parked = { ...swamp, zone: "maybeboard" };
  const other = { ...swamp, cardId: "other" };
  const incoming = { ...swamp, cardId: "incoming" };
  it.each([
    ["add or panel add", [], [swamp], [{ ...swamp, qty: 2 }]],
    ["move then remove", [parked], [swamp], []],
    ["printing", [parked], [swamp], [{ ...swamp, printingId: "b" }]],
    ["tags", [parked], [swamp], [{ ...swamp, tags: [] }]],
    ["removal", [swamp], [], [parked]],
    ["swap in", [swamp], [incoming], [{ ...incoming, qty: 3 }]],
    ["swap out", [swamp], [incoming], [incoming, swamp]],
    [
      "replacement",
      [{ ...swamp, zone: "commander" }],
      [{ ...incoming, zone: "commander" }],
      [{ ...other, zone: "commander" }],
    ],
  ] satisfies [string, EditorEntry[], EditorEntry[], EditorEntry[]][])(
    "preserves newer work after %s",
    (_, before, after, later) => {
      const undo = captureUndo(before, after);
      const current = [...later];
      expect(undo.conflict(current)).toBeTruthy();
      expect(undo.restore(current, COMMANDER).entries).toBe(current);
    },
  );
  it("restores position, printing and tags while keeping unrelated edits", () => {
    const undo = captureUndo([other, parked], [other, swamp]);
    const latest = { ...other, qty: 2 };
    expect(undo.restore([latest, swamp], COMMANDER).entries).toEqual([latest, parked]);
  });
});
