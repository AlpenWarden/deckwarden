/**
 * Pure editor-state operations for the deck editor (P1.2).
 *
 * The client's in-memory list is authoritative: these functions produce the
 * next list for every edit, the component autosaves the result, and the server
 * (PUT /api/decks/[id]/cards) re-checks the same structural rules. Everything
 * is game-ignorant: zone knowledge comes off the adapter's FormatDef, card
 * flavor lives in CardData. Full rules validation (singleton, color identity,
 * bans) is the adapter's `validate` and lands in P1.4 — here only the
 * structure the server would reject is enforced (known zones, zone maximums).
 */
import { isPlayableZone, maybeZoneOf } from "@/lib/decks/playable";
import type { CardData, FormatDef, GameAdapter } from "@/lib/games/types";

/** Wire shape both /api/cards/search and GET /api/decks/[id] return per card:
 *  full CardData (incl. legality exceptions, P1.4) plus the display image URL.
 *  Search results only carry real legality when the query included `format`.
 *  `hasBack` (CARD-FLIP-EDITOR) is present, and true, only when the printing
 *  `image` shows has a back face: the Card tab turns such a card over, the
 *  back's address derived from `image` (src/lib/cards/images.ts `toBackImage`).
 *  A card without one carries no such key, so its wire's bytes never changed. */
export type CardWire = Omit<CardData, "legality"> & {
  image: string | null;
  legality?: CardData["legality"];
  hasBack?: true;
};

/** What the editor holds per card — CardWire hydrated to a full CardData so
 *  adapter display/validate/analyze calls need no further shaping. `hasBack`
 *  follows `image`: a chosen printing sets both (deck-editor's setCardImage). */
export type EditorCard = CardData & { image: string | null; hasBack?: true };

export function cardLabel(adapter: GameAdapter | undefined | null, card: EditorCard) {
  const id = adapter?.display.idBadge?.(card);
  return id ? card.name + " · " + id : card.name;
}

export function toEditorCard(wire: CardWire): EditorCard {
  return { ...wire, legality: wire.legality ?? [] };
}

export interface EditorEntry {
  cardId: string;
  zone: string;
  qty: number;
  tags: string[];
  printingId?: string;
}

/** Matches the PUT route's zod bound. */
export const MAX_QTY = 99;

/**
 * The most rows a deck saves (MAYBE-LIST): the PUT route's `.max(500)` over
 * the whole list — every zone, Maybe and Tokens included. Maybe has no size
 * of its own, so this is the one bound a long Maybe list meets; past it every
 * autosave would fail with nothing said, so a new row is refused here instead.
 */
export const MAX_ENTRIES = 500;

/** The sentence a refused new row gets (addCard, and Import's skipped lines). */
export const MAX_ENTRIES_ERROR = `A deck can hold ${MAX_ENTRIES} lines at most, Maybe and Tokens included`;

/**
 * The `4 Sol Ring` quantity-prefix syntax (build plan §7): a 1–2 digit count,
 * then a spaced "x", an attached "x" ("4x…", including the sim-style
 * spaceless "4xOP01-025" — P4.8), or plain whitespace, then the search
 * query. "4 xenagos" keeps its x (the space wins); the unpromised "4xenagos"
 * parses as "enagos". Anything else is a plain query at qty 1 — 3+ digit
 * prefixes stay literal so names like "1996 World Champion" search.
 */
export function parseQuickAdd(input: string): { qty: number; query: string } {
  const m = /^\s*(\d{1,2})(?:\s+[xX]\s+|[xX]\s*|\s+)(.*\S)\s*$/.exec(input);
  if (m) return { qty: Math.min(Math.max(Number(m[1]), 1), MAX_QTY), query: m[2] };
  return { qty: 1, query: input.trim() };
}

/** Total quantity in one zone. */
export function zoneQty(entries: readonly EditorEntry[], zoneId: string): number {
  return entries.reduce((sum, e) => (e.zone === zoneId ? sum + e.qty : sum), 0);
}

