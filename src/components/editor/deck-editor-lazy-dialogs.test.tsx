/**
 * The editor when a dialog's chunk does not arrive (2026-11-30, the reviewed
 * plan's finding 5). History loads on demand; here its module fails to
 * import, as a dropped connection or a tab left open across a deploy would
 * make it. The editor must not go down with it: the dialog closes, a toast
 * says so, and the list, an unsaved edit and its autosave carry on.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CardWire } from "@/lib/decks/editor-state";
import { card } from "@/lib/games/mtg/test-fixtures";
import { MD_QUERY, WIDE_QUERY } from "./use-tier";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: null, isPending: false, error: null }) },
}));
// The chunk that never arrives.
vi.mock("@/components/editor/history-dialog", () => {
  throw new Error("Loading chunk failed");
});

import { DeckEditor } from "./deck-editor";

function stubViewport(width: number) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query === WIDE_QUERY ? width >= 1200 : query === MD_QUERY ? width >= 768 : false,
      media: query,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    })),
  );
}

const sol: CardWire = {
  ...card({
    name: "Sol Ring",
    primaryType: "Artifact",
    costValue: 1,
    attrs: { type_line: "Artifact", oracle_text: "", mana_cost: "{1}" },
  }),
  image: null,
};

const fetchMock = vi.fn();
const answer = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
function route(input: RequestInfo | URL, init?: RequestInit) {
  const url = String(input);
  const method = init?.method ?? "GET";
  if (url === "/api/decks/deck-1" && method === "GET") {
    return answer({
      deck: {
        id: "deck-1",
        publicId: "abcdefgh1234",
        game: "mtg",
        format: "commander",
        name: "Saved",
        description: null,
        notes: null,
        visibility: "unlisted",
        isOwner: true,
        forkedFrom: null,
        leaderIds: [],
      },
      cards: [{ cardId: sol.id, zone: "main", qty: 1, tags: [], printingId: null, card: sol }],
      owned: [],
      hasCollection: false,
    });
  }
  if (url.startsWith("/api/decks/deck-1/recommendations")) return answer({ recommendations: [] });
  if (url.startsWith("/api/decks/deck-1/combos")) return answer({ combos: [], inDeck: [] });
  return answer({});
}
const traffic = () =>
  fetchMock.mock.calls.map(
    ([url, init]) => `${(init as RequestInit | undefined)?.method ?? "GET"} ${String(url)}`,
  );

async function settle(ms = 250) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
async function pollFor<T>(query: () => T | null | undefined): Promise<T> {
  const deadline = performance.now() + 2000;
  for (;;) {
    const found = query();
    if (found) return found;
    if (performance.now() > deadline) throw new Error("pollFor: never appeared within 2 s");
    await settle(50);
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    });
  }
}
const section = (label: string) =>
  document.querySelector<HTMLElement>(`section[aria-label="${label}"]`)!;
const saveStatus = () =>
  document.querySelector("[data-slot=save-slot]")?.getAttribute("data-status");
function openMenu(trigger: HTMLElement) {
  fireEvent.pointerDown(trigger, { pointerType: "mouse", button: 0 });
  fireEvent.mouseDown(trigger, { button: 0 });
  fireEvent.click(trigger, { button: 0 });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  fetchMock.mockReset();
  fetchMock.mockImplementation(route);
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe("DeckEditor — a dialog whose chunk does not arrive (the reviewed plan's finding 5)", () => {
  it("History's chunk fails: no dialog, a toast that says so, and the editor, its unsaved edit and its autosave carry on", async () => {
    stubViewport(1440);
    render(<DeckEditor deckId="deck-1" />);
    await act(async () => {});
    await act(async () => {});
    fireEvent.click(
      within(section("Deck list")).getByRole("button", { name: "One more Sol Ring" }),
    );
    expect(saveStatus()).toBe("dirty");

    openMenu(screen.getByRole("button", { name: "More" }));
    const menu = await pollFor(() => screen.queryByRole("menu", { name: "More" }));
    fireEvent.click(within(menu).getByRole("menuitem", { name: "History" }));
    const toast = await pollFor(() =>
      screen.queryByText("Couldn't open that. Check your connection, or reload the page."),
    );
    expect(toast).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Deck history" })).toBeNull();
    // Nothing of the editor went with it: the pane, the list and the edit are there…
    expect(section("Deck list")).toBeTruthy();
    expect(document.querySelector("[data-slot=deck-size]")?.textContent).toContain("2 / 100");
    expect(traffic().some((t) => t.includes("/versions"))).toBe(false);
    // …and the edit saves on its own debounce, as if nothing had happened.
    await settle(1200);
    expect(traffic()).toContain("PUT /api/decks/deck-1/cards");
    expect(saveStatus()).toBe("saved");
    // The More menu still opens, and History is still offered: the next press asks again.
    openMenu(screen.getByRole("button", { name: "More" }));
    const again = await pollFor(() => screen.queryByRole("menu", { name: "More" }));
    expect(within(again).getByRole("menuitem", { name: "History" })).toBeTruthy();
  });
});
