/**
 * History in the editor, and the save queue behind it (2026-11-30, the
 * reviewed plan's findings 1 and 2). A version is cut from the SAVED list:
 * Save version freezes it, and Restore keeps it as the safety version before
 * swapping. So both first save what is on screen, wait for every save
 * already queued, and go no further when that save fails: the dialog stays
 * open and says so, the list on screen and "Save failed" stay, and pressing
 * the action again is the retry. Before, Save version posted straight away
 * (inside the debounce window the version missed the newest edit) and
 * Restore awaited a flush that swallows its own failure, so a restore could
 * go out over an edit the server never got.
 *
 * The slot's half (finding 2): two saves queued, and the slot says "Saved"
 * only when the second has answered; a first that fails is made good by a
 * second that carries what the first could not.
 *
 * The fields' half (finding 3): the save and the tab-exit copy walk one
 * table (save-fields.ts) and deliver it their own ways. A rename and a card
 * edit in one burst go as the list's PUT and then the meta's PATCH, each
 * awaited; the same burst on a closing tab goes as two keepalive copies at
 * once; and a save refused at the PATCH keeps the list it had acknowledged,
 * so the retry sends the PATCH alone.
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

const artifact = (name: string, costValue: number): CardWire => ({
  ...card({
    name,
    primaryType: "Artifact",
    costValue,
    attrs: { type_line: "Artifact", oracle_text: "", mana_cost: `{${costValue}}` },
  }),
  image: null,
});
const sol = artifact("Sol Ring", 1);
const signet = artifact("Arcane Signet", 2);

const row = (c: CardWire, qty = 1) => ({
  cardId: c.id,
  zone: "main",
  qty,
  tags: [] as string[],
  printingId: null,
  card: c,
});
/** The saved list the editor loads, and the list version 1 holds. */
const SAVED = [row(sol), row(signet)];
const VERSION_1 = [row(sol)];

const versionRow = (version: number, note: string | null) => ({
  version,
  note,
  kind: "saved",
  createdAt: "2026-11-20T20:00:00.000Z",
  cardCount: 2,
  record: null,
});

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}
type Answer = { ok: boolean; status: number; json: () => Promise<unknown> };
const answer = (status: number, body: unknown = {}): Answer => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

const fetchMock = vi.fn();
/** What the deck's GET says: the restore swaps it, as the server's list is swapped. */
let serverList = SAVED;
/** The answer to each cards PUT and each meta PATCH, in call order; past the end, 200. */
let putAnswers: (Answer | Promise<Answer>)[] = [];
let patchAnswers: (Answer | Promise<Answer>)[] = [];
/** Gates for the deck's GET, in call order: a GET with a gate answers once it opens, with the list the server holds THEN. */
let loadGates: Promise<void>[] = [];
function route(input: RequestInfo | URL, init?: RequestInit) {
  const url = String(input);
  const method = init?.method ?? "GET";
  if (url === "/api/decks/deck-1" && method === "GET") {
    const gate = loadGates.shift();
    return gate ? gate.then(deckAnswer) : deckAnswer();
  }
  return routeRest(url, method);
}
function deckAnswer() {
  return answer(200, {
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
    cards: serverList,
    owned: [],
    hasCollection: false,
  });
}
function routeRest(url: string, method: string) {
  if (url === "/api/decks/deck-1/cards" && method === "PUT") {
    return putAnswers.shift() ?? answer(200);
  }
  if (url === "/api/decks/deck-1" && method === "PATCH") {
    return patchAnswers.shift() ?? answer(200);
  }
  if (url === "/api/decks/deck-1/versions" && method === "GET") {
    return answer(200, {
      versions: [versionRow(2, "post-FNM"), versionRow(1, null)],
      currentVersion: 2,
      cap: 50,
      playedAllowance: 100,
      latestListHash: null,
    });
  }
  if (url === "/api/decks/deck-1/versions" && method === "POST") {
    return answer(201, { version: 3, cardCount: 3 });
  }
  if (url === "/api/decks/deck-1/versions/1/restore" && method === "POST") {
    serverList = VERSION_1;
    return answer(200, {
      restoredVersion: 1,
      safetyVersion: 3,
      count: 1,
      printingsReset: 0,
      cardsDropped: 0,
    });
  }
  if (url === "/api/decks/deck-1/games" && method === "GET") {
    return answer(200, {
      games: [],
      total: 0,
      playedSnapshots: 0,
      playedAllowance: 100,
      record: [],
      lists: [],
      names: {},
    });
  }
  if (url === "/api/decks/deck-1/games" && method === "POST") {
    return answer(201, {
      game: {
        id: 42,
        version: 3,
        playedOn: "2026-12-01",
        podSize: 4,
        result: "win",
        endTurn: null,
        tableLevel: null,
        seat: null,
        opponents: null,
        notes: null,
        createdAt: "2026-12-01T20:00:00.000Z",
      },
      version: 3,
      minted: true,
      capped: false,
    });
  }
  if (url.startsWith("/api/decks/deck-1/recommendations")) {
    return answer(200, { recommendations: [] });
  }
  if (url.startsWith("/api/decks/deck-1/combos")) return answer(200, { combos: [], inDeck: [] });
  return answer(200, {});
}

