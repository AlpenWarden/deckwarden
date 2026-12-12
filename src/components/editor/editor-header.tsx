"use client";

/**
 * The editor's own header (R3, REDESIGN.md §2 "Header"): the game / format
 * chip · the deck name · save status in a FIXED-WIDTH slot
 * (F9 — the four states never shift the row, and "Save failed" + Retry stay
 * visible outside any menu) · Share as the primary action once a server row
 * exists (a draft has nothing to share, so nothing shows) · More (Details,
 * Import, Autofill…, Fit my budget… (Y8), Export, Buy, History, Games… (Y9a)
 * — History and Games… only with a live deck, Games… only where the
 * adapter declares a journal; Autofill and Fit only where the adapter
 * declares them — and the keyboard shortcuts sheet). The appearance
 * menu that ended the row (it retired R1b's
 * AppearanceRow) is gone since 2026-10-17: the site header above carries the
 * one appearance control per page.
 *
 * R4: a "Tools" button between Share and More on the `md` tier only
 * (`hidden md:inline-flex wide:hidden`) opens the tools drawer — phones
 * reach the tools through the Tools tab, `wide:` shows them inline. The
 * row still wraps below `lg` (the name input takes its own line): at 768 px
 * the save slot, Share, Tools and More already fill the width beside a name
 * at its floor, so the one-row form stays `lg:`.
 *
 * `data-game` stays on the editor root — the chip is inert. Since 2026-10-17
 * the site header stands above this bar on the editor routes too
 * (decks/layout.tsx; the owner's call, amending REDESIGN.md §2), so the mark
 * → home that opened the row is gone — the site header's mark is the way
 * home — and this bar is a labelled <section> ("Deck toolbar"), not a second
 * <header>: the site header is the page's one banner.
 *
 * Y2a (WAVE4 D2): a draft — no server row yet — says "Draft" in the save
 * slot ("Saves on your first change", no check mark) instead of a "Saved"
 * that nothing earned. `data-status` keeps the autosave state and
 * `data-draft` marks the draft, so every `data-status` pin holds. A SEEDED
 * draft (a precon, a combo, Surprise me, a chosen leader) shows "Keep this
 * deck" where Share will be: the explicit acceptance that mints the row.
 *
 * U3a (WAVE5 D4, fixed slots): Keep this deck and Share share one primary
 * slot of fixed width (7.5rem, the wider of the two) that is in the tree
 * while empty, so the cluster never widens when a seed lands or a row is
 * minted. The two never show together: Keep needs a draft, Share a server
 * row. On phones the slot steps aside (`display: contents`) — a reserved
 * 7.5rem overflows the phone header at 375 and 360 px for every saved deck,
 * and the phone's header rows are U4a's.
 *
 * U3b (WAVE5 D4, the materials): the header is the chrome material over
 * the ambient art (CHROME_CLASS), keeping its hairline: the panes' rules
 * meet it, and nothing scrolls under it, so there is no scroll edge for a
 * fade to replace. The name never drops under 8rem: from `wide` the game ·
 * format chip shrinks with it, its words truncating, and alone once the name
 * is at its floor; from `md` to `wide` the chip hides (which also lets the
 * md header's first row hold the cluster at 768 px). Phones keep the chip
 * until U4a.
 *
 * U4a (WAVE5 D5, the phone header; the owner's call of 2026-10-14 for the
 * status row): below `md` the header is a grid of fixed rows, never a wrap.
 * Row 1 (56 px): the name (truncating, its 8rem floor, 44 px on touch) and
 * More (the mark stood first until 2026-10-17). A fork's credit line under the name. Then the status row
 * (40 px, 44 on touch) for every deck: the save slot under the name, its
 * label left-aligned, and the primary action at the right (Keep this deck
 * on a seeded draft, Share once a row exists). The save status and Share
 * stay outside any menu, and a kept draft changes the row's words, never
 * its height. The chip steps aside below `wide` (beside the name it would
 * cut a phone's name under its floor). Appearance moved into More on phones
 * here until 2026-10-17; the site header's control serves every tier now.
 * From `md` nothing here changes.
 */
