/**
 * What the editor saves, said once (2026-11-30, the reviewed plan's finding
 * 3). The debounced save and the tab-exit keepalive copy each listed the
 * deck's saved fields by hand: the card list, the meta, the goals, the
 * hidden tokens, the precon answer and the baseline. A field added to one
 * list and not the other would have saved while editing and vanished on a
 * closed tab. Both walk this table now, and so do the baselines a new or a
 * loaded deck starts from.
 *
 * A field is one request with one deterministic body. The body doubles as
 * the dirty check: a field goes when its body differs from the one the
 * server last acknowledged, and it is acknowledged on its own, so a save
 * that fails half-way resends only what was not taken.
 *
 * What the table does NOT decide is delivery, which differs on purpose:
 *   - the save sends the fields one after another in this order, awaits
 *     each answer and stops at the first refusal (autosave retries);
 *   - the keepalive copy sends every differing field at once with
 *     `keepalive: true` and waits for nothing, as a closing tab cannot.
 * And one rule both callers keep in their own order of events: the baseline
 * a full deck loaded with goes only with the list's own write (FIRST-LIST,
 * the owner's call 4), so the list is first here and the baseline last.
 *
 * Pure: no React, no fetch. The editor reads its refs into a SaveSource at
 * the moment a field is sent, so a save still sends the latest state.
 */
import { toSavePayload, type EditorEntry } from "./editor-state";
import { baselinePatchBody, type DeckBaseline } from "./first-list";
import { goalsPatchBody, type DeckGoals } from "./goals";
import { ownsPreconPatchBody, type DeckPrecon } from "./precon-owned";
import { hiddenTokensPatchBody } from "./token-fill";

/** The autosaved meta (the name and P2.7's details). */
export interface DeckMeta {
  name: string;
  description: string;
  notes: string;
}

/** Everything a save reads: the editor's working deck, as plain values. */
export interface SaveSource {
  entries: readonly EditorEntry[];
  meta: DeckMeta;
  goals: DeckGoals | null;
  hiddenTokens: readonly string[] | null;
  precon: DeckPrecon | null;
  baseline: DeckBaseline | null;
}

export type SaveFieldKey = "cards" | "meta" | "goals" | "hidden" | "precon" | "baseline";

export interface SaveField {
  key: SaveFieldKey;
  method: "PUT" | "PATCH";
  url: (deckId: string) => string;
  /** The request body for the working deck; equal bodies mean nothing to send. */
  body: (source: SaveSource) => string;
  /** The save's error when the server refuses the field. */
  refused: (status: number) => string;
  /**
   * Whether a change to the field is something a draft has to say: the first
   * flush that differs here mints the row (LATER row 164's blank-draft rule).
   * The hidden tokens and the baseline never differ on a draft with nothing
   * else to say (one needs cards, the other a full list).
   */
  mintsDraft: boolean;
}

/** The list's PUT body. */
export function cardsSaveBody(entries: readonly EditorEntry[]): string {
  return JSON.stringify({ cards: toSavePayload(entries) });
}

/**
 * One PATCH body for every autosaved meta field (name + P2.7's details).
 * Deterministic serialization doubles as the dirty check; an empty name is
 * omitted (the route requires min 1 — the old name simply stands), empty
 * description/notes save as null.
 */
export function metaPatchBody(meta: DeckMeta): string {
  const name = meta.name.trim();
  return JSON.stringify({
    ...(name ? { name } : {}),
    description: meta.description.trim() ? meta.description : null,
    notes: meta.notes.trim() ? meta.notes : null,
  });
}

const deckUrl = (deckId: string) => `/api/decks/${deckId}`;
const saveRefused = (status: number) => `Save failed (${status})`;

/**
 * The saved fields, in the order a save sends them. Each of the deck row's
 * settings is its own PATCH body: the goals' route leaves updated_at alone
 * (Y4b), and the others follow that rule.
 */
export const SAVE_FIELDS: readonly SaveField[] = [
  {
    key: "cards",
    method: "PUT",
    url: (deckId) => `/api/decks/${deckId}/cards`,
    body: (source) => cardsSaveBody(source.entries),
    refused: (status) => `Card save failed (${status})`,
    mintsDraft: true,
  },
  {
    key: "meta",
    method: "PATCH",
    url: deckUrl,
    body: (source) => metaPatchBody(source.meta),
    refused: saveRefused,
    mintsDraft: true,
  },
  {
    // Y4b: a target or an answer is something to say (D5).
    key: "goals",
    method: "PATCH",
    url: deckUrl,
    body: (source) => goalsPatchBody(source.goals),
    refused: saveRefused,
    mintsDraft: true,
  },
  {
    // TOKEN-FILL: a dismiss needs a derived token, which needs cards.
    key: "hidden",
    method: "PATCH",
    url: deckUrl,
    body: (source) => hiddenTokensPatchBody(source.hiddenTokens),
    refused: saveRefused,
    mintsDraft: false,
  },
  {
    // PRECON-OWNED: "Do you own this precon?"'s answer.
    key: "precon",
    method: "PATCH",
    url: deckUrl,
    body: (source) => ownsPreconPatchBody(source.precon?.owns ?? null),
    refused: saveRefused,
    mintsDraft: true,
  },
  {
    // FIRST-LIST: it needs a full list, which mints the row.
    key: "baseline",
    method: "PATCH",
    url: deckUrl,
    body: (source) => baselinePatchBody(source.baseline),
    refused: saveRefused,
    mintsDraft: false,
  },
];

/** The body the server last acknowledged, per field. */
export type SavedBodies = Record<SaveFieldKey, string>;

/** Every field's body for a working deck: the baselines a loaded deck starts from. */
export function savedBodies(source: SaveSource): SavedBodies {
  return Object.fromEntries(
    SAVE_FIELDS.map((field) => [field.key, field.body(source)]),
  ) as SavedBodies;
}

/** A deck with nothing in it: exactly what a fresh server row would save. */
export const EMPTY_SAVE_SOURCE: SaveSource = {
  entries: [],
  meta: { name: "", description: "", notes: "" },
  goals: null,
  hiddenTokens: null,
  precon: null,
  baseline: null,
};

/**
 * A draft with nothing to say (LATER row 164): every field that would mint
 * its row still reads as it was last acknowledged.
 */
export function nothingToSay(source: SaveSource, saved: SavedBodies): boolean {
  return SAVE_FIELDS.every((field) => !field.mintsDraft || field.body(source) === saved[field.key]);
}