/** Every request so far, in order: "METHOD url". */
const traffic = () =>
  fetchMock.mock.calls.map(
    ([url, init]) => `${(init as RequestInit | undefined)?.method ?? "GET"} ${String(url)}`,
  );
const count = (line: string) => traffic().filter((t) => t === line).length;
const PUT = "PUT /api/decks/deck-1/cards";
const PATCH = "PATCH /api/decks/deck-1";
const CUT = "POST /api/decks/deck-1/versions";
const RESTORE = "POST /api/decks/deck-1/versions/1/restore";
const LOAD = "GET /api/decks/deck-1";
const VERSIONS = "GET /api/decks/deck-1/versions";
const LOG = "POST /api/decks/deck-1/games";
/** The quantities the newest cards PUT carried, by card. */
const lastPut = () => {
  const [, init] = fetchMock.mock.calls
    .filter(([, i]) => (i as RequestInit | undefined)?.method === "PUT")
    .at(-1)!;
  const body = JSON.parse((init as RequestInit).body as string) as {
    cards: { cardId: string; qty?: number }[];
  };
  return Object.fromEntries(body.cards.map((c) => [c.cardId, c.qty ?? 1]));
};

async function settle(ms = 250) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
/** Poll with the faked timers (RTL's own polling rides setTimeout, which this file fakes). */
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

const saveStatus = () =>
  document.querySelector("[data-slot=save-slot]")?.getAttribute("data-status");
const section = (label: string) =>
  document.querySelector<HTMLElement>(`section[aria-label="${label}"]`)!;
const deckSize = () => document.querySelector("[data-slot=deck-size]")?.textContent ?? "";
const history = () => screen.queryByRole("dialog", { name: "Deck history" });
const games = () => screen.queryByRole("dialog", { name: "Games" });

/** Base UI menu triggers open on the pointer sequence, not a bare click. */
function openMenu(trigger: HTMLElement) {
  fireEvent.pointerDown(trigger, { pointerType: "mouse", button: 0 });
  fireEvent.mouseDown(trigger, { button: 0 });
  fireEvent.click(trigger, { button: 0 });
}
async function openHistory() {
  openMenu(screen.getByRole("button", { name: "More" }));
  const menu = await pollFor(() => screen.queryByRole("menu", { name: "More" }));
  fireEvent.click(within(menu).getByRole("menuitem", { name: "History" }));
  const dialog = await pollFor(history);
  await pollFor(() => (dialog.textContent?.includes("post-FNM") ? dialog : null));
  return dialog;
}
async function openGames() {
  openMenu(screen.getByRole("button", { name: "More" }));
  const menu = await pollFor(() => screen.queryByRole("menu", { name: "More" }));
  fireEvent.click(within(menu).getByRole("menuitem", { name: "Games…" }));
  return pollFor(games);
}
/** The loaded editor with one unsaved edit: a second Sol Ring, inside the debounce window. */
async function editedDeck() {
  stubViewport(1440);
  render(<DeckEditor deckId="deck-1" />);
  await act(async () => {});
  await act(async () => {});
  fireEvent.click(within(section("Deck list")).getByRole("button", { name: "One more Sol Ring" }));
  expect(saveStatus()).toBe("dirty");
}
const pressSaveVersion = (dialog: HTMLElement) =>
  fireEvent.click(within(dialog).getByRole("button", { name: "Save version" }));
/** Version 1's Restore (the list is newest first). */
const pressRestore = (dialog: HTMLElement) =>
  fireEvent.click(within(dialog).getAllByRole("button", { name: "Restore" })[1]);
