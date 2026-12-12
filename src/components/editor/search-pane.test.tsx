/**
 * SearchPane over the reducer (R3, C5 / F6 / F14): the keyboard script's
 * DOM contract (combobox, listbox, aria-activedescendant, wrap-around,
 * Enter / Ctrl+Enter, Escape), "No cards match" only after a response, the
 * failed state's Retry refetching the same query, rejections on the live
 * line clearing on input, actions visible on the active row, a thumbnail
 * box on every row, keycaps in the hint, and no success line in the pane.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MAX_ENTRIES_ERROR, type CardWire } from "@/lib/decks/editor-state";
import { COMMANDER } from "@/lib/games/mtg/formats";
import { card } from "@/lib/games/mtg/test-fixtures";
import { getAdapter } from "@/lib/games/registry";
import { SearchPane } from "./search-pane";

const mtg = getAdapter("mtg");
const SOL_IMAGE =
  "https://cards.scryfall.io/normal/front/8/3/83f43730-1c1f-4150-8771-d901c54bedc4.jpg";
const sol: CardWire = {
  ...card({
    name: "Sol Ring",
    attrs: { type_line: "Artifact", oracle_text: "", mana_cost: "{1}" },
  }),
  image: SOL_IMAGE,
};
const signet: CardWire = {
  ...card({
    name: "Arcane Signet",
    attrs: { type_line: "Artifact", oracle_text: "", mana_cost: "{2}" },
  }),
  image: null,
};

const fetchMock = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function respond(results: CardWire[]) {
  fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ results }) });
}

/** Run the 200 ms debounce and let the mocked fetch settle. */
async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(250);
  });
}

function renderPane(onAdd = vi.fn<(...args: unknown[]) => string | undefined>()) {
  render(
    <SearchPane
      adapter={mtg}
      format={COMMANDER}
      inDeckQty={new Map()}
      onAdd={onAdd}
      onPreview={() => {}}
    />,
  );
  return { onAdd, input: screen.getByRole("combobox", { name: "Card search" }) };
}

function type(input: HTMLElement, value: string) {
  fireEvent.change(input, { target: { value } });
}

