"use client";

/**
 * Deck pane (P1.3): the middle pane's two toggleable renderings — grouped text
 * view and image grid — with the leader zone shown prominently above both.
 * Grouping/sorting are pure functions in src/lib/decks/view-model.ts (shared
 * with P1.7's share pages); this component owns only the toggle state, which
 * persists to localStorage as a UI preference (view-prefs.ts). Group default
 * comes from adapter.display.defaultGroupBy — nothing game-specific here.
 *
 * R3 (REDESIGN.md §2 "Deck pane"): the order is summary (count with the
 * import count-up F10, rolling digits since ROLLING-NUMBERS, the completion
 * ring F2, ownership, the over-limit
 * action) · validation (the Warden line F1) · leader zone (with "Choose
 * commander / leader") · view controls · card groups (sticky headers, the
 * badge pop F3) · analytics and the sample hand as labelled collapsibles.
 *
 * R4: "Add cards" beside the heading on phones (`md:hidden`) and as the
 * empty state's action at every tier — the phone's obvious way into Search;
 * `extras` false drops the analytics and sample hand (the phone's Tools tab
 * hosts them); the segmented controls, rows and steppers grow to 44 px on
 * coarse pointers.
 *
 * Y2a (WAVE4 D2, a quiet first screen): the summary reads "98 / 100 · 2 to
 * go" under the minimum (the count otherwise); the validation slot gets the
 * progress line ("Choose a commander · 100 to go"); View / Group / Sort
 * render only once the list has a card; the summary's "Add cards" steps
 * aside while the empty state shows its own, so a phone sees one. A stepper
 * reaching zero is a removal (`onRemove`), which the editor answers with
 * one Undo.
 *
 * Y2b (WAVE4 D2, start doors): the empty list also offers the doors the
 * editor hands it (`doors`, from src/lib/decks/start-doors.ts) after Add
 * cards — Paste a list for any deck, Start from a precon and Surprise me
 * for a draft, those two only while the leader zone is empty (each starts
 * a deck from nothing; the zone's own Browse link is the Pick door). And
 * `onShare` puts the first approval's "Share this deck" under the Warden
 * line.
 *
 * Y4a (WAVE4 D5): `bracket` — the editor's BracketLine — renders directly
 * after the validation panel: the bracket lives on the legality line, with
 * no tab of its own.
 *
 * Y7b (WAVE4 D8): `onSwap` / `canSwap` give the text rows "Swap…". The
 * grid gets none — its top corners carry the badges and its bottom edge the
 * artist / © line, and a card's click already opens the Card tab's
 * Alternatives.
 *
 * U3a (WAVE5 D4, nothing shifts after load): from md the summary's right
 * cluster never wraps (the ownership line truncates), and on a phone the
 * row keeps "Add cards"' 44 px before it appears; the Warden or progress
 * line and the bracket line sit in one status slot whose height doesn't
 * move when a read lands; while a URL seed is on its way (`seeding`) the
 * leader zone holds the card's box and the analytics and sample hand wait,
 * so the seed lands in place. The leader image is the pane's LCP
 * (`priority`), and View / Group / Sort fit one line at wide, "View" named
 * rather than labelled.
 *
 * U3b (WAVE5 D4, the materials): the leader card is `raised` (from md, a
 * 180 px card with its facts beside it, its Skeleton the same row), and a
 * group heading is the chrome material only while stuck.
 *
 * U4a (WAVE5 D5, the phone Deck tab): one count on a phone. The tab says
 * "Deck · N", so the pane's heading is sr-only there; the ring leads the
 * count ("100 / 100" in the foreground at 500, "cards" muted beside it) and
 * "Add cards" sits at the row's right. The raised leader row runs at every
 * tier (the card at 160 px, 45 % at most, its facts beside it). View stays
 * one Segmented while Group and Sort fold into a "Group · Sort" popover
 * (`phone`, the editor's tier), so the controls are one 44 px row on touch.
 *
 * DECK-TOKENS: the type groups read in the adapter's `typeOrder` (Magic:
 * Creatures, Sorceries, Instants, Artifacts, Enchantments, Planeswalkers,
 * Battles, Lands), and the format's token zone follows them as the Tokens
 * section (tokens-section.tsx) — collapsed until opened, the open state kept
 * with the view preferences, "From your cards" loading only while open. It
 * waits for the first card like View / Group / Sort do (the quiet first
 * screen), unless the deck already holds a token.
 *
 * FRESH-UI-EDITOR (the Codex editor half, reconciled): the empty state has
 * one primary door. "Add cards" leads an empty deck; once a leader is set
 * the Autofill door is the primary (W9b: the shell is built around one) and
 * "Add cards" stands beside it as the outline it was. The Y2b doors, Paste a
 * list, Start from a precon and Surprise me, are ghosts: the side doors.
 *
 * 2026-11-30 (the reviewed plan's design idea 1, amending the rule above for
 * a deck with no leader): an empty deck showed two green buttons, the
 * leader zone's Browse link and "Add cards", in two separate boxes. While
 * the leader zone is empty and offers its Browse link, that link is the one
 * primary and "Add cards" is the outline beside the ghost doors; and while
 * both the zone and the list are empty the two boxes are one group (one
 * dashed outline, a hairline between its parts), so the first step reads
 * first. Every action is still there, in the same tab order, and none is
 * required: the search box keeps its focus and its keys.
 *
 * 2026-12-01 (LATER row 574, the owner's choice A): the same rule once the
 * deck holds a card. Below md the summary row carries "Add cards", and a
 * deck with cards and no leader showed it filled beside the filled Browse
 * link. While the zone offers its Browse link that link leads there too,
 * and the summary's "Add cards" is the outline, still the phone's 44 px
 * door into Search; with a leader set it is the primary again.
 *
 * PRECON-OWNED: `precon` puts "Do you own this precon?" (precon-line.tsx)
 * directly after the leader zone, the owner's alone. It arrives with the
 * list: in a saved deck's first paint, and in a precon draft's seed, where
 * the leader zone above it holds its box and the empty state it replaces
 * goes with it, so nothing on screen moves. The ownership line shows with a
 * collection or an owned precon (the editor decides); its method names the
 * precon's rule when one is owned. The rows' "In your collection" mark
 * stays the collection's.
 *
 * PRECON-CHANGES: `preconChanges` puts "Changed from the precon: 25 out, 25
 * in." with "See changes" (precon-changes-line.tsx) directly after that
 * line, on every deck with a lineage, and `beyondPrecon` marks the rows the
 * precon did not hold in both views. Both are derived by the editor from
 * the precon's own list and the list on screen; the line arrives with the
 * precon line, and keeps its height when the first change lands. The Tokens
 * section takes no marks: tokens count toward no size.
 *
 * FIRST-LIST: on a deck with no precon lineage, `firstList` puts the same
 * line in the same place ("Changed from your first full list: 3 out, 3
 * in.") once the list has a baseline, its words the editor's, and
 * `beyondPrecon` marks the rows the baseline did not hold, named by
 * `beyondLabel`.
 *
 * MAYBE-LIST: the format's Maybe zone follows Tokens as the Maybe section
 * (maybe-section.tsx), closed until opened, its open state kept with the
 * view preferences; it waits for the first card like Tokens does, unless it
 * holds one. Its rows are `aside`'s rows of that zone, so nothing in it is
 * counted, grouped, validated or dealt; "Move to deck" is the editor's
 * (`onMoveToDeck`, "Swap in…" at the maximum, `deckFull`). A deck with
 * Maybe cards and none in the deck reads "No cards yet" with a hint that
 * names Maybe as a way in. Amended: the section follows the pane's View
 * (`view`), tiles in the grid, as Tokens do.
 */
import { ChevronDownIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { useCallback, useMemo, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { BrandMark } from "@/components/brand-mark";
import { AnalyticsPanel } from "@/components/deck/analytics-blocks";
import { CompletionRing } from "@/components/deck/completion-ring";
import { DeckGridView } from "@/components/deck/deck-grid-view";
import { DeckTextView } from "@/components/deck/deck-text-view";
import { LeaderZone } from "@/components/deck/leader-zone";
import { MaybeSection } from "@/components/deck/maybe-section";
import { SampleHand } from "@/components/deck/sample-hand";
import { TokensSection } from "@/components/deck/tokens-section";
import { useTokenFill } from "@/components/deck/use-token-fill";
import { GROUP_OPTIONS, Segmented, SORT_OPTIONS, VIEW_OPTIONS } from "@/components/deck/segmented";
import { ValidationPanel } from "@/components/deck/validation-panel";
import type { Moment } from "@/components/editor/edit-motion";
import { PreconChangesLine } from "@/components/editor/precon-changes-line";
import { PreconLine } from "@/components/editor/precon-line";
import { EmptyState } from "@/components/empty-state";
import { Button, buttonVariants } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RollingNumbers } from "@/components/ui/rolling-numbers";
import { Spinner } from "@/components/ui/spinner";
import { ownershipLine, ownershipMethod, type OwnershipSummary } from "@/lib/collection/ownership";
import {
  deckSizeCount,
  singleQtyIncrease,
  type EditorCard,
  type EditorEntry,
} from "@/lib/decks/editor-state";
import { deckProgress, progressLine, toGoPhrase } from "@/lib/decks/progress";
import { MAYBE_COPY } from "@/lib/decks/maybe-copy";
import { maybeZoneOf, tokenZoneOf } from "@/lib/decks/playable";
import type { StartDoor } from "@/lib/decks/start-doors";
import { issueSeverityByCard } from "@/lib/decks/validation";
import {
  groupDeckEntries,
  splitLeaderEntries,
  type GroupKey,
  type SortKey,
} from "@/lib/decks/view-model";
import { loadViewPrefs, saveViewPrefs, type DeckViewMode } from "@/lib/decks/view-prefs";
import type { AnalyticsBlock, FormatDef, GameAdapter, ValidationIssue } from "@/lib/games/types";
import { cn } from "@/lib/utils";

/** The deck total jumps on a change of this many cards or fewer and rolls above it (R3 F10's rule). */
const COUNT_JUMP = 5;

interface DeckListPaneProps {
  adapter: GameAdapter;
  format: FormatDef;
  entries: EditorEntry[];
  moment?: Moment | null;
  cards: ReadonlyMap<string, EditorCard>;
  issues: ValidationIssue[];
  analytics: AnalyticsBlock[];
  onSetQty: (zoneId: string, cardId: string, qty: number) => string | undefined;
  onRemove: (zoneId: string, cardId: string) => void;
  onPreview: (card: EditorCard) => void;
  /** Y7b: a text row's "Swap…" — the editor's swap sheet; absent = no row has one. */
  onSwap?: (card: EditorCard) => void;
  /** Which rows get "Swap…" (the editor: main-list cards the adapter offers alternatives for). */
  canSwap?: (entry: EditorEntry, card: EditorCard) => boolean;
  /** Opens the Cut Coach tab (P3.4); absent when the game declares no cuts. */
  onOpenCuts?: (() => void) | undefined;
  /** The empty leader zone's ghost "Search by name" — focuses search (R3, demoted in W4). */
  onChooseLeader?: () => void;
  /** The Browse link's click (W4): the editor writes the saved-deck pick intent here. */
  onBrowseLeader?: () => void;
  /** Card ids the owner owns any printing of (P3.7); undefined = no collection imported. */
  owned?: ReadonlySet<string>;
  /** "You own N/100 · missing ≈ $Y" (P3.7); null = no collection and no owned precon, nothing shown. */
  ownership?: OwnershipSummary | null;
  /** PRECON-OWNED: the precon the deck started from and the owner's answer; absent = no line. */
  precon?: { name: string; owns: boolean | null } | null;
  /** PRECON-OWNED: the line's Yes / No — the editor's edit. */
  onAnswerPrecon?: (owns: boolean) => void;
  /** PRECON-CHANGES: copies out of the box and copies added, from the list on screen; absent = no line. */
  preconChanges?: { outQty: number; inQty: number } | null;
  /** PRECON-CHANGES: the line's "See changes" — the editor's sheet. */
  onSeePreconChanges?: () => void;
  /** PRECON-CHANGES: identity → the copies the list holds beyond the precon's; absent = no marks. */
  beyondPrecon?: ReadonlyMap<string, number>;
  /** FIRST-LIST: a hand-built deck's line, its counts and its words; absent = no line. */
  swapReceipt?: ReactNode;
  firstList?: {
    changes: { outQty: number; inQty: number };
    words: { changed: (out: number, added: number) => string; none: string };
  } | null;
  /** FIRST-LIST: the line's "See changes" — the editor's sheet. */
  onSeeFirstListChanges?: () => void;
  /** The rows' mark name; the precon's words when absent (FIRST-LIST passes its own). */
  beyondLabel?: (beyond: number, qty: number) => string;
  /**
   * "Add cards" (R4): the phone's way into Search — the summary row's
   * primary action (phones only) and the empty state's action (every tier;
   * it focuses the search box the way "Choose commander" does).
   */
  onAddCards?: () => void;
  /**
   * "Autofill a starter shell" (W9b): opens the review sheet. Passed only
   * when the adapter declares `recommend.autofill`; the pane renders the
   * door only once a leader is set (the shell is built around one).
   */
  onAutofill?: (() => void) | undefined;
  /**
   * The start doors the empty list offers (Y2b): Paste a list for any deck,
   * Start from a precon and Surprise me for a draft — the editor's choice;
   * the pane shows those two only while the leader zone is empty.
   */
  doors?: readonly StartDoor[];
  /** "Paste a list": opens the Import dialog. */
  onPasteList?: () => void;
  /** "Surprise me": rolls a random leader into the draft, state only. */
  onSurprise?: () => void;
  /** A roll is in flight — the Surprise door waits. */
  rolling?: boolean;
  /** The first approval's "Share this deck" (Y2b); absent = no link. */
  onShare?: () => void;
  /** The bracket line (Y4a), rendered directly after the validation panel; absent = none. */
  bracket?: ReactNode;
  /** Analytics and the sample hand below the list; false on phones (R4: the Tools tab hosts them). */
  extras?: boolean;
  /** A URL seed is on its way (U3a): the leader zone holds the card's box, the extras wait. */
  seeding?: boolean;
  /** The phone tier (U4a): Group and Sort fold into the "Group · Sort" popover beside View. */
  phone?: boolean;
  /** DECK-TOKENS: adds one token into the token zone; absent = the section is read-only. */
  onAddTokens?: (card: EditorCard) => string | undefined;
  /** TOKEN-FILL: the deck's hidden token keys (decks.hidden_tokens); null = none. */
  hiddenTokens?: readonly string[] | null;
  /** TOKEN-FILL: hide a derived token / show hidden ones again — the editor's own PATCH. */
  onHideToken?: (key: string) => void;
  onShowTokens?: (keys: string[]) => void;
  /** MAYBE-LIST: a Maybe row's "Move to deck" — the editor's; absent = the section is read-only. */
  onMoveToDeck?: (cardId: string) => string | undefined;
  /** MAYBE-LIST: the deck is at its maximum — the Maybe rows' move is "Swap in…". */
  deckFull?: boolean;
}

export function DeckListPane({
  moment,
  adapter,
  format,
  entries,
  cards,
  issues,
  analytics,
  onSetQty,
  onRemove,
  onPreview,
  onSwap,
  canSwap,
  onOpenCuts,
  onChooseLeader,
  onBrowseLeader,
  owned,
  ownership = null,
  precon = null,
  onAnswerPrecon,
  preconChanges = null,
  onSeePreconChanges,
  beyondPrecon,
  swapReceipt,
  firstList = null,
  onSeeFirstListChanges,
  beyondLabel,
  onAddCards,
  onAutofill,
  doors = [],
  onPasteList,
  onSurprise,
  rolling = false,
  onShare,
  bracket,
  extras = true,
  seeding = false,
  phone = false,
  onAddTokens,
  hiddenTokens = null,
  onHideToken,
  onShowTokens,
  onMoveToDeck,
  deckFull = false,
}: DeckListPaneProps) {
  // Stored preference wins; absent fields fall back (group to the adapter's
  // default). Read once — this pane only mounts client-side, after deck load.
  const [stored] = useState(() => loadViewPrefs());
  const [view, setView] = useState<DeckViewMode>(stored.view ?? "text");
  const [groupBy, setGroupBy] = useState<GroupKey>(
    stored.groupBy ?? adapter.display.defaultGroupBy,
  );
  const [sortBy, setSortBy] = useState<SortKey>(stored.sortBy ?? "name");
  const [tokensOpen, setTokensOpen] = useState(stored.tokensOpen ?? false);
  const [maybeOpen, setMaybeOpen] = useState(stored.maybeOpen ?? false);
  const [error, setError] = useState<string | null>(null);

  // The badge pop (F3): the one row whose quantity grew since the previous
  // entries — "storing information from previous renders" (react.dev), so
  // an import (many rows) pops nothing and the total's roll carries that moment.
  const [prevEntries, setPrevEntries] = useState(entries);
  const [pop, setPop] = useState<{ key: string; nonce: number } | null>(null);
  if (prevEntries !== entries) {
    setPrevEntries(entries);
    const key =
      moment?.kind === "edit" && issues.length > 0 && singleQtyIncrease(prevEntries, entries);
    setPop((p) => (key ? { key, nonce: (p?.nonce ?? 0) + 1 } : null));
  }

  const persist = (next: {
    view?: DeckViewMode;
    groupBy?: GroupKey;
    sortBy?: SortKey;
    tokensOpen?: boolean;
    maybeOpen?: boolean;
  }) => {
    saveViewPrefs({ view, groupBy, sortBy, tokensOpen, maybeOpen, ...next });
  };

  const total = deckSizeCount(entries, format);
  const max = format.deckSize.max;
  // At or over the minimum the label keeps saying "cards".
  const toGo = toGoPhrase(format.deckSize.min - total);
  // U4a: the count and its words in two spans (the phone sets the count in
  // the foreground); the label's text is unchanged.
  const sizeCount = max !== null ? `${total} / ${max}` : `${total}`;
  const sizeWords = toGo ? ` · ${toGo}` : " cards";
  // The count by the ring already includes the deficit. An empty string
  // filters progress-only issues without printing a second instruction.
  const progress =
    progressLine({ ...deckProgress(entries, format), toGo: 0 }, adapter.display.leaderNoun) ?? "";

  const { leader, rest, aside } = useMemo(
    () => splitLeaderEntries(entries, format),
    [entries, format],
  );
  const groups = useMemo(
    () => groupDeckEntries(rest, cards, groupBy, sortBy, adapter.display.typeOrder),
    [rest, cards, groupBy, sortBy, adapter.display.typeOrder],
  );
  const tokenZone = tokenZoneOf(format);
  const tokenItems = aside.flatMap((entry) => {
    const card = entry.zone === tokenZone?.id ? cards.get(entry.cardId) : undefined;
    return card ? [{ entry, card }] : [];
  });
  // MAYBE-LIST: the Maybe zone's rows, set aside like the tokens.
  const maybeZone = maybeZoneOf(format);
  const maybeItems = aside.flatMap((entry) => {
    const card = entry.zone === maybeZone?.id ? cards.get(entry.cardId) : undefined;
    return card ? [{ entry, card }] : [];
  });
  // TOKEN-FILL: the tokens the cards make, derived here; their cards load once the section opens.
  const tokenFill = useTokenFill({
    adapter,
    format,
    entries,
    cards,
    hidden: hiddenTokens,
    enabled: tokensOpen,
  });
  const severity = useMemo(() => issueSeverityByCard(issues), [issues]);
  const leaderZoneDef = format.zones.find((z) => z.isLeaderZone);
  const leaderItems = leader.flatMap((entry) => {
    const card = cards.get(entry.cardId);
    return card ? [{ entry, card }] : [];
  });

  // A stepper reaching zero is a plain removal (Y2a): the editor's Undo path.
  const setQtyChecked = useCallback(
    (zoneId: string, cardId: string, qty: number) => {
      if (qty <= 0) {
        setError(null);
        onRemove(zoneId, cardId);
        return;
      }
      setError(onSetQty(zoneId, cardId, qty) ?? null);
    },
    [onRemove, onSetQty],
  );
  // Capture the visible order before the edit. Reordering by group or cost
  // can otherwise put a different (and possibly destructive) control here.
  const pane = useRef<HTMLDivElement>(null);
  const handoff = useRef<{ source: HTMLElement; target?: HTMLElement; maybe: boolean } | null>(
    null,
  );
  const rememberRow = () => {
    handoff.current = null;
    const source = document.activeElement;
    if (!(source instanceof HTMLElement) || !pane.current?.contains(source)) return;
    const row = source.closest("li");
    const name = row?.querySelector<HTMLElement>("[data-deck-card]");
    if (!name) return;
    const maybe = !!row?.closest('[data-slot="maybe-section"]');
    const moves = source.hasAttribute("data-maybe-move");
    const names = Array.from(pane.current.querySelectorAll<HTMLElement>("[data-deck-card]")).filter(
      (el) => el.dataset.zone === name.dataset.zone,
    );
    const index = names.indexOf(name);
    const next = names[index + 1] ?? names[index - 1];
    const target = moves
      ? (next?.closest("li")?.querySelector<HTMLElement>("[data-maybe-move]") ?? next)
      : next;
    handoff.current = { source, target, maybe };
  };
  useLayoutEffect(() => {
    const last = handoff.current;
    handoff.current = null;
    if (!last || last.source.isConnected || document.activeElement !== document.body) return;
    const fallback =
      pane.current?.querySelector<HTMLElement>(
        last.maybe ? '[data-slot="maybe-section"] [aria-expanded]' : "[data-add-cards]",
      ) ?? pane.current?.querySelector<HTMLElement>("[data-deck-card], [data-add-cards],a");
    (last.target?.isConnected ? last.target : fallback)?.focus();
  }, [entries]);
  const listed = rest.length > 0;
  // The empty deck's one primary (design idea 1): the leader zone's Browse
  // link while the zone is empty and offers one, the Autofill door once a
  // leader is set (W9b), "Add cards" otherwise.
  const leaderEmpty = leaderZoneDef !== undefined && leader.length === 0 && !seeding;
  const browseLeads = leaderEmpty && Boolean(adapter.display.leaderBrowse && onChooseLeader);
  const autofillLeads = Boolean(onAutofill) && leader.length > 0;
  // Both prompts as one group: only while nothing stands between them (a
  // precon's or a first list's line, the pane's own error line).
  const startGroup = leaderEmpty && !listed && !precon && !firstList;

  const browse =
    startGroup && !error && browseLeads && !maybeItems.length && onAddCards
      ? adapter.display.leaderBrowse
      : null;
  const sideDoors = doors
    .filter((door) => door.kind === "paste" || leader.length === 0)
    .map((door) =>
      door.kind === "paste" && onPasteList ? (
        <Button
          key="paste"
          variant="ghost"
          size="sm"
          className="min-h-8 pointer-coarse:min-h-11"
          onClick={onPasteList}
        >
          {door.label}
        </Button>
      ) : door.kind === "precon" ? (
        <Link
          key="precon"
          href={door.href}
          className={cn(
            buttonVariants({ variant: "ghost", size: "sm" }),
            "min-h-8 pointer-coarse:min-h-11",
          )}
        >
          {door.label}
        </Link>
      ) : door.kind === "surprise" && onSurprise ? (
        <Button
          key="surprise"
          variant="ghost"
          size="sm"
          className="min-h-8 pointer-coarse:min-h-11"
          disabled={rolling}
          aria-busy={rolling || undefined}
          onClick={onSurprise}
        >
          {rolling && (
            <Spinner aria-hidden role={undefined} aria-label={undefined} className="size-3.5" />
          )}
          {door.label}
        </Button>
      ) : null,
    );

  // View / Group / Sort: one row from md; on a phone Group and Sort sit in the popover (U4a).
  const viewControl = (
    <Segmented
      ariaLabel="View"
      touch
      options={VIEW_OPTIONS}
      value={view}
      onChange={(v) => {
        setView(v);
        persist({ view: v });
      }}
    />
  );
  const groupControl = (
    <Segmented
      label="Group"
      touch
      options={GROUP_OPTIONS}
      value={groupBy}
      onChange={(v) => {
        setGroupBy(v);
        persist({ groupBy: v });
      }}
    />
  );
  const sortControl = (
    <Segmented
      label="Sort"
      touch
      options={SORT_OPTIONS}
      value={sortBy}
      onChange={(v) => {
        setSortBy(v);
        persist({ sortBy: v });
      }}
    />
  );

  return (
    <div ref={pane} onClickCapture={rememberRow} className="p-3" data-deck-list="">
      {/* Summary (R3): count · ring · ownership · the over-limit action. U3a:
          on a phone the row keeps "Add cards"' 44 px before it appears; from
          md the right cluster never wraps — the ownership line truncates.
          U4a: on a phone one count — the heading sr-only (the tab is the
          title), the ring before its count at the left, "Add cards" at the
          right. */}
      <div className="flex items-center justify-between gap-2 max-md:pointer-coarse:min-h-11">
        {/* Stretched to the row, so "Add cards" arriving never moves its box. */}
        <div className="flex shrink-0 items-center gap-2 self-stretch max-md:order-last">
          <h2 className="text-sm font-semibold max-md:sr-only">Deck</h2>
          {/* The empty state carries its own (Y2a: a phone shows one). */}
          {onAddCards && listed && (
            <Button
              size="sm"
              // One primary (docblock, 2026-12-01): the Browse link leads while it is offered.
              variant={browseLeads ? "outline" : "default"}
              className="pointer-coarse:min-h-11 md:hidden"
              onClick={onAddCards}
            >
              <PlusIcon aria-hidden />
              Add cards
            </Button>
          )}
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1 max-md:justify-start max-md:gap-x-1.5 md:flex-nowrap">
          {/* The over-limit pain point (the DECK_SIZE error's always-visible
              face) links straight to the Cut Coach (P3.4). */}
          {onOpenCuts && max !== null && total > max && (
            <button
              type="button"
              onClick={onOpenCuts}
              className="text-destructive shrink-0 cursor-pointer text-xs font-medium whitespace-nowrap hover:underline max-md:pointer-coarse:min-h-11"
            >
              Over by {total - max}: rank cuts
            </button>
          )}
          {/* Collection line (P3.7): only for owners with an imported
              collection or (PRECON-OWNED) an owned precon — never a fake
              "0/100" for someone who has neither. Below md it wraps
              instead of truncating: its end is the price, the part a
              precon's owner reads it for (320 px cut "nothing missing"). */}
          {ownership && (
            <span
              className="text-muted-foreground min-w-0 text-xs tabular-nums md:truncate"
              title={ownershipMethod({
                collection: owned !== undefined,
                precon: precon?.owns === true,
              })}
              data-testid="ownership-line"
            >
              {ownershipLine(ownership)} ·
            </span>
          )}
          <span
            className="text-muted-foreground shrink-0 text-sm whitespace-nowrap tabular-nums"
            data-slot="deck-size"
          >
            {/* ROLLING-NUMBERS: an import's count rolls its digits, and "· N to
                go" rolls with it, so the two never disagree mid-roll; a ±1
                edit (anything within COUNT_JUMP) jumps, as the count-up did.
                A URL seed's list lands still: it arrives with the page, and
                a count never animates on page load. */}
            <span className="max-md:text-foreground max-md:font-medium">
              <RollingNumbers text={sizeCount} threshold={COUNT_JUMP} hold={seeding} />
            </span>
            <RollingNumbers text={sizeWords} threshold={COUNT_JUMP} hold={seeding} />
          </span>
          <CompletionRing value={total} max={max} className="max-md:order-first" />
        </div>
      </div>

      <div data-slot="status-slot">
        <ValidationPanel
          pointerEdit={moment?.signal}
          formatLabel={format.label}
          issues={issues}
          cards={cards}
          onPreview={onPreview}
          progress={browse ? "" : progress}
          approvalAction={
            onShare ? (
              <button
                type="button"
                onClick={onShare}
                className="cursor-pointer font-medium underline underline-offset-4 hover:no-underline pointer-coarse:min-h-11"
              >
                Share this deck
              </button>
            ) : undefined
          }
        />
        {/* The bracket line (Y4a): on the legality line, never inside it. */}
        {bracket}
      </div>

      {!browse && leaderZoneDef && (
        <LeaderZone
          zone={leaderZoneDef}
          items={leaderItems}
          severity={severity}
          onRemove={onRemove}
          onPreview={onPreview}
          onChooseLeader={onChooseLeader}
          onBrowseLeader={onBrowseLeader}
          adapter={adapter}
          pending={seeding}
          joined={startGroup && !error}
        />
      )}

      {/* PRECON-OWNED: "Do you own this precon?", with the list, under the leader. */}
      {precon && onAnswerPrecon && (
        <PreconLine className="mt-3" precon={precon} onAnswer={onAnswerPrecon} />
      )}
      {/* PRECON-CHANGES: what the list changed from the box, with the same list. */}
      {precon && preconChanges && (
        <PreconChangesLine
          className={onAnswerPrecon ? "mt-1 pointer-coarse:mt-0" : "mt-3"}
          changes={preconChanges}
          onSee={onSeePreconChanges}
        />
      )}
      {/* FIRST-LIST: what a hand-built list changed from its first full list, in the same place. */}
      {!precon && firstList && (
        <PreconChangesLine
          className="mt-3"
          slot="first-list-line"
          changes={firstList.changes}
          words={firstList.words}
          onSee={onSeeFirstListChanges}
        />
      )}

      {swapReceipt}
      {/* A quiet first screen (Y2a): nothing to view, group or sort yet.
          U3a: "View" is the group's name, not a label (Text / Grid says it).
          U4a: on a phone one row, View then a "Group · Sort" popover holding
          the other two; the popover returns focus to its trigger on close. */}
      {listed &&
        (phone ? (
          <div className="mt-4 flex items-center justify-between gap-3">
            {viewControl}
            <Popover>
              <PopoverTrigger render={<Button variant="outline" size="sm" />}>
                Group · Sort
                <ChevronDownIcon data-icon="inline-end" aria-hidden />
              </PopoverTrigger>
              {/* Each Segmented's wrapper steps aside (*:contents), so the two
                  labels share a column and the two groups line up beside them. */}
              <PopoverContent
                align="end"
                className="grid w-auto grid-cols-[auto_auto] items-center gap-x-2 gap-y-3 *:contents"
              >
                {groupControl}
                {sortControl}
              </PopoverContent>
            </Popover>
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5">
            {viewControl}
            {groupControl}
            {sortControl}
          </div>
        ))}

      {error && (
        <p aria-live="polite" className="text-destructive mt-1 text-xs">
          {error}
        </p>
      )}

      {browse ? (
        <section
          data-start=""
          className="mt-4 rounded-xl border bg-card/60 px-3.5 py-5 md:px-[26px] md:py-[21px]"
        >
          <div className="flex items-center gap-3">
            <BrandMark variant="shield" className="size-8 shrink-0" />
            <div>
              <h2 className="font-serif text-lg font-semibold">
                Choose your {adapter.display.leaderNoun.toLowerCase()}
              </h2>
              <p className="text-muted-foreground text-sm">{adapter.display.startHint}</p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href={browse.href} onClick={onBrowseLeader} className={buttonVariants()}>
              {browse.label}
            </Link>
            <Button variant="outline" data-add-cards="" onClick={onAddCards}>
              Search cards
            </Button>
          </div>
          {sideDoors.some(Boolean) && (
            <div className="mt-[13px] flex flex-wrap gap-2 border-t pt-2 md:mt-[19px] md:pt-3">
              {sideDoors}
            </div>
          )}
        </section>
      ) : !listed ? (
        // C8 copy fix (R1b): a phone has no "left" — R4 puts Search in a tab.
        <EmptyState
          // The group's second part (design idea 1): flush under the leader
          // zone's box, a hairline where its top edge was.
          className={startGroup && !error ? "rounded-t-none [border-top-style:solid]" : "mt-4"}
          title={leader.length && !maybeItems.length ? "Main deck empty" : "No cards yet"}
          hint={maybeItems.length > 0 ? MAYBE_COPY.emptyDeckHint : "Add them from Search."}
          mark
          action={emptyActions(
            [
              // The autofill door (W9b, D8): only once a leader is set — the
              // shell is built around one. "Add cards" stays beside it.
              onAutofill && leader.length > 0 && (
                <Button
                  key="autofill"
                  size="sm"
                  className="pointer-coarse:min-h-11"
                  onClick={onAutofill}
                >
                  Autofill a starter shell
                </Button>
              ),
              // One primary (FRESH-UI-EDITOR): Add cards leads unless the
              // leader zone's Browse link or the Autofill door above it does,
              // then it is the outline beside it.
              onAddCards && (
                <Button
                  key="add"
                  data-add-cards=""
                  variant={browseLeads || autofillLeads ? "outline" : "default"}
                  size="sm"
                  className="pointer-coarse:min-h-11"
                  onClick={onAddCards}
                >
                  Add cards
                </Button>
              ),
              ...sideDoors,
            ].filter(Boolean),
          )}
        />
      ) : view === "text" ? (
        <DeckTextView
          adapter={adapter}
          groups={groups}
          severity={severity}
          onSetQty={setQtyChecked}
          onRemove={onRemove}
          onSwap={onSwap}
          canSwap={canSwap}
          onPreview={onPreview}
          owned={owned}
          beyondPrecon={beyondPrecon}
          beyondLabel={beyondLabel}
          stickyHeaders
          pop={moment ? pop : null}
        />
      ) : (
        <DeckGridView
          groups={groups}
          severity={severity}
          onPreview={onPreview}
          owned={owned}
          beyondPrecon={beyondPrecon}
          beyondLabel={beyondLabel}
          adapter={adapter}
          stickyHeaders
        />
      )}

      {/* DECK-TOKENS: after the 100, never part of it; waits for the first card unless it holds one. */}
      {tokenZone && (listed || tokenItems.length > 0) && (
        <TokensSection
          className="mt-2"
          adapter={adapter}
          zone={tokenZone}
          items={tokenItems}
          view={view}
          open={tokensOpen}
          onOpenChange={(open) => {
            setTokensOpen(open);
            persist({ tokensOpen: open });
          }}
          onPreview={onPreview}
          owned={owned}
          onSetQty={setQtyChecked}
          onRemove={onRemove}
          onAdd={onAddTokens}
          fill={{
            count: tokenFill.count,
            items: tokenFill.items,
            hidden: tokenFill.hidden,
            state: tokenFill.state,
            retry: tokenFill.retry,
            onHide: onHideToken,
            onShow: onShowTokens,
          }}
        />
      )}

      {/* MAYBE-LIST: after Tokens, never part of the deck; waits for the first card unless it holds one. */}
      {maybeZone && (listed || maybeItems.length > 0) && (
        <MaybeSection
          className="mt-2"
          adapter={adapter}
          zone={maybeZone}
          items={maybeItems}
          view={view}
          open={maybeOpen}
          onOpenChange={(open) => {
            setMaybeOpen(open);
            persist({ maybeOpen: open });
          }}
          onPreview={onPreview}
          owned={owned}
          onMove={onMoveToDeck}
          deckFull={deckFull}
          onRemove={onMoveToDeck ? onRemove : undefined}
        />
      )}

      {/* U3a: not while a seed is landing — the list arrives above them. */}
      {extras && !seeding && (
        <>
          <AnalyticsPanel blocks={analytics} />
          {/* P2.7: same widget as the share page — pure client state, below the
              list so drawing a hand never shoves the deck out of view. */}
          <SampleHand entries={entries} cards={cards} format={format} onPreview={onPreview} />
        </>
      )}
    </div>
  );
}

/** The empty state's actions as one centered, wrapping row; none → no action slot. */
function emptyActions(nodes: ReactNode[]): ReactNode {
  if (nodes.length === 0) return undefined;
  return <div className="flex flex-wrap items-center justify-center gap-2">{nodes}</div>;
}