const says = (dialog: HTMLElement, text: string) =>
  pollFor(() => (dialog.textContent?.includes(text) ? dialog : null));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  serverList = SAVED;
  putAnswers = [];
  patchAnswers = [];
  loadGates = [];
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
  vi.spyOn(window, "confirm").mockReturnValue(true);
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("DeckEditor — History waits for the save (the reviewed plan's finding 1)", () => {
  it("Save version inside the debounce window saves the edit first, then cuts the version", async () => {
    await editedDeck();
    const dialog = await openHistory();
    // Still inside the window: nothing has been sent, and the slot says so.
    expect(saveStatus()).toBe("dirty");
    expect(count(PUT)).toBe(0);

    pressSaveVersion(dialog);
    await says(dialog, "Saved version 3 (3 cards).");
    const sent = traffic();
    expect(sent.indexOf(PUT)).toBeGreaterThan(-1);
    expect(sent.indexOf(CUT)).toBeGreaterThan(sent.indexOf(PUT));
    expect(lastPut()[sol.id]).toBe(2);
    expect(count(PUT)).toBe(1);
    expect(saveStatus()).toBe("saved");
  });

  it("Save version after a failed save cuts no version: the dialog stays and says so, the note is kept, and pressing again saves and cuts it", async () => {
    putAnswers = [answer(500)];
    await editedDeck();
    const dialog = await openHistory();
    const note = within(dialog).getByRole("textbox", { name: "Version note" });
    fireEvent.change(note, { target: { value: "before the swap" } });

    pressSaveVersion(dialog);
    await pollFor(() => dialog.textContent?.includes("didn't save") || count(CUT) > 0 || null);
    expect(count(PUT)).toBe(1);
    expect(count(CUT)).toBe(0);
    expect(dialog.textContent).toContain(
      "Your latest changes didn't save, so no version was saved. Try again.",
    );
    expect(history()).not.toBeNull();
    expect((note as HTMLInputElement).value).toBe("before the swap");
    // The editor behind the dialog: the list on screen, and the failure in the slot.
    expect(saveStatus()).toBe("error");
    expect(deckSize()).toContain("3 / 100");

    // The retry: the same button. The save goes again, and only then the version.
    pressSaveVersion(dialog);
    await says(dialog, "Saved version 3 (3 cards).");
    expect(count(PUT)).toBe(2);
    expect(count(CUT)).toBe(1);
    expect(lastPut()[sol.id]).toBe(2);
    expect(dialog.textContent).not.toContain("didn't save");
    expect(saveStatus()).toBe("saved");
    const body = JSON.parse(
      (
        fetchMock.mock.calls.find(
          ([url, init]) =>
            String(url) === "/api/decks/deck-1/versions" &&
            (init as RequestInit | undefined)?.method === "POST",
        )![1] as RequestInit
      ).body as string,
    ) as { note: string };
    expect(body.note).toBe("before the swap");
  });

  it("Restore after a failed save restores nothing: the list on screen stays, with Save failed; pressing again saves, restores and re-hydrates", async () => {
    putAnswers = [answer(500)];
    await editedDeck();
    const dialog = await openHistory();

    pressRestore(dialog);
    await pollFor(() => dialog.textContent?.includes("didn't save") || count(RESTORE) > 0 || null);
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(count(PUT)).toBe(1);
    // The reproduction: before the fix this restore went out over the unsaved edit.
    expect(count(RESTORE)).toBe(0);
    expect(count(LOAD)).toBe(1);
    expect(dialog.textContent).toContain(
      "Your latest changes didn't save, so nothing was restored. Try again.",
    );
    expect(history()).not.toBeNull();
    expect(saveStatus()).toBe("error");
    expect(deckSize()).toContain("3 / 100");

    // The retry: confirmed again, the edit saved first, then the swap and the re-hydrate.
    pressRestore(dialog);
    await says(dialog, "Restored version 1; the previous list is version 3.");
    expect(window.confirm).toHaveBeenCalledTimes(2);
    const sent = traffic();
    expect(count(PUT)).toBe(2);
    expect(lastPut()[sol.id]).toBe(2);
    expect(sent.lastIndexOf(PUT)).toBeLessThan(sent.indexOf(RESTORE));
    expect(sent.lastIndexOf(LOAD)).toBeGreaterThan(sent.indexOf(RESTORE));
    expect(count(LOAD)).toBe(2);
    await pollFor(() => (deckSize().includes("1 / 100") ? true : null));
    expect(saveStatus()).toBe("saved");
    // The restored list is the saved one: no save follows it.
    await settle(1500);
    expect(count(PUT)).toBe(2);
  });

  it("Restore with an unsaved edit: confirmed, the edit saved, then the restore and the re-hydrate", async () => {
    await editedDeck();
    const dialog = await openHistory();
    pressRestore(dialog);
    await says(dialog, "Restored version 1; the previous list is version 3.");
    const sent = traffic();
    expect(sent.indexOf(PUT)).toBeGreaterThan(-1);
    expect(sent.indexOf(RESTORE)).toBeGreaterThan(sent.indexOf(PUT));
    expect(sent.lastIndexOf(LOAD)).toBeGreaterThan(sent.indexOf(RESTORE));
    expect(lastPut()[sol.id]).toBe(2);
  });

  it("with nothing unsaved, neither action sends a save of its own; a cancelled confirm sends nothing", async () => {
    stubViewport(1440);
    render(<DeckEditor deckId="deck-1" />);
    await act(async () => {});
    await act(async () => {});
    const dialog = await openHistory();
    pressSaveVersion(dialog);
    await says(dialog, "Saved version 3 (3 cards).");
    expect(count(CUT)).toBe(1);

    vi.mocked(window.confirm).mockReturnValueOnce(false);
    pressRestore(dialog);
    await settle();
    expect(count(RESTORE)).toBe(0);

    pressRestore(dialog);
    await says(dialog, "Restored version 1; the previous list is version 3.");
    expect(count(RESTORE)).toBe(1);
    expect(count(PUT)).toBe(0);
    expect(count(PATCH)).toBe(0);
  });

  it("a save in flight and a second one queued: Save version waits for both before it cuts", async () => {
    const first = deferred<Answer>();
    const second = deferred<Answer>();
    putAnswers = [first.promise, second.promise];
    await editedDeck();
    // The debounce runs out: the first save is out and unanswered.
    await settle(1000);
    expect(count(PUT)).toBe(1);
    expect(saveStatus()).toBe("saving");
    // A second edit while it is out, then History inside that edit's window.
    fireEvent.click(
      within(section("Deck list")).getByRole("button", { name: "One more Arcane Signet" }),
    );
    const dialog = await openHistory();
    pressSaveVersion(dialog);
    await settle();
    // Queued behind the first save: no second PUT yet, and no version.
    expect(count(PUT)).toBe(1);
    expect(count(CUT)).toBe(0);

    await act(async () => {
      first.resolve(answer(200));
    });
    await settle();
    // The first answered. The second is out now; the slot has not said Saved, and no version is cut.
    expect(count(PUT)).toBe(2);
    expect(saveStatus()).toBe("saving");
    expect(count(CUT)).toBe(0);

    await act(async () => {
      second.resolve(answer(200));
    });
    await says(dialog, "Saved version 3 (3 cards).");
    expect(count(CUT)).toBe(1);
    expect(lastPut()).toEqual({ [sol.id]: 2, [signet.id]: 2 });
    expect(saveStatus()).toBe("saved");
  });

  // LATER row 568, call 2 (the owner's choice a, 2026-12-01). The dialog is
  // modal, so an edit behind a waiting action takes one Escape, and until
  // 2026-12-01 the action a player had confirmed kept waiting after the
  // dialog closed and then ran: the list changed, or a version was cut,
  // after they had taken the dialog away. An action still waiting for the
  // save when its dialog closes is dropped now, as a logged game is.
  describe("the dialog closed while an action waits for the save: the action is dropped", () => {
    /** An action pressed over a slow save, then the dialog closed with Escape. */
    async function pressThenClose(press: (dialog: HTMLElement) => void, saves: number) {
      const answers = Array.from({ length: saves }, () => deferred<Answer>());
      putAnswers = answers.map((a) => a.promise);
      await editedDeck();
      const dialog = await openHistory();
      press(dialog);
      await settle();
      // The edit's save is out and unanswered; the action waits for it.
      expect(count(PUT)).toBe(1);
      expect(count(RESTORE) + count(CUT)).toBe(0);
      fireEvent.keyDown(dialog, { key: "Escape" });
      await pollFor(() => (history() === null ? true : null));
      return answers;
    }
    const sent = () =>
      traffic().filter((t) => t === PUT || t === RESTORE || t === CUT || t === LOAD);

    it("Restore: the save answers after the dialog closed; the edit is saved and nothing is restored", async () => {
      const [first] = await pressThenClose(pressRestore, 1);
      expect(window.confirm).toHaveBeenCalledTimes(1);
      await act(async () => {
        first.resolve(answer(200));
      });
      await settle(500);
      expect(sent()).toEqual([LOAD, PUT]);
      expect(deckSize()).toContain("3 / 100");
      expect(saveStatus()).toBe("saved");
    });

    it("Save version: the save answers after the dialog closed, and no version is cut", async () => {
      const [first] = await pressThenClose(pressSaveVersion, 1);
      await act(async () => {
        first.resolve(answer(200));
      });
      await settle(500);
      expect(sent()).toEqual([LOAD, PUT]);
      expect(saveStatus()).toBe("saved");
    });

    it.each([
      { firstSave: 200, secondSave: 200 },
      { firstSave: 200, secondSave: 500 },
      { firstSave: 500, secondSave: 200 },
      { firstSave: 500, secondSave: 500 },
    ])(
      "Restore: an edit made behind the closed dialog is never restored over: saves answering $firstSave then $secondSave restore nothing",
      async ({ firstSave, secondSave }) => {
        const [first, second] = await pressThenClose(pressRestore, 2);
        fireEvent.click(
          within(section("Deck list")).getByRole("button", { name: "One more Arcane Signet" }),
        );
        await settle(1000);
        // The second save is queued behind the first, which is still out.
        expect(count(PUT)).toBe(1);
        await act(async () => {
          first.resolve(answer(firstSave));
        });
        await settle();
        expect(count(PUT)).toBe(2);
        expect(lastPut()).toEqual({ [sol.id]: 2, [signet.id]: 2 });
        await act(async () => {
          second.resolve(answer(secondSave));
        });
        await settle(500);
        expect(sent()).toEqual([LOAD, PUT, PUT]);
        // The list on screen is the player's, both edits in it.
        expect(deckSize()).toContain("4 / 100");
        expect(saveStatus()).toBe(secondSave === 200 ? "saved" : "error");
      },
    );

    it("left open, the same wait ends in the restore", async () => {
      const save = deferred<Answer>();
      putAnswers = [save.promise];
      await editedDeck();
      const dialog = await openHistory();
      pressRestore(dialog);
      await settle();
      expect(sent()).toEqual([LOAD, PUT]);
      await act(async () => {
        save.resolve(answer(200));
      });
      await says(dialog, "Restored version 1; the previous list is version 3.");
      await pollFor(() => (deckSize().includes("1 / 100") ? true : null));
      expect(sent()).toEqual([LOAD, PUT, RESTORE, LOAD]);
    });
  });
});

