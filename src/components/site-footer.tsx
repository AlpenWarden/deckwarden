/**
 * Site-wide footer (P1.8 gate): attribution + disclaimer + legal/privacy/
 * contact links. Rendered by the (site) layout on every public page and by
 * the three headerless shells outside the group (the new-deck picker, the
 * root 404, the error page) — NOT on the editor routes since R4, where a
 * fixed-viewport workspace has no below-the-fold; the editor's tools
 * content ends with a compact per-game attribution instead
 * (EditorAttribution). The appearance menu it hosted in R1a moved into the
 * site header (R1b) and the editor's own header (R3).
 *
 * 2026-11-30 (the reviewed plan's design idea 5; Baseten's footer as the
 * reference): a compact directory over a utility row. It was three centred
 * lines: the credit, then four links in a row. Now two small groups stand
 * first, each a labelled nav. "Explore" holds the three indexes a reader at
 * the end of a deck or a hub can start again from (commanders, leaders,
 * cards: the Browse menu's first three, and nothing that names one hub).
 * "Deckwarden" holds Legal, Privacy, Contact and GitHub, as before. Under a
 * hairline the credit and Wizards' Fan Content sentences have a line of
 * their own at the reading width, and the affiliate disclosure, on the day
 * it exists, has another. Every word and every destination it had is kept;
 * a game's own notice stays beside that game's content (the One Piece hub's
 * source line, the home shelf's posture line), never here.
 *
 * It sits on the header's container (the same width and gutter), so its
 * groups start under the mark. A link is 44 px tall on a touch screen.
 */
import Link from "next/link";
import type { ReactNode } from "react";

/** The indexes to start again from. Hub indexes only, never one hub. */
const EXPLORE = [
  { href: "/commanders", label: "Commanders" },
  { href: "/leaders", label: "Leaders" },
  { href: "/cards", label: "Cards" },
] as const;

const LINK_CLASS =
  "hover:text-foreground focus-visible:ring-ring/50 inline-flex items-center rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2 pointer-coarse:min-h-11";

/** One labelled group of links: a nav named by its visible label. */
function FooterGroup({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <nav aria-labelledby={id}>
      <p id={id} className="type-eyebrow text-foreground">
        {label}
      </p>
      <ul className="mt-2 space-y-1.5 text-sm pointer-coarse:mt-0 pointer-coarse:space-y-0">
        {children}
      </ul>
    </nav>
  );
}

export function SiteFooter() {
  return (
    <footer className="text-muted-foreground border-t">
      <div className="max-w-wide mx-auto w-full px-4 py-6">
        <div className="grid grid-cols-2 gap-x-8 gap-y-6 sm:flex sm:gap-x-16">
          <FooterGroup id="site-footer-explore" label="Explore">
            {EXPLORE.map((entry) => (
              <li key={entry.href}>
                <Link href={entry.href} className={LINK_CLASS}>
                  {entry.label}
                </Link>
              </li>
            ))}
          </FooterGroup>
          <FooterGroup id="site-footer-deckwarden" label="Deckwarden">
            <li>
              <Link href="/legal" className={LINK_CLASS}>
                Legal
              </Link>
            </li>
            <li>
              <Link href="/privacy" className={LINK_CLASS}>
                Privacy
              </Link>
            </li>
            <li>
              {/* Email, not GitHub issues (P2.8 follow-up): no account needed, and
                  privacy/takedown requests shouldn't be public posts. Bug reports
                  still have the GitHub link next door. */}
              <a href="mailto:contact@deckwarden.gg" className={LINK_CLASS}>
                Contact
              </a>
            </li>
            <li>
              <a
                href="https://github.com/AlpenWarden/deckwarden"
                className={LINK_CLASS}
                rel="noreferrer"
                target="_blank"
              >
                GitHub
              </a>
            </li>
          </FooterGroup>
        </div>
        {/* The utility row: the credit, and the disclosure when there is one, each a line of its own. */}
        <div data-slot="footer-notices" className="mt-6 space-y-2 border-t pt-4 text-xs">
          <p className="max-w-reading">
            Card data and images courtesy of{" "}
            <a href="https://scryfall.com" className="underline" rel="noreferrer" target="_blank">
              Scryfall
            </a>
            . Deckwarden is unofficial Fan Content permitted under the Fan Content Policy. Not
            approved or endorsed by Wizards of the Coast.
          </p>
          {/* W7: the one-line disclosure exists only on the affiliate day (the
              owner's switch) — same build-time env that wraps the buy links. */}
          {process.env.NEXT_PUBLIC_TCGPLAYER_PARTNER_BASE && (
            <p className="max-w-reading">
              Some TCGplayer links are affiliate links. Deckwarden may earn a commission on
              qualifying purchases.
            </p>
          )}
        </div>
      </div>
    </footer>
  );
}
