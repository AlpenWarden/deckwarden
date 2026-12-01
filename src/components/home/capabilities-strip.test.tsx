/**
 * What Deckwarden does (R5a; an offset list since U5, WAVE5 D6 section 6; an
 * index since 2026-11-30, the reviewed plan's design idea 3): the region
 * keeps its name and its serif h2, now above the list, and lists five plain
 * items (D6's titles over R5a's bodies, which U9 owns for dashes) as one
 * description list under a gold rule. Each item is a ruled row, its title in
 * the serif on the left and its explanation in the sans beside it from `md`,
 * stacked below: no cards, no per-item headings.
 */
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { CapabilitiesStrip } from "./capabilities-strip";

describe("CapabilitiesStrip", () => {
  it("the serif h2 above five ruled rows: a serif title beside its sans explanation, one description list under a gold rule", () => {
    const { container } = render(<CapabilitiesStrip className="border-gold/30 border-t py-12" />);
    const region = screen.getByRole("region", { name: "What Deckwarden does" });
    // The section is the caller's box alone: the heading no longer shares a row with the list.
    expect(region.className).toBe("border-gold/30 border-t py-12");
    const headings = within(region).getAllByRole("heading");
    expect(headings.map((h) => [h.tagName, h.textContent, h.className])).toEqual([
      ["H2", "What Deckwarden does", "type-section"],
    ]);
    const list = region.querySelector("dl") as HTMLElement;
    expect(headings[0].nextElementSibling).toBe(list);
    // A gold rule opens the list; hairlines part its rows.
    expect(list.className).toBe("border-gold/30 mt-6 divide-y border-t");
    const rows = [...list.children] as HTMLElement[];
    expect(rows).toHaveLength(5);
    for (const row of rows) {
      expect(row.tagName).toBe("DIV");
      // One pair to a row: stacked on a phone, title | explanation from md.
      expect(row.className).toBe(
        "grid gap-x-12 gap-y-1 py-4 last:pb-0 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] md:items-baseline",
      );
      expect([...row.children].map((el) => el.tagName)).toEqual(["DT", "DD"]);
      // The title on the ladder's small serif step, the explanation on the body step at a reading width.
      expect(row.querySelector("dt")!.className).toBe("type-small");
      expect(row.querySelector("dd")!.className).toBe(
        "type-body text-muted-foreground max-w-reading",
      );
    }
    expect([...list.querySelectorAll("dt")].map((dt) => dt.textContent)).toEqual([
      "Legality checks",
      "Combos",
      "Share pages",
      "Sample hands",
      "Tournament finishes",
    ]);
    const bodies = [...list.querySelectorAll("dd")].map((dd) => dd.textContent);
    // R5a's bodies, every word of them (U9 owns their dashes).
    expect(bodies).toEqual([
      "Format legality, color identity, copy limits, and banned cards validated as you build. Every flag comes with the reason, not just an ✗.",
      "Commander hubs and Magic card pages show their Commander Spellbook combos beside staples, curve templates, and budget tiers.",
      "Every deck gets a fast mobile-friendly page with curve, prices, and a share image that unfurls in Discord, with the commander's art for Magic.",
      "Deal an opening hand in the builder or on any share page, then mulligan until it reads right. Seven cards for Magic, five for One Piece.",
      "Commander hubs carry recent Top 16 results from Topdeck.gg; One Piece leader pages carry theirs from Limitless.",
    ]);
    // No boxes (R5a's five bordered cards), and no heading per item: a title is a dt.
    expect(container.querySelector(".rounded-lg")).toBeNull();
    expect(region.querySelectorAll("h3, h4")).toHaveLength(0);
  });
});
