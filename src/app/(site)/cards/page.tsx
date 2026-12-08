/**
 * Card browse (P0.6; game-scoped P4.4). ?game= picks the corpus — tabs, not
 * separate routes, because the surface is one search UI over one API and the
 * game is a filter, not a different product.
 *
 * Canonical story (extends P2.6's call): filter/query variants still
 * canonicalize away, but the GAME variants are distinct corpora with their
 * own audiences, so each is its own canonical — bare /cards for MTG (the
 * default, and the 4-year-old URL), /cards?game=optcg for OP. smoke:seo
 * pins both.
 *
 * Caching intent: dynamic (reads searchParams for the game + initial filter
 * values so hub browse links land preset) — the shell is tiny and all card
 * data still flows through the client component hitting /api/cards/search.
 *
 * X4a: `?set=<code>` presets the Set group — read only when the game's
 * adapter declares a `"set"` field (Magic), like CardSearch's own gate, and
 * canonicalized away like every other filter (the canonical stays bare).
 *
 * SEARCH-EXAMPLES: the day's "Try" examples for this tab's game (the day's
 * two commanders and Sol Ring on Magic, a card number on One Piece), read
 * from the data cache of src/lib/search/load-examples.ts, so the page still
 * runs no statement per request. The day is the UTC date read once per
 * request, as home reads it for its hero. The name joins the game in
 * CardSearch's key: a link from /cards to /cards?q= (an example, here or in
 * the header) mounts a fresh search instead of handing new props to a grid
 * that read its starting values once.
 *
 * LATER row 129: every starting filter is in that key now, not the game and
 * the name alone. CardSearch reads its filters from the address once, at
 * mount, and never writes them back, so a client navigation from
 * /cards?set=blb to bare /cards (the header's Browse, then Cards) handed new
 * props to the grid it already had: the address said /cards and the grid
 * still said Bloomburrow. With the key, any navigation that changes a
 * starting filter mounts a fresh search; one that changes none keeps it.
 */
import type { Metadata } from "next";

import { CardSearch } from "@/components/cards/card-search";
import { GameSwitch } from "@/components/game-switch";
import { OptcgPostureLine } from "@/components/optcg-posture-line";
import { getAdapter } from "@/lib/games/registry";
import { utcDayKey } from "@/lib/home/shelves";
import { loadSearchExamples } from "@/lib/search/load-examples";
import { setFieldKey } from "@/lib/sets/lines";

function gameFrom(sp: Record<string, string | string[] | undefined>): "mtg" | "optcg" {
  return sp.game === "optcg" ? "optcg" : "mtg";
}

function str(v: string | string[] | undefined): string {
  return typeof v === "string" ? v : "";
}

export async function generateMetadata({ searchParams }: PageProps<"/cards">): Promise<Metadata> {
  const game = gameFrom(await searchParams);
  if (game === "optcg") {
    return {
      title: "One Piece card search",
      description: "Search One Piece Card Game cards by name, text, type, cost, color, and trait.",
      alternates: { canonical: "/cards?game=optcg" },
    };
  }
  return {
    title: "Card search",
    description: "Search Magic: The Gathering cards by name, text, type, cost, and color.",
    alternates: { canonical: "/cards" },
  };
}

export default async function CardsPage({ searchParams }: PageProps<"/cards">) {
  const sp = await searchParams;
  const game = gameFrom(sp);
  const setField = setFieldKey(getAdapter(game).searchFields);
  const initialName = str(sp.q) || str(sp.name);
  const initialType = str(sp.type);
  const initialColors = game === "mtg" ? str(sp.ci) : str(sp.color);
  const initialDistinct = game === "optcg" ? str(sp.traits) : "";
  const initialSet = setField ? str(sp[setField]) : "";
  const examples = (await loadSearchExamples(utcDayKey(new Date()))).filter(
    (example) => example.game === game,
  );

  return (
    <main id="main" className="max-w-wide mx-auto w-full flex-1 px-4 py-8" data-game={game}>
      <h1 className="type-title">Card search</h1>

      {/* The game pills, now the shared GameSwitch (R1b) with this page's own hrefs. */}
      <GameSwitch
        active={game}
        hrefs={{ mtg: "/cards", optcg: "/cards?game=optcg" }}
        className="mt-3"
      />

      <CardSearch
        // Every value the search starts from (row 129); JSON, so no value can run into its neighbor.
        key={JSON.stringify([
          game,
          initialName,
          initialType,
          initialColors,
          initialDistinct,
          initialSet,
        ])}
        game={game}
        // ?q= serves home's SearchAction JSON-LD; ?name= is the API's own key.
        initialName={initialName}
        initialType={initialType}
        initialColors={initialColors}
        distinctField={game === "optcg" ? "traits" : undefined}
        initialDistinct={initialDistinct}
        initialSet={initialSet}
        examples={examples}
      />

      {game === "optcg" ? (
        <OptcgPostureLine />
      ) : (
        <p className="text-muted-foreground mt-12 text-xs">
          Card data and images courtesy of{" "}
          <a href="https://scryfall.com" className="underline" rel="noreferrer" target="_blank">
            Scryfall
          </a>
          . Deckwarden is unofficial Fan Content and is not endorsed by Wizards of the Coast.
        </p>
      )}
    </main>
  );
}
