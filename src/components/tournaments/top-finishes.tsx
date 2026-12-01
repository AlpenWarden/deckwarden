/**
 * Top finishes: the hub shelf of a leader's recent tournament results (P3.5
 * on /c/, P4.5 on /l/). One server component for both games since
 * 2026-11-30 (the reviewed plan's finding 8 and design idea 2): the two hub
 * pages each carried the same rows, the same source line and the same
 * hand-off link, differing in three words.
 *
 * What a game says for itself is a prop, never a branch on the game: the
 * source and its event links (`capabilities.tournaments`), the floor the
 * source line states, the leader's noun, the record's third number ("draws"
 * in Magic, "ties" in One Piece, as Limitless names them) and, for Magic's
 * partner pairs, whose hub this is, so a row names the OTHER commander.
 *
 * The layout (design idea 2). The three facts a reader compares, Place,
 * Event and Record, line up down the shelf: from `sm` the box is one grid
 * and each row a subgrid of it, so a long event name takes the room it
 * needs without pushing a placement or a record out of its column, and the
 * numbers are tabular. The date, the player and a partner sit under the
 * event; a decklist link sits under the record. On a phone the event has a
 * line to itself, with the placement and the record under it and the date
 * and player under those. A row still opens "1st of 65 at <event>" in the
 * markup; the record now comes before the date and the player there, as it
 * does on screen (it sat between them, "Sep 1, 2026 · 4–1–0 by Pat"). Every
 * link a row had it still has: the event's page here, the event on the
 * source (the required credit and a smoke pin), and the decklist where the
 * source gave one.
 *
 * Cold-start rule: with no finishes it renders nothing, never an empty shelf.
 */
import { ArrowUpRightIcon } from "lucide-react";
import Link from "next/link";

import { eventDateLabel, ordinal } from "@/lib/tournaments/format";
import type { TopFinishRow } from "@/lib/tournaments/queries";

export interface TopFinishesProps {
  /** The most recent kept finishes, newest first. */
  finishes: readonly TopFinishRow[];
  /** Every kept finish for this leader; `finishes` are the newest of them. */
  total: number;
  /** The shelf's size, for the source line's "The N most recent of …". */
  shown: number;
  /** The game's source: its credit, and each event's page there. */
  source: {
    sourceLabel: string;
    sourceHref: string;
    eventUrl(externalKey: string): string;
  };
  /** The floor the source line states: top `placement` at `players`+ player events. */
  floor: { placement: number; players: number };
  /** The source line's noun: "commander" or "leader". */
  leaderNoun: string;
  /** The record's third number in the game's own word. */
  thirdResult: "draws" | "ties";
  /** Magic: the hub's commander, so a partner pair names the other one. Absent = no row names a partner. */
  partnerOf?: string;
  /** The full run on /tournaments. */
  allHref: string;
}

// A row's cells. On a phone the row is its own small grid (the event on a
// line of its own, then place · record with the decklist at the line's end,
// then the date and player); from `sm` it is a subgrid of the shelf's three
// columns, and the cells take their columns.
const ROW =
  "grid grid-cols-[auto_auto_minmax(0,1fr)] items-baseline gap-x-1.5 gap-y-0.5 px-3 py-2 text-sm sm:col-span-full sm:grid-cols-subgrid sm:gap-x-4";
const PLACE = "col-start-1 row-start-2 whitespace-nowrap tabular-nums sm:row-start-1";
// The 20 px at the cell's right is the source arrow's room (see SOURCE_LINK).
const EVENT = "col-span-full row-start-1 min-w-0 pr-5 break-words sm:col-span-1 sm:col-start-2";
/**
 * The source arrow after an event's name takes no room on its line: a 16 px
 * box pulled back by its own width, so it always fits where the name's last
 * word ended and can never wrap onto a line of its own. It draws into the
 * 20 px the event cell keeps free on its right (a space, then the box).
 */
const SOURCE_LINK = "-mr-4 inline-block w-4 text-right";
const RECORD =
  "col-start-2 row-start-2 whitespace-nowrap tabular-nums before:mr-1.5 before:text-muted-foreground before:content-['·'] sm:col-start-3 sm:row-start-1 sm:text-right sm:before:content-none";
const META =
  "text-muted-foreground col-span-full row-start-3 min-w-0 break-words text-xs sm:col-span-1 sm:col-start-2 sm:row-start-2";
