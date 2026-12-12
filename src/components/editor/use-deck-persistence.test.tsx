/**
 * The draft's first save and the address bar (LATER row 573). `ensureDeck`
 * puts the new deck's edit address in the address bar when the create
 * answers. A create that answers after the editor has gone (a link followed
 * while it was out) must leave the address alone: it is another page's by
 * then. The row is still adopted and the save that asked for it still sends
 * the list, so nothing typed is lost.
 *
 * The hook is driven directly, with the refs the editor would hand it; the
 * create's answer is held so the test decides what happens while it is out.
 */
import { act, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EditorEntry } from "@/lib/decks/editor-state";
import type { DeckBaseline } from "@/lib/decks/first-list";
import type { DeckGoals } from "@/lib/decks/goals";
import type { DeckPrecon } from "@/lib/decks/precon-owned";
import type { DeckMeta } from "@/lib/decks/save-fields";
import type { FormatDef } from "@/lib/games/types";

import { useDeckPersistence, type WorkingDeckRefs } from "./use-deck-persistence";

const DECK_ID = "0d7b2b7d-2f2c-4d1c-9c8f-4b2a8f9f2e11";
const DRAFT_PATH = "/decks/new?game=mtg";

type Call = [string, RequestInit | undefined];

/** A draft with one thing to say: a typed name. */
function working(): WorkingDeckRefs {
  return {
    entriesRef: { current: [] as EditorEntry[] },
    metaRef: { current: { name: "Typed name", description: "", notes: "" } as DeckMeta },
    goalsRef: { current: null as DeckGoals | null },
    hiddenRef: { current: null as string[] | null },
    preconRef: { current: null as DeckPrecon | null },
    baselineRef: { current: null as DeckBaseline | null },
    baselineWaitsRef: { current: false },
    formatRef: { current: null as FormatDef | null },
  };
}

/** A fetch whose create answer is held until `answerCreate()`; every other request answers OK. */
function heldCreate() {
  let release: (res: Response) => void = () => {};
  const created = new Promise<Response>((resolve) => {
    release = resolve;
  });
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/decks" && init?.method === "POST") return created;
    return new Response("{}");
  });
  const answerCreate = () =>
    release(
      new Response(
        JSON.stringify({
          deck: { id: DECK_ID, publicId: "pub1icdeck00", visibility: "unlisted" },
          // An account deck: no claim token to store.
          claimToken: null,
        }),
      ),
    );
  return { fetchMock, answerCreate };
}

function mountDraft(strict = false) {
  const onMinted = vi.fn();
  const hook = renderHook(
    () =>
      useDeckPersistence({
        initialDeckId: null,
        draftGame: "mtg",
        draftFormat: "commander",
        working: refs,
        onMinted,
        onBaseline: vi.fn(),
      }),
    strict ? { wrapper: StrictMode } : undefined,
  );
  return { ...hook, onMinted };
}

let refs: WorkingDeckRefs;

beforeEach(() => {
  refs = working();
  window.history.replaceState(null, "", DRAFT_PATH);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ensureDeck and the address bar (LATER row 573)", () => {
  it("the editor still on screen: the create's answer puts the edit address in the bar", async () => {
    const { fetchMock, answerCreate } = heldCreate();
    vi.stubGlobal("fetch", fetchMock);
    const replaceState = vi.spyOn(window.history, "replaceState");
    const { result, onMinted } = mountDraft();

    let saved: Promise<void> = Promise.resolve();
    act(() => {
      result.current.autosave.markDirty();
      saved = result.current.autosave.flush();
    });
    expect(replaceState).not.toHaveBeenCalled();
    await act(async () => {
      answerCreate();
      await saved;
    });

    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(replaceState).toHaveBeenCalledWith(null, "", `/decks/${DECK_ID}/edit`);
    expect(window.location.pathname).toBe(`/decks/${DECK_ID}/edit`);
    expect(onMinted).toHaveBeenCalledTimes(1);
    expect(result.current.deckIdRef.current).toBe(DECK_ID);
  });

  it("Strict Mode's second mount still counts as on screen", async () => {
    const { fetchMock, answerCreate } = heldCreate();
    vi.stubGlobal("fetch", fetchMock);
    const { result } = mountDraft(true);

    let saved: Promise<void> = Promise.resolve();
    act(() => {
      result.current.autosave.markDirty();
      saved = result.current.autosave.flush();
    });
    await act(async () => {
      answerCreate();
      await saved;
    });
    expect(window.location.pathname).toBe(`/decks/${DECK_ID}/edit`);
  });

  it("the editor gone before the create answers: the address is left alone, the row is adopted and the list still goes", async () => {
    const { fetchMock, answerCreate } = heldCreate();
    vi.stubGlobal("fetch", fetchMock);
    const { result, unmount, onMinted } = mountDraft();

    let saved: Promise<void> = Promise.resolve();
    act(() => {
      result.current.autosave.markDirty();
      saved = result.current.autosave.flush();
    });
    // The player follows a link: the editor unmounts and the router puts the next page's address in the bar.
    const deckIdRef = result.current.deckIdRef;
    unmount();
    window.history.replaceState(null, "", "/commanders");
    const replaceState = vi.spyOn(window.history, "replaceState");

    await act(async () => {
      answerCreate();
      await saved;
    });

    expect(replaceState).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe("/commanders");
    // Nothing else changed: the row is this draft's, and its name went with the create.
    expect(deckIdRef.current).toBe(DECK_ID);
    expect(onMinted).toHaveBeenCalledTimes(1);
    const calls = fetchMock.mock.calls as unknown as Call[];
    expect(calls[0][0]).toBe("/api/decks");
    expect(JSON.parse(calls[0][1]?.body as string)).toMatchObject({
      game: "mtg",
      format: "commander",
      name: "Typed name",
    });
    // The save that asked for the row went on to send the fields that differ.
    expect(calls.slice(1).map(([url]) => url)).toContain(`/api/decks/${DECK_ID}`);
  });
});
it("warns on a meaningful first edit, waits through create and releases after the save", async () => {
  const { fetchMock, answerCreate } = heldCreate();
  vi.stubGlobal("fetch", fetchMock);
  const { result } = mountDraft();
  const warned = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  expect(warned()).toBe(false);
  act(() => result.current.autosave.markDirty());
  expect(warned()).toBe(true);
  const link = document.createElement("a");
  link.href = "/commanders";
  document.body.append(link);
  const click = new MouseEvent("click", { bubbles: true, cancelable: true });
  await act(async () => {
    link.dispatchEvent(click);
  });
  expect(click.defaultPrevented).toBe(true);
  expect(warned()).toBe(true);
  expect(fetchMock.mock.calls.filter(([u]) => u === "/api/decks")).toHaveLength(1);
  link.remove();
  await act(async () => {
    answerCreate();
    await result.current.autosave.whenSettled();
  });
  expect(warned()).toBe(false);
});
it("does not guard or mint a cleared draft", async () => {
  refs.metaRef.current.name = "";
  const { fetchMock } = heldCreate();
  vi.stubGlobal("fetch", fetchMock);
  const { result } = mountDraft();
  act(() => result.current.autosave.markDirty());
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
  await act(async () => result.current.autosave.flush());
  expect(fetchMock).not.toHaveBeenCalled();
});
