/**
 * SearchPane over the reducer (R3, C5 / F6 / F14): the keyboard script's
 * DOM contract (combobox, grid, aria-activedescendant, wrap-around,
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
  it("the keycap hints are a fine-pointer line (Y2a): hidden on coarse pointers, quantity and role in the sheet", () => {
    renderPane();
    const hints = document.querySelector('[data-slot="search-hints"]') as HTMLElement;
    expect(hints.className).toContain("pointer-coarse:hidden");
    expect(within(hints).getByRole("button", { name: "Shortcuts" })).toBeTruthy();
  });

  it("keycap hint, no 'No cards match' before the response, then rows with a thumbnail box each", async () => {
    const { input } = renderPane();
    expect(document.querySelectorAll("kbd").length).toBeGreaterThanOrEqual(1);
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
    const options = screen.getAllByRole("row");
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
    expect(screen.queryAllByRole("row")).toHaveLength(0);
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
    fireEvent.doubleClick(screen.getByRole("row"));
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
    const active = screen.getByRole("row", { name: /Arcane Signet/ });
    expect(active.getAttribute("aria-selected")).toBe("true");
    const add = screen.getByRole("button", { name: "Add Arcane Signet to Main deck" });
    expect(add.tabIndex).toBe(0);
    expect(screen.getByRole("button", { name: "Add Sol Ring to Main deck" }).tabIndex).toBe(-1);
    expect(screen.queryByRole("button", { name: /as Commander/ })).toBeNull();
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
    expect(screen.getAllByRole("row")).toHaveLength(1);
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
    const row = screen.getByRole("row", { name: /Sol Ring/ });
    fireEvent.click(row);
    expect(onInspect).toHaveBeenCalledTimes(1);
    expect(onInspect.mock.calls[0][0].name).toBe("Sol Ring");
    expect(onPreview).toHaveBeenCalledTimes(2);
    // Touch: 44 px rows and actions on coarse pointers only.
    expect(row.className).toContain("pointer-coarse:min-h-[52px]");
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
    fireEvent.click(screen.getByRole("row", { name: /Sol Ring/ }));
    expect(onPreview).toHaveBeenCalledTimes(2);
  });

  it("Escape clears the box and the results", async () => {
    const { input } = renderPane();
    respond([sol]);
    type(input, "sol");
    await settle();
    fireEvent.keyDown(input, { key: "Escape" });
    expect((input as HTMLInputElement).value).toBe("");
    expect(screen.queryAllByRole("row")).toHaveLength(0);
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
    const heading = screen.getByRole("heading", { level: 2, name: "Find a card for this deck" });
    expect(heading.className).toContain("text-sm font-semibold");
    // A 32 px row, so its text sits on the deck pane's "Deck" line (measured 131 to 151 px at 1440).
    expect(heading.className).toContain("flex h-8 items-center");
    expect(heading.className).toContain("max-md:sr-only");
    const block = input.parentElement!;
    expect(block.contains(heading)).toBe(true);
    expect(heading.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps names, costs, marks and actions visible together and offers the role on candidates", async () => {
    render(
      <SearchPane
        adapter={mtg}
        format={COMMANDER}
        inDeckQty={new Map([[sol.id, 2]])}
        inMaybe={new Set([signet.id])}
        onMaybe={vi.fn()}
        onAdd={vi.fn()}
        onPreview={vi.fn()}
      />,
    );
    respond([
      sol,
      signet,
      { ...card({ name: "Syr Konrad", isLeaderCandidate: true }), image: null },
    ]);
    type(screen.getByRole("combobox"), "s");
    await settle();
    const [owned, parked, role] = screen.getAllByRole("row");
    for (const row of [owned, parked, role]) {
      expect(row.querySelector("[data-slot=search-card-name]")).toBeTruthy();
      expect(row.querySelector("[data-slot=search-meta]")).toBeTruthy();
      expect(within(row).getByRole("button", { name: /to Main deck/ })).toBeTruthy();
    }
    expect(within(owned).getByText("×2")).toBeTruthy();
    expect(within(parked).getByText("In Maybe")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /to Maybe/ })).toHaveLength(1);
    expect(within(role).getByRole("button", { name: "Add Syr Konrad as Commander" })).toBeTruthy();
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
    expect(meta.closest("[role=gridcell]")?.nextElementSibling?.getAttribute("data-slot")).toBe(
      "search-actions",
    );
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
    expect(actionsOf(screen.getByRole("row"))).toEqual(["Add"]);
    expect(screen.queryByRole("button", { name: "Add Sol Ring to Maybe" })).toBeNull();
  });

  it("a row in neither list offers Maybe between the main add and the leader's, a 44 px target on touch; it parks the box's quantity, then clears and refocuses the box", async () => {
    const { input, onAdd, onMaybe, onInspect } = renderMaybe();
    respond([sol]);
    type(input, "4 sol");
    await settle();
    expect(actionsOf(screen.getByRole("row"))).toEqual(["Add", "Maybe"]);
    const button = screen.getByRole("button", { name: "Add Sol Ring to Maybe" });
    expect(button.className).toContain("pointer-coarse:h-11");
    fireEvent.click(button);
    expect(onMaybe).toHaveBeenCalledTimes(1);
    expect(onMaybe).toHaveBeenCalledWith(expect.objectContaining({ name: "Sol Ring" }), 4);
    expect(onAdd).not.toHaveBeenCalled();
    // The row's own click (an inspection) never ran: the button is not a row tap.
    expect(onInspect).not.toHaveBeenCalled();
    expect(input.value).toBe("");
    expect(screen.queryAllByRole("row")).toHaveLength(0);
    expect(document.activeElement).toBe(input);
  });

  it("at the deck's maximum Maybe sits beside Swap in… and parks the card without opening the swap sheet", async () => {
    const { input, onMaybe, onSwapIn } = renderMaybe({ swapIn: true });
    respond([sol]);
    type(input, "sol");
    await settle();
    expect(actionsOf(screen.getByRole("row"))).toEqual(["Swap in…", "Maybe"]);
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
    const [solRow, signetRow] = screen.getAllByRole("row");
    expect(actionsOf(solRow)).toEqual(["Add"]);
    expect(actionsOf(signetRow)).toEqual(["Add"]);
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
    expect(screen.getAllByRole("row")).toHaveLength(1);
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
    expect([...hints().children].map((s) => s.textContent)).toEqual([
      "Enter add",
      "⇧+Enter Maybe",
      "Shortcuts",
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

describe("destination grid", () => {
  it("gives same-name cards distinct buttons and one keyboard entry point", async () => {
    const adapter = getAdapter("optcg");
    render(
      <SearchPane
        adapter={adapter}
        format={adapter.formats[0]}
        inDeckQty={new Map()}
        onAdd={vi.fn()}
        onPreview={vi.fn()}
      />,
    );
    const input = screen.getByRole("combobox");
    respond(
      ["EB02-010", "EB02-061", "EB04-061"].map((externalKey, i) => ({
        ...card({
          name: "Monkey.D.Luffy",
          externalKey,
        }),
        attrs: { category: i === 1 ? "leader" : "character" },
        image: null,
      })),
    );
    type(input, "luffy");
    await settle();
    const add = screen.getByRole("button", { name: "Add Monkey.D.Luffy · EB02-010 to Deck" });
    expect(
      screen.getByRole("button", { name: "Add Monkey.D.Luffy · EB02-061 as Leader" }),
    ).toBeTruthy();
    expect(screen.queryAllByRole("button", { name: / as Leader$/ })).toHaveLength(1);
    const grid = screen.getByRole("grid");
    expect(grid.querySelectorAll("button[tabindex='0']")).toHaveLength(1);
    expect(grid.querySelector("[role=option]")).toBeNull();
    act(() => add.focus());
    fireEvent.keyDown(add, { key: "ArrowDown" });
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Add Monkey.D.Luffy · EB02-061 to Deck" }),
    );
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Add Monkey.D.Luffy · EB02-061 as Leader" }),
    );
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(document.activeElement).toBe(input);
    expect((input as HTMLInputElement).value).toBe("luffy");
  });
});

it("offers only compatible partners and teaches a basic in the commander's identity", () => {
  const leader = card({
    name: "A",
    isLeaderCandidate: true,
    ciMask: 4,
    attrs: { type_line: "Legendary Creature", oracle_text: "", keywords: ["Partner"] },
  });
  const other = card({ name: "B", isLeaderCandidate: true });
  expect(mtg.display.searchExample?.([leader])).toBe("Try “4 Swamp”");
  expect(mtg.display.offersLeader(other, [])).toBe(true);
  expect(mtg.display.offersLeader(other, [leader])).toBe(false);
  expect(mtg.display.offersLeader({ ...other, attrs: leader.attrs }, [leader])).toBe(true);
  const op = getAdapter("optcg");
  expect(op.display.receiptLimit?.({ ...other, legality: [{ status: "restricted" }] })).toBe(1);
  expect(op.display.receiptLimit?.({ ...other, legality: [{ status: "banned" }] })).toBeNull();
});