import { CheckIcon, EllipsisIcon, PanelRightIcon } from "lucide-react";
import { type Ref, useRef, useLayoutEffect, useEffect, useState } from "react";

import { CHROME_CLASS } from "@/components/chrome-material";
import { ForkCreditLine } from "@/components/deck/fork-button";
import type { SaveStatus } from "@/components/editor/use-autosave";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ForkCredit } from "@/lib/decks/fork-credit";
import type { FormatDef, GameAdapter } from "@/lib/games/types";
import { cn } from "@/lib/utils";

/**
 * The editor's dialogs, each opened from the header (or `?` for the sheet;
 * "bracket", Y4a's Why sheet, from the deck pane's bracket line only).
 */
export type EditorDialog =
  | "details"
  | "import"
  | "autofill"
  | "export"
  | "buy"
  | "share"
  | "history"
  | "shortcuts"
  | "bracket"
  // Y7b: the swap sheets — a deck row's or the callout's "Swap…", and "Swap in…".
  | "swap"
  | "swap-in"
  // Y8: the Fit sheet — More's "Fit my budget…" or the goals line's "Fit my budget".
  | "fit"
  // BRACKET-FIT: the "Swap to fit" sheet — the Why sheet's conflict callout's door.
  | "target-fit"
  // BRACKET-UP: the "Upgrade toward" sheet — the Why sheet's Below your target door.
  | "target-up"
  // Y9a: the Games dialog — More's "Games…" (live decks, games with a journal).
  | "games"
  // PRECON-CHANGES: the "Changes from <precon>" sheet — the deck pane's "See changes".
  | "precon-changes"
  // FIRST-LIST: the "Changes from your first full list" sheet — the deck pane's "See changes".
  | "first-list-changes";

