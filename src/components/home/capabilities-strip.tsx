/**
 * What Deckwarden does (R5a, §2 item 5; an offset list since U5, WAVE5 D6
 * section 6; an index since 2026-11-30): five plain items, copy only for
 * features that have shipped — validation (P1.x), Commander Spellbook combos
 * (P2.5, Magic), share pages (P1.7/P2.6), sample hands (P2.7, both games —
 * seven cards for Magic, five for One Piece since P4.6), and tournament
 * finishes (P3.5 Topdeck.gg, P4.5 Limitless). The titles are D6's plain
 * ones; the bodies are R5a's (U9 owns their dashes). Cold-start rule: no
 * numbers, no testimonials.
 *
 * 2026-11-30 (the reviewed plan's design idea 3; Monocle's index as the
 * reference): the heading stood alone in the left half of a desktop row
 * while all five items stacked in the right half. It now sits above them,
 * and each item is one ruled row: its title in the serif on the left (the
 * ladder's small step, as the home shelves' h3s), its explanation in the
 * sans beside it at a reading width; below `md` each pair stacks. Still a
 * description list (title, body), still no cards and no per-item headings:
 * a title is a `dt`. A gold rule opens the list as before; hairlines part
 * the rows.
 */
const CAPABILITIES: Array<{ title: string; body: string }> = [
  {
    title: "Legality checks",
    body: "Format legality, color identity, copy limits, and banned cards validated as you build. Every flag comes with the reason, not just an ✗.",
  },
  {
    title: "Combos",
    body: "Commander hubs and Magic card pages show their Commander Spellbook combos beside staples, curve templates, and budget tiers.",
  },
  {
    title: "Share pages",
    body: "Every deck gets a fast mobile-friendly page with curve, prices, and a share image that unfurls in Discord, with the commander's art for Magic.",
  },
  {
    title: "Sample hands",
    body: "Deal an opening hand in the builder or on any share page, then mulligan until it reads right. Seven cards for Magic, five for One Piece.",
  },
  {
    title: "Tournament finishes",
    body: "Commander hubs carry recent Top 16 results from Topdeck.gg; One Piece leader pages carry theirs from Limitless.",
  },
];

export function CapabilitiesStrip({ className }: { className?: string }) {
  return (
    <section aria-label="What Deckwarden does" className={className}>
      <h2 className="type-section">What Deckwarden does</h2>
      <dl className="border-gold/30 mt-6 divide-y border-t">
        {CAPABILITIES.map((c) => (
          <div
            key={c.title}
            className="grid gap-x-12 gap-y-1 py-4 last:pb-0 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] md:items-baseline"
          >
            <dt className="type-small">{c.title}</dt>
            <dd className="type-body text-muted-foreground max-w-reading">{c.body}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