// LATER row 568, call 1 (the owner's choices a and b together, 2026-12-01).
// The dialog said "Restored" at once and reloaded its own list before it
// asked the editor to re-read the deck, so for a moment the screen behind it
// was the list from before the restore, marked saved. Escape closed the
// dialog in that moment, and an edit made there was replaced when the
// restored list arrived. Now the editor re-reads first, and the dialog
// cannot be closed from the restore being sent until the editor holds the
// restored list, ten seconds at most.
describe("DeckEditor — after a Restore the editor reloads first, and the dialog stays until it has (LATER row 568, call 1)", () => {
  const sent = () => traffic().filter((t) => t === RESTORE || t === LOAD || t === VERSIONS);
  async function restoreOverAGatedReload() {
    stubViewport(1440);
    render(<DeckEditor deckId="deck-1" />);
    await act(async () => {});
    await act(async () => {});
    const dialog = await openHistory();
    const reload = deferred<void>();
    loadGates = [reload.promise];
    pressRestore(dialog);
    await pollFor(() => (count(LOAD) === 2 ? true : null));
    return { dialog, reload };
  }

  it("the restore is in and the editor's reload is out: the dialog has not asked for its list again, and Escape does not close it", async () => {
    const { dialog, reload } = await restoreOverAGatedReload();
    expect(sent()).toEqual([LOAD, VERSIONS, RESTORE, LOAD]);
    // The screen behind the dialog is still the list from before the restore.
    expect(deckSize()).toContain("2 / 100");
    fireEvent.keyDown(dialog, { key: "Escape" });
    await settle();
    expect(history()).not.toBeNull();

    await act(async () => {
      reload.resolve();
    });
    await pollFor(() => (deckSize().includes("1 / 100") ? true : null));
    await pollFor(() => (count(VERSIONS) === 2 ? true : null));
    expect(sent()).toEqual([LOAD, VERSIONS, RESTORE, LOAD, VERSIONS]);
    expect(dialog.textContent).toContain("Restored version 1; the previous list is version 3.");
    // The editor holds the restored list: the dialog closes as it always did.
    fireEvent.keyDown(dialog, { key: "Escape" });
    await pollFor(() => (history() === null ? true : null));
  });

  it("a reload that never answers lets the dialog go after ten seconds", async () => {
    const { dialog } = await restoreOverAGatedReload();
    await settle(9000);
    fireEvent.keyDown(dialog, { key: "Escape" });
    await settle();
    expect(history()).not.toBeNull();
    await settle(1200);
    fireEvent.keyDown(dialog, { key: "Escape" });
    await pollFor(() => (history() === null ? true : null));
  });
});

