/**
 * /cards across a same-page navigation (LATER row 129). CardSearch reads its
 * starting filters once, at mount, and never writes them back to the
 * address, so the page has to mount a fresh search whenever a navigation
 * changes one of them: from /cards?set=blb, the header's Browse then Cards
 * (bare /cards) used to keep the Bloomburrow grid.
 *
 * The real page, with CardSearch replaced by a stand-in that does what the
 * real one does with its starting values: it keeps them in state from its
 * first render. A navigation is the page rendered again into the same root
 * with the next address's params, which is what the router does.
 */
import { render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mounts = vi.hoisted(() => ({ count: 0 }));

vi.mock("@/components/cards/card-search", () => ({
  CardSearch: (props: Record<string, unknown>) => {
    const [started] = useState(() => {
      mounts.count++;
      return [
        props.game,
        props.initialName,
        props.initialType,
        props.initialColors,
        props.initialDistinct,
        props.initialSet,
      ].join("|");
    });
    return <p data-testid="search">{started}</p>;
  },
}));
vi.mock("@/lib/search/load-examples", () => ({ loadSearchExamples: async () => [] }));

import CardsPage from "./page";

type Query = Record<string, string | string[] | undefined>;

async function page(query: Query) {
  return CardsPage({ params: Promise.resolve({}), searchParams: Promise.resolve(query) });
}

const started = () => screen.getByTestId("search").textContent;

beforeEach(() => {
  mounts.count = 0;
});

describe("/cards — a navigation that changes a starting filter mounts a fresh search (LATER row 129)", () => {
  it("from a set's cards to bare /cards: the grid starts over with no set", async () => {
    const { rerender } = render(await page({ set: "blb" }));
    expect(started()).toBe("mtg|||||blb");
    rerender(await page({}));
    expect(started()).toBe("mtg|||||");
    expect(mounts.count).toBe(2);
  });

  it.each<[string, Query, Query, string]>([
    ["the set", { set: "blb" }, { set: "soi" }, "mtg|||||soi"],
    ["the type", { type: "creature" }, { type: "instant" }, "mtg||instant|||"],
    ["the colors", { ci: "within:wu" }, { ci: "within:br" }, "mtg|||within:br||"],
    ["the name", { q: "sol ring" }, { q: "atraxa" }, "mtg|atraxa||||"],
    ["the game", {}, { game: "optcg" }, "optcg|||||"],
    [
      "One Piece's traits",
      { game: "optcg", traits: "Straw Hat Crew" },
      { game: "optcg", traits: "Sky Island" },
      "optcg||||Sky Island|",
    ],
    [
      "One Piece's colors",
      { game: "optcg", color: "within:r" },
      { game: "optcg", color: "within:g" },
      "optcg|||within:g||",
    ],
  ])("a change of %s re-seeds", async (_what, from, to, expected) => {
    const { rerender } = render(await page(from));
    rerender(await page(to));
    expect(started()).toBe(expected);
    expect(mounts.count).toBe(2);
  });

  it("a navigation that changes no starting filter keeps the search it has", async () => {
    const { rerender } = render(await page({ set: "blb", type: "creature" }));
    rerender(await page({ type: "creature", set: "blb" }));
    // A parameter the search never reads is no reason to start over either.
    rerender(await page({ set: "blb", type: "creature", utm_source: "x" }));
    expect(started()).toBe("mtg||creature|||blb");
    expect(mounts.count).toBe(1);
  });

  it("two addresses whose values only run together differently are two searches", async () => {
    const { rerender } = render(await page({ q: "a", type: "b" }));
    rerender(await page({ q: "ab" }));
    expect(started()).toBe("mtg|ab||||");
    expect(mounts.count).toBe(2);
  });
});