describe("SearchPane", () => {
  it("the keycap hints are a fine-pointer line (Y2a): hidden on coarse pointers, Ctrl off a Mac", () => {
    renderPane();
    const hints = document.querySelector('[data-slot="search-hints"]') as HTMLElement;
    expect(hints.className).toContain("pointer-coarse:hidden");
    expect(hints.textContent).toContain("Ctrl+Enter add as Commander");
  });

  it("keycap hint, no 'No cards match' before the response, then rows with a thumbnail box each", async () => {
    const { input } = renderPane();
    expect(document.querySelectorAll("kbd").length).toBeGreaterThanOrEqual(5);
    respond([sol, signet]);
    type(input, "sol");
    expect(screen.queryByText(/No cards match/)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain("/api/cards/search?");
    expect(url).toContain("name=sol");
    expect(url).toContain("limit=20");
    expect(url).toContain("format=commander");
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(2);
    expect(options[0].getAttribute("aria-selected")).toBe("true");
    // U3a: an unselected row shows a press in the selection's look (a finger sees the hit).
    expect(options[1].className).toContain("active:bg-accent active:text-accent-foreground");
    expect(input.getAttribute("aria-activedescendant")).toBe("search-result-0");
    expect(document.querySelectorAll('[data-slot="thumb"]')).toHaveLength(2);
    const imgs = document.querySelectorAll("img");
    expect(imgs).toHaveLength(1);
    expect(imgs[0].getAttribute("src")).toBe(SOL_IMAGE.replace("/normal/", "/small/"));
    expect(imgs[0].getAttribute("loading")).toBe("lazy");
    expect(screen.queryByText(/No cards match/)).toBeNull();
  });

  it("One Piece rows (P4.9): the mirror's small WebP in the same 36 px box; r2.dev keeps the spacer", async () => {
    const op = getAdapter("optcg");
    render(
      <SearchPane
        adapter={op}
        format={op.formats[0]}
        inDeckQty={new Map()}
        onAdd={vi.fn()}
        onPreview={() => {}}
      />,
    );
    const input = screen.getByRole("combobox", { name: "Card search" });
    respond([
      {
        ...card({ name: "Enel", externalKey: "OP15-058", isLeaderCandidate: true }),
        image: "https://img.deckwarden.gg/optcg/images/OP15-058.png",
      },
      {
        ...card({ name: "Enel", externalKey: "OP05-098" }),
        image: "https://pub-6d142676dd964e79abf609637297c45d.r2.dev/optcg/images/OP05-098.png",
      },
    ]);
    type(input, "enel");
    await settle();
    const thumbs = document.querySelectorAll('[data-slot="thumb"]');
    expect(thumbs).toHaveLength(2);
    const img = thumbs[0].querySelector("img") as HTMLImageElement;
    expect(img.getAttribute("src")).toBe("https://img.deckwarden.gg/optcg/small/OP15-058.webp");
    expect(img.className).toContain("h-9 w-auto");
    expect(thumbs[0].className).toContain("w-[1.625rem]");
    expect(thumbs[1].querySelector("img")).toBeNull();
  });

  it("Enter adds the prefixed quantity to the main zone, clears and refocuses, and shows no success line", async () => {
    const { input, onAdd } = renderPane();
    respond([sol]);
    type(input, "4 sol");
    await settle();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ name: "Sol Ring" }), "main", 4);
    expect((input as HTMLInputElement).value).toBe("");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.queryByText(/Added/)).toBeNull();
    expect(document.activeElement).toBe(input);
  });

  it("Y7b: at the deck's maximum the main add is Swap in… — the button, Enter and a double-click open the sheet; the leader's add stays", async () => {
    const onAdd = vi.fn<(...args: unknown[]) => string | undefined>();
    const onSwapIn = vi.fn();
    render(
      <SearchPane
        adapter={mtg}
        format={COMMANDER}
        inDeckQty={new Map()}
        onAdd={onAdd}
        onPreview={() => {}}
        swapIn
        onSwapIn={onSwapIn}
      />,
    );
    const input = screen.getByRole("combobox", { name: "Card search" });
    expect(screen.getByText(/swap in/).closest("[data-slot=search-hints]")).toBeTruthy();
    respond([sol]);
    type(input, "4 sol");
    await settle();
    const button = screen.getByRole("button", { name: "Swap in Sol Ring…" });
    expect(button.textContent).toBe("Swap in…");
    fireEvent.click(button);
    expect(onSwapIn).toHaveBeenLastCalledWith(expect.objectContaining({ name: "Sol Ring" }), 4);
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.doubleClick(screen.getByRole("option"));
    expect(onSwapIn).toHaveBeenCalledTimes(3);
    expect(onAdd).not.toHaveBeenCalled();
    // Nothing was added yet: the box keeps its query until the swap lands.
    expect((input as HTMLInputElement).value).toBe("4 sol");
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
    expect(onAdd).toHaveBeenCalledWith(expect.anything(), "commander", 4);
  });

  it("the placeholder's promise end to end: '4 OP01-025' reaches the wire as name=OP01-025, qty 4 (P4.8)", async () => {
    // The pane never classifies — the id pass lives in the route. This pins
    // that the id-shaped query survives parseQuickAdd and the fetch effect.
    const { input, onAdd } = renderPane();
    respond([sol]);
    type(input, "4 OP01-025");
    await settle();
    expect(String(fetchMock.mock.calls[0][0])).toContain("name=OP01-025");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAdd).toHaveBeenCalledWith(expect.anything(), "main", 4);
  });

  it("Ctrl+Enter targets the leader zone; a rejection lands on the live line and clears on input", async () => {
    const onAdd = vi.fn<(...args: unknown[]) => string | undefined>((_c, zone) =>
      zone === "commander" ? "Commander is full (max 2 cards)" : undefined,
    );
    const { input } = renderPane(onAdd);
    respond([sol]);
    type(input, "sol");
    await settle();
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
    expect(onAdd).toHaveBeenCalledWith(expect.anything(), "commander", 1);
    const live = screen.getByText("Commander is full (max 2 cards)");
    expect(live.getAttribute("aria-live")).toBe("polite");
    expect(live.className).toContain("text-destructive");
    // the input keeps its text (the add was rejected) and the notice clears on the next keystroke
    expect((input as HTMLInputElement).value).toBe("sol");
    respond([sol]);
    type(input, "sol r");
    expect(screen.queryByText("Commander is full (max 2 cards)")).toBeNull();
  });

  it("arrows wrap in both directions and the active row exposes its actions", async () => {
    const { input } = renderPane();
    respond([sol, signet]);
    type(input, "s");
    await settle();
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).toBe("search-result-1");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).toBe("search-result-0");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.getAttribute("aria-activedescendant")).toBe("search-result-1");
    const active = screen.getByRole("option", { name: /Arcane Signet/ });
    expect(active.getAttribute("aria-selected")).toBe("true");
    const add = screen.getByRole("button", { name: "Add Arcane Signet to Main deck" });
    // The active row shows its actions at every pointer; the row it left hides
    // them again, except on touch.
    expect(add.parentElement?.className.split(" ")).toContain("flex");
    expect(add.parentElement?.className.split(" ")).not.toContain("hidden");
    const left = screen.getByRole("button", { name: "Add Sol Ring to Main deck" }).parentElement!;
    expect(left.className.split(" ")).toContain("hidden");
    expect(left.className).toContain("pointer-coarse:flex");
    expect(screen.getByRole("button", { name: "Add Arcane Signet as Commander" })).toBeTruthy();
  });

  it("an empty response is the only way to 'No cards match'", async () => {
    const { input } = renderPane();
    respond([]);
    type(input, "zzz");
    await settle();
    expect(screen.getByText("No cards match “zzz”.")).toBeTruthy();
    respond([sol]);
    type(input, "zzz s");
    expect(screen.queryByText(/No cards match/)).toBeNull();
  });

  it("a failed request shows Retry, which refetches the same query", async () => {
    const { input } = renderPane();
    fetchMock.mockRejectedValueOnce(new Error("boom"));
    type(input, "sol");
    await settle();
    expect(screen.getByText("Search failed. Check your connection.")).toBeTruthy();
    respond([sol]);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain("name=sol");
    expect(screen.queryByText(/Search failed/)).toBeNull();
    expect(screen.getAllByRole("option")).toHaveLength(1);
  });

  it("a row click is an explicit inspection (onInspect), the response a passive preview (R4)", async () => {
    const onPreview = vi.fn();
    const onInspect = vi.fn();
    render(
      <SearchPane
        adapter={mtg}
        format={COMMANDER}
        inDeckQty={new Map()}
        onAdd={vi.fn()}
        onPreview={onPreview}
        onInspect={onInspect}
      />,
    );
    const input = screen.getByRole("combobox", { name: "Card search" });
    respond([sol, signet]);
    type(input, "s");
    await settle();
    expect(onPreview).toHaveBeenCalledTimes(1);
    expect(onInspect).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(onPreview).toHaveBeenCalledTimes(2);
    expect(onInspect).not.toHaveBeenCalled();
    const row = screen.getByRole("option", { name: /Sol Ring/ });
    fireEvent.click(row);
    expect(onInspect).toHaveBeenCalledTimes(1);
    expect(onInspect.mock.calls[0][0].name).toBe("Sol Ring");
    expect(onPreview).toHaveBeenCalledTimes(2);
    // Touch: 44 px rows and actions on coarse pointers only.
    expect(row.className).toContain("pointer-coarse:min-h-11");
    expect(screen.getByRole("button", { name: "Add Sol Ring to Main deck" }).className).toContain(
      "pointer-coarse:h-11",
    );
  });

  it("without onInspect a row click falls back to onPreview", async () => {
    const onPreview = vi.fn();
    render(
      <SearchPane
        adapter={mtg}
        format={COMMANDER}
        inDeckQty={new Map()}
        onAdd={vi.fn()}
        onPreview={onPreview}
      />,
    );
    const input = screen.getByRole("combobox", { name: "Card search" });
    respond([sol]);
    type(input, "sol");
    await settle();
    fireEvent.click(screen.getByRole("option", { name: /Sol Ring/ }));
    expect(onPreview).toHaveBeenCalledTimes(2);
  });

  it("Escape clears the box and the results", async () => {
    const { input } = renderPane();
    respond([sol]);
    type(input, "sol");
    await settle();
    fireEvent.keyDown(input, { key: "Escape" });
    expect((input as HTMLInputElement).value).toBe("");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });
});