/** Deck size = total across countsTowardSize zones (Commander: 100 incl. commander). */
export function deckSizeCount(
  entries: readonly Pick<EditorEntry, "zone" | "qty">[],
  format: FormatDef,
): number {
  const counted = new Set(format.zones.filter((z) => z.countsTowardSize).map((z) => z.id));
  return entries.reduce((sum, e) => (counted.has(e.zone) ? sum + e.qty : sum), 0);
}

export type EditResult = { entries: EditorEntry[]; error?: string };

/**
 * Add `qty` copies to a zone; an existing (zone, card) entry increments
 * instead of duplicating (the PUT route rejects duplicate keys). Zone
 * card-count maximums are enforced here so the commander zone can't
 * overfill client-side and bounce on save.
 */
export function addCard(
  entries: readonly EditorEntry[],
  format: FormatDef,
  zoneId: string,
  cardId: string,
  qty: number,
): EditResult {
  const zone = format.zones.find((z) => z.id === zoneId);
  if (!zone) return { entries: [...entries], error: `Unknown zone "${zoneId}"` };

  const add = Math.min(Math.max(qty, 1), MAX_QTY);
  if (zone.max !== null && zoneQty(entries, zoneId) + add > zone.max) {
    return {
      entries: [...entries],
      error: `${zone.label} is full (max ${zone.max} card${zone.max === 1 ? "" : "s"})`,
    };
  }

  const existing = entries.find((e) => e.zone === zoneId && e.cardId === cardId);
  if (existing) {
    return {
      entries: entries.map((e) =>
        e === existing ? { ...e, qty: Math.min(e.qty + add, MAX_QTY) } : e,
      ),
    };
  }
  if (entries.length >= MAX_ENTRIES) return { entries: [...entries], error: MAX_ENTRIES_ERROR };
  return { entries: [...entries, { cardId, zone: zoneId, qty: add, tags: [] }] };
}

/** A row an edit took out, and where it stood — for the edit's Undo (restoreRows). */
export interface TakenRow {
  entry: EditorEntry;
  /** Its index in the list the edit started from. */
  index: number;
}

/**
 * The editor's Maybe rule (MAYBE-LIST): a card that enters the deck leaves
 * Maybe. Takes the Maybe rows of `cardIds` out of the list and returns them
 * with their indexes, so the edit's Undo can put each back where it stood
 * (restoreRows). A format without a Maybe zone, or no id, changes nothing.
 * The indexes are the list's own: callers run this on a list whose earlier
 * rows sit where they stood before the edit (addCard appends, swapCard
 * replaces in place), so they are the edit's starting positions too.
 */
export function leaveMaybe(
  entries: readonly EditorEntry[],
  format: FormatDef,
  cardIds: Iterable<string>,
): { entries: EditorEntry[]; left: TakenRow[] } {
  const zone = maybeZoneOf(format);
  const ids = new Set(cardIds);
  if (!zone || ids.size === 0) return { entries: [...entries], left: [] };
  const kept: EditorEntry[] = [];
  const left: TakenRow[] = [];
  entries.forEach((entry, index) => {
    if (entry.zone === zone.id && ids.has(entry.cardId)) left.push({ entry, index });
    else kept.push(entry);
  });
  return { entries: kept, left };
}

/**
 * An Undo's second half (MAYBE-LIST): put rows back where they stood, in
 * the order of their starting indexes, so each lands among the rows that
 * stood before it — a swap's outgoing card and the Maybe row its incoming
 * card left, in either order. Each goes through restoreEntry (a row of the
 * same zone and card that came back meanwhile is replaced in place); the
 * first refusal stops and is returned.
 */
export function restoreRows(
  entries: readonly EditorEntry[],
  format: FormatDef,
  rows: readonly TakenRow[],
): EditResult {
  let next: EditorEntry[] = [...entries];
  for (const row of [...rows].sort((a, b) => a.index - b.index)) {
    const result = restoreEntry(next, format, row.entry, row.index);
    if (result.error) return { entries: [...entries], error: result.error };
    next = result.entries;
  }
  return { entries: next };
}

/**
 * The cards a whole-list change brought into the deck (MAYBE-LIST): every
 * card whose copies in the playable list rose from `before` to `after` —
 * Import, Autofill's Add, the Fit and bracket sheets. Each then leaves Maybe.
 */
