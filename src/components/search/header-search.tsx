"use client";

/**
 * HeaderSearch (HEADER-SEARCH, the owner's ask of 2026-10-24 — the first
 * half of LATER row 111; the ⌘K palette half stays parked): a card search in
 * the site header, on every page that has the header. X2's NameSuggest over
 * GET /api/cards/suggest (every card, `scope="cards"`; rows link to
 * /cards/<id> with the type line as their detail), inside a real GET form
 * to /cards: Enter with no highlighted row, or the footer row "Show every
 * card matching “…”", opens the full results, and the form works before
 * hydration (the input is `name="q"`, which /cards reads, and NameSuggest
 * brings the invisible default button implicit submission needs).
 *
 * Caching intent: nothing new. The island asks nothing on page load: the
 * suggest route after typing (its own CDN header, `s-maxage=3600`), and
 * since SEARCH-EXAMPLES the static examples route on the first focus. It
 * reads no request data — only the path, through usePathname, as the nav
 * beside it does — so no page changes mode.
 *
 * The game: the open page's, read off `data-game` (pageGame) when the
 * reader focuses or types, never at render, so the server HTML has one
 * shape; Magic when the page names none. When that game has no rows for a
 * key, NameSuggest asks the other game once and shows its rows under a line
 * naming both by their short names (GAME_NAMES — never the adapter
 * registry, which every page would ship). Enter and the footer follow the game that answered the
 * text in the box: a hidden `game=optcg` rides along whenever One Piece is
 * the game, the answering one for this text or else the page's.
 *
 * Two layouts, one form (so one search landmark, "Cards", and one combobox,
 * "Search all cards"):
 * - md and up: the box sits inline before the account slot, growing to
 *   24 rem, h-9 inside the h-14 row. Below lg the Appearance label and the
 *   account name show as icons, so a 768 px row leaves the box about
 *   225 px (measured signed out). It is a container: under 10 rem the
 *   placeholder and the `/` keycap step aside and the icon stays, a floor
 *   for rows narrower than any measured.
 * - Below md: a 44 px search button in the right-hand cluster. A tap opens
 *   the same form as a full-width row laid OVER the header row (absolute,
 *   same height: nothing shifts), the input focused inside the tap —
 *   `flushSync` the open, then `.focus()` synchronously, because iOS raises
 *   the keyboard only for focus inside the gesture (Base UI's Dialog and
 *   Popover move focus a frame later). While it is open the header row's
 *   own controls are hidden (site-header.tsx), so Tab never lands under the
 *   row. Close, Esc with the popup shut, and a route change close it, and
 *   focus goes back to the search button. Closing keeps the text.
 *
 * `/` jumps to the box (and selects its text) from anywhere but the editor
 * routes, where `/` is the editor's own search (use-editor-hotkeys.ts): not
 * while typing in a field, not with a modifier, not inside an open dialog or
 * menu (isTextTarget). The keycap hint shows only where `/` works, and only
 * for a fine pointer.
 *
 * SEARCH-EXAMPLES: the box's empty state. The first focus asks GET
 * /api/cards/examples once (a static body, regenerated hourly: no request
 * runs a statement), and the popup offers the day's four searches while
 * the box holds fewer than two characters: the open page's game first,
 * each with its game's short name as the detail, each a link to its /cards
 * search. A failed ask leaves the box as it was, and the next focus asks
 * again. Still nothing on page load: the header renders the same HTML on
 * every page, every day.
 *
 * COMMANDER-DOOR (the owner's idea 4 of 2026-11-24): when the top
 * suggestion is a legal commander (or One Piece leader), the entry under it
 * reads "Build with <card name>" and opens a new deck with that card in
 * place; NameSuggest draws it, this file says where it may show
 * (`buildEntry`). Not on an editor path, the game picker included: the
 * new-deck page reads `?leader=` once per mount, so the link would open no
 * commander there, and the header reads the path alone, so it cannot tell
 * the picker from a draft (LATER.md has the row). Not for a game while a
 * commander pick is pending for it (a saved deck's "Browse commanders",
 * src/lib/decks/leader-pick-intent.ts): the entry would open a new deck
 * while the banner says the player is choosing for a saved one. The pick
 * is read per game, never by the page's game, because the rows shown may be
 * the other game's. It reads null on the server, so the header's HTML is
 * what it was. One Piece's words carry the card number (BUILD_ENTRY).
 */
import { SearchIcon } from "lucide-react";
import { usePathname } from "next/navigation";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { flushSync } from "react-dom";

import { isTextTarget } from "@/components/editor/use-editor-hotkeys";
import type { SwitchGame } from "@/components/game-switch";
import { NameSuggest, type NameExample } from "@/components/search/name-suggest";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { usePickIntent } from "@/lib/decks/leader-pick-intent";
import type { SearchExample } from "@/lib/search/examples";
import { nameKey } from "@/lib/search/name-key";
import { cn } from "@/lib/utils";