const DECKLIST =
  "col-start-3 row-start-2 justify-self-end text-xs whitespace-nowrap underline sm:row-start-2";

export function TopFinishes({
  finishes,
  total,
  shown,
  source,
  floor,
  leaderNoun,
  thirdResult,
  partnerOf,
  allHref,
}: TopFinishesProps) {
  if (total === 0 || finishes.length === 0) return null;
  const recordTitle = `wins–losses–${thirdResult}`;
  return (
    <section aria-label="Top finishes" className="mt-10 max-w-2xl">
      <h2 className="type-section">Top finishes</h2>
      <div
        data-slot="top-finishes"
        className="mt-2 rounded-lg border sm:grid sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:gap-x-4"
      >
        {/* The columns' names, from `sm` (a phone's rows are not columns). Decoration for the
            eye: each row already reads as its own sentence. */}
        <div
          aria-hidden
          data-slot="top-finishes-head"
          className="type-eyebrow text-muted-foreground hidden border-b px-3 py-1.5 sm:col-span-full sm:grid sm:grid-cols-subgrid"
        >
          <span>Place</span>
          <span>Event</span>
          <span className="text-right">Record</span>
        </div>
        <ul className="divide-y sm:col-span-full sm:grid sm:grid-cols-subgrid">
          {finishes.map((finish) => {
            const record =
              finish.wins !== null && finish.losses !== null
                ? `${finish.wins}–${finish.losses}–${finish.draws ?? 0}`
                : null;
            const partners =
              partnerOf === undefined
                ? []
                : finish.leaderNames.filter((name) => name !== partnerOf);
            return (
              <li key={`${finish.externalKey}-${finish.placement}`} className={ROW}>
                <span data-cell="place" className={PLACE}>
                  <span className="font-semibold">{ordinal(finish.placement)}</span>{" "}
                  <span className="text-muted-foreground">of {finish.playerCount}</span>
                  {/* The sentence's joint, for a reader who hears the row. */}
                  <span className="sr-only"> at </span>
                </span>
                <span data-cell="event" className={EVENT}>
                  {/* W10: the event name goes to our event page; the external
                      source link stays on every row (attribution + smoke pin). */}
                  <Link
                    href={`/tournaments/${finish.tournamentId}`}
                    className="font-medium underline-offset-2 hover:underline"
                  >
                    {finish.eventName}
                  </Link>{" "}
                  <a
                    href={source.eventUrl(finish.externalKey)}
                    className={SOURCE_LINK}
                    rel="noreferrer"
                    target="_blank"
                  >
                    <ArrowUpRightIcon aria-hidden className="inline size-3.5 align-[-0.15em]" />
                    <span className="sr-only">on {source.sourceLabel}</span>
                  </a>
                </span>
                {record && (
                  <span data-cell="record" className={RECORD} title={recordTitle}>
                    {record}
                  </span>
                )}
                <span data-cell="meta" className={META}>
                  {eventDateLabel(finish.startDate)}
                  {finish.playerName && ` · by ${finish.playerName}`}
                  {partners.length > 0 && `, with ${partners.join(" and ")}`}
                </span>
                {finish.decklistUrl && (
                  <a
                    data-cell="decklist"
                    href={finish.decklistUrl}
                    className={DECKLIST}
                    rel="noreferrer nofollow"
                    target="_blank"
                  >
                    Decklist
                    <ArrowUpRightIcon
                      aria-hidden
                      className="ml-0.5 inline size-3.5 align-[-0.15em]"
                    />
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      {/* The source line (U7b): the count, the floor and the source, byte-identical, under the list. */}
      <p className="text-muted-foreground type-meta-multiline mt-2">
        {total > shown
          ? `The ${shown} most recent of ${total} finishes`
          : total === 1
            ? "One finish"
            : `${total} finishes`}{" "}
        placing top {floor.placement} at {floor.players}+ player events with this {leaderNoun}.
        Results from{" "}
        <a href={source.sourceHref} className="underline" rel="noreferrer" target="_blank">
          {source.sourceLabel}
        </a>
        .
      </p>
      <p className="mt-2 text-sm">
        <Link href={allHref} className="underline underline-offset-2">
          All {total} {total === 1 ? "finish" : "finishes"} →
        </Link>
      </p>
    </section>
  );
}