export function enteredDeck(
  before: readonly EditorEntry[],
  after: readonly EditorEntry[],
  format: FormatDef,
): Set<string> {
  const copies = (list: readonly EditorEntry[]) => {
    const byCard = new Map<string, number>();
    for (const e of list) {
      if (isPlayableZone(format, e.zone)) byCard.set(e.cardId, (byCard.get(e.cardId) ?? 0) + e.qty);
    }
    return byCard;
  };
  const was = copies(before);
  const entered = new Set<string>();
  for (const [cardId, qty] of copies(after)) if (qty > (was.get(cardId) ?? 0)) entered.add(cardId);
  return entered;
}

/** The copies of each card in the playable list — the editor's in-deck count (a Maybe card is not in the deck). */
export function playableQty(
  entries: readonly EditorEntry[],
  format: FormatDef,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const e of entries) {
    if (isPlayableZone(format, e.zone)) counts.set(e.cardId, (counts.get(e.cardId) ?? 0) + e.qty);
  }
  return counts;
}

/** The ids of the cards in the format's Maybe zone; empty for a format without one. */
export function maybeCardIds(entries: readonly EditorEntry[], format: FormatDef): Set<string> {
  const zone = maybeZoneOf(format);
  return new Set(zone ? entries.filter((e) => e.zone === zone.id).map((e) => e.cardId) : []);
}

export function removeCard(
  entries: readonly EditorEntry[],
  zoneId: string,
  cardId: string,
): EditorEntry[] {
  return entries.filter((e) => !(e.zone === zoneId && e.cardId === cardId));
}

/**
 * Undo a removal (Y2a): put the removed entry back — quantity, tags and
 * chosen printing intact — at its old position (clamped to the list), so a
 * partner deck's first commander is first again. If the card came back to
 * that zone meanwhile, the removed entry replaces it in place. The zone
 * maximum is re-checked the way addCard does: a zone filled since (a new
 * Leader) refuses the Undo rather than bouncing on save.
 */
export function restoreEntry(
  entries: readonly EditorEntry[],
  format: FormatDef,
  removed: EditorEntry,
  index: number,
): EditResult {
  const zone = format.zones.find((z) => z.id === removed.zone);
  if (!zone) return { entries: [...entries], error: `Unknown zone "${removed.zone}"` };
  const existing = entries.find((e) => e.zone === removed.zone && e.cardId === removed.cardId);
  const others = zoneQty(entries, removed.zone) - (existing?.qty ?? 0);
  if (zone.max !== null && others + removed.qty > zone.max) {
    return {
      entries: [...entries],
      error: `${zone.label} is full (max ${zone.max} card${zone.max === 1 ? "" : "s"})`,
    };
  }
  if (existing) return { entries: entries.map((e) => (e === existing ? removed : e)) };
  const at = Math.min(Math.max(index, 0), entries.length);
  return { entries: [...entries.slice(0, at), removed, ...entries.slice(at)] };
}

/**
 * Swap one copy for another card (Y7a, Swap Lab): one copy of `outId` leaves
 * the zone and one copy of `inId` joins it, so the zone's count never moves
 * (a full 100 stays 100). A single copy is replaced IN PLACE — the new card
 * takes the row's position, without the old row's tags or printing (it is a
 * different card); with more copies the old row loses one and the new card
 * is added, an existing row of it incrementing. Undo is the caller's: put
 * the new card back to its previous quantity, then `restoreEntry` the old
 * row at its index.
 */
export function swapCard(
  entries: readonly EditorEntry[],
  format: FormatDef,
  zoneId: string,
  outId: string,
  inId: string,
): EditResult {
  const at = entries.findIndex((e) => e.zone === zoneId && e.cardId === outId);
  if (at < 0) return { entries: [...entries], error: "That card isn't in the deck anymore" };
  if (outId === inId) return { entries: [...entries] };
  const out = entries[at];
  const existingIn = entries.some((e) => e.zone === zoneId && e.cardId === inId);
  if (out.qty === 1 && !existingIn) {
    return {
      entries: entries.map((e, i) =>
        i === at ? { cardId: inId, zone: zoneId, qty: 1, tags: [] } : e,
      ),
    };
  }
  const lessOut = setQty(entries, format, zoneId, outId, out.qty - 1).entries;
  return addCard(lessOut, format, zoneId, inId, 1);
}

