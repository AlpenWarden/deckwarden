/**
 * The saved fields' table (2026-11-30, the reviewed plan's finding 3): the
 * one list the editor's save and its tab-exit keepalive copy both walk. The
 * requests are spelled out by hand here, so a field that changes its route,
 * its method or its body shows in this file; the order and the baseline's
 * place after the list are pinned, as the save and FIRST-LIST's call 4 rest
 * on them; and a blank draft is still the four fields LATER row 164 named.
 */
import { describe, expect, it } from "vitest";

import type { EditorEntry } from "./editor-state";
import type { DeckBaseline } from "./first-list";
import type { DeckPrecon } from "./precon-owned";
import {
  cardsSaveBody,
  EMPTY_SAVE_SOURCE,
  metaPatchBody,
  nothingToSay,
  SAVE_FIELDS,
  savedBodies,
  type SaveFieldKey,
  type SaveSource,
} from "./save-fields";

const DECK = "33333333-3333-4333-8333-333333333333";
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const ENTRIES: EditorEntry[] = [
  { cardId: U(1), zone: "commander", qty: 1, tags: [] },
  { cardId: U(2), zone: "main", qty: 2, tags: ["Ramp"], printingId: U(92) },
];
const BASELINE: DeckBaseline = {
  source: "complete",
  setAt: "2026-11-20T12:00:00.000Z",
  cards: [{ cardId: U(1), qty: 1 }],
};
const PRECON = { slug: "counter-blitz", name: "Counter Blitz", owns: true } as DeckPrecon;
const FULL: SaveSource = {
  entries: ENTRIES,
  meta: { name: "  Atraxa  ", description: "Counters.", notes: "   " },
  goals: null,
  hiddenTokens: ["b", "a"],
  precon: PRECON,
  baseline: BASELINE,
};

describe("the saved fields' table", () => {
  it("lists the six fields in the order a save sends them: the list first, the baseline last", () => {
    expect(SAVE_FIELDS.map((f) => f.key)).toEqual([
      "cards",
      "meta",
      "goals",
      "hidden",
      "precon",
      "baseline",
    ]);
    expect(new Set(SAVE_FIELDS.map((f) => f.key)).size).toBe(SAVE_FIELDS.length);
  });

  it("each field is one request: the list a PUT to its own route, every setting a PATCH of its own body", () => {
    const requests = SAVE_FIELDS.map((f) => ({
      key: f.key,
      method: f.method,
      url: f.url(DECK),
      body: JSON.parse(f.body(FULL)) as unknown,
    }));
    expect(requests).toEqual([
      {
        key: "cards",
        method: "PUT",
        url: `/api/decks/${DECK}/cards`,
        body: {
          cards: [
            { cardId: U(1), zone: "commander", qty: 1, tags: [] },
            { cardId: U(2), zone: "main", qty: 2, tags: ["Ramp"], printingId: U(92) },
          ],
        },
      },
      {
        key: "meta",
        method: "PATCH",
        url: `/api/decks/${DECK}`,
        body: { name: "Atraxa", description: "Counters.", notes: null },
      },
      { key: "goals", method: "PATCH", url: `/api/decks/${DECK}`, body: { goals: null } },
      {
        key: "hidden",
        method: "PATCH",
        url: `/api/decks/${DECK}`,
        body: { hiddenTokens: ["a", "b"] },
      },
      { key: "precon", method: "PATCH", url: `/api/decks/${DECK}`, body: { ownsPrecon: true } },
      { key: "baseline", method: "PATCH", url: `/api/decks/${DECK}`, body: { baseline: BASELINE } },
    ]);
  });

  it("a refused list says Card save failed; a refused setting says Save failed", () => {
    expect(SAVE_FIELDS.map((f) => f.refused(503))).toEqual([
      "Card save failed (503)",
      "Save failed (503)",
      "Save failed (503)",
      "Save failed (503)",
      "Save failed (503)",
      "Save failed (503)",
    ]);
  });

  it("the meta body leaves an empty name out (the old one stands) and saves empty details as null", () => {
    expect(metaPatchBody({ name: "   ", description: "", notes: "" })).toBe(
      '{"description":null,"notes":null}',
    );
    expect(metaPatchBody({ name: "Krenko", description: "Goblins", notes: "sideboard" })).toBe(
      '{"name":"Krenko","description":"Goblins","notes":"sideboard"}',
    );
  });

  it("an empty deck's bodies are what a fresh server row would save", () => {
    expect(savedBodies(EMPTY_SAVE_SOURCE)).toEqual({
      cards: '{"cards":[]}',
      meta: '{"description":null,"notes":null}',
      goals: '{"goals":null}',
      hidden: '{"hiddenTokens":null}',
      precon: '{"ownsPrecon":null}',
      baseline: '{"baseline":null}',
    });
    expect(cardsSaveBody([])).toBe('{"cards":[]}');
  });

  it("savedBodies carries every field of the table, so a new field has a baseline the day it is added", () => {
    const bodies = savedBodies(FULL);
    expect(Object.keys(bodies)).toEqual(SAVE_FIELDS.map((f) => f.key));
    for (const field of SAVE_FIELDS) expect(bodies[field.key]).toBe(field.body(FULL));
  });
});

describe("a draft with nothing to say", () => {
  const fresh = savedBodies(EMPTY_SAVE_SOURCE);
  const mints = (key: SaveFieldKey) => SAVE_FIELDS.find((f) => f.key === key)!.mintsDraft;

  it("an untouched draft has nothing to say", () => {
    expect(nothingToSay(EMPTY_SAVE_SOURCE, fresh)).toBe(true);
  });

  it.each([
    ["a card", { entries: ENTRIES }],
    ["a name", { meta: { name: "Atraxa", description: "", notes: "" } }],
    ["the precon's answer", { precon: PRECON }],
  ] as const)("%s is something to say", (_label, change) => {
    expect(nothingToSay({ ...EMPTY_SAVE_SOURCE, ...change }, fresh)).toBe(false);
  });

  it("the list, the meta, the goals and the precon answer mint a row; hidden tokens and the baseline never do alone", () => {
    expect(SAVE_FIELDS.filter((f) => f.mintsDraft).map((f) => f.key)).toEqual([
      "cards",
      "meta",
      "goals",
      "precon",
    ]);
    expect(mints("hidden")).toBe(false);
    expect(mints("baseline")).toBe(false);
    expect(
      nothingToSay({ ...EMPTY_SAVE_SOURCE, hiddenTokens: ["a"], baseline: BASELINE }, fresh),
    ).toBe(true);
  });

  it("a seeded name that is also the acknowledged one says nothing (a precon draft's name rides its create)", () => {
    const seeded: SaveSource = {
      ...EMPTY_SAVE_SOURCE,
      meta: { name: "Counter Blitz", description: "", notes: "" },
    };
    expect(nothingToSay(seeded, { ...fresh, meta: metaPatchBody(seeded.meta) })).toBe(true);
  });
});