// LATER row 568, call 3 (the owner's choice a, 2026-12-01). A tab going
// hidden sends its unsaved fields as keepalive copies. The next save waits
// for them; a version action with nothing unsaved did not, so a copy that
// stalled could land AFTER a restore and put the older list back until the
// next save. Both version actions now wait for a copy still unanswered, ten
// seconds at most, as a save does.
describe("DeckEditor — a version action waits for a background copy still unanswered (LATER row 568, call 3)", () => {
  /** An edit saved by its own PUT while a hidden tab's copy of it is still out, then Restore pressed. */
  async function restoreWithACopyOut() {
    const save = deferred<Answer>();
    const copy = deferred<Answer>();
    putAnswers = [save.promise, copy.promise];
    await editedDeck();
    await settle(1000);
    expect(count(PUT)).toBe(1);
    // The tab goes away with the save unanswered: its list goes again, as a keepalive copy.
    window.dispatchEvent(new Event("pagehide"));
    expect(count(PUT)).toBe(2);
    await act(async () => {
      save.resolve(answer(200));
    });
    await settle();
    expect(saveStatus()).toBe("saved");
    const dialog = await openHistory();
    pressRestore(dialog);
    await settle();
    return { dialog, copy };
  }

  it("Restore waits for the copy, then restores", async () => {
    const { dialog, copy } = await restoreWithACopyOut();
    // Nothing is unsaved, and still nothing is restored: the copy could land after it.
    expect(count(RESTORE)).toBe(0);
    await act(async () => {
      copy.resolve(answer(200));
    });
    await says(dialog, "Restored version 1; the previous list is version 3.");
    expect(traffic().filter((t) => t === PUT || t === RESTORE)).toEqual([PUT, PUT, RESTORE]);
  });

  // The independent review of 4a57159: the wait ran once, before the save's
  // own. A tab that goes away while the action waits on that save sends its
  // copy then, and the save answering let the restore out with the copy
  // unanswered.
  it("a copy sent while the action waits for its own save is waited for too", async () => {
    const save = deferred<Answer>();
    const copy = deferred<Answer>();
    putAnswers = [save.promise, copy.promise];
    await editedDeck();
    const dialog = await openHistory();
    pressRestore(dialog);
    await settle();
    // The action waits on the edit's save, which is out.
    expect(count(PUT)).toBe(1);
    // The tab goes away meanwhile: the list goes again, as a keepalive copy.
    window.dispatchEvent(new Event("pagehide"));
    expect(count(PUT)).toBe(2);
    await act(async () => {
      save.resolve(answer(200));
    });
    await settle();
    // The save has answered and the copy has not: nothing is restored yet.
    expect(count(RESTORE)).toBe(0);
    await act(async () => {
      copy.resolve(answer(200));
    });
    await says(dialog, "Restored version 1; the previous list is version 3.");
    expect(traffic().filter((t) => t === PUT || t === RESTORE)).toEqual([PUT, PUT, RESTORE]);
  });

  it("a copy that never answers is waited for ten seconds, and no longer", async () => {
    const { dialog } = await restoreWithACopyOut();
    await settle(9000);
    expect(count(RESTORE)).toBe(0);
    await settle(1200);
    await says(dialog, "Restored version 1; the previous list is version 3.");
    expect(count(RESTORE)).toBe(1);
  });
});