/** Set an entry's quantity; 0 or less removes it. Zone maximums re-checked on increase. */
export function setQty(
  entries: readonly EditorEntry[],
  format: FormatDef,
  zoneId: string,
  cardId: string,
  qty: number,
): EditResult {
  const entry = entries.find((e) => e.zone === zoneId && e.cardId === cardId);
  if (!entry) return { entries: [...entries] };
  if (qty <= 0) return { entries: removeCard(entries, zoneId, cardId) };

  const next = Math.min(qty, MAX_QTY);
  const zone = format.zones.find((z) => z.id === zoneId);
  if (zone && zone.max !== null && zoneQty(entries, zoneId) - entry.qty + next > zone.max) {
    return {
      entries: [...entries],
      error: `${zone.label} is full (max ${zone.max} card${zone.max === 1 ? "" : "s"})`,
    };
  }
  return { entries: entries.map((e) => (e === entry ? { ...e, qty: next } : e)) };
}

/** Match the PUT route's per-entry tag bounds. */
export const MAX_TAGS = 20;
export const MAX_TAG_LENGTH = 40;

/**
 * Clean a tag list to what the PUT route accepts: trimmed, non-empty, ≤40
 * chars, ≤20 tags — deduped case-insensitively (first spelling wins) since
 * duplicate tags only ever render as duplicate groups.
 */
export function normalizeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim().slice(0, MAX_TAG_LENGTH);
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

/** Replace one entry's tags (P2.7 tag editor); unknown (zone, card) is a no-op. */
export function setTags(
  entries: readonly EditorEntry[],
  zoneId: string,
  cardId: string,
  tags: readonly string[],
): EditorEntry[] {
  return entries.map((e) =>
    e.zone === zoneId && e.cardId === cardId ? { ...e, tags: normalizeTags(tags) } : e,
  );
}

/**
 * Choose an entry's exact printing (W6) — applied to EVERY entry of the
 * card, not one (zone, card) pair: `EditorCard.image` is per card, so a
 * per-zone choice could never render distinctly anyway (a card sitting in
 * commander + main gets one look). `null` clears back to the identity's
 * default printing — the key is dropped so `toSavePayload` omits it. An
 * unknown card is a no-op. Printing↔card ownership is the PUT route's
 * check; the pane only offers rows fetched for this card, so there is
 * nothing structural to validate here.
 */
export function setPrinting(
  entries: readonly EditorEntry[],
  cardId: string,
  printingId: string | null,
): EditorEntry[] {
  return entries.map((e) => {
    if (e.cardId !== cardId) return e;
    if (printingId === null) {
      const rest = { ...e };
      delete rest.printingId;
      return rest;
    }
    return { ...e, printingId };
  });
}

/** The PUT /api/decks/[id]/cards body ({ cards: [...] } around this). */
export function toSavePayload(
  entries: readonly EditorEntry[],
): { cardId: string; zone: string; qty: number; tags: string[]; printingId?: string }[] {
  return entries.map((e) => ({
    cardId: e.cardId,
    zone: e.zone,
    qty: e.qty,
    tags: e.tags,
    ...(e.printingId ? { printingId: e.printingId } : {}),
  }));
}

/**
 * Merge duplicate (zone, card) rows into one entry each (W9b): the whole-list
 * swap path (Import, Autofill apply) may concatenate lists that share rows —
 * kept basics plus autofill's fillers — and the PUT route rejects duplicate
 * keys. Quantities add (capped at MAX_QTY); the FIRST row's tags and
 * printingId win, so a kept card's chosen printing survives picks appended
 * after it. Order is first-appearance, and an already-merged list returns
 * unchanged rows.
 */
export function mergeEntries(entries: readonly EditorEntry[]): EditorEntry[] {
  const byKey = new Map<string, EditorEntry>();
  for (const e of entries) {
    const key = `${e.zone}\u0000${e.cardId}`;
    const prev = byKey.get(key);
    if (prev) byKey.set(key, { ...prev, qty: Math.min(prev.qty + e.qty, MAX_QTY) });
    else byKey.set(key, e);
  }
  return [...byKey.values()];
}

