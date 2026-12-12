"use client";

/**
 * Read-only deck rendering for the share page (P1.7). Reuses the editor's
 * building blocks with their mutation handlers omitted: DeckTextView /
 * DeckGridView over the pure view-model grouping, the ValidationPanel
 * status line, and the bare AnalyticsBlocks list (LeaderZone until U6).
 * Clicking a card navigates to its card page. Mobile-first single column.
 *
 * View toggles are deliberately not persisted here (unlike the editor):
 * loading localStorage prefs during render would break SSR hydration, and a
 * share-page viewer doesn't need their reading preference remembered.
 *
 * R2 (REDESIGN.md §3): the ambient layer behind <main> — the art the
 * server page resolved (`art`; the client makes no art request of its own)
 * or the color-identity gradient from `deck.ciMask` — under the reader's
 * Background art preference, which IS read from localStorage, through
 * useSyncExternalStore with a null server snapshot (nothing paints until
 * hydration). The private-deck gate passes no `art`: its owner gets the
 * gradient. DAYLIGHT-LIMITS (2026-10-31): <main>'s `data-surface="share"` scopes
 * the crop's strength and its place in the viewport on light (`--ambient-*` in
 * globals.css); dark keeps R2's numbers.
 *
 * R5b (REDESIGN.md §2 "Public decks", G3 / F5 / F12): the artwork header —
 * the accent band with the SAME resolved `art` as a banner and its visible
 * credit (zero new requests; One Piece and the private gate get the
 * gradient), the name at the page-title step, the leaders line through the
 * adapter (partners in `leaderIds` order), author, format and count, the
 * legality line (the Warden line for zero issues, the expandable panel
 * otherwise), the share actions, then description, fork credit and
 * ownership as before. Two credits on purpose when a crop is on screen:
 * the banner's in the header and the ambient chip riding the viewport as
 * the reader scrolls past — the ambient crop stays on screen after the
 * header does, and the hard rule wants a credit beside it. Card names in
 * the text view and the validation chips carry the hover / focus preview
 * (`preview`); Copy decklist confirms in a status slot with a check that
 * plays once and resets.
 *
 * X1 (WAVE3.md D1, REC-1): the signed-out Like, Bookmark and Fork prompts
 * link /account?next=/d/<publicId>, so signing in ends on this deck again.
 * The href is built HERE because this view holds the public id — the
 * buttons get the uuid.
 *
 * Y5 (WAVE4 D6): the bracket line after the Warden line (the editor's
 * order), in the table's voice — "Played as Bracket 2 (Core) · the cards
 * say at least 3" and its Why? — over the same read the editor computes
 * (src/lib/brackets/table.ts), its "Why?" opening the Why sheet read-only;
 * "At the table" under it; and the owner's row (Open in editor · Copy ▾ ·
 * Share… · Buy) for the owner — the server's `isOwner`, or this browser's
 * claim token — while every visitor keeps the row below byte-identical.
 * The facts come in `bracketFacts`: loaded by the page with its batch, or
 * asked for here (the private gate; a page whose load failed). Absent, no
 * line (One Piece, older callers).
 *
 * Y9b (WAVE4 D10): the owner's row leads with "Log a game" where the game
 * declares a journal — the Games dialog on demand, the toast on this page's
 * Toaster (its viewport carries `data-game`, as the editor's does, so the
 * toast's Undo rings in the game's accent). The journal is account-only:
 * inside the owner's row, a browser holding no claim token means the
 * session owns the deck (the editor's rule) — not `isOwner` alone, which
 * the private gate's fetch reports true for a claim-token holder too. A
 * guest owner's dialog reads the sign-in sentence with `?next=` back here.
 * The visitor row is untouched.
 *
 * U6 (WAVE5 D7, direction B): one header and two heading levels. The band
 * is 280 px from md (160 below) and the leader's full card rises into its
 * lower-left edge (`DECK_HEADER`: 200 px from md, 140 below, partners side
 * by side), `priority` and on the hero shadow, with the title column beside
 * it: the H1, two meta lines of one middle dot each ("{leader} · {format}",
 * then "{N} cards · Updated {date} by {author}"; a precon's badge, count,
 * product line and byline), the Warden and bracket lines in the editor's
 * status-slot forms, "At the table", and the action rows as they were. The
 * description sits under it at reading width. The leader zone's block and
 * its h3 are gone (the card leads), so the h1 is followed by h2s only:
 * Cards (over the editor's controls row and read-only rows: 14 px medium
 * counts, 11.2 px pips, the groups' label-and-count h3s on space), Notes at
 * reading width, Sample hand and Analytics (the share variant: thin curve
 * bars and one stacked bar per breakdown). The cost groups' h3s are the
 * page's only uppercase labels.
 *
 * DECK-TOKENS: the groups read in the adapter's `typeOrder` (the editor's),
 * and a deck holding tokens shows its Tokens section after them, inside
 * Cards — read-only, closed until opened, in the page's View, its open state
 * not remembered (the rule above for every toggle here).
 *
 * MAYBE-LIST: a deck holding Maybe cards shows its Maybe section after
 * Tokens, the same way (the owner's decision 4: visitors see it, closed),
 * in the View's rows or tiles (amended: tiles in the grid, as Tokens'),
 * read-only and with no legality mark: nothing in it is validated, counted,
 * read for the bracket, exported (Copy list) or bought (the buy menu reads
 * the counted zones).
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useId, useMemo, useState, useSyncExternalStore } from "react";

import { CardImage } from "@/components/cards/card-image";
import { CopyStatus, useCopyToClipboard } from "@/components/copy-status";
import { AmbientArt } from "@/components/deck/ambient-art";
import { AnalyticsBlocks } from "@/components/deck/analytics-blocks";
import { AtTheTable } from "@/components/deck/at-the-table";
import { BracketLine } from "@/components/deck/bracket-line";
import { BracketSheet } from "@/components/deck/bracket-sheet";
import { BuyDeckMenu, countedEntries } from "@/components/deck/buy-deck-menu";
import { DeckGridView } from "@/components/deck/deck-grid-view";
import { DeckTextView } from "@/components/deck/deck-text-view";
import { EngagementButtons, type EngagementViewer } from "@/components/deck/engagement-buttons";
import { ForkButton, ForkCreditLine } from "@/components/deck/fork-button";
import { OwnerShareRow } from "@/components/deck/owner-share-row";
import { SampleHand } from "@/components/deck/sample-hand";
import { GROUP_OPTIONS, Segmented, SORT_OPTIONS, VIEW_OPTIONS } from "@/components/deck/segmented";
import { useBracketFacts } from "@/components/deck/use-bracket-facts";
import { MaybeSection } from "@/components/deck/maybe-section";
import { TokensSection } from "@/components/deck/tokens-section";
import { useTokenFill } from "@/components/deck/use-token-fill";
import { ValidationPanel } from "@/components/deck/validation-panel";
import { useTier } from "@/components/editor/use-tier";
import { EmptyState } from "@/components/empty-state";
import {
  DECK_HEADER,
  HERO_CARD_SHADOW,
  SURFACE_BAND,
  SurfaceHeader,
} from "@/components/surface-header";
import { badgeVariants } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/toast";
import { accountHref } from "@/lib/auth/next-path";
import { factsIds } from "@/lib/brackets/facts";
import { hasTableRead, tableBracket, tableSummary, tableText } from "@/lib/brackets/table";
import type { CardArt } from "@/lib/cards/art";
import { OWNERSHIP_METHOD, ownershipLine, type OwnershipSummary } from "@/lib/collection/ownership";
import { orderLeadersBy } from "@/lib/decks/ambient-art";
import {
  deckSizeCount,
  toEditorCard,
  type CardWire,
  type EditorCard,
  type EditorEntry,
} from "@/lib/decks/editor-state";
import type { ForkCredit } from "@/lib/decks/fork-credit";
import { readGoals, type DeckGoals } from "@/lib/decks/goals";
import { hasLeader } from "@/lib/decks/panel-view";
import { maybeZoneOf, playableEntries, tokenZoneOf } from "@/lib/decks/playable";
import { releasedLabel, type PreconInfo } from "@/lib/decks/precon-info";
import { getDeckToken } from "@/lib/decks/token-store";
import type { TokenFillItem } from "@/lib/decks/token-fill-load";
import { issueSeverityByCard, toDeckSnapshot } from "@/lib/decks/validation";
import {
  groupDeckEntries,
  splitLeaderEntries,
  type GroupKey,
  type SortKey,
} from "@/lib/decks/view-model";
import type { DeckViewMode } from "@/lib/decks/view-prefs";
import { getAdapter } from "@/lib/games/registry";
import type { BracketFreshness, CompleteCombo, GameId } from "@/lib/games/types";
import { useAppearance } from "@/lib/theme/appearance";
import { cn } from "@/lib/utils";

/** Structural subset of deckMetaJson / the GET /api/decks/[id] `deck` object. */
export interface ShareDeckMeta {
  id: string;
  publicId: string;
  game: GameId | null;
  format: string | null;
  name: string;
  description: string | null;
  notes: string | null;
  visibility: "public" | "unlisted" | "private";
  likesCount: number;
  updatedAt: string | Date;
  /** Leader-zone card ids in the order of the last save (R2: the art leader is the first). */
  leaderIds: string[];
  /** OR of the leaders' color identity (R2: the gradient fallback). */
  ciMask: number;
  /**
   * The signed-in viewer owns this account deck (Y1) — the server's session
   * check, so "Open in editor" shows without a claim token (account decks
   * never hold one). Absent or false for everyone else.
   */
  isOwner?: boolean;
  /**
   * The owner's goals as this page shows them (Y5): the public page's are
   * the table's (target, exceptions, the answers the read used — filtered
   * on the server); the private gate's wire is the owner's own, filtered
   * here the same way. Absent or null = none.
   */
  goals?: DeckGoals | null;
  /**
   * The owner's hidden token keys (TOKEN-FILL) — on the owner's own wire
   * only (the private gate's), where the client derives the fill itself;
   * the public page's server applies them before anything leaves.
   */
  hiddenTokens?: string[] | null;
}

