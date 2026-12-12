"use client";

/** Quick add keeps editing focus in the combobox. The grid has one Tab
 * stop. Arrows within it move between cards and their available actions. */
import { RotateCwIcon } from "lucide-react";
import { useEffect, useImperativeHandle, useState, useReducer, useRef, type Ref } from "react";

import { CardImage } from "@/components/cards/card-image";
import { CHROME_CLASS } from "@/components/chrome-material";
import { CostPips } from "@/components/deck/cost-pips";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { Kbd } from "@/components/ui/kbd";
import { thumbnailUrl } from "@/lib/cards/images";
import {
  parseQuickAdd,
  cardLabel,
  toEditorCard,
  type CardWire,
  type EditorCard,
} from "@/lib/decks/editor-state";
import { MAYBE_COPY } from "@/lib/decks/maybe-copy";
import { INITIAL_SEARCH_STATE, searchReducer } from "@/lib/decks/search-state";
import type { FormatDef, GameAdapter } from "@/lib/games/types";
import { cn } from "@/lib/utils";

const RESULT_LIMIT = 20;
const DEBOUNCE_MS = 200;

export interface SearchPaneHandle {
  focus(): void;
  /**
   * Put a message on the pane's live line (W4: why a `?leader=` pick was
   * not applied). Same channel as add rejections — clears on the next input.
   */
  announce(text: string, tone?: "ok" | "err"): void;
  /** Y7b: after a swap-in lands — clear the box, as an add does (the sheet hands focus back). */
  reset(): void;
  /** Y7b: the box itself — where a swap-in sheet sends focus once its swap lands. */
  element(): HTMLElement | null;
}

interface SearchPaneProps {
  leaders?: readonly EditorCard[];
  count?: number;
  maybeCount?: number;
  onShortcuts?: () => void;
  onInvalidate?: (card: EditorCard) => void;
  adapter: GameAdapter;
  format: FormatDef;
  /** Copies of a card the deck holds (MAYBE-LIST: the playable list, never Maybe) — result badges. */
  inDeckQty: ReadonlyMap<string, number>;
  /** MAYBE-LIST: the cards parked in Maybe — their rows say so in the meta cell. */
  inMaybe?: ReadonlySet<string>;
  /** Returns an error message when the add is rejected (e.g. zone full). */
  onAdd: (card: EditorCard, zoneId: string, qty: number) => string | undefined;
  /**
   * MAYBE-LIST: park the card in the format's Maybe list — passed only for a
   * format that has one. Returns a refusal's sentence, like `onAdd`.
   */
  onMaybe?: (card: EditorCard, qty: number) => string | undefined;
  /** Passive: the first result of a response, the row under the arrow keys. */
  onPreview: (card: EditorCard) => void;
  /** Explicit: a click or tap on a row (R4); defaults to `onPreview`. */
  onInspect?: (card: EditorCard) => void;
  /** Y7b: the deck is at its maximum — a main-list add becomes "Swap in…" (`onSwapIn`). */
  swapIn?: boolean;
  onSwapIn?: (card: EditorCard, qty: number) => void;
  /** The editor's handle: `/` and "Choose commander" focus the box through it. */
  ref?: Ref<SearchPaneHandle>;
}