/**
 * Replace the card in a single-card leader zone (R3 builder fix): valid only
 * for `isLeaderZone && max === 1` — One Piece's Leader. The previous card
 * leaves, the new one lands, and `replaced` names what left so the editor
 * can offer Undo (the same call with the previous id puts it back). Magic's
 * commander zone (max 2) is deliberately NOT eligible: partner pairs add,
 * and a third still gets `addCard`'s "Commander is full (max 2 cards)".
 */
export function replaceLeader(
  entries: readonly EditorEntry[],
  format: FormatDef,
  zoneId: string,
  cardId: string,
): EditResult & { replaced: string | null } {
  const zone = format.zones.find((z) => z.id === zoneId);
  if (!zone) return { entries: [...entries], replaced: null, error: `Unknown zone "${zoneId}"` };
  if (!zone.isLeaderZone || zone.max !== 1) {
    return {
      entries: [...entries],
      replaced: null,
      error: `${zone.label} is not a single-card zone`,
    };
  }
  const previous = entries.find((e) => e.zone === zoneId && e.cardId !== cardId) ?? null;
  const already = entries.some((e) => e.zone === zoneId && e.cardId === cardId);
  const kept = entries.filter((e) => e.zone !== zoneId || e.cardId === cardId);
  return {
    entries: already ? kept : [...kept, { cardId, zone: zoneId, qty: 1, tags: [] }],
    replaced: previous?.cardId ?? null,
  };
}

/**
 * The one (zone, card) whose quantity GREW between two lists — the row whose
 * quantity badge pops after an add (R3, F3). Null when nothing grew or when
 * more than one entry did (an import: the total's rolling digits are that
 * moment's feedback, not a hundred pops). Decreases (Undo, steppers down)
 * never pop.
 */
export function singleQtyIncrease(
  prev: readonly EditorEntry[],
  next: readonly EditorEntry[],
): string | null {
  const before = new Map(prev.map((e) => [`${e.zone}:${e.cardId}`, e.qty]));
  let found: string | null = null;
  for (const e of next) {
    const key = `${e.zone}:${e.cardId}`;
    if (e.qty > (before.get(key) ?? 0)) {
      if (found !== null) return null;
      found = key;
    }
  }
  return found;
}

/** An inverse owns only the cards changed by its edit. Compare all zones
 * for those cards (including absence), never the rest of the deck. */
export function captureUndo(before: readonly EditorEntry[], after: readonly EditorEntry[]) {
  const key = (e: EditorEntry) => JSON.stringify([e.zone, e.cardId]);
  const value = (e: EditorEntry) => JSON.stringify([e.qty, e.printingId, e.tags]);
  const prior = new Map(before.map((e) => [key(e), value(e)]));
  const expected = new Map(after.map((e) => [key(e), value(e)]));
  const ids = new Set(
    [...before, ...after]
      .filter((e) => prior.get(key(e)) !== expected.get(key(e)))
      .map((e) => e.cardId),
  );
  const affected = (e: EditorEntry) => ids.has(e.cardId);
  const rows = before.flatMap((entry, index) => (affected(entry) ? [{ entry, index }] : []));
  const conflict = (current: readonly EditorEntry[]) => {
    const seen = new Set<string>();
    for (const e of current) {
      if (!affected(e)) continue;
      if (expected.get(key(e)) !== value(e)) return e.cardId;
      seen.add(key(e));
    }
    return after.find((e) => affected(e) && !seen.has(key(e)))?.cardId;
  };
  return {
    conflict,
    restoredRow: rows[0]?.entry,
    restore(current: EditorEntry[], format: FormatDef): EditResult {
      if (conflict(current)) return { entries: current, error: "Kept your latest edit" };
      const rest = current.filter((e) => !affected(e));
      if (rest.length + rows.length > MAX_ENTRIES)
        return { entries: current, error: MAX_ENTRIES_ERROR };
      const back = restoreRows(rest, format, rows);
      return back.error ? { entries: current, error: back.error } : back;
    },
  };
}
