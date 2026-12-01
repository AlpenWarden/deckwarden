/**
 * Loading a deck for the editor (2026-11-30, the reviewed plan's finding 4,
 * its second step): the owner's GET, the checks that decide whether this
 * browser may edit the deck, and the wire turned into the editor's own
 * shapes. Moved out of deck-editor.tsx's hydrate with its logic and its
 * messages unchanged.
 *
 * Nothing here touches React state or the save's baselines. The editor, the
 * one owner of the working deck, applies the result: on mount for a saved
 * deck, and again after a version restore replaced the list on the server.
 *
 * Ownership proof is the claim token when this browser holds one, else the
 * Better Auth session cookie that rides along (claimed and account decks).
 */
import type { DeckVisibility } from "@/components/editor/share-dialog";
import { orderLeadersBy } from "@/lib/decks/ambient-art";
import {
  toEditorCard,
  type CardWire,
  type EditorCard,
  type EditorEntry,
} from "@/lib/decks/editor-state";
import type { DeckBaseline } from "@/lib/decks/first-list";
import type { ForkCredit } from "@/lib/decks/fork-credit";
import { readGoals, type DeckGoals } from "@/lib/decks/goals";
import type { DeckPrecon } from "@/lib/decks/precon-owned";
import type { DeckMeta } from "@/lib/decks/save-fields";
import { normalizeHiddenTokens } from "@/lib/decks/token-fill";
import { DECK_TOKEN_HEADER, getDeckToken } from "@/lib/decks/token-store";
import { getAdapter } from "@/lib/games/registry";
import type { FormatDef, GameAdapter, GameId } from "@/lib/games/types";

/** GET /api/decks/[id], as the owner's wire carries it. */
export interface DeckResponse {
  deck: {
    id: string;
    publicId: string;
    game: GameId | null;
    format: string | null;
    name: string;
    description: string | null;
    notes: string | null;
    visibility: DeckVisibility;
    isOwner: boolean;
    /** Fork credit (P3.6), resolved for this viewer; null = not a fork. */
    forkedFrom: ForkCredit | null;
    /** The decks-row leader order (R2): keeps a partner deck's art leader stable across reloads. */
    leaderIds: string[];
    /** The deck's goals (Y4b) — the owner's wire carries every one. */
    goals?: DeckGoals | null;
    /** The derived tokens the owner hid (TOKEN-FILL) — the owner's wire alone. */
    hiddenTokens?: string[] | null;
    /** The precon the deck started from and the answer (PRECON-OWNED) — the owner's wire alone. */
    precon?: DeckPrecon | null;
    /** The list a hand-built deck's changes count from (FIRST-LIST) — the owner's wire alone. */
    baseline?: DeckBaseline | null;
  };
  cards: {
    cardId: string;
    zone: string;
    qty: number;
    tags: string[];
    printingId: string | null;
    card: CardWire;
  }[];
  /** Ids among `cards` the signed-in requester owns any printing of (P3.7). */
  owned: string[];
  /** Whether the requester has imported a collection at all (P3.7). */
  hasCollection: boolean;
  /** FIRST-LIST: the baseline's cards the list no longer holds — the owner's wire alone. */
  baselineCards?: CardWire[];
}

/** A deck this browser may edit, in the editor's shapes. */
export interface LoadedDeck {
  adapter: GameAdapter;
  format: FormatDef;
  /** The list. Leaders stand in the decks-row order (R2), the rest as the wire sorted them. */
  entries: EditorEntry[];
  meta: DeckMeta;
  goals: DeckGoals | null;
  hiddenTokens: string[] | null;
  precon: DeckPrecon | null;
  /** The baseline the server holds (FIRST-LIST); null = none stored yet. */
  baseline: DeckBaseline | null;
  /** A wire for every card the editor may name: the list's, and the baseline's cut cards. */
  cards: Map<string, EditorCard>;
  share: {
    publicId: string;
    visibility: DeckVisibility;
    /** Owned through the session — this browser holds no claim token (Y1). */
    accountDeck: boolean;
  };
  forkedFrom: ForkCredit | null;
  owned: Set<string>;
  hasCollection: boolean;
}

/**
 * Fetch a deck for editing. Throws an Error whose message is the load
 * screen's sentence: not found (or private with no key here), a failed
 * request, no edit access on this browser, an unknown game or format. An
 * aborted request rejects with the fetch's own AbortError.
 */
export async function loadEditableDeck(deckId: string, signal?: AbortSignal): Promise<LoadedDeck> {
  const token = getDeckToken(deckId);
  const res = await fetch(`/api/decks/${deckId}`, {
    headers: token ? { [DECK_TOKEN_HEADER]: token } : {},
    signal,
    cache: "no-store",
  });
  // A private deck this browser holds no key for answers the unknown id's 404
  // (route-helpers.ts), so the one message covers both.
  if (res.status === 404) {
    throw new Error("Deck not found. If it's private, this browser doesn't have its key.");
  }
  if (!res.ok) throw new Error(`Failed to load deck (${res.status}).`);
  const json: DeckResponse = await res.json();
  if (!json.deck.isOwner) {
    throw new Error(
      "You don't have edit access to this deck on this browser. " +
        "The edit key lives where the deck was created, and if you've " +
        "claimed it into an account, sign in from the Account page first.",
    );
  }
  const adapter = json.deck.game ? getAdapter(json.deck.game) : null;
  const format = adapter?.formats.find((f) => f.code === json.deck.format);
  if (!adapter || !format) throw new Error("This deck has an unknown game or format.");

  // The wire sorts by name within a zone; leaders take the decks-row
  // order instead (R2) so the art leader of a partner deck is the same
  // one before and after a reload, and the next save writes it back.
  const entries: EditorEntry[] = orderLeadersBy(
    json.cards.map((c) => ({
      cardId: c.cardId,
      zone: c.zone,
      qty: c.qty,
      tags: c.tags,
      ...(c.printingId ? { printingId: c.printingId } : {}),
    })),
    format,
    json.deck.leaderIds ?? [],
  );
  return {
    adapter,
    format,
    entries,
    meta: {
      name: json.deck.name,
      description: json.deck.description ?? "",
      notes: json.deck.notes ?? "",
    },
    goals: readGoals(json.deck.goals),
    hiddenTokens: normalizeHiddenTokens(json.deck.hiddenTokens),
    precon: json.deck.precon ?? null,
    baseline: json.deck.baseline ?? null,
    // FIRST-LIST: the baseline's cut cards join the map, so "Take out" names them.
    cards: new Map([
      ...(json.baselineCards ?? []).map((c) => [c.id, toEditorCard(c)] as const),
      ...json.cards.map((c) => [c.cardId, toEditorCard(c.card)] as const),
    ]),
    share: {
      publicId: json.deck.publicId,
      visibility: json.deck.visibility,
      accountDeck: token === null,
    },
    forkedFrom: json.deck.forkedFrom ?? null,
    owned: new Set(json.owned ?? []),
    hasCollection: json.hasCollection ?? false,
  };
}