export function EditorHeader({
  adapter,
  format,
  deckName,
  onNameChange,
  forkedFrom,
  saveStatus,
  onRetry,
  canShare,
  canHistory,
  onOpen,
  moreRef,
  onOpenTools,
  draft = false,
  guest = false,
  firstPending = false,
  onKeep,
  onMoreOpen,
}: {
  adapter: GameAdapter;
  format: FormatDef;
  deckName: string;
  onNameChange: (name: string) => void;
  forkedFrom: ForkCredit | null;
  saveStatus: SaveStatus;
  onRetry: () => void;
  /** A server row exists (never in a pre-create draft). */
  canShare: boolean;
  /** A live deck id exists — versions need a row. */
  canHistory: boolean;
  onOpen: (dialog: EditorDialog) => void;
  /** The More trigger — the editor returns focus here when a menu-opened dialog closes. */
  moreRef?: Ref<HTMLButtonElement>;
  /** Opens the md tier's tools drawer (R4); the button renders only when given. */
  onOpenTools?: () => void;
  /** No server row exists yet (Y2a): the slot says "Draft" until the first change. */
  draft?: boolean;
  guest?: boolean;
  firstPending?: boolean;
  /** "Keep this deck" (Y2a) — a seeded draft's explicit save; the button renders only when given. */
  onKeep?: () => void;
  /**
   * The More menu opened (finding 5, 2026-11-30): the editor starts the
   * chunks of the dialogs it loads on demand, so the first History or
   * Games… is ready by the time the item is pressed.
   */
  onMoreOpen?: () => void;
}) {
  const statusRef = useRef<HTMLSpanElement>(null);
  const shareRef = useRef<HTMLButtonElement>(null);
  const keepFocus = useRef(false);
  useLayoutEffect(() => {
    if (!keepFocus.current) return;
    if (document.activeElement !== statusRef.current) {
      keepFocus.current = false;
      return;
    }
    if (saveStatus === "saved" || saveStatus === "error") {
      keepFocus.current = false;
      const replacement =
        saveStatus === "error" ? statusRef.current?.querySelector("button") : shareRef.current;
      replacement?.focus();
    }
  }, [saveStatus]);
  function holdFocus(button: HTMLElement) {
    if (document.activeElement !== button) return;
    keepFocus.current = true;
    statusRef.current?.focus();
  }
  return (
    <section
      aria-label="Deck toolbar"
      data-slot="editor-header"
      className={cn(
        "flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b px-3 py-2 lg:h-14 lg:flex-nowrap lg:py-0",
        "max-lg:gap-y-0 max-lg:py-1",
        CHROME_CLASS,
      )}
    >
      {/* U3b: the chip shrinks with the name (min-w-0, its words truncating),
          alone once the name is at 8rem, and steps aside from md to wide.
          U4a: and on phones, where it would cut the name under its floor. */}
      <Badge
        variant="outline"
        className="text-muted-foreground min-w-0 shrink font-normal max-md:hidden md:max-wide:hidden"
      >
        <span className="truncate">
          {adapter.name} · {format.label}
        </span>
      </Badge>
      <input
        value={deckName}
        onChange={(e) => onNameChange(e.target.value)}
        aria-label="Deck name"
        placeholder="Untitled"
        maxLength={120}
        className="focus-visible:ring-ring/50 min-w-[8rem] basis-full rounded-md bg-transparent px-2 py-1 font-semibold text-ellipsis outline-none focus-visible:ring-2 pointer-coarse:min-h-11 lg:flex-1 lg:basis-auto"
      />
      {/* Fork credit (P3.6) rides the name row on mobile and sits inline on
          desktop. U4a: on phones, its own line under the name. On a touch
          phone a linked credit's line is 44 px and the link's padding
          overfills it (the line's clip trims it to 44), so the upstream deck
          is a 44 px target (LATER row 236); a private credit has nothing to
          tap and keeps its 16 px line. */}
      {forkedFrom && (
        <ForkCreditLine
          credit={forkedFrom}
          className="basis-full truncate px-2 max-md:pointer-coarse:has-[a]:leading-11 max-md:pointer-coarse:[&_a]:py-4 lg:max-w-56 lg:basis-auto"
        />
      )}
      <div className="ml-auto flex flex-wrap items-center gap-x-1.5 max-lg:w-full lg:ml-0">
        <SaveIndicator
          status={saveStatus}
          onRetry={onRetry}
          draft={draft}
          guest={guest}
          seed={!!onKeep}
          firstPending={firstPending}
          statusRef={statusRef}
          holdFocus={holdFocus}
        />
        <span
          data-slot="primary-slot"
          className="ml-auto inline-flex shrink-0 justify-end max-md:has-[button[data-keep]]:flex-1 md:min-w-16 lg:ml-0"
        >
          {onKeep ? (
            <Button
              size="sm"
              data-keep=""
              className="max-md:w-full"
              onClick={(e) => {
                holdFocus(e.currentTarget);
                onKeep();
              }}
            >
              Keep this deck
            </Button>
          ) : canShare ? (
            <Button ref={shareRef} size="sm" variant="outline" onClick={() => onOpen("share")}>
              Share
            </Button>
          ) : null}
        </span>
        {onOpenTools && (
          <Button
            variant="outline"
            size="sm"
            className="hidden md:inline-flex wide:hidden"
            onClick={onOpenTools}
          >
            <PanelRightIcon aria-hidden />
            Tools
          </Button>
        )}
        <DropdownMenu
          onOpenChange={(open) => {
            if (open) onMoreOpen?.();
          }}
        >
          <DropdownMenuTrigger
            render={
              <Button variant="ghost" size="sm" aria-label="More" ref={moreRef} className="px-2" />
            }
          >
            More <EllipsisIcon aria-hidden />
          </DropdownMenuTrigger>
          {/* Named "More" after its trigger, like every Base UI menu popup. */}
          <DropdownMenuContent align="end" className="min-w-44">
            <DropdownMenuItem onClick={() => onOpen("details")}>Details</DropdownMenuItem>
            <DropdownMenuItem onClick={() => onOpen("import")}>Import</DropdownMenuItem>
            {/* The review sheet (W9b, D8) — only for games whose adapter
                declares recommend.autofill (One Piece shows nothing). */}
            {adapter.recommend?.autofill && (
              <DropdownMenuItem onClick={() => onOpen("autofill")}>Autofill…</DropdownMenuItem>
            )}
            {/* The Fit sheet (Y8, D9) — Swap Lab's alternatives under a deck
                total; only for games that declare recommend.swap. */}
            {adapter.recommend?.swap && (
              <DropdownMenuItem onClick={() => onOpen("fit")}>Fit my budget…</DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={() => onOpen("export")}>Export</DropdownMenuItem>
            {/* Buy links (W7, D6) — only for games whose adapter declares buy. */}
            {adapter.capabilities.buy && (
              <DropdownMenuItem onClick={() => onOpen("buy")}>Buy this deck…</DropdownMenuItem>
            )}
            {/* Versioning is a deck-level concern (P3.6): a header affordance,
                not a fourth right-pane tab. Needs a server row (not a draft). */}
            {canHistory && (
              <DropdownMenuItem onClick={() => onOpen("history")}>History</DropdownMenuItem>
            )}
            {/* The game journal (Y9a, D10) — a game logs against a saved list,
                so a draft has none; only for games whose adapter declares one. */}
            {canHistory && adapter.journal && (
              <DropdownMenuItem onClick={() => onOpen("games")}>Games…</DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onOpen("shortcuts")}>
              Keyboard shortcuts
              <DropdownMenuShortcut>?</DropdownMenuShortcut>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </section>
  );
}

/** A save shows "Saving…" only once it has run this long (U2): a fast one goes "Unsaved…" → "Saved". */
export const SAVING_LABEL_AFTER_MS = 300;

/**
 * The save slot (F9): a fixed-width, right-aligned box so "Saved" →
 * "Saving…" → "Unsaved…" → "Save failed + Retry" never move the header.
 * A change of label is a two-layer cross-fade (U2, WAVE5.md D2): the new
 * label fades in on the settle-250 curve while the old one fades out on top
 * of it — a `::before` that reads `data-was`, so the slot's text stays the
 * one live label and the outgoing words are never announced. The first
 * paint doesn't fade, the check zooms in on "Saved", and under reduced
 * motion the label changes at once (globals.css; a 150 ms opacity fade
 * until 2026-12-01). "Saving…" waits
 * for SAVING_LABEL_AFTER_MS (a flag the save sets, not a delay on the
 * label), so a quick save never flashes it; `data-status` is always the
 * real state. The live region announces the change as before. A draft
 * (Y2a) at rest reads "Draft" with no check — its first edit turns the
 * slot to "Unsaved…" like any other, and the minted row ends the draft.
 * On phones (U4a) the box sits under the name with its label left-aligned,
 * the outgoing label anchored to the same left edge.
 *
 * 2026-11-30 (the reviewed plan's design idea 4): each state has a mark
 * before its words, so a pending edit and a save the server has taken read
 * apart at a glance: an open circle for "Unsaved…", a half-filled one for
 * "Saving…", the check for "Saved". "Draft" has none (nothing was earned),
 * and "Save failed" stays in words beside Retry. The marks are decoration:
 * the label is still the live text. Motion is kept for the confirmation:
 * U2's cross-fade and the check's zoom run only when the label turns to
 * "Saved"; every other change of label swaps at once (a mark has no
 * outgoing layer to fade with its words). "Saved" itself only appears once
 * the newest queued save has answered (use-autosave.ts, finding 2).
 */
function SaveIndicator({
  guest,
  seed,
  firstPending,
  statusRef,
  holdFocus,
  status,
  onRetry,
  draft,
}: {
  status: SaveStatus;
  onRetry: () => void;
  draft: boolean;
  guest: boolean;
  seed: boolean;
  firstPending: boolean;
  statusRef: Ref<HTMLSpanElement>;
  holdFocus: (button: HTMLElement) => void;
}) {
  const [slowSave, setSlowSave] = useState(false);
  useEffect(() => {
    if (status !== "saving") return;
    const timer = setTimeout(() => setSlowSave(true), SAVING_LABEL_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setSlowSave(false);
    };
  }, [status]);
  const resting = draft && status === "saved";
  const label =
    firstPending && status !== "error"
      ? "First save pending"
      : resting
        ? seed
          ? "Draft · saves on edit"
          : "Draft"
        : status === "saving"
          ? slowSave
            ? "Saving…"
            : "Unsaved…"
          : status === "dirty"
            ? "Unsaved…"
            : status === "error"
              ? "Save failed"
              : "Saved";
  // The outgoing label, kept from the previous render (React's "adjust state
  // when a value changes" pattern); null until the first change.
  const [faces, setFaces] = useState<{ now: string; was: string | null }>({
    now: label,
    was: null,
  });
  if (faces.now !== label) setFaces({ now: label, was: faces.now });
  // The one transition: a label that turned to "Saved" (never the first paint).
  const confirming = faces.was !== null && label === "Saved";
  return (
    <span
      data-slot="save-slot"
      tabIndex={-1}
      ref={statusRef}
      data-status={status}
      data-draft={draft || undefined}
      title={resting ? "Saves on your first change" : undefined}
      aria-live="polite"
      className="inline-flex min-h-7 w-36 shrink-0 items-center justify-end gap-1 text-sm tabular-nums max-lg:justify-start max-[370px]:basis-full pointer-coarse:min-h-11 focus-visible:outline-ring"
    >
      {status === "error" ? (
        <>
          <span className="text-destructive">Save failed</span>
          <Button
            variant="destructive"
            size="xs"
            onClick={(e) => {
              holdFocus(e.currentTarget);
              onRetry();
            }}
          >
            Retry
          </Button>
        </>
      ) : (
        <span
          key={label}
          data-was={confirming ? faces.was : undefined}
          className={cn(
            "text-muted-foreground relative inline-flex items-center gap-1",
            confirming &&
              "animate-dw-in before:absolute before:top-0 before:right-0 before:whitespace-nowrap before:animate-dw-out before:content-[attr(data-was)_/_''] max-md:before:right-auto max-md:before:left-0",
          )}
        >
          {label === "Unsaved…" && <SaveMark state="unsaved" />}
          {label === "Saving…" && <SaveMark state="saving" />}
          {label === "Saved" && (
            <CheckIcon
              aria-hidden
              data-mark="saved"
              className={cn("size-3.5", confirming && "animate-dw-in [--dw-scale:0.5]")}
            />
          )}
          {label}
          {label === "Saved" && guest && " · Guest"}
        </span>
      )}
    </span>
  );
}

/**
 * The pending marks of the save slot (design idea 4): the check's 14 px box
 * and the label's color. An open circle while an edit waits, the same circle
 * half filled while a slow save is out. Still: the slot's one motion is the
 * confirmation's.
 */
function SaveMark({ state }: { state: "unsaved" | "saving" }) {
  return (
    <svg
      aria-hidden
      data-mark={state}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      className="size-3.5 shrink-0"
    >
      <circle cx="8" cy="8" r="5.25" />
      {state === "saving" && (
        <path d="M8 2.75a5.25 5.25 0 0 1 0 10.5Z" fill="currentColor" stroke="none" />
      )}
    </svg>
  );
}
