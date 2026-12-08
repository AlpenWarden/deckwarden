/**
 * The W4 hub islands: the build CTA's default anchor is always there (the
 * smoke-pinned markup), the "Use for …" CTA and the pick banner appear only
 * with a fresh SAME-game intent, and the banner's Cancel clears the intent.
 * (The null server snapshot itself — nothing in server HTML — is proven by
 * the smokes against rendered pages; RTL renders are post-"hydration".)
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { readPickIntent, writePickIntent } from "@/lib/decks/leader-pick-intent";
import { HubBuildCta } from "./hub-build-cta";
import { LeaderPickBanner } from "./leader-pick-banner";

const intent = { deckId: "deck-1", deckName: "Krenko — Mob Rule", game: "mtg" as const };

beforeEach(() => {
  window.sessionStorage.clear();
});

describe("HubBuildCta", () => {
  // Base UI's Button puts role="button" on the rendered anchor (the
  // account-slot caveat), so the CTAs query as buttons that ARE <a>s.
  it("renders only the default build anchor without an intent", () => {
    render(<HubBuildCta game="mtg" leaderKey="abc-123" label="Build with this commander" />);
    const ctas = screen.getAllByRole("button");
    expect(ctas).toHaveLength(1);
    expect(ctas[0].tagName).toBe("A");
    expect(ctas[0].textContent).toBe("Build with this commander");
    expect(ctas[0].getAttribute("href")).toBe("/decks/new?game=mtg&leader=abc-123");
  });

  it("a fresh same-game intent adds the Use-for CTA above the unchanged default", () => {
    writePickIntent(intent);
    render(<HubBuildCta game="mtg" leaderKey="abc-123" label="Build with this commander" />);
    const ctas = screen.getAllByRole("button");
    expect(ctas).toHaveLength(2);
    expect(ctas[0].textContent).toBe("Use for “Krenko — Mob Rule”");
    expect(ctas[0].getAttribute("href")).toBe("/decks/deck-1/edit?leader=abc-123");
    expect(ctas[1].getAttribute("href")).toBe("/decks/new?game=mtg&leader=abc-123");
  });

  // LATER row 525. jsdom lays nothing out: this pins what the layout rests
  // on, and the widths are the browser read in REDESIGN.md's record.
  it("a 120-character deck name is cut short inside a button that can shrink; the link's text is still the whole name", () => {
    const deckName = "A very long deck name ".repeat(6).slice(0, 120);
    expect(deckName).toHaveLength(120);
    writePickIntent({ ...intent, deckName });
    render(<HubBuildCta game="mtg" leaderKey="abc-123" label="Build with this commander" />);
    const [useFor, build] = screen.getAllByRole("button");
    expect(useFor.textContent).toBe(`Use for “${deckName}”`);
    expect(screen.getByRole("button", { name: `Use for “${deckName}”` })).toBe(useFor);

    const classes = useFor.className.split(/\s+/);
    expect(classes).toContain("max-w-full");
    expect(classes).toContain("min-w-0");
    expect(classes).toContain("shrink");
    expect(classes).not.toContain("shrink-0");
    const name = useFor.querySelector("[data-slot=deck-name]")!;
    expect(name.textContent).toBe(deckName);
    expect(name.className.split(/\s+/)).toEqual(expect.arrayContaining(["min-w-0", "truncate"]));
    // The words around the name never shrink, so the closing quote stays after the cut.
    expect(name.previousElementSibling?.textContent).toBe("Use for “");
    expect(name.nextElementSibling?.textContent).toBe("”");
    // The pinned anchor beside it is as it was.
    expect(build.textContent).toBe("Build with this commander");
    expect(build.className.split(/\s+/)).toContain("shrink-0");
  });

  it("a wrong-game intent adds nothing", () => {
    writePickIntent({ ...intent, game: "optcg" });
    render(<HubBuildCta game="mtg" leaderKey="abc-123" label="Build with this commander" />);
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  // W9c: the starter-shell row is additive — the pinned anchor above it is
  // byte-identical with or without it, and no autofill prop means no row.
  it("autofill adds the starter-shell row after the unchanged default", () => {
    render(
      <HubBuildCta game="mtg" leaderKey="abc-123" label="Build with this commander" autofill />,
    );
    const ctas = screen.getAllByRole("button");
    expect(ctas).toHaveLength(2);
    expect(ctas[0].textContent).toBe("Build with this commander");
    expect(ctas[0].getAttribute("href")).toBe("/decks/new?game=mtg&leader=abc-123");
    expect(ctas[1].textContent).toBe("Start with a starter shell");
    expect(ctas[1].getAttribute("href")).toBe("/decks/new?game=mtg&leader=abc-123&autofill=1");
  });
});

describe("LeaderPickBanner", () => {
  it("renders nothing without an intent", () => {
    const { container } = render(<LeaderPickBanner game="mtg" noun="commander" />);
    expect(container.firstChild).toBeNull();
  });

  it("names the deck, links back to it, and Cancel clears the intent", () => {
    writePickIntent(intent);
    render(<LeaderPickBanner game="mtg" noun="commander" />);
    expect(screen.getByText(/Choosing a commander for/)).toBeTruthy();
    expect(screen.getByText("“Krenko — Mob Rule”")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to deck" }).getAttribute("href")).toBe(
      "/decks/deck-1/edit",
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(readPickIntent()).toBeNull();
    expect(screen.queryByText(/Choosing a commander/)).toBeNull();
  });
});
