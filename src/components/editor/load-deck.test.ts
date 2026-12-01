/**
 * loadEditableDeck (2026-11-30, the reviewed plan's finding 4): the editor's
 * load on its own. The request (no-store, the edit key when this browser
 * holds one, the caller's abort signal), each refusal's sentence, and the
 * wire turned into the editor's shapes: leaders in the decks-row order, a
 * null printing left off the entry, empty details as empty strings, the
 * baseline's cut cards in the card map, and who owns the deck here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CardWire } from "@/lib/decks/editor-state";
import { setDeckToken } from "@/lib/decks/token-store";
import { card } from "@/lib/games/mtg/test-fixtures";

import { loadEditableDeck, type DeckResponse } from "./load-deck";

const wire = (name: string, over: Parameters<typeof card>[0] = { name }): CardWire => ({
  ...card({ ...over, name }),
  image: null,
});
const tymna = wire("Tymna the Weaver", { name: "Tymna the Weaver", isLeaderCandidate: true });
const thrasios = wire("Thrasios, Triton Hero", {
  name: "Thrasios, Triton Hero",
  isLeaderCandidate: true,
});
const sol = wire("Sol Ring");
const cut = wire("Divination");

const row = (c: CardWire, zone: string, over: Partial<DeckResponse["cards"][number]> = {}) => ({
  cardId: c.id,
  zone,
  qty: 1,
  tags: [] as string[],
  printingId: null,
  card: c,
  ...over,
});

function response(over: Partial<DeckResponse["deck"]> = {}, rest: Partial<DeckResponse> = {}) {
  const body: DeckResponse = {
    deck: {
      id: "deck-1",
      publicId: "abcdefgh1234",
      game: "mtg",
      format: "commander",
      name: "Partners",
      description: null,
      notes: null,
      visibility: "unlisted",
      isOwner: true,
      forkedFrom: null,
      // The decks row's order: Tymna first, though the wire below sorts Thrasios before it by name.
      leaderIds: [tymna.id, thrasios.id],
      ...over,
    },
    // The wire sorts by name within a zone.
    cards: [
      row(thrasios, "commander"),
      row(tymna, "commander"),
      row(sol, "main", {
        qty: 1,
        tags: ["Ramp"],
        printingId: "aaaaaaaa-0000-4000-8000-000000000001",
      }),
    ],
    owned: [sol.id],
    hasCollection: true,
    ...rest,
  };
  return body;
}

const fetchMock = vi.fn();
const answer = (status: number, body: unknown = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

beforeEach(() => {
  window.localStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe("loadEditableDeck — the request", () => {
  it("asks the owner's GET with no-store and the caller's signal; no key header for an account deck", async () => {
    fetchMock.mockResolvedValue(answer(200, response()));
    const controller = new AbortController();
    const loaded = await loadEditableDeck("deck-1", controller.signal);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/decks/deck-1");
    expect(init.method).toBeUndefined();
    expect(init.cache).toBe("no-store");
    expect(init.signal).toBe(controller.signal);
    expect(init.headers).toEqual({});
    expect(loaded.share).toEqual({
      publicId: "abcdefgh1234",
      visibility: "unlisted",
      accountDeck: true,
    });
  });

  it("sends the edit key when this browser holds one, and the deck is a guest's here", async () => {
    setDeckToken("deck-1", "token-1");
    fetchMock.mockResolvedValue(answer(200, response()));
    const loaded = await loadEditableDeck("deck-1");
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.headers).toEqual({ "x-deck-token": "token-1" });
    expect(loaded.share.accountDeck).toBe(false);
  });

  it("an aborted request rejects with the fetch's own error", async () => {
    const aborted = new DOMException("The operation was aborted.", "AbortError");
    fetchMock.mockRejectedValue(aborted);
    await expect(loadEditableDeck("deck-1")).rejects.toBe(aborted);
  });
});

describe("loadEditableDeck — the refusals, in the load screen's words", () => {
  it("a 404 is a missing deck or a private one this browser has no key for", async () => {
    fetchMock.mockResolvedValue(answer(404));
    await expect(loadEditableDeck("deck-1")).rejects.toThrow(
      "Deck not found. If it's private, this browser doesn't have its key.",
    );
  });

  it("any other failed request names its status", async () => {
    fetchMock.mockResolvedValue(answer(503));
    await expect(loadEditableDeck("deck-1")).rejects.toThrow("Failed to load deck (503).");
  });

  it("a deck this browser can read but not edit says where the key lives", async () => {
    fetchMock.mockResolvedValue(answer(200, response({ isOwner: false })));
    await expect(loadEditableDeck("deck-1")).rejects.toThrow(
      "You don't have edit access to this deck on this browser. The edit key lives where the deck was created, and if you've claimed it into an account, sign in from the Account page first.",
    );
  });

  it.each([
    ["no game", { game: null }],
    ["a format the game does not have", { format: "nope" }],
  ] as const)("%s is an unknown game or format", async (_label, over) => {
    fetchMock.mockResolvedValue(answer(200, response(over)));
    await expect(loadEditableDeck("deck-1")).rejects.toThrow(
      "This deck has an unknown game or format.",
    );
  });
});

describe("loadEditableDeck — the wire in the editor's shapes", () => {
  it("leaders stand in the decks-row order, a chosen printing stays on its entry and a null one is left off", async () => {
    fetchMock.mockResolvedValue(answer(200, response()));
    const loaded = await loadEditableDeck("deck-1");
    expect(loaded.adapter.id).toBe("mtg");
    expect(loaded.format.code).toBe("commander");
    expect(loaded.entries).toEqual([
      { cardId: tymna.id, zone: "commander", qty: 1, tags: [] },
      { cardId: thrasios.id, zone: "commander", qty: 1, tags: [] },
      {
        cardId: sol.id,
        zone: "main",
        qty: 1,
        tags: ["Ramp"],
        printingId: "aaaaaaaa-0000-4000-8000-000000000001",
      },
    ]);
    expect([...loaded.cards.keys()].sort()).toEqual([tymna.id, thrasios.id, sol.id].sort());
    expect(loaded.cards.get(sol.id)?.name).toBe("Sol Ring");
    expect(loaded.owned).toEqual(new Set([sol.id]));
    expect(loaded.hasCollection).toBe(true);
  });

  it("empty details load as empty strings, and a deck with no settings loads them as none", async () => {
    fetchMock.mockResolvedValue(answer(200, response()));
    const loaded = await loadEditableDeck("deck-1");
    expect(loaded.meta).toEqual({ name: "Partners", description: "", notes: "" });
    expect(loaded.goals).toBeNull();
    expect(loaded.hiddenTokens).toBeNull();
    expect(loaded.precon).toBeNull();
    expect(loaded.baseline).toBeNull();
    expect(loaded.forkedFrom).toBeNull();
  });

  it("the details, the hidden tokens and the baseline come through, with the baseline's cut cards in the card map", async () => {
    const baseline = {
      source: "complete" as const,
      setAt: "2026-11-20T12:00:00.000Z",
      cards: [{ cardId: cut.id, qty: 1 }],
    };
    fetchMock.mockResolvedValue(
      answer(
        200,
        response(
          {
            description: "Value.",
            notes: "Cut the cute stuff.",
            hiddenTokens: ["b", "a"],
            baseline,
          },
          { baselineCards: [cut] },
        ),
      ),
    );
    const loaded = await loadEditableDeck("deck-1");
    expect(loaded.meta).toEqual({
      name: "Partners",
      description: "Value.",
      notes: "Cut the cute stuff.",
    });
    expect(loaded.hiddenTokens).toEqual(["a", "b"]);
    expect(loaded.baseline).toEqual(baseline);
    expect(loaded.cards.get(cut.id)?.name).toBe("Divination");
    // Not in the list: the map names it, the entries do not hold it.
    expect(loaded.entries.some((e) => e.cardId === cut.id)).toBe(false);
  });

  it("answers that leave out the collection fields load as no collection", async () => {
    const body = response() as Partial<DeckResponse>;
    delete body.owned;
    delete body.hasCollection;
    fetchMock.mockResolvedValue(answer(200, body));
    const loaded = await loadEditableDeck("deck-1");
    expect(loaded.owned).toEqual(new Set());
    expect(loaded.hasCollection).toBe(false);
  });
});
