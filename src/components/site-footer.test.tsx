/**
 * The site footer (P1.8): the Scryfall credit and the Wizards Fan Content
 * sentence on every public page. U9 (WAVE5 D9) pins the sentence's shape:
 * Wizards' own template is two sentences ("…permitted under the Fan Content
 * Policy. Not approved/endorsed by Wizards."), so the dash that joined them
 * was ours and is gone; the footer carries no em or en dash at all.
 *
 * 2026-11-30 (the reviewed plan's design idea 5): a compact directory. Two
 * labelled navs, Explore (the three indexes) and Deckwarden (Legal, Privacy,
 * Contact, GitHub), over a utility row where the credit has a line of its
 * own at the reading width and the affiliate disclosure, on the day the
 * owner's switch is set, has another.
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SiteFooter } from "./site-footer";

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const links = (nav: HTMLElement) =>
  within(nav)
    .getAllByRole("link")
    .map((a) => [a.textContent, a.getAttribute("href")]);

describe("SiteFooter", () => {
  it("credits Scryfall and carries Wizards' Fan Content sentences, with no dash", () => {
    const { container } = render(<SiteFooter />);
    const text = (container.textContent ?? "").replace(/\s+/g, " ").trim();
    expect(text).toContain("Card data and images courtesy of Scryfall.");
    expect(text).toContain(
      "Deckwarden is unofficial Fan Content permitted under the Fan Content Policy. Not approved or endorsed by Wizards of the Coast.",
    );
    expect(text).not.toMatch(/[—–]/);
    expect(screen.getByRole("link", { name: "Scryfall" }).getAttribute("href")).toBe(
      "https://scryfall.com",
    );
    for (const name of ["Legal", "Privacy", "Contact", "GitHub"]) {
      expect(screen.getByRole("link", { name })).toBeTruthy();
    }
  });

  it("Explore is a nav of the three indexes to start again from: commanders, leaders, cards, and no single hub", () => {
    render(<SiteFooter />);
    const explore = screen.getByRole("navigation", { name: "Explore" });
    expect(links(explore)).toEqual([
      ["Commanders", "/commanders"],
      ["Leaders", "/leaders"],
      ["Cards", "/cards"],
    ]);
    expect(explore.innerHTML).not.toMatch(/href="\/(c|l)\//);
  });

  it("Deckwarden is a nav of Legal, Privacy, Contact and GitHub, each where it always led", () => {
    render(<SiteFooter />);
    const about = screen.getByRole("navigation", { name: "Deckwarden" });
    expect(links(about)).toEqual([
      ["Legal", "/legal"],
      ["Privacy", "/privacy"],
      ["Contact", "mailto:contact@deckwarden.gg"],
      ["GitHub", "https://github.com/ByAlpenglow/deckwarden"],
    ]);
    const github = within(about).getByRole("link", { name: "GitHub" });
    expect(github.getAttribute("rel")).toBe("noreferrer");
    expect(github.getAttribute("target")).toBe("_blank");
  });

  it("each group is named by its visible label, and a link is 44 px tall on a touch screen", () => {
    render(<SiteFooter />);
    for (const name of ["Explore", "Deckwarden"]) {
      const nav = screen.getByRole("navigation", { name });
      const label = document.getElementById(nav.getAttribute("aria-labelledby")!)!;
      expect(label.textContent).toBe(name);
      expect(label.className).toContain("type-eyebrow");
      for (const link of within(nav).getAllByRole("link")) {
        expect(link.className).toContain("pointer-coarse:min-h-11");
        expect(link.className).toContain("focus-visible:ring-2");
      }
    }
  });

  it("the credit has a line of its own at the reading width, under the groups; no disclosure without the owner's switch", () => {
    vi.stubEnv("NEXT_PUBLIC_TCGPLAYER_PARTNER_BASE", "");
    render(<SiteFooter />);
    const notices = document.querySelector<HTMLElement>("[data-slot=footer-notices]")!;
    const lines = [...notices.querySelectorAll("p")];
    expect(lines).toHaveLength(1);
    expect(lines[0].className).toBe("max-w-reading");
    expect(lines[0].textContent).toMatch(/^Card data and images courtesy of Scryfall\./);
    // The groups come first, the notices after them.
    const explore = screen.getByRole("navigation", { name: "Explore" });
    expect(
      explore.compareDocumentPosition(notices) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(document.body.textContent).not.toContain("affiliate");
  });

  it("on the affiliate day the disclosure is a second line of its own", () => {
    vi.stubEnv("NEXT_PUBLIC_TCGPLAYER_PARTNER_BASE", "https://partner.example/c/1");
    render(<SiteFooter />);
    const lines = [...document.querySelectorAll<HTMLElement>("[data-slot=footer-notices] p")].map(
      (p) => p.textContent,
    );
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe(
      "Some TCGplayer links are affiliate links. Deckwarden may earn a commission on qualifying purchases.",
    );
  });
});