// The game journal (LATER row 572). Games… flushes the editor and then reads
// the dirty flag (Y9a). That check is sound while the dialog is open, because
// the dialog is modal and no edit lands behind it. Its hole needed the dialog
// CLOSED while a log waited: an edit made then could clear the flag with its
// own queued save, and the game went out against a list it was not played
// with. Since 2026-12-01 a log that is still waiting when its dialog closes
// is dropped: the player took the dialog away, and nothing is logged.
describe("DeckEditor — a result pressed, then the dialog closed, logs nothing (LATER row 572)", () => {
  /** A result pressed over a slow save, then the dialog closed with Escape. */
  async function pressThenClose(saves: number) {
    const answers = Array.from({ length: saves }, () => deferred<Answer>());
    putAnswers = answers.map((a) => a.promise);
    await editedDeck();
    const dialog = await openGames();
    fireEvent.click(within(dialog).getByRole("button", { name: "Won" }));
    await settle();
    // The edit's save is out and unanswered; the log waits for it.
    expect(count(PUT)).toBe(1);
    expect(count(LOG)).toBe(0);
    fireEvent.keyDown(dialog, { key: "Escape" });
    await pollFor(() => (games() === null ? true : null));
    return answers;
  }
  const sent = () => traffic().filter((t) => t === PUT || t === LOG);

  it("the save answers after the dialog closed: the edit is saved and no game is logged", async () => {
    const [first] = await pressThenClose(1);
    await act(async () => {
      first.resolve(answer(200));
    });
    await settle(500);
    expect(sent()).toEqual([PUT]);
    expect(saveStatus()).toBe("saved");
    expect(screen.queryByText("Logged a win")).toBeNull();
  });

  it.each([
    { firstSave: 200, secondSave: 200 },
    { firstSave: 200, secondSave: 500 },
    { firstSave: 500, secondSave: 200 },
    { firstSave: 500, secondSave: 500 },
  ])(
    "an edit made behind the closed dialog is never saved under a game: saves answering $firstSave then $secondSave log nothing",
    async ({ firstSave, secondSave }) => {
      const [first, second] = await pressThenClose(2);
      fireEvent.click(
        within(section("Deck list")).getByRole("button", { name: "One more Arcane Signet" }),
      );
      await settle(1000);
      // The second save is queued behind the first, which is still out.
      expect(count(PUT)).toBe(1);
      await act(async () => {
        first.resolve(answer(firstSave));
      });
      await settle();
      expect(count(PUT)).toBe(2);
      expect(lastPut()).toEqual({ [sol.id]: 2, [signet.id]: 2 });
      await act(async () => {
        second.resolve(answer(secondSave));
      });
      await settle(500);
      expect(sent()).toEqual([PUT, PUT]);
      expect(saveStatus()).toBe(secondSave === 200 ? "saved" : "error");
    },
  );

  it("Games… opened again and the result pressed again logs one game, once the save has answered", async () => {
    const [first] = await pressThenClose(1);
    const dialog = await openGames();
    fireEvent.click(within(dialog).getByRole("button", { name: "Won" }));
    await settle();
    expect(count(LOG)).toBe(0);
    await act(async () => {
      first.resolve(answer(200));
    });
    await pollFor(() => (count(LOG) === 1 ? true : null));
    await settle(500);
    // The first press was dropped with its dialog; only the second one logged.
    expect(sent()).toEqual([PUT, LOG]);
  });

  it("left open, the dialog waits for the save and then logs", async () => {
    const save = deferred<Answer>();
    putAnswers = [save.promise];
    await editedDeck();
    const dialog = await openGames();
    fireEvent.click(within(dialog).getByRole("button", { name: "Won" }));
    await settle();
    expect(sent()).toEqual([PUT]);
    await act(async () => {
      save.resolve(answer(200));
    });
    await pollFor(() => (count(LOG) === 1 ? true : null));
    expect(sent()).toEqual([PUT, LOG]);
    expect(games()).toBeNull();
  });

  it("with nothing unsaved, a log sends no save of its own", async () => {
    stubViewport(1440);
    render(<DeckEditor deckId="deck-1" />);
    await act(async () => {});
    await act(async () => {});
    const dialog = await openGames();
    fireEvent.click(within(dialog).getByRole("button", { name: "Won" }));
    await pollFor(() => (count(LOG) === 1 ? true : null));
    expect(count(PUT)).toBe(0);
    expect(count(PATCH)).toBe(0);
  });
});