export function SearchPane({
  leaders = [],
  count = 0,
  maybeCount = 0,
  onShortcuts,
  onInvalidate,
  adapter,
  format,
  inDeckQty,
  inMaybe,
  onAdd,
  onMaybe,
  onPreview,
  onInspect,
  swapIn = false,
  onSwapIn,
  ref,
}: SearchPaneProps) {
  const [state, dispatch] = useReducer(searchReducer, INITIAL_SEARCH_STATE);
  const { status, raw, query, qty, sel, notice, requestId } = state;
  // Only the settled query owns actions. The reducer retains the previous
  // rows during debounce, but no old node or key binding survives here.
  const results = status === "results" ? state.results : [];
  const busy = status === "typing" || status === "searching";
  const inputRef = useRef<HTMLInputElement>(null);
  const onPreviewRef = useRef(onPreview);
  useEffect(() => {
    onPreviewRef.current = onPreview;
  }, [onPreview]);
  useImperativeHandle(
    ref,
    () => ({
      focus: () => inputRef.current?.focus(),
      announce: (text, tone = "err") => dispatch({ type: "notice", notice: { text, tone } }),
      reset: () => dispatch({ type: "added" }),
      element: () => inputRef.current,
    }),
    [],
  );

  const mainZone = format.zones.find((z) => !z.isLeaderZone);
  const leaderZone = format.zones.find((z) => z.isLeaderZone);
  const leaderNoun = adapter.display.leaderNoun;

  // Debounced fetch, keyed on the reducer's request token: every new query,
  // retry, add and clear mints a new one, so this effect runs exactly once
  // per decision, the previous fetch is aborted on the way, and a response
  // dispatches under the token it was sent with — the reducer drops any
  // other. Clearing on empty input is the reducer's (status idle).
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const t = setTimeout(async () => {
      dispatch({ type: "request" });
      try {
        const params = new URLSearchParams({
          game: adapter.id,
          // Results carry this format's legality exceptions, so a banned card
          // added from search is flagged by live validation immediately (P1.4).
          format: format.code,
          name: query,
          limit: String(RESULT_LIMIT),
        });
        const res = await fetch(`/api/cards/search?${params}`, { signal: controller.signal });
        if (!res.ok) throw new Error(`Search failed (${res.status})`);
        const json: { results: CardWire[] } = await res.json();
        if (controller.signal.aborted) return;
        const cards = json.results.map(toEditorCard);
        dispatch({ type: "response", id: requestId, results: cards });
        if (cards[0]) onPreviewRef.current(cards[0]);
      } catch (err) {
        if (!(err instanceof DOMException && err.name === "AbortError")) {
          dispatch({ type: "failure", id: requestId });
        }
      }
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [query, requestId, adapter.id, format.code]);

  // An add's outcome, and a Maybe's: a refusal lands on the live line and the
  // box keeps its query; otherwise the box clears and takes focus back.
  const settleAdd = (error: string | undefined) => {
    if (error) {
      dispatch({ type: "notice", notice: { text: error, tone: "err" } });
      return;
    }
    dispatch({ type: "added" });
    inputRef.current?.focus();
  };
  const add = (card: EditorCard, zoneId: string | undefined, count: number) => {
    if (zoneId) settleAdd(onAdd(card, zoneId, count));
  };
  const maybe = (card: EditorCard, count: number) => {
    if (onMaybe) settleAdd(onMaybe(card, count));
  };
  // The main-list add, or — at the deck's maximum — the swap-in sheet (Y7b).
  const swapping = swapIn && onSwapIn !== undefined;
  const addMain = (card: EditorCard, count: number) => {
    if (swapIn && onSwapIn) onSwapIn(card, count);
    else add(card, mainZone?.id, count);
  };

  const moveSel = (delta: number) => {
    if (results.length === 0) return;
    const next = (sel + delta + results.length) % results.length;
    dispatch({ type: "move", delta });
    onPreview(results[next]);
    document.getElementById(`search-result-${next}`)?.scrollIntoView?.({ block: "nearest" });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      moveSel(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      moveSel(-1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const card = results[sel];
      if (!card) return;
      if (e.ctrlKey || e.metaKey) add(card, leaderZone?.id, qty);
      // LATER 549: Shift+Enter parks the selected card, as its Maybe button
      // does; for a card the button would not offer, the editor's refusal
      // ("Already in the deck") lands on the live line.
      else if (e.shiftKey && onMaybe) maybe(card, qty);
      else addMain(card, qty);
    } else if (e.key === "Escape") {
      dispatch({ type: "clear" });
    }
  };

  const [cell, setCell] = useState("add");
  const navigateGrid = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const { key, currentTarget: grid, target } = event;
    if (!(target instanceof HTMLButtonElement)) return;
    if (key === "Escape") {
      event.preventDefault();
      inputRef.current?.focus();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(key)) return;
    event.preventDefault();
    const row = target.closest("[role=row]")!;
    const actions = Array.from(row.querySelectorAll("button"));
    const index = actions.indexOf(target);
    if (key === "ArrowUp" || key === "ArrowDown") {
      const next = (sel + (key === "ArrowUp" ? -1 : 1) + results.length) % results.length;
      const buttons = grid.children[next]?.querySelectorAll("button");
      const same = Array.from(buttons).find((b) => b.dataset.action === target.dataset.action);
      (same ?? buttons[1] ?? buttons[0])?.focus();
    } else {
      const next =
        key === "Home"
          ? 0
          : key === "End"
            ? actions.length - 1
            : index + (key === "ArrowLeft" ? -1 : 1);
      actions[next]?.focus();
    }
  };
  return (
    <div className="flex h-full min-w-0 flex-col">
      {/* Sticky (C12): the box, the keycap hint and the live line stay put
          while the results scroll under them inside the search section. */}
      <div className={cn(CHROME_CLASS, "sticky top-0 z-10 px-3 pt-3 pb-1")}>
        {/* The pane's title (FRESH-UI-EDITOR): the deck pane's heading class in a
            32 px row, so the two titles share one line (the deck pane's summary
            row is the ring's 32 px); on phones the tab is the title. */}
        <h2 className="mb-1 flex h-8 items-center text-sm font-semibold max-md:sr-only">
          Find a card for this deck
        </h2>
        {/* U10a (WAVE5.md D10): the Input primitive at the pane's 36 px; the
            combobox wiring passes through untouched (search-pane.test pins it). */}
        <Input
          ref={inputRef}
          type="text"
          value={raw}
          onChange={(e) => {
            if (results[sel] && parseQuickAdd(e.target.value).query !== query)
              onInvalidate?.(results[sel]);
            setCell("add");
            dispatch({ type: "input", raw: e.target.value });
          }}
          onKeyDown={onKeyDown}
          placeholder={
            adapter.display.searchExample?.(leaders) ?? adapter.display.searchPlaceholder
          }
          autoFocus
          autoComplete="off"
          spellCheck={false}
          role="combobox"
          aria-autocomplete="list"
          aria-haspopup="grid"
          aria-busy={busy}
          aria-expanded={results.length > 0}
          aria-controls="quick-add-results"
          aria-activedescendant={results.length > 0 ? `search-result-${sel}` : undefined}
          aria-label="Card search"
          className="bg-card dark:bg-input/30 h-9 shrink-0 px-3"
        />
        <div
          data-slot="search-hints"
          className="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-2 text-xs leading-5 pointer-coarse:hidden"
        >
          <span>
            <Kbd>Enter</Kbd> {swapping ? "swap in" : "add"}
          </span>
          {onMaybe && (
            <span>
              <Kbd>⇧</Kbd>+<Kbd>Enter</Kbd> {MAYBE_COPY.keyHint}
            </span>
          )}
          <button
            type="button"
            onClick={onShortcuts}
            className="underline underline-offset-2 hover:text-foreground"
          >
            Shortcuts
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 border-b px-1 py-2 text-xs text-muted-foreground tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <i
              aria-hidden
              data-pile="deck"
              className="h-3.5 w-2.5 rounded-[2px] border border-[#b99555]"
            />
            Deck{" "}
            <b className="text-foreground">
              {count}
              {format.deckSize.max !== null && " / " + format.deckSize.max}
            </b>
          </span>
          {onMaybe && (
            <span className="inline-flex items-center gap-1.5">
              <i
                aria-hidden
                data-pile="maybe"
                className="h-3.5 w-2.5 rotate-12 rounded-[2px] border border-[#b99555]"
              />
              Maybe <b className="text-foreground">{maybeCount}</b>
            </span>
          )}
        </div>
        <p
          aria-live="polite"
          className={cn(
            "text-xs empty:hidden py-1",
            notice?.tone === "err" ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {busy ? "Searching…" : notice?.text}
        </p>
      </div>
      <div
        id="quick-add-results"
        role="grid"
        onKeyDown={navigateGrid}
        aria-label="Search results"
        aria-busy={busy}
        className="px-3 pb-3"
      >
        {results.map((card, i) => {
          const owned = inDeckQty.get(card.id) ?? 0;
          const parked = inMaybe?.has(card.id);
          const label = cardLabel(adapter, card);
          const thumb = thumbnailUrl(card.image);
          const selected = i === sel;
          const badge = adapter.display.idBadge?.(card);
          const stats = adapter.display.rowStats?.(card);
          const role = leaderZone && adapter.display.offersLeader(card, leaders);
          const park = onMaybe && !owned && !parked;
          const current =
            (cell === "maybe" && !park) || (cell === "leader" && !role) ? "add" : cell;
          const tab = (action: string) => (selected && current === action ? 0 : -1);
          return (
            <div
              key={card.id}
              role="row"
              aria-label={label}
              aria-selected={selected}
              id={`search-result-${i}`}
              onFocus={(e) => {
                const button = e.target;
                if (button instanceof HTMLButtonElement) setCell(button.dataset.action ?? "add");
                if (!selected) {
                  dispatch({ type: "select", index: i });
                  onPreview(card);
                }
              }}
              onClick={() => {
                dispatch({ type: "select", index: i });
                (onInspect ?? onPreview)(card);
              }}
              onDoubleClick={(e) => {
                if (!(e.target as Element).closest("[data-slot=search-actions]"))
                  addMain(card, qty);
              }}
              className={cn(
                "grid min-h-12 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-[7px] px-1 py-1 text-sm pointer-coarse:min-h-[52px] active:bg-accent active:text-accent-foreground",
                selected
                  ? "rounded-md bg-accent text-accent-foreground"
                  : "shadow-[inset_0_-1px_var(--border)] hover:bg-muted/60",
              )}
            >
              <div role="gridcell" className="min-w-0">
                <button
                  type="button"
                  data-action="inspect"
                  aria-label={"Inspect " + label}
                  tabIndex={tab("inspect")}
                  className="flex w-full items-center gap-[7px] text-left pointer-coarse:min-h-11"
                >
                  <span
                    aria-hidden
                    data-slot="thumb"
                    className="h-9 w-[1.625rem] shrink-0 overflow-hidden rounded-[2px]"
                  >
                    {thumb && (
                      <CardImage
                        src={thumb}
                        alt=""
                        width={146}
                        height={204}
                        className="h-9 w-auto"
                      />
                    )}
                  </span>
                  <span className="min-w-0">
                    <span
                      data-slot="search-card-name"
                      className={cn(
                        "block leading-[1.25] [overflow-wrap:anywhere]",
                        selected && "font-semibold",
                      )}
                    >
                      {card.name}
                    </span>
                    <span
                      data-slot="search-meta"
                      className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground tabular-nums"
                    >
                      {badge && <span>{badge}</span>}
                      <CostPips html={adapter.display.costHtml(card)} className="flex flex-wrap" />
                      {stats && <span>{stats}</span>}
                      {owned > 0 ? (
                        <span>×{owned}</span>
                      ) : (
                        parked && <span data-slot="in-maybe">{MAYBE_COPY.inMaybe}</span>
                      )}
                    </span>
                  </span>
                </button>
              </div>
              <div
                data-slot="search-actions"
                role="presentation"
                className={cn(
                  "grid items-center justify-items-end gap-1",
                  onMaybe
                    ? "grid-cols-[auto_56px] pointer-coarse:grid-cols-[auto_66px]"
                    : "grid-cols-1",
                )}
              >
                {mainZone && (
                  <div role="gridcell">
                    <Button
                      size="xs"
                      data-action="add"
                      tabIndex={tab("add")}
                      variant={selected ? "default" : "ghost"}
                      className={cn(
                        "h-[30px] px-1 font-semibold pointer-coarse:h-11",
                        swapping
                          ? "w-[72px] pointer-coarse:w-20"
                          : "w-[50px] pointer-coarse:w-[60px]",
                        !selected &&
                          "bg-emerald-800/10 text-emerald-800 dark:bg-emerald-300/10 dark:text-emerald-200",
                      )}
                      aria-label={
                        swapping ? `Swap in ${label}…` : `Add ${label} to ${mainZone.label}`
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        addMain(card, qty);
                      }}
                    >
                      {swapping ? "Swap in…" : "Add"}
                    </Button>
                  </div>
                )}
                {park && (
                  <div role="gridcell">
                    <Button
                      data-action="maybe"
                      tabIndex={tab("maybe")}
                      size="xs"
                      variant="ghost"
                      className="h-[30px] w-[56px] px-1 text-muted-foreground pointer-coarse:h-11 pointer-coarse:w-[66px]"
                      aria-label={MAYBE_COPY.buttonLabel(label)}
                      onClick={(e) => {
                        e.stopPropagation();
                        maybe(card, qty);
                      }}
                    >
                      Maybe
                    </Button>
                  </div>
                )}
                {role && (
                  <div role="gridcell" className="col-span-full">
                    <Button
                      data-action="leader"
                      tabIndex={tab("leader")}
                      size="xs"
                      variant="outline"
                      className="h-[30px] pointer-coarse:h-11"
                      aria-label={`Add ${label} as ${leaderNoun}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        add(card, leaderZone.id, 1);
                      }}
                    >
                      {leaderNoun}
                    </Button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {status === "empty" && (
        <p className="text-muted-foreground px-3 pb-3 text-sm">No cards match “{query}”.</p>
      )}
      {status === "failed" && (
        <div className="flex flex-wrap items-center gap-2 px-3 pb-3 text-sm">
          <p className="text-destructive">Search failed. Check your connection.</p>
          <Button
            variant="outline"
            size="xs"
            onClick={() => {
              dispatch({ type: "retry" });
              inputRef.current?.focus();
            }}
          >
            <RotateCwIcon aria-hidden />
            Retry
          </Button>
        </div>
      )}
    </div>
  );
}
