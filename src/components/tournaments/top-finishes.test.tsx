/**
 * TopFinishes (2026-11-30, the reviewed plan's finding 8 and design idea 2):
 * the one shelf both hubs render. Each row's cells and their columns (a
 * subgrid of the shelf from `sm`, the row's own lines on a phone), tabular
 * numbers, every link a row had before (our event page, the event on the
 * source, the decklist), Magic's partner and One Piece's "ties", a long
 * event name kept whole, a finish with no record or no player, the source
 * line's three wordings byte for byte, and nothing at all without rows.
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { TopFinishRow } from "@/lib/tournaments/queries";

import { TopFinishes, type TopFinishesProps } from "./top-finishes";

afterEach(cleanup);

const finish = (over: Partial<TopFinishRow> = {}): TopFinishRow => ({
  tournamentId: 41,
  externalKey: "sharkcon-2",
  eventName: "Sharkcon 2",
  startDate: "2026-10-31",
  playerCount: 38,
  placement: 1,
  playerName: "Ahmad",
  leaderNames: ["Kraum, Ludevic's Opus", "Tymna the Weaver"],
  decklistUrl: null,
  wins: 4,
  draws: 0,
  losses: 3,
  ...over,
});

const TOPDECK = {
  sourceLabel: "Topdeck.gg",
  sourceHref: "https://topdeck.gg",
  eventUrl: (key: string) => `https://topdeck.gg/event/${key}`,
};
const LIMITLESS = {
  sourceLabel: "Limitless",
  sourceHref: "https://onepiece.limitlesstcg.com",
  eventUrl: (key: string) => `https://onepiece.limitlesstcg.com/tournaments/${key}`,
};

function commander(over: Partial<TopFinishesProps> = {}) {
  return render(
    <TopFinishes
      finishes={[finish()]}
      total={1}
      shown={8}
      source={TOPDECK}
      floor={{ placement: 16, players: 16 }}
      leaderNoun="commander"
      thirdResult="draws"
      partnerOf="Tymna the Weaver"
      allHref="/tournaments?leader=tymna-the-weaver"
      {...over}
    />,
  );
}
function leader(over: Partial<TopFinishesProps> = {}) {
  return render(
    <TopFinishes
      finishes={[finish({ leaderNames: ["Dracule Mihawk"], draws: 1 })]}
      total={1}
      shown={8}
      source={LIMITLESS}
      floor={{ placement: 16, players: 16 }}
      leaderNoun="leader"
      thirdResult="ties"
      allHref="/tournaments?game=optcg&leader=dracule-mihawk-op14-020"
      {...over}
    />,
  );
}

const shelf = () => screen.getByRole("region", { name: "Top finishes" });
const rows = () => within(shelf()).getAllByRole("listitem");
const cell = (row: HTMLElement, name: string) =>
  row.querySelector<HTMLElement>(`[data-cell=${name}]`);
const text = (el: Element | null) => el?.textContent ?? null;

describe("TopFinishes — a row", () => {
  it("reads place, event, record, then the date and player: the sentence a row always was", () => {
    commander();
    const [row] = rows();
    expect(text(row)).toBe(
      "1st of 38 at Sharkcon 2 on Topdeck.gg4–3–0Oct 31, 2026 · by Ahmad, with Kraum, Ludevic's Opus",
    );
    expect(text(cell(row, "place"))).toBe("1st of 38 at ");
    // The joint is for a reader who hears the row; the columns say it to the eye.
    expect(cell(row, "place")!.querySelector(".sr-only")!.textContent).toBe(" at ");
    expect(text(cell(row, "record"))).toBe("4–3–0");
    expect(text(cell(row, "meta"))).toBe("Oct 31, 2026 · by Ahmad, with Kraum, Ludevic's Opus");
    expect(cell(row, "decklist")).toBeNull();
  });

  it("keeps every link: our event page, the event on the source (the credit), and the decklist where there is one", () => {
    commander({
      finishes: [finish({ decklistUrl: "https://topdeck.gg/deck/sharkcon-2/ahmad" })],
    });
    const [row] = rows();
    const links = within(row).getAllByRole("link");
    expect(links.map((a) => [text(a), a.getAttribute("href")])).toEqual([
      ["Sharkcon 2", "/tournaments/41"],
      ["on Topdeck.gg", "https://topdeck.gg/event/sharkcon-2"],
      ["Decklist", "https://topdeck.gg/deck/sharkcon-2/ahmad"],
    ]);
    expect(links[1].getAttribute("rel")).toBe("noreferrer");
    expect(links[1].getAttribute("target")).toBe("_blank");
    expect(links[2].getAttribute("rel")).toBe("noreferrer nofollow");
    expect(links[2].getAttribute("target")).toBe("_blank");
    // The arrow takes no room on its line (a 16 px box pulled back by its own width) and draws
    // into the 20 px the event cell keeps free, so it can never wrap onto a line of its own.
    expect(links[1].className).toBe("-mr-4 inline-block w-4 text-right");
    expect(cell(row, "event")!.className).toContain("pr-5");
  });

  it("Magic: the record is wins–losses–draws, and a partner pair names the commander this hub is not about", () => {
    commander();
    const [row] = rows();
    expect(cell(row, "record")!.getAttribute("title")).toBe("wins–losses–draws");
    expect(text(cell(row, "meta"))).toContain("with Kraum, Ludevic's Opus");
    expect(text(cell(row, "meta"))).not.toContain("Tymna");
  });

  it("Magic: a commander who finished alone names no partner", () => {
    commander({ finishes: [finish({ leaderNames: ["Tymna the Weaver"] })] });
    expect(text(cell(rows()[0], "meta"))).toBe("Oct 31, 2026 · by Ahmad");
  });

  it("One Piece: the record is wins–losses–ties, and no row names a partner", () => {
    leader();
    const [row] = rows();
    expect(cell(row, "record")!.getAttribute("title")).toBe("wins–losses–ties");
    expect(text(cell(row, "record"))).toBe("4–3–1");
    expect(text(cell(row, "meta"))).toBe("Oct 31, 2026 · by Ahmad");
    expect(within(row).getAllByRole("link")[1].getAttribute("href")).toBe(
      "https://onepiece.limitlesstcg.com/tournaments/sharkcon-2",
    );
  });

  it("a finish with no record has no record cell; one with no player has the date alone; unknown draws count as 0", () => {
    commander({
      total: 3,
      finishes: [
        finish({ externalKey: "a", wins: null, losses: null, draws: null }),
        finish({ externalKey: "b", playerName: null, leaderNames: ["Tymna the Weaver"] }),
        finish({ externalKey: "c", draws: null }),
      ],
    });
    const [noRecord, noPlayer, noDraws] = rows();
    expect(cell(noRecord, "record")).toBeNull();
    expect(text(cell(noRecord, "meta"))).toBe(
      "Oct 31, 2026 · by Ahmad, with Kraum, Ludevic's Opus",
    );
    expect(text(cell(noPlayer, "meta"))).toBe("Oct 31, 2026");
    expect(text(cell(noDraws, "record"))).toBe("4–3–0");
  });

  it("a long event name is kept whole: it wraps inside its own column, never truncated", () => {
    const name = "1st annual 1stCKMA cEDH Tournament *100% PROXY FRIENDLY* *GAEA'S CRADLE*";
    commander({ finishes: [finish({ eventName: name, placement: 3, playerCount: 105 })] });
    const [row] = rows();
    const event = cell(row, "event")!;
    expect(within(event).getByRole("link", { name }).textContent).toBe(name);
    expect(event.className).toContain("min-w-0");
    expect(event.className).toContain("break-words");
    expect(event.className).not.toContain("truncate");
    expect(text(cell(row, "place"))).toBe("3rd of 105 at ");
  });
});

describe("TopFinishes — the columns", () => {
  it("from sm the shelf is one grid and each row a subgrid of it; the numbers are tabular and never wrap", () => {
    commander({ total: 2, finishes: [finish(), finish({ externalKey: "b", placement: 12 })] });
    const box = shelf().querySelector<HTMLElement>("[data-slot=top-finishes]")!;
    expect(box.className).toContain("sm:grid sm:grid-cols-[auto_minmax(0,1fr)_auto]");
    const list = within(shelf()).getByRole("list");
    expect(list.className).toContain("sm:col-span-full sm:grid sm:grid-cols-subgrid");
    for (const row of rows()) {
      expect(row.className).toContain("sm:col-span-full sm:grid-cols-subgrid");
      expect(cell(row, "place")!.className).toContain("tabular-nums");
      expect(cell(row, "place")!.className).toContain("whitespace-nowrap");
      expect(cell(row, "record")!.className).toContain("tabular-nums");
      expect(cell(row, "record")!.className).toContain("sm:col-start-3");
      expect(cell(row, "record")!.className).toContain("sm:text-right");
      expect(cell(row, "event")!.className).toContain("sm:col-start-2");
      expect(cell(row, "meta")!.className).toContain("sm:col-start-2 sm:row-start-2");
    }
  });

  it("on a phone the event has the first line to itself, the place and record the second, the date and player the third", () => {
    commander();
    const [row] = rows();
    expect(cell(row, "event")!.className).toContain("col-span-full row-start-1");
    expect(cell(row, "place")!.className).toContain("col-start-1 row-start-2");
    expect(cell(row, "record")!.className).toContain("col-start-2 row-start-2");
    // The dot between them is the phone's alone.
    expect(cell(row, "record")!.className).toContain("before:content-['·']");
    expect(cell(row, "record")!.className).toContain("sm:before:content-none");
    expect(cell(row, "meta")!.className).toContain("col-span-full row-start-3");
  });

  it("the columns' names show from sm, as decoration: the rows already say it", () => {
    commander();
    const head = shelf().querySelector<HTMLElement>("[data-slot=top-finishes-head]")!;
    expect([...head.children].map((c) => c.textContent)).toEqual(["Place", "Event", "Record"]);
    expect(head.getAttribute("aria-hidden")).toBe("true");
    expect(head.className).toContain("hidden");
    expect(head.className).toContain("sm:grid sm:grid-cols-subgrid");
    // Not a list item: the list holds finishes only.
    expect(rows()).toHaveLength(1);
  });
});

describe("TopFinishes — the source line and the hand-off", () => {
  const line = () => shelf().querySelector("p")!.textContent;

  it("more finishes than the shelf holds", () => {
    commander({ total: 3957 });
    expect(line()).toBe(
      "The 8 most recent of 3957 finishes placing top 16 at 16+ player events with this commander. Results from Topdeck.gg.",
    );
    const all = within(shelf()).getByRole("link", { name: "All 3957 finishes →" });
    expect(all.getAttribute("href")).toBe("/tournaments?leader=tymna-the-weaver");
  });

  it("one finish", () => {
    commander({ total: 1 });
    expect(line()).toBe(
      "One finish placing top 16 at 16+ player events with this commander. Results from Topdeck.gg.",
    );
    expect(within(shelf()).getByRole("link", { name: "All 1 finish →" })).toBeTruthy();
  });

  it("a few finishes, One Piece's words and its own hand-off", () => {
    leader({ total: 5 });
    expect(line()).toBe(
      "5 finishes placing top 16 at 16+ player events with this leader. Results from Limitless.",
    );
    const credit = within(shelf()).getByRole("link", { name: "Limitless" });
    expect(credit.getAttribute("href")).toBe("https://onepiece.limitlesstcg.com");
    expect(credit.getAttribute("rel")).toBe("noreferrer");
    expect(
      within(shelf()).getByRole("link", { name: "All 5 finishes →" }).getAttribute("href"),
    ).toBe("/tournaments?game=optcg&leader=dracule-mihawk-op14-020");
  });
});

describe("TopFinishes — the cold-start rule", () => {
  it("no finishes: nothing at all, never an empty shelf", () => {
    const { container } = commander({ total: 0, finishes: [] });
    expect(container.innerHTML).toBe("");
    expect(screen.queryByText("Top finishes")).toBeNull();
  });
});