describe("DeckEditor — the save slot and two queued saves (the reviewed plan's finding 2)", () => {
  it("the slot says Saved only once the second save has answered", async () => {
    const first = deferred<Answer>();
    const second = deferred<Answer>();
    putAnswers = [first.promise, second.promise];
    await editedDeck();
    await settle(1000);
    expect(count(PUT)).toBe(1);
    // An edit while the first save is out, and its own debounce: the second save queues.
    fireEvent.click(
      within(section("Deck list")).getByRole("button", { name: "One more Arcane Signet" }),
    );
    expect(saveStatus()).toBe("dirty");
    await settle(1000);
    expect(count(PUT)).toBe(1);
    expect(saveStatus()).toBe("saving");

    await act(async () => {
      first.resolve(answer(200));
    });
    await settle();
    expect(count(PUT)).toBe(2);
    expect(saveStatus()).toBe("saving");

    await act(async () => {
      second.resolve(answer(200));
    });
    await settle();
    expect(saveStatus()).toBe("saved");
    expect(lastPut()).toEqual({ [sol.id]: 2, [signet.id]: 2 });
  });

  it("a first save that fails is made good by the second: it sends what the first could not, and the slot ends on Saved", async () => {
    const rename = deferred<Answer>();
    patchAnswers = [rename.promise];
    stubViewport(1440);
    render(<DeckEditor deckId="deck-1" />);
    await act(async () => {});
    await act(async () => {});
    // The first save: a rename, out and unanswered.
    fireEvent.change(screen.getByRole("textbox", { name: "Deck name" }), {
      target: { value: "Renamed" },
    });
    await settle(1000);
    expect(count(PATCH)).toBe(1);
    // The second save queues behind it: a card edit and its debounce.
    fireEvent.click(
      within(section("Deck list")).getByRole("button", { name: "One more Sol Ring" }),
    );
    await settle(1000);
    expect(count(PUT)).toBe(0);
    expect(saveStatus()).toBe("saving");

    // The rename fails. The second save is still to come, so the slot does not say Save failed.
    await act(async () => {
      rename.resolve(answer(500));
    });
    await settle();
    expect(saveStatus()).toBe("saved");
    // The second save sent the list AND the rename the server never acknowledged.
    expect(count(PUT)).toBe(1);
    expect(count(PATCH)).toBe(2);
    const renames = fetchMock.mock.calls
      .filter(
        ([url, init]) =>
          String(url) === "/api/decks/deck-1" &&
          (init as RequestInit | undefined)?.method === "PATCH",
      )
      .map(([, init]) => JSON.parse((init as RequestInit).body as string) as { name?: string });
    expect(renames.map((r) => r.name)).toEqual(["Renamed", "Renamed"]);
    // Nothing is left to send.
    await settle(1500);
    expect(count(PUT)).toBe(1);
    expect(count(PATCH)).toBe(2);
  });
});

