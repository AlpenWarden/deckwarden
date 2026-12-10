/**
 * The one place a deck's live card list is written (P3.6 extraction from
 * PUT /api/decks/[id]/cards). Every writer — the editor's autosave PUT,
 * version restore and the precon ingest — funnels through here so the
 * decks-table denorms (leader_ids, ci_mask, updated_at) have exactly one
 * implementation. A second copy of the denorm math would be an instant drift
 * bug: the "decks for commander X" hubs read leader_ids, and a restore that
 * recomputed it differently from a save would corrupt them silently.
 *
 * The API is a full replacement and stays one: afterwards the table holds
 * the submitted list exactly, whatever it held before, so a save is still
 * idempotent and last-write-wins. The WRITE is the keyed difference, in one
 * statement: rows whose (zone, card) left the list are deleted, rows whose
 * quantity, printing or tags differ are updated, new keys are inserted, and
 * a row that already says what the list says is not touched; the deck row's
 * denorms land in the same statement, on every save as before. Every part
 * reads the rows as they were when the statement began, and the three touch
 * different keys, so the order they run in does not matter.
 *
 * Why (the 2026-11-30 design-and-architecture review's finding 6, measured
 * that day on the development branch): deleting every row and reinserting
 * the list made one quantity change in a 100-row deck 100 rows deleted, 100
 * inserted, 300 foreign-key trigger calls and 44 KB of WAL, in three
 * statements; as a difference it is one row updated and under 1 KB, in one.
 * A list replaced whole writes the rows it did.
 *
 * Values travel as they did in the INSERT this replaces — one parameter per
 * value, tags through the column's own array encoding — so what is stored
 * for a given submitted value is what was stored before. New rows are
 * inserted in the order submitted, as that INSERT inserted them.
 *
 * What the difference does not do is rewrite a row it leaves alone, and the
 * table has no order column: a reader that sends no ORDER BY, or one whose
 * ORDER BY leaves rows tied, gets them in the heap's order. That order used
 * to be the last saved list's, whole; now a row a save does not touch stays
 * where it lies, and an updated one moves only when its page has no room.
 *
 * Runs inside the caller's transaction and under the caller's deck row lock
 * (lockDeckLeaders, or the ingest's own write of the row): the difference is the
 * list's only while no other writer of this deck can commit. Callers own
 * validation (cardListIssues, card/printing existence) before calling. One
 * check stays here because the old INSERT made it for free: a list naming a
 * (zone, card) key twice died on the primary key, and a keyed difference
 * would update that row once and say nothing.
 */
import { sql, type SQL } from "drizzle-orm";

import { schema, type Tx } from "@/db";
import { leaderDenorm, type DeckCardInput } from "@/lib/decks/cards";
import type { FormatDef } from "@/lib/games/types";

const { decks, deckCards } = schema;

export interface SavedDeckCards {
  leaderIds: string[];
  ciMask: number;
  updatedAt: Date;
}

/**
 * The submitted list as a row source, each row with its place in the list;
 * VALUES cannot be empty, so no rows is a SELECT of none.
 */
function submittedRows(entries: readonly DeckCardInput[]): SQL {
  if (entries.length === 0) {
    return sql`select null::text, null::uuid, null::smallint, null::uuid, null::text[], null::int where false`;
  }
  const rows = entries.map(
    (e, position) =>
      sql`(${e.zone}::text, ${e.cardId}::uuid, ${e.qty}::smallint, ${e.printingId ?? null}::uuid, ${sql.param(e.tags, deckCards.tags)}::text[], ${position}::int)`,
  );
  return sql`values ${sql.join(rows, sql`, `)}`;
}

export async function writeDeckCards(
  tx: Tx,
  deckId: string,
  entries: readonly DeckCardInput[],
  format: FormatDef,
  ciMaskByCard: ReadonlyMap<string, number>,
): Promise<SavedDeckCards> {
  const keys = new Set(entries.map((e) => `${e.zone}\u0000${e.cardId.toLowerCase()}`));
  if (keys.size !== entries.length) {
    throw new Error("writeDeckCards: the list names a (zone, card) key more than once");
  }
  const { leaderIds, ciMask } = leaderDenorm([...entries], format, ciMaskByCard);
  const updatedAt = new Date();
  await tx.execute(sql`
    with submitted (zone, card_identity_id, quantity, printing_id, tags, position) as materialized (
      ${submittedRows(entries)}
    ),
    removed as (
      delete from ${deckCards} live
      where live.deck_id = ${deckId}
        and not exists (
          select 1 from submitted s
          where s.zone = live.zone and s.card_identity_id = live.card_identity_id
        )
    ),
    changed as (
      update ${deckCards} live
      set quantity = s.quantity, printing_id = s.printing_id, tags = s.tags
      from submitted s
      where live.deck_id = ${deckId}
        and live.zone = s.zone
        and live.card_identity_id = s.card_identity_id
        and (live.quantity, live.printing_id, live.tags)
          is distinct from (s.quantity, s.printing_id, s.tags)
    ),
    added as (
      insert into ${deckCards} (deck_id, zone, card_identity_id, quantity, printing_id, tags)
      select ${deckId}, s.zone, s.card_identity_id, s.quantity, s.printing_id, s.tags
      from submitted s
      where not exists (
        select 1 from ${deckCards} live
        where live.deck_id = ${deckId}
          and live.zone = s.zone
          and live.card_identity_id = s.card_identity_id
      )
      order by s.position
    )
    update ${decks}
    set leader_ids = ${sql.param(leaderIds, decks.leaderIds)},
        ci_mask = ${ciMask},
        updated_at = ${sql.param(updatedAt, decks.updatedAt)}
    where id = ${deckId}`);
  return { leaderIds, ciMask, updatedAt };
}