/**
 * The bracket read's combo facts for the share page (Y5): loaded on the
 * server with the page's batch ("over" = more distinct cards than the
 * facts carry — the read says it couldn't check combos), or asked for by
 * the client (the private gate; a server load that failed).
 */
export type ShareBracketFacts =
  | {
      from: "server";
      state: "ready" | "over";
      combos: CompleteCombo[] | null;
      freshness: BracketFreshness | null;
    }
  | { from: "client" };

export interface ShareDeckCard {
  cardId: string;
  zone: string;
  qty: number;
  tags: string[];
  printingId: string | null;
  card: CardWire;
}

/** Byline (P2.2) — present only when the owner opted into a public username. */
export interface ShareDeckAuthor {
  name: string;
  username: string;
}

/** The Copy decklist confirmation clears after this (F12; the shared hook's since Y5). */
export { COPY_RESET_MS } from "@/components/copy-status";

const noopSubscribe = () => () => {};
const noop = () => {};

export function DeckShareView({
  deck,
  cards,
  author = null,
  viewer = null,
  forkedFrom = null,
  ownership = null,
  owned,
  art = null,
  precon = null,
  bracketFacts,
  tokenFill,
}: {
  deck: ShareDeckMeta;
  cards: ShareDeckCard[];
  author?: ShareDeckAuthor | null;
  /** Signed-in viewer's like/bookmark state (P2.3); null = signed out. */
  viewer?: EngagementViewer | null;
  /** Fork credit (P3.6), resolved for this viewer; null = not a fork. */
  forkedFrom?: ForkCredit | null;
  /** "You own N/100 · missing ≈ $Y" for the signed-in viewer (P3.7); null = signed out or no collection. */
  ownership?: OwnershipSummary | null;
  /** The viewer's owned card ids among this deck (P3.7) — drives the ✓ marks. */
  owned?: ReadonlySet<string>;
  /** The art leader's crop, resolved by the server page (R2); null = gradient only. */
  art?: CardArt | null;
  /** Product metadata (W8b) — present only on kind='precon' decks (the precon_products join). */
  precon?: PreconInfo | null;
  /** The bracket read's facts (Y5); absent = no bracket line. */
  bracketFacts?: ShareBracketFacts;
  /**
   * The tokens the deck's cards make (TOKEN-FILL), loaded by the server page
   * with the hidden ones already out; absent (the private gate) = derived
   * here and hydrated when the section opens, like the editor.
   */
  tokenFill?: TokenFillItem[];
}) {
  const router = useRouter();
  const appearance = useAppearance();

  // localStorage is client-only: null during SSR, the token after hydration.
  // useSyncExternalStore keeps the read out of render on the server pass.
  const editToken = useSyncExternalStore(
    noopSubscribe,
    () => getDeckToken(deck.id),
    () => null,
  );

  const adapter = deck.game ? getAdapter(deck.game) : null;
  const format = adapter?.formats.find((f) => f.code === deck.format);

  const [view, setView] = useState<DeckViewMode>("text");
  const [tokensOpen, setTokensOpen] = useState(false);
  const [maybeOpen, setMaybeOpen] = useState(false);
  const [groupBy, setGroupBy] = useState<GroupKey>(
    adapter?.display.defaultGroupBy ?? "primaryType",
  );
  const [sortBy, setSortBy] = useState<SortKey>("name");
  // The Copy confirmation (F12): the shared hook — a nonce replays the
  // check and restarts the reset timer.
  const copy = useCopyToClipboard();
  const [failedArt, setFailedArt] = useState<string | null>(null);
  const banner = art?.url === failedArt ? null : art;
  // The Why sheet (Y5): read-only here; a Drawer on phones, a Modal from md.
  const [whyOpen, setWhyOpen] = useState(false);
  const tier = useTier();
  // The blocks' headings name their regions; the header card's severity text (R6).
  const idPrefix = useId();

  // Leaders in the decks-row order (R2), the same reorder the editor's
  // hydration applies, so the header (the leader zone until U6) shows the
  // art leader first.
  const entries = useMemo<EditorEntry[]>(() => {
    const mapped = cards.map((c) => ({
      cardId: c.cardId,
      zone: c.zone,
      qty: c.qty,
      tags: c.tags,
      ...(c.printingId ? { printingId: c.printingId } : {}),
    }));
    return format ? orderLeadersBy(mapped, format, deck.leaderIds) : mapped;
  }, [cards, format, deck.leaderIds]);
  const cardMap = useMemo<ReadonlyMap<string, EditorCard>>(
    () => new Map(cards.map((c) => [c.cardId, toEditorCard(c.card)])),
    [cards],
  );

  // TOKEN-FILL: the client path's fill (no request until the section opens, none at all when the server's is here).
  const clientFill = useTokenFill({
    adapter,
    format,
    entries,
    cards: cardMap,
    hidden: deck.hiddenTokens ?? null,
    enabled: tokensOpen && tokenFill === undefined,
  });

  // The D7 product summary's live half (W8b): est. price today and the five
  // priciest cards, computed at render from the wire's current cheapest
  // prices — the colors/commander/release facts stay in decks.description
  // (the W8a sentence) and the curve in the Analytics section below.
  // Null-priced cards are skipped, so the total is honest-approximate (≈).
  // Summed in whole cents (LATER row 348): a float sum of dollars lands a
  // hair under an exact half dollar ($83.50 as 83.49999…) and rounded a
  // dollar below /precons and the editor's estimate on three precons.
  const preconPrices = useMemo(() => {
    if (!precon) return null;
    let cents = 0;
    let priced = false;
    const perCard = new Map<string, { name: string; usd: number }>();
    for (const c of cards) {
      const usd = c.card.cheapestUsd;
      if (usd === null) continue;
      priced = true;
      cents += c.qty * Math.round(usd * 100);
      if (!perCard.has(c.cardId)) perCard.set(c.cardId, { name: c.card.name, usd });
    }
    if (!priced) return null;
    const priciest = [...perCard.values()].sort((a, b) => b.usd - a.usd).slice(0, 5);
    return { total: Math.round(cents / 100), priciest };
  }, [precon, cards]);

  const snapshot = useMemo(
    () => (adapter && format ? toDeckSnapshot(adapter.id, format, entries) : null),
    [adapter, format, entries],
  );
  const issues = useMemo(
    () => (adapter && snapshot ? adapter.validate(snapshot, cardMap) : []),
    [adapter, snapshot, cardMap],
  );
  const analytics = useMemo(
    () => (adapter && snapshot ? adapter.analyze(snapshot, cardMap) : []),
    [adapter, snapshot, cardMap],
  );

  // The bracket read (Y5): the page's facts, or the client's ask (the
  // private gate) — the editor's hook, the editor's GET.
  // The playable list's ids (DECK-TOKENS), like the editor's.
  const factsIdList = useMemo(
    () => factsIds(format ? playableEntries(entries, format) : entries),
    [entries, format],
  );
  const clientFacts = useBracketFacts({
    game: adapter?.id ?? "mtg",
    enabled:
      bracketFacts?.from === "client" &&
      adapter?.brackets !== undefined &&
      format !== undefined &&
      hasLeader(entries, format),
    ids: factsIdList,
  });
  const facts =
    bracketFacts?.from === "server"
      ? {
          state: bracketFacts.state,
          combos: bracketFacts.combos,
          freshness: bracketFacts.freshness,
          retry: noop,
        }
      : clientFacts;
  const table = useMemo(
    () =>
      adapter && format && bracketFacts
        ? tableBracket({
            adapter,
            format,
            entries,
            cards: cardMap,
            combos: facts.combos,
            freshness: facts.freshness,
            goals: readGoals(deck.goals),
            // A precon has no owner: its line is the editor's (D5's words).
            voice: precon ? "owner" : "table",
          })
        : null,
    [
      adapter,
      format,
      bracketFacts,
      entries,
      cardMap,
      facts.combos,
      facts.freshness,
      deck.goals,
      precon,
    ],
  );

  if (!adapter || !format || !snapshot) {
    return (
      <main id="main" className="flex flex-1 flex-col items-center justify-center gap-4 p-8">
        <p className="max-w-md text-center">This deck has an unknown game or format.</p>
        <Button nativeButton={false} variant="outline" render={<Link href="/" />}>
          Back to Deckwarden
        </Button>
      </main>
    );
  }

  const { leader, rest, aside } = splitLeaderEntries(entries, format);
  const groups = groupDeckEntries(rest, cardMap, groupBy, sortBy, adapter.display.typeOrder);
  const tokenZone = tokenZoneOf(format);
  const tokenItems = aside.flatMap((entry) => {
    const card = entry.zone === tokenZone?.id ? cardMap.get(entry.cardId) : undefined;
    return card ? [{ entry, card }] : [];
  });
  // MAYBE-LIST: the owner's Maybe list, set aside like the tokens (the owner's decision 4: visitors see it, closed).
  const maybeZone = maybeZoneOf(format);
  const maybeItems = aside.flatMap((entry) => {
    const card = entry.zone === maybeZone?.id ? cardMap.get(entry.cardId) : undefined;
    return card ? [{ entry, card }] : [];
  });
  const fill =
    tokenFill !== undefined
      ? {
          count: tokenFill.length,
          items: tokenFill.map((t) => ({ card: toEditorCard(t.card), from: t.from })),
          hidden: [],
          state: "idle" as const,
        }
      : clientFill;
  const severity = issueSeverityByCard(issues);
  const leaderItems = leader.flatMap((entry) => {
    const card = cardMap.get(entry.cardId);
    return card ? [{ entry, card }] : [];
  });

  const total = deckSizeCount(entries, format);
  const sizeLabel = format.deckSize.max !== null ? `${total} / ${format.deckSize.max}` : `${total}`;
  const updated = new Date(deck.updatedAt);
  const swatches =
    leader.length > 0 ? (adapter.display.colorSwatches?.(deck.ciMask) ?? null) : null;

  const onPreview = (card: EditorCard) => router.push(`/cards/${card.id}`);

  // The sign-in prompts' target, with the way back to this deck (X1, REC-1).
  const signInHref = accountHref(`/d/${deck.publicId}`);

  const decklist = () => adapter.serializeDecklist(snapshot, cardMap);

  // The owner's row (Y5): the server's session check for an account deck,
  // this browser's claim token for a guest one (Y1's rule) — everyone else
  // keeps the visitor row byte-identical.
  const ownerView = editToken !== null || deck.isOwner === true;

  // "At the table" (Y5, D6): a read the pod can use, once its facts are in.
  const brackets = adapter.brackets;
  const factsIn = facts.state === "ready" || facts.state === "over";
  const tableLines =
    brackets && table && factsIn && hasTableRead(table.read)
      ? tableSummary(brackets, table.read, table.goals, cardMap, table.speed)
      : null;
  const copyForTable =
    brackets && table && tableLines
      ? () =>
          tableText({
            deckName: deck.name,
            formatLabel: format.label,
            line: brackets.line(table.read, table.ctx),
            checkedAt: facts.freshness?.readAt ?? null,
            // Built on a click, read where it's pasted: the viewer's own date.
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            lines: tableLines,
            names: cardMap,
            plan: precon ? null : deck.description,
            note: brackets.tableNote,
            url: `${window.location.origin}/d/${deck.publicId}`,
          })
      : null;

  return (
    <main
      id="main"
      className="max-w-browse relative isolate mx-auto w-full flex-1 px-4 py-6"
      data-game={adapter.id}
      data-surface="share"
    >
      <header>
        {/* The artwork header (R5b, G3): the resolved crop as the banner with
            its visible credit, or the accent gradient; 280 px from md since
            U6 (D7, direction B), the leader's card rising into its lower-left
            edge and the title column beside it. */}
        <SurfaceHeader
          art={banner}
          onArtError={banner ? () => setFailedArt(banner.url) : undefined}
          className={banner ? SURFACE_BAND.deck : "h-3 md:h-4"}
        />
        <div className={leaderItems.length > 0 ? DECK_HEADER.grid : undefined}>
          {leaderItems.length > 0 && (
            // The leader leads (U6): the full card is the header's first
            // image, so `priority` (eager, high fetch priority, no fade), on
            // U8's hero shadow with CardImage's frame (the hover ring and the
            // 2 px lift). A click opens the card's page; a validation ring and
            // its words (R6) ride the button, as they did in the leader zone.
            <div className={banner ? DECK_HEADER.cards : "relative mt-4 flex gap-3"}>
              {leaderItems.map(({ entry, card }) => {
                const level = severity.get(card.id);
                const levelId = level ? `${idPrefix}-${entry.cardId}` : undefined;
                return (
                  <div
                    key={entry.cardId}
                    data-slot="header-leader"
                    className={cn(
                      "shrink-0",
                      leaderItems.length > 1 ? DECK_HEADER.partner : DECK_HEADER.card,
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => onPreview(card)}
                      aria-label={`Show ${card.name}`}
                      aria-describedby={levelId}
                      className={cn(
                        "focus-visible:ring-ring/50 block w-full rounded-[4.75%/3.5%] outline-none focus-visible:ring-3",
                        level === "error" && "ring-destructive ring-2",
                        level === "warning" && "ring-2 ring-amber-500",
                      )}
                    >
                      <CardImage
                        src={card.image}
                        alt={card.name}
                        width={488}
                        height={680}
                        frame
                        priority
                        className={cn("w-full text-xs", HERO_CARD_SHADOW)}
                      />
                    </button>
                    {level && (
                      <span id={levelId} data-slot="severity" className="sr-only">
                        {level === "error" ? "Has a problem" : "Warning"}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <div className={DECK_HEADER.text}>
            <h1 className="type-title break-words">{deck.name}</h1>
            {/* Two meta lines with one middle dot each (U6, D7): the leaders
                (partners joined with " & ", a printed id after its name as
                the rows show it) and the format; then the count, the date
                and the byline. The stat line is on the card itself. */}
            <p data-slot="leader-line" className="type-meta text-muted-foreground mt-1 break-words">
              {leaderItems.map(({ card }, i) => {
                const badge = adapter.display.idBadge?.(card);
                return (
                  <Fragment key={card.id}>
                    {i > 0 && " & "}
                    <span className="text-foreground">{card.name}</span>
                    {badge && ` ${badge}`}
                  </Fragment>
                );
              })}
              {leaderItems.length > 0 && " · "}
              {format.label}
            </p>
            {precon ? (
              // Product chrome (W8b, D7): the badge with the count, the product
              // meta line, and the source byline. No "Updated" — a precon's
              // only date is its release (cold-start rule: product lists never
              // look "recent").
              <>
                <p data-slot="meta-line" className="type-meta text-muted-foreground mt-1">
                  <span
                    className={badgeVariants({ variant: "secondary" })}
                    data-slot="precon-badge"
                  >
                    Precon
                  </span>{" "}
                  <span className="tabular-nums">{sizeLabel}</span> cards
                </p>
                <p className="type-meta text-muted-foreground mt-1" data-slot="precon-meta">
                  Preconstructed deck · {precon.setName} ({precon.setCode})
                  {releasedLabel(precon.releaseDate) && (
                    <> · Released {releasedLabel(precon.releaseDate)}</>
                  )}
                </p>
                <p className="type-meta text-muted-foreground mt-1" data-slot="precon-byline">
                  Official product list · data via MTGJSON
                </p>
              </>
            ) : (
              <p data-slot="meta-line" className="type-meta text-muted-foreground mt-0.5">
                <span className="tabular-nums">{sizeLabel}</span> cards · Updated{" "}
                {/* timeZone pinned: this SSRs on the server (UTC) and hydrates in the
                  viewer's zone — an unpinned date string mismatches and throws
                  React #418. UTC-dated "Updated" is fine for a share page. */}
                {updated.toLocaleDateString("en-US", {
                  year: "numeric",
                  month: "short",
                  day: "numeric",
                  timeZone: "UTC",
                })}
                {author && (
                  <>
                    {" "}
                    by{" "}
                    <Link
                      href={`/u/${author.username}`}
                      className="text-foreground hover:underline"
                    >
                      {author.name}
                    </Link>
                  </>
                )}
              </p>
            )}

            {/* The legality line (F1's Warden line at zero issues; the expandable
                panel otherwise) and the bracket line (Y5: the editor's order, the
                table's voice): the editor's status-slot forms since U6, one 16 px
                gutter for the shield, the dots and the gauge. */}
            <ValidationPanel
              formatLabel={format.label}
              issues={issues}
              cards={cardMap}
              onPreview={onPreview}
              preview
            />
            {table && (
              <BracketLine
                adapter={adapter}
                read={table.read}
                ctx={table.ctx}
                facts={facts.state}
                onRetry={facts.retry}
                onWhy={() => setWhyOpen(true)}
              />
            )}
            {tableLines && <AtTheTable lines={tableLines} cards={cardMap} onPreview={onPreview} />}

            {ownerView ? (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <OwnerShareRow
                  deckId={deck.id}
                  publicId={deck.publicId}
                  deckName={deck.name}
                  decklist={decklist}
                  tableText={copyForTable}
                  // No claim token here = the session owns it (ownerView): account-only.
                  journal={
                    adapter.journal ? { game: adapter.id, accountDeck: editToken === null } : null
                  }
                  buy={
                    adapter.capabilities.buy && (
                      <BuyDeckMenu
                        buy={adapter.capabilities.buy}
                        entries={countedEntries(entries, format)}
                        cards={cardMap}
                        owned={owned}
                      />
                    )
                  }
                />
              </div>
            ) : (
              <div
                className="mt-3 rounded-xl border bg-card/70 px-3.5 py-2 md:py-3"
                data-slot="public-actions"
              >
                <div className="flex flex-wrap items-center gap-2 [&_a]:min-h-11 [&_button]:min-h-11 md:pointer-fine:[&_a]:min-h-8 md:pointer-fine:[&_button]:min-h-8">
                  {precon && (
                    <Button
                      nativeButton={false}
                      size="sm"
                      render={<Link href={`/decks/new?game=${adapter.id}&from=${precon.slug}`} />}
                    >
                      Start from this precon
                    </Button>
                  )}

                  {viewer && <ForkButton deckId={deck.id} signedIn primary={!precon} />}
                  <Button
                    variant={viewer || precon ? "outline" : "default"}
                    size="sm"
                    onClick={() => copy.copy(decklist())}
                  >
                    Copy decklist
                  </Button>
                  {adapter.capabilities.buy && (
                    <BuyDeckMenu
                      buy={adapter.capabilities.buy}
                      entries={countedEntries(entries, format)}
                      cards={cardMap}
                      owned={owned}
                    />
                  )}

                  <div className="flex w-full flex-wrap items-center gap-1 border-t pt-1.5 md:ml-auto md:w-auto md:border-0 md:pt-0">
                    {!viewer && (
                      <>
                        <span className="text-muted-foreground text-xs">Sign in to</span>
                        <ForkButton deckId={deck.id} signedIn={false} signInHref={signInHref} />
                      </>
                    )}
                    <EngagementButtons
                      deckId={deck.id}
                      likesCount={deck.likesCount}
                      viewer={viewer}
                      signInHref={signInHref}
                    />
                  </div>
                </div>
                <div className="flex min-h-5 items-center">
                  <CopyStatus copy={copy} />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* The owner's words at reading width (D7: 42 rem, not the 64 rem container). */}
        {deck.description && (
          <p className="max-w-reading mt-4 text-sm whitespace-pre-wrap">{deck.description}</p>
        )}
        {preconPrices && (
          <p data-slot="precon-prices" className="text-muted-foreground mt-1 text-sm">
            Est. price today ≈ <span className="tabular-nums">${preconPrices.total}</span> (cheapest
            printings) · Priciest:{" "}
            {preconPrices.priciest.map((c) => `${c.name} ($${c.usd.toFixed(2)})`).join(", ")}
          </p>
        )}
        {forkedFrom && (
          <p className="mt-1">
            <ForkCreditLine credit={forkedFrom} className="text-sm" />
          </p>
        )}
        {/* Collection line (P3.7): server-computed for THIS signed-in viewer
            against their own collection — never rendered signed out. */}
        {ownership && (
          <p
            className="text-muted-foreground mt-1 text-sm tabular-nums"
            title={OWNERSHIP_METHOD}
            data-testid="ownership-line"
          >
            {ownershipLine(ownership)}
          </p>
        )}
      </header>

      {/* The blocks (U6, D7): serif h2s over the editor's read-only rows, the
          cost groups the only uppercase labels (their h3s). The leader zone's
          own block is gone: the card leads in the header. */}
      <section aria-labelledby={`${idPrefix}-cards`} className="mt-8">
        <h2 id={`${idPrefix}-cards`} className="type-section">
          Cards
        </h2>
        {/* The editor's controls row (U3a): "View" names the group, Text and
            Grid say it; one 28 px height, 44 px on touch. */}
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5">
          <Segmented ariaLabel="View" options={VIEW_OPTIONS} value={view} onChange={setView} />
          <Segmented label="Group" options={GROUP_OPTIONS} value={groupBy} onChange={setGroupBy} />
          <Segmented label="Sort" options={SORT_OPTIONS} value={sortBy} onChange={setSortBy} />
        </div>

        {rest.length === 0 ? (
          <EmptyState mark className="mt-4" title="This deck has no cards yet." />
        ) : view === "text" ? (
          <DeckTextView
            adapter={adapter}
            groups={groups}
            severity={severity}
            onPreview={onPreview}
            owned={owned}
            preview
          />
        ) : (
          <DeckGridView
            groups={groups}
            severity={severity}
            onPreview={onPreview}
            owned={owned}
            adapter={adapter}
          />
        )}
        {tokenZone && (tokenItems.length > 0 || fill.count > 0) && (
          <TokensSection
            className="mt-2"
            adapter={adapter}
            zone={tokenZone}
            items={tokenItems}
            view={view}
            open={tokensOpen}
            onOpenChange={setTokensOpen}
            onPreview={onPreview}
            owned={owned}
            fill={fill}
            preview
          />
        )}
        {/* MAYBE-LIST: after Tokens, closed, only when it holds a card; never checked or counted. */}
        {maybeZone && maybeItems.length > 0 && (
          <MaybeSection
            className="mt-2"
            adapter={adapter}
            zone={maybeZone}
            items={maybeItems}
            view={view}
            open={maybeOpen}
            onOpenChange={setMaybeOpen}
            onPreview={onPreview}
            owned={owned}
            preview
          />
        )}
      </section>

      {deck.notes && (
        <section aria-labelledby={`${idPrefix}-notes`} className="mt-8">
          <h2 id={`${idPrefix}-notes`} className="type-section">
            Notes
          </h2>
          {/* Reading width (D7): 42 rem, about 75 characters a line, not 140. */}
          <p className="max-w-reading mt-3 text-sm leading-relaxed break-words whitespace-pre-wrap">
            {deck.notes}
          </p>
        </section>
      )}

      <SampleHand entries={entries} cards={cardMap} format={format} onPreview={onPreview} titled />

      {analytics.length > 0 && (
        <section aria-labelledby={`${idPrefix}-analytics`} className="mt-8">
          <h2 id={`${idPrefix}-analytics`} className="type-section">
            Analytics
          </h2>
          <div className="mt-3">
            <AnalyticsBlocks blocks={analytics} variant="share" />
          </div>
        </section>
      )}
      {/* The buy menu's copy-list path toasts (W7) and the journal's "Logged a
          win · Undo" (Y9b); the host mounts the Toaster (a portal —
          contributes nothing in-flow). */}
      <Toaster viewportProps={{ "data-game": adapter.id }} />
      {/* The Why sheet (Y5): the line's "Why?" — read-only, the owner's answers shown. */}
      {whyOpen && table && brackets && (
        <BracketSheet
          adapter={adapter}
          read={table.read}
          line={brackets.line(table.read, table.ctx)}
          combos={facts.combos}
          cards={cardMap}
          phone={tier === "phone"}
          goals={table.goals}
          speed={table.speed}
          onClose={() => setWhyOpen(false)}
        />
      )}
      {/* Last child on purpose: the credit chip's sticky row sits at main's end (R2). */}
      <AmbientArt showCredit={false} art={banner} swatches={swatches} appearance={appearance} />
    </main>
  );
}