describe("SearchPane — the materials (U3b, WAVE5 D4)", () => {
  it("the sticky block is the chrome material, so the results pass under it softened", () => {
    const { input } = renderPane();
    const block = input.parentElement!;
    expect(block.className).toContain("bg-(--chrome) backdrop-filter-(--chrome-backdrop)");
    expect(block.className).toContain("sticky top-0 z-10");
    expect(block.className).not.toContain("bg-background");
  });
});

describe("SearchPane — the title and the two-line selected row (FRESH-UI-EDITOR)", () => {
  it("a visible 'Find a card' h2 heads the sticky block in the deck pane's heading class, sr-only on phones", () => {
    const { input } = renderPane();
    const heading = screen.getByRole("heading", { level: 2, name: "Find a card" });
    expect(heading.className).toContain("text-sm font-semibold");
    // A 32 px row, so its text sits on the deck pane's "Deck" line (measured 131 to 151 px at 1440).
    expect(heading.className).toContain("flex h-8 items-center");
    expect(heading.className).toContain("max-md:sr-only");
    const block = input.parentElement!;
    expect(block.contains(heading)).toBe(true);
    expect(heading.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("a row is a grid of thumb · name · meta · actions; selected or on touch the actions take a second row under the name; hover puts them in the meta's cell (LATER 550)", async () => {
    const { input } = renderPane();
    respond([sol, signet]);
    type(input, "s");
    await settle();
    const [selected, rest] = screen.getAllByRole("option");
    for (const row of [selected, rest]) {
      expect(row.className).toContain(
        "grid cursor-pointer grid-cols-[1.625rem_minmax(0,1fr)_auto]",
      );
      expect(row.className).toContain("aria-selected:gap-y-1");
      expect(row.className).toContain("pointer-coarse:gap-y-1");
      expect(row.className).toContain("pointer-coarse:min-h-11");
      expect(row.className).not.toContain("flex ");
      const [thumb, name, meta, actions] = [...row.children] as HTMLElement[];
      expect(thumb.dataset.slot).toBe("thumb");
      // The thumb spans both rows only once there are two: at rest the row is 44 px with the thumb centered.
      expect(thumb.className).toContain(
        "group-aria-selected/row:row-span-2 pointer-coarse:row-span-2",
      );
      expect(thumb.className).not.toMatch(/(^|\s)row-span-2/);
      expect(name.dataset.slot).toBe("search-card-name");
      expect(name.className).toContain("truncate");
      // The name keeps its line and its truncation; no placement moves with hover.
      expect(name.className).not.toMatch(/col-span|row-start|group-hover\/row:/);
      expect(meta.dataset.slot).toBe("search-meta");
      expect(meta.querySelector(".pip, [data-slot=pips], span")).not.toBeNull();
      expect(actions.dataset.slot).toBe("search-actions");
    }
    // The selected row: the actions on the second row at every pointer, under the
    // name, spanning the name and meta columns, right-aligned; hover changes nothing.
    const [, , selMeta, selActions] = [...selected.children] as HTMLElement[];
    const selClasses = selActions.className.split(" ");
    for (const c of ["flex", "col-start-2", "col-end-4", "row-start-2", "justify-self-end"]) {
      expect(selClasses).toContain(c);
    }
    expect(selClasses).not.toContain("hidden");
    expect(selActions.className).not.toContain("group-hover/row:");
    expect(selMeta.className).not.toContain("group-hover/row:");
    // An unselected row: hidden at rest; on touch the same second row; hovered on
    // a fine pointer, the meta's cell on the first line, the meta out of the way,
    // so the row keeps its height and the rows below never move.
    const [, , restMeta, restActions] = [...rest.children] as HTMLElement[];
    expect(restActions.className.split(" ")).toContain("hidden");
    for (const c of ["flex", "col-start-2", "col-end-4", "row-start-2", "justify-self-end"]) {
      expect(restActions.className).toContain(`pointer-coarse:${c}`);
    }
    for (const c of ["flex", "col-start-3", "row-start-1"]) {
      expect(restActions.className).toContain(`pointer-fine:group-hover/row:${c}`);
    }
    expect(restActions.className).not.toMatch(/(^|\s)group-hover\/row:/);
    expect(restActions.className).not.toMatch(/group-hover\/row:(col-end|row-start-2|justify)/);
    expect(restMeta.className).toContain("pointer-fine:group-hover/row:hidden");
    // Hover shows the main add and Maybe only (the owner's second answer): the
    // leader's button stays off a fine pointer's unselected row, never off the
    // selected one, and never off touch.
    const leaderOf = (row: HTMLElement) =>
      within(row).getByRole("button", { name: /as Commander$/ }).className;
    expect(leaderOf(rest)).toContain("pointer-fine:hidden");
    expect(leaderOf(selected)).not.toContain("pointer-fine:hidden");
    expect(leaderOf(rest)).not.toMatch(/pointer-coarse:hidden/);
    expect(within(rest).getByRole("button", { name: /to Main deck$/ }).className).not.toContain(
      "pointer-fine:hidden",
    );
    expect(selected.getAttribute("aria-selected")).toBe("true");
    expect(rest.getAttribute("aria-selected")).toBe("false");
    // The selection's look is the row's; an unselected row keeps the press.
    expect(rest.className).toContain("active:bg-accent");
  });

  it("a hovered row keeps its mark (×N, In Maybe) beside the actions, which take a fourth column on that row; only the pips step aside", async () => {
    const vault: CardWire = {
      ...card({
        name: "Mana Vault",
        attrs: { type_line: "Artifact", oracle_text: "", mana_cost: "{1}" },
      }),
      image: null,
    };
    render(
      <SearchPane
        adapter={mtg}
        format={COMMANDER}
        inDeckQty={new Map([[sol.id, 1]])}
        inMaybe={new Set([signet.id])}
        onAdd={vi.fn()}
        onMaybe={vi.fn()}
        onPreview={() => {}}
      />,
    );
    const input = screen.getByRole("combobox", { name: "Card search" });
    // Mana Vault first, so the marked rows are unselected ones.
    respond([vault, sol, signet]);
    type(input, "a");
    await settle();
    const [vaultRow, solRow, signetRow] = screen.getAllByRole("option");
    expect(vaultRow.getAttribute("aria-selected")).toBe("true");
    const parts = (row: HTMLElement) => {
      const [, , meta, actions] = [...row.children] as HTMLElement[];
      const pips = meta.lastElementChild as HTMLElement;
      return { meta, actions, pips };
    };
    for (const [row, mark] of [
      [solRow, "×1"],
      [signetRow, "In Maybe"],
    ] as const) {
      const { meta, actions, pips } = parts(row);
      expect(meta.textContent).toContain(mark);
      // The cell stays for its mark; the pips leave under the pointer.
      expect(meta.className).not.toContain("group-hover/row:hidden");
      expect(pips.className).toContain("pointer-fine:group-hover/row:hidden");
      expect(actions.className).toContain("pointer-fine:group-hover/row:col-start-4");
      expect(actions.className).not.toContain("col-start-3");
    }
    // The selected row hides nothing on hover; a row with no mark gives its cell up whole.
    const sel = parts(vaultRow);
    expect(sel.meta.className).not.toContain("group-hover/row:");
    expect(sel.pips.className).not.toContain("group-hover/row:");
  });

  it("×N rides the meta cell beside the pips, after the name and before the actions", async () => {
    render(
      <SearchPane
        adapter={mtg}
        format={COMMANDER}
        inDeckQty={new Map([[sol.id, 2]])}
        onAdd={vi.fn()}
        onPreview={() => {}}
      />,
    );
    const input = screen.getByRole("combobox", { name: "Card search" });
    respond([sol]);
    type(input, "sol");
    await settle();
    const meta = document.querySelector<HTMLElement>("[data-slot=search-meta]")!;
    expect(meta.textContent).toContain("×2");
    expect(meta.nextElementSibling?.getAttribute("data-slot")).toBe("search-actions");
  });
});

describe("SearchPane — Maybe (MAYBE-LIST, the owner's follow-up)", () => {
  type Handler = (...args: unknown[]) => string | undefined;
  function renderMaybe({
    inDeckQty = new Map<string, number>(),
    inMaybe = new Set<string>(),
    onMaybe = vi.fn<Handler>(),
    swapIn = false,
  }: {
    inDeckQty?: Map<string, number>;
    inMaybe?: Set<string>;
    onMaybe?: ReturnType<typeof vi.fn<Handler>>;
    swapIn?: boolean;
  } = {}) {
    const onAdd = vi.fn<Handler>();
    const onSwapIn = vi.fn();
    const onInspect = vi.fn();
    render(
      <SearchPane
        adapter={mtg}
        format={COMMANDER}
        inDeckQty={inDeckQty}
        inMaybe={inMaybe}
        onAdd={onAdd}
        onMaybe={onMaybe}
        onPreview={() => {}}
        onInspect={onInspect}
        swapIn={swapIn}
        onSwapIn={onSwapIn}
      />,
    );
    const input = screen.getByRole("combobox", { name: "Card search" }) as HTMLInputElement;
    return { input, onAdd, onMaybe, onSwapIn, onInspect };
  }
  const actionsOf = (row: HTMLElement) =>
    [...row.querySelector("[data-slot=search-actions]")!.children].map((b) => b.textContent);

  it("without onMaybe (a format with no Maybe list) no row offers Maybe", async () => {
    const { input } = renderPane();
    respond([sol]);
    type(input, "sol");
    await settle();
    expect(actionsOf(screen.getByRole("option"))).toEqual(["Add", "Commander"]);
    expect(screen.queryByRole("button", { name: "Add Sol Ring to Maybe" })).toBeNull();
  });

  it("a row in neither list offers Maybe between the main add and the leader's, a 44 px target on touch; it parks the box's quantity, then clears and refocuses the box", async () => {
    const { input, onAdd, onMaybe, onInspect } = renderMaybe();
    respond([sol]);
    type(input, "4 sol");
    await settle();
    expect(actionsOf(screen.getByRole("option"))).toEqual(["Add", "Maybe", "Commander"]);
    const button = screen.getByRole("button", { name: "Add Sol Ring to Maybe" });
    expect(button.className).toContain("pointer-coarse:h-11 pointer-coarse:px-3");
    fireEvent.click(button);
    expect(onMaybe).toHaveBeenCalledTimes(1);
    expect(onMaybe).toHaveBeenCalledWith(expect.objectContaining({ name: "Sol Ring" }), 4);
    expect(onAdd).not.toHaveBeenCalled();
    // The row's own click (an inspection) never ran: the button is not a row tap.
    expect(onInspect).not.toHaveBeenCalled();
    expect(input.value).toBe("");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(document.activeElement).toBe(input);
  });

  it("at the deck's maximum Maybe sits beside Swap in… and parks the card without opening the swap sheet", async () => {
    const { input, onMaybe, onSwapIn } = renderMaybe({ swapIn: true });
    respond([sol]);
    type(input, "sol");
    await settle();
    expect(actionsOf(screen.getByRole("option"))).toEqual(["Swap in…", "Maybe", "Commander"]);
    fireEvent.click(screen.getByRole("button", { name: "Add Sol Ring to Maybe" }));
    expect(onMaybe).toHaveBeenCalledWith(expect.objectContaining({ name: "Sol Ring" }), 1);
    expect(onSwapIn).not.toHaveBeenCalled();
    expect(input.value).toBe("");
  });

  it("a card the deck holds, or one parked in Maybe, offers no Maybe; the parked one's row says In Maybe", async () => {
    const { input } = renderMaybe({
      inDeckQty: new Map([[sol.id, 1]]),
      inMaybe: new Set([signet.id]),
    });
    respond([sol, signet]);
    type(input, "s");
    await settle();
    const [solRow, signetRow] = screen.getAllByRole("option");
    expect(actionsOf(solRow)).toEqual(["Add", "Commander"]);
    expect(actionsOf(signetRow)).toEqual(["Add", "Commander"]);
    expect(solRow.querySelector("[data-slot=search-meta]")?.textContent).toContain("×1");
    expect(solRow.querySelector("[data-slot=in-maybe]")).toBeNull();
    expect(signetRow.querySelector("[data-slot=in-maybe]")?.textContent).toBe("In Maybe");
  });

  it("a refusal lands on the live line and the box keeps its query and its rows", async () => {
    const { input } = renderMaybe({ onMaybe: vi.fn<Handler>(() => MAX_ENTRIES_ERROR) });
    respond([sol]);
    type(input, "sol");
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Add Sol Ring to Maybe" }));
    const live = screen.getByText(MAX_ENTRIES_ERROR);
    expect(live.getAttribute("aria-live")).toBe("polite");
    expect(live.className).toContain("text-destructive");
    expect(input.value).toBe("sol");
    expect(screen.getAllByRole("option")).toHaveLength(1);
  });

  it("Shift+Enter parks the selected card with the box's quantity, then clears and refocuses the box (LATER 549)", async () => {
    const { input, onAdd, onMaybe, onSwapIn } = renderMaybe({ swapIn: true });
    respond([sol, signet]);
    type(input, "3 s");
    await settle();
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(onMaybe).toHaveBeenCalledTimes(1);
    expect(onMaybe).toHaveBeenCalledWith(expect.objectContaining({ name: "Arcane Signet" }), 3);
    // Never the main add, nor its swap at the maximum.
    expect(onAdd).not.toHaveBeenCalled();
    expect(onSwapIn).not.toHaveBeenCalled();
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
  });

  it("Shift+Enter on a card the button would not offer hands the editor's refusal to the live line", async () => {
    const { input, onMaybe } = renderMaybe({
      inDeckQty: new Map([[sol.id, 1]]),
      onMaybe: vi.fn<Handler>(() => "Already in the deck"),
    });
    respond([sol]);
    type(input, "sol");
    await settle();
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(onMaybe).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Already in the deck").className).toContain("text-destructive");
    expect(input.value).toBe("sol");
  });

  it("the hint line names Shift+Enter only where a Maybe list exists; without one Shift+Enter is Enter", async () => {
    const hints = () => document.querySelector<HTMLElement>("[data-slot=search-hints]")!;
    const { input, onAdd } = renderPane();
    expect(hints().textContent).not.toContain("Shift");
    respond([sol]);
    type(input, "sol");
    await settle();
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(onAdd).toHaveBeenLastCalledWith(expect.anything(), "main", 1);
    cleanup();
    renderMaybe();
    // Packed for the 295 px pane (three rows, measured): the leader's item, the
    // longest, ends the line, after Maybe's and the quantity's.
    expect([...hints().children].map((s) => s.textContent!.replace(/\s+/g, " ").trim())).toEqual([
      "↑ ↓ select",
      "Enter add",
      "? shortcuts",
      "Shift+Enter Maybe",
      "“4 Name” sets quantity",
      "Ctrl+Enter add as Commander",
    ]);
  });

  it("the keys keep their adds: Enter and Ctrl+Enter never park a card", async () => {
    const { input, onAdd, onMaybe } = renderMaybe();
    respond([sol]);
    type(input, "sol");
    await settle();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAdd).toHaveBeenLastCalledWith(expect.anything(), "main", 1);
    respond([sol]);
    type(input, "sol");
    await settle();
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
    expect(onAdd).toHaveBeenLastCalledWith(expect.anything(), "commander", 1);
    expect(onMaybe).not.toHaveBeenCalled();
  });
});

describe("results belong to the current query", () => {
  it.each(["normal", "capacity", "optcg"])(
    "blocks all old actions through debounce and fetch (%s)",
    async (mode) => {
      const adapter = mode === "optcg" ? getAdapter("optcg") : mtg;
      const onAdd = vi.fn(),
        onPreview = vi.fn(),
        onMaybe = vi.fn(),
        onSwapIn = vi.fn(),
        onInspect = vi.fn();
      render(
        <SearchPane
          {...{ adapter, onAdd, onPreview, onInspect, onSwapIn }}
          inDeckQty={new Map()}
          onMaybe={mode === "optcg" ? undefined : onMaybe}
          format={adapter.formats[0]}
          swapIn={mode === "capacity"}
        />,
      );
      const input = screen.getByRole("combobox");
      respond([sol, signet]);
      type(input, "Sol");
      await settle();
      const old = screen.getByText("Sol Ring");
      onPreview.mockClear();
      const held = Promise.withResolvers<Response>();
      fetchMock.mockReturnValueOnce(held.promise);
      type(input, "4 Swamp");
      for (const stage of ["debounce", "network"]) {
        if (stage === "network") await settle();
        for (const key of ["ArrowDown", "ArrowUp", "Enter"])
          for (const mod of [{}, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }])
            fireEvent.keyDown(input, { key, ...mod });
        fireEvent.mouseOver(old);
        fireEvent.click(old);
        fireEvent.doubleClick(old);
        for (const spy of [onAdd, onPreview, onMaybe, onSwapIn, onInspect])
          expect(spy).not.toHaveBeenCalled();
        expect(input.getAttribute("aria-activedescendant")).toBeNull();
        expect(screen.queryByText("Sol Ring")).toBeNull();
        expect(document.activeElement).toBe(input);
        expect((input as HTMLInputElement).value).toBe("4 Swamp");
      }
      await act(async () => held.resolve(Response.json({ results: [{ ...sol, name: "Swamp" }] })));
      expect(onAdd).not.toHaveBeenCalled();
      fireEvent.keyDown(input, { key: "Enter" });
      if (mode === "capacity")
        expect(onSwapIn).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ name: "Swamp" }),
          4,
        );
      else {
        expect(onAdd).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ name: "Swamp" }),
          expect.any(String),
          4,
        );
        expect((input as HTMLInputElement).value).toBe("");
        expect(document.activeElement).toBe(input);
      }
    },
  );
  it("keeps settled quantity edits instant and ignores late replies after Escape", async () => {
    const { input, onAdd } = renderPane();
    const held = Promise.withResolvers<Response>();
    fetchMock.mockReturnValueOnce(held.promise);
    type(input, "Sol");
    await settle();
    fireEvent.keyDown(input, { key: "Escape" });
    respond([signet]);
    type(input, "arc");
    await settle();
    await act(async () => held.resolve(Response.json({ results: [sol] })));
    type(input, "3 arc");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAdd).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: signet.name }),
      expect.any(String),
      3,
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