/** Tailwind's `md`: the inline box from here up, the phone's button and row below it. */
const WIDE_QUERY = "(width >= 48rem)";

const OTHER_GAME: Record<SwitchGame, SwitchGame> = { mtg: "optcg", optcg: "mtg" };

/**
 * The games as the fallback line names them: "No Magic cards match. 3 One
 * Piece cards." GameSwitch's labels are the full names ("Magic: The
 * Gathering"), whose colon reads badly inside a sentence; the tiles' short
 * labels live beside the adapter registry, which the header must not ship.
 */
const GAME_NAMES: Record<SwitchGame, string> = { mtg: "Magic", optcg: "One Piece" };

/**
 * COMMANDER-DOOR: each game's build entry, and whether its words carry the
 * card's printed id. One Piece's leaders share names (17 are Monkey.D.Luffy),
 * so its entry reads "Build with Monkey.D.Luffy (OP01-003)"; a Magic name is
 * one card. The adapters hold the same fact as `display.idBadge`, and the
 * header must not ship them (GAME_NAMES above): header-search.test.tsx pins
 * this constant against the registry.
 */
export const BUILD_ENTRY: Record<SwitchGame, { withKey: boolean }> = {
  mtg: { withKey: false },
  optcg: { withKey: true },
};

/**
 * The input's look: ui/input.tsx's recipe (the edge token, the focus ring,
 * 16 px text on phones so iOS never zooms in, the 44 px coarse floor) at
 * h-9, with room for the icon on the left and the keycap on the right.
 */
const INPUT_CLASS =
  "h-9 w-full min-w-0 rounded-lg border border-(--border-control) bg-card py-1 pr-2.5 pl-8 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:pr-8 md:text-sm dark:bg-input/30 pointer-coarse:min-h-11 @max-[10rem]/search:placeholder:text-transparent";

/** The editor routes (/decks/new, /decks/[id]/edit), where `/` belongs to the editor. */
export function isEditorPath(pathname: string | null): boolean {
  return pathname === "/decks" || (pathname?.startsWith("/decks/") ?? false);
}

/**
 * The open page's game: `data-game` on `#main` (the indexes, the hubs, a
 * card, a deck's share page) or on an ancestor of it (the editor's root);
 * null when the page names none. Never an element inside it: on /account
 * and /u/ the first one is a deck tile, whose game is that deck's, not the
 * page's.
 */
export function pageGame(): SwitchGame | null {
  const game = document.getElementById("main")?.closest("[data-game]")?.getAttribute("data-game");
  return game === "mtg" || game === "optcg" ? game : null;
}

/** The form's `q` input (NameSuggest's), looked up when a key or a tap needs it. */
function searchInput(form: HTMLFormElement | null): HTMLInputElement | null {
  const field = form?.elements.namedItem("q");
  return field instanceof HTMLInputElement ? field : null;
}

