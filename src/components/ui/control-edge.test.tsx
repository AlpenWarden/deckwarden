/**
 * The control edge (U1, WAVE5.md D1): every control that draws its own
 * boundary reads `--border-control` — the outline Button (button.test.tsx),
 * the Segmented's container (segmented.test.tsx), and here the Input. Panels
 * and dividers keep `--border`; the dark fills keep `--input`. (The Select
 * trigger's case left with select.tsx in S8 — this test was its only
 * importer; the Toggle's outline flavour left with the variant in TRIM-T1,
 * 2026-11-22, which no production file used.) The Tabs trigger draws no edge
 * at all: its active state kept the older input line on the dark theme until
 * LATER row 584.
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Input } from "./input";
import { Tabs, TabsList, TabsTrigger } from "./tabs";

const tokensOf = (cls: string) => cls.split(/\s+/);

describe("the control edge", () => {
  it("Input draws its line on the token and keeps the dark fill on --input", () => {
    render(<Input aria-label="Deck name" />);
    const cls = tokensOf(screen.getByRole("textbox", { name: "Deck name" }).className);
    expect(cls).toContain("border-(--border-control)");
    expect(cls).not.toContain("border-input");
    expect(cls).toContain("dark:bg-input/30");
  });

  it("a Tabs trigger has a transparent edge in every state: no class of it names the old input line (LATER row 584)", () => {
    render(
      <Tabs value="deck">
        <TabsList variant="indicator">
          <TabsTrigger value="deck">Deck</TabsTrigger>
          <TabsTrigger value="search">Search</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    for (const tab of screen.getAllByRole("tab")) {
      const cls = tokensOf(tab.className);
      expect(cls).toContain("border-transparent");
      expect(cls.filter((token) => token.includes("border-input"))).toEqual([]);
      // The only edge a trigger ever takes is the focus ring's.
      expect(cls.filter((token) => /(^|:)border-/.test(token)).sort()).toEqual([
        "border-transparent",
        "focus-visible:border-ring",
      ]);
    }
  });
});