describe("DeckEditor — one table of saved fields, two deliveries (the reviewed plan's finding 3)", () => {
  /** A rename and a second Sol Ring, both inside one debounce window. */
  async function renamedAndEdited() {
    stubViewport(1440);
    const view = render(<DeckEditor deckId="deck-1" />);
    await act(async () => {});
    await act(async () => {});
    fireEvent.change(screen.getByRole("textbox", { name: "Deck name" }), {
      target: { value: "Renamed" },
    });
    fireEvent.click(
      within(section("Deck list")).getByRole("button", { name: "One more Sol Ring" }),
    );
    expect(saveStatus()).toBe("dirty");
    return view;
  }
  const keepaliveCopies = () =>
    fetchMock.mock.calls
      .filter(([, init]) => (init as RequestInit | undefined)?.keepalive === true)
      .map(([url, init]) => `${(init as RequestInit).method} ${String(url)}`);

  it("the save sends the list's PUT, then the meta's PATCH: each answer awaited, in the table's order", async () => {
    const put = deferred<Answer>();
    putAnswers = [put.promise];
    await renamedAndEdited();
    await settle(1000);
    // The list is out and unanswered: the PATCH waits its turn.
    expect(traffic().filter((t) => t === PUT || t === PATCH)).toEqual([PUT]);
    await act(async () => {
      put.resolve(answer(200));
    });
    await settle();
    expect(traffic().filter((t) => t === PUT || t === PATCH)).toEqual([PUT, PATCH]);
    expect(keepaliveCopies()).toEqual([]);
    expect(saveStatus()).toBe("saved");
  });

  it("a closing tab sends the same two fields as keepalive copies, at once, and the debounce has nothing left", async () => {
    // Neither copy is answered yet: a closing tab waits for nothing.
    putAnswers = [new Promise<Answer>(() => {})];
    patchAnswers = [new Promise<Answer>(() => {})];
    await renamedAndEdited();
    window.dispatchEvent(new Event("pagehide"));
    expect(keepaliveCopies()).toEqual([PUT, PATCH]);
    expect(lastPut()[sol.id]).toBe(2);
  });

  it("a save refused at the PATCH keeps the list the server acknowledged: the retry sends the PATCH alone", async () => {
    patchAnswers = [answer(500)];
    await renamedAndEdited();
    await settle(1000);
    expect(traffic().filter((t) => t === PUT || t === PATCH)).toEqual([PUT, PATCH]);
    expect(saveStatus()).toBe("error");

    fireEvent.click(within(section("Deck toolbar")).getByRole("button", { name: "Retry" }));
    await settle();
    expect(traffic().filter((t) => t === PUT || t === PATCH)).toEqual([PUT, PATCH, PATCH]);
    expect(saveStatus()).toBe("saved");
  });
});

it("Share remains qualified through the second queued save, failure and retry", async () => {
  const first = deferred<Answer>();
  const second = deferred<Answer>();
  putAnswers = [first.promise, second.promise, answer(200)];
  await editedDeck();
  await settle(1100);
  fireEvent.click(
    within(section("Deck list")).getByRole("button", { name: "One more Arcane Signet" }),
  );
  await settle(1100);
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
  const dialog = within(screen.getByRole("dialog", { name: "Share deck" }));
  expect(dialog.queryByRole("button", { name: "Copy link" })).toBeNull();
  await act(async () => {
    first.resolve(answer(200));
  });
  expect(dialog.getByRole("button", { name: "Copy link to last saved list" })).toBeTruthy();
  await act(async () => {
    second.resolve(answer(503));
  });
  const retry = dialog.getByRole("button", { name: "Retry save" });
  retry.focus();
  await act(async () => {
    fireEvent.click(retry);
  });
  expect(document.activeElement).toBe(dialog.getByRole("button", { name: "Copy link" }));
  expect(lastPut()).toEqual({ [sol.id]: 2, [signet.id]: 2 });
  expect(count(PUT)).toBe(3);
});