export function HeaderSearch() {
  const pathname = usePathname();
  const onEditor = isEditorPath(pathname);
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const [text, setText] = useState("");
  /** The open page's game, as last read (focus, typing). */
  const [game, setGame] = useState<SwitchGame>("mtg");
  /** The last answer's key and the game whose rows it showed. */
  const [answered, setAnswered] = useState<{ key: string; game: SwitchGame } | null>(null);
  /** Phones: the search row is laid over the header row. */
  const [open, setOpen] = useState(false);
  /** The day's examples, once the first focus has asked for them (SEARCH-EXAMPLES). */
  const [examples, setExamples] = useState<readonly SearchExample[]>([]);
  const examplesAsked = useRef(false);

  // A route change closes the row while rendering (no effect, no extra
  // paint), and remembers that it did so the focus can follow it.
  const [route, setRoute] = useState({ path: pathname, closedRow: false });
  if (route.path !== pathname) {
    setRoute({ path: pathname, closedRow: open });
    if (open) setOpen(false);
  }
  useEffect(() => {
    if (!route.closedRow) return;
    // Focus was in the row (or fell to the body when it hid): back to the button.
    const active = document.activeElement;
    if (!active || active === document.body || formRef.current?.contains(active)) {
      buttonRef.current?.focus();
    }
  }, [route]);

  useEffect(() => {
    if (onEditor) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      if (isTextTarget(e.target)) return;
      const input = searchInput(formRef.current);
      if (!input) return;
      e.preventDefault(); // or the slash would land in the box
      const wide = typeof window.matchMedia !== "function" || window.matchMedia(WIDE_QUERY).matches;
      if (!wide) flushSync(() => setOpen(true));
      input.focus();
      input.select();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onEditor]);

  const readGame = () => setGame(pageGame() ?? "mtg");

  /** The examples are asked for once; a failure lets the next focus ask again. */
  const askExamples = () => {
    if (examplesAsked.current) return;
    examplesAsked.current = true;
    void (async () => {
      try {
        const res = await fetch("/api/cards/examples");
        if (!res.ok) throw new Error(`Examples failed (${res.status})`);
        const json = (await res.json()) as { examples?: SearchExample[] };
        setExamples(Array.isArray(json.examples) ? json.examples : []);
      } catch {
        examplesAsked.current = false;
      }
    })();
  };

  /** The page's game first, each with its game's short name as the row's detail. */
  const shownExamples = useMemo<NameExample[]>(
    () =>
      [...examples]
        .sort((a, b) => Number(b.game === game) - Number(a.game === game))
        .map((example) => ({
          text: example.text,
          href: example.href,
          detail: GAME_NAMES[example.game],
        })),
    [examples, game],
  );

  // COMMANDER-DOOR: where the top row may get its build entry. A game is
  // left out while a pick is pending for it, and nothing is offered on an
  // editor path. Null on the server and until hydration, where it changes
  // nothing: the entry needs an answer, and an answer needs a typed name.
  const magicPick = usePickIntent("mtg") !== null;
  const onePiecePick = usePickIntent("optcg") !== null;
  const buildEntry = useMemo(() => {
    if (onEditor) return undefined;
    return {
      ...(magicPick ? {} : { mtg: BUILD_ENTRY.mtg }),
      ...(onePiecePick ? {} : { optcg: BUILD_ENTRY.optcg }),
    };
  }, [onEditor, magicPick, onePiecePick]);

  /** The tap that opens the row focuses its input in the same task (iOS keyboard). */
  const openRow = () => {
    flushSync(() => setOpen(true));
    searchInput(formRef.current)?.focus();
  };

  const closeRow = () => {
    flushSync(() => setOpen(false));
    buttonRef.current?.focus();
  };

  // A followed link in the popup closes the row (its clicks bubble here
  // through the portal, React's tree). An example opens /cards?q=…, which
  // from /cards is the same path, so the route-change close above never
  // sees it; a new-tab click keeps the row.
  const onClick = (e: MouseEvent<HTMLFormElement>) => {
    if (!open || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (e.target instanceof Element && e.target.closest("a[href]")) closeRow();
  };

  // Esc with the popup shut closes the row — before Base UI's own Esc, which
  // would clear the text. With the popup open, Esc is the popup's.
  const onKeyDownCapture = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== "Escape" || !open) return;
    if (e.target instanceof Element && e.target.getAttribute("aria-expanded") === "true") return;
    e.preventDefault();
    e.stopPropagation();
    closeRow();
  };

  const submitGame = answered !== null && answered.key === nameKey(text) ? answered.game : game;

  return (
    <>
      <form
        ref={formRef}
        id={formId}
        role="search"
        aria-label="Cards"
        action="/cards"
        method="get"
        data-slot="header-search"
        data-search-open={open ? "" : undefined}
        onFocus={() => {
          readGame();
          askExamples();
        }}
        onKeyDownCapture={onKeyDownCapture}
        onClick={onClick}
        className={cn(
          "group/search @container/search min-w-0 items-center gap-2",
          open ? "bg-background visible absolute inset-0 z-10 flex px-4" : "hidden",
          "md:static md:z-auto md:mr-2 md:flex md:max-w-sm md:flex-1 md:bg-transparent md:px-0",
        )}
      >
        <div className="relative min-w-0 flex-1">
          <SearchIcon
            aria-hidden
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
          />
          <NameSuggest
            game={game}
            scope="cards"
            rowHref={{ prefix: "/cards/", key: "id" }}
            detail="type"
            name="q"
            value={text}
            onValueChange={(next) => {
              setText(next);
              readGame();
            }}
            footerNoun="card"
            placeholder="Search all cards…"
            aria-label="Search all cards"
            inputClassName={INPUT_CLASS}
            fallback={{ game: OTHER_GAME[game], names: GAME_NAMES }}
            onAnswer={setAnswered}
            examples={shownExamples}
            buildEntry={buildEntry}
          />
          {!onEditor && (
            <Kbd
              aria-hidden
              data-slot="header-search-hint"
              className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 max-md:hidden pointer-coarse:hidden group-focus-within/search:hidden @max-[10rem]/search:hidden"
            >
              /
            </Kbd>
          )}
        </div>
        {submitGame === "optcg" && <input type="hidden" name="game" value="optcg" />}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Close search"
          className="md:hidden"
          onClick={closeRow}
        >
          Close
        </Button>
      </form>
      <Button
        ref={buttonRef}
        type="button"
        variant="ghost"
        size="icon"
        aria-label="Search all cards"
        aria-expanded={open}
        aria-controls={formId}
        className={cn("md:hidden", open && "invisible")}
        onClick={openRow}
      >
        <SearchIcon />
      </Button>
    </>
  );
}
