/**
 * The site shell (R1b): pins the header contract the (site) layout renders
 * on every public page — a banner landmark, the nav links and their
 * targets, "My decks" as /account for everyone (X1 — the same href signed
 * out and signed in, so the nav reads no session), the account slot's two
 * shapes, the account menu with the name row first (X1 — a link to /account
 * that scrolls to the top in the same click), the phone Menu (opens, lists
 * every link, Escape closes it and focus returns to the trigger), and
 * exactly one appearance control (Collection opens its own page since
 * COLLECTION-PAGE, the owner's decision 11; the other three sections are
 * /account's). The session is mocked at the Better Auth
 * client: the header never touches request data, so this is the only place
 * the signed-in shape is provable (the browser pane is signed out on prod).
 * X5: the slot's picture is UserAvatar at 24 px (the chosen picture, the
 * first-code-point initial), card art's credit is one quiet line under the
 * name row, and "Public profile ↗" appears once the session carries a
 * username (REC-5). The negative smoke pins ride along: no header string may read "Staples",
 * "Budget", "Top finishes", "You own" or link a hub.
 * U8: the entry naming the open page carries `aria-current="page"` (Build,
 * My decks, and Browse on its six indexes, with the menu's own entry), and
 * only that one; home, hubs, card, event and deck pages name none.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({
  current: null as null | {
    user: { name: string; image: string | null; avatar?: unknown; username?: string | null };
  },
  signOut: vi.fn(),
  refresh: vi.fn(),
  pathname: "/",
}));

vi.mock("@/lib/auth-client", () => ({
  authClient: {
    useSession: () => ({ data: session.current, isPending: false, error: null }),
    signOut: session.signOut,
  },
}));

// The account menu's sign-out hook refreshes through the app router; the
// nav reads the open path (U8).
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: session.refresh, push: vi.fn() }),
  usePathname: () => session.pathname,
}));

import { SiteHeader } from "./site-header";
import { BROWSE_LINKS } from "./site-nav";
import { navLinkClass } from "./site-nav-link";

/** Base UI menu triggers open on the pointer sequence, not a bare click. */
function open(trigger: HTMLElement) {
  fireEvent.pointerDown(trigger, { pointerType: "mouse", button: 0 });
  fireEvent.mouseDown(trigger, { button: 0 });
  fireEvent.click(trigger, { button: 0 });
}

/** jsdom cannot navigate: swallow a followed link's default action, after every handler has run. */
const stayOnPage = (event: Event) => event.preventDefault();

describe("SiteHeader", () => {
  beforeEach(() => {
    session.current = null;
    session.pathname = "/";
    session.signOut.mockReset();
    session.refresh.mockReset();
    document.addEventListener("click", stayOnPage);
  });

  afterEach(() => {
    document.removeEventListener("click", stayOnPage);
    vi.restoreAllMocks();
  });

  it("is a banner with the mark, Build, Browse, My decks, Sign in, and one appearance control", () => {
    render(<SiteHeader />);
    const banner = screen.getByRole("banner");
    expect(screen.getByRole("link", { name: "Deckwarden" }).getAttribute("href")).toBe("/");
    expect(screen.getByRole("link", { name: "Build" }).getAttribute("href")).toBe("/decks/new");
    expect(screen.getByRole("button", { name: "Browse" })).toBeTruthy();
    // X1: /account for a guest too — signed out, that page is sign-in with this browser's decks.
    expect(screen.getByRole("link", { name: "My decks" }).getAttribute("href")).toBe("/account");
    // The header's own Sign in stays plain: no return path (the guest branch is router-free).
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/account");
    // The old guest target (home's section, by hash) is gone from the header.
    expect(banner.innerHTML).not.toContain("your-decks");
    expect(screen.getAllByRole("button", { name: "Appearance" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Menu" })).toBeTruthy();
    expect(banner.textContent).not.toMatch(/Staples|Budget|Top finishes|You own|USD/);
    expect(banner.innerHTML).not.toMatch(/href="\/c\//);
  });

  it("below 360 px the mark stands alone, a 44 px target on touch, so the guest row fits a phone (LATER row 250); the search button takes Appearance's slot below md (HEADER-SEARCH)", () => {
    render(<SiteHeader />);
    const mark = screen.getByRole("link", { name: "Deckwarden" });
    expect(mark.className).toContain(
      "pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:justify-center",
    );
    const word = within(mark).getByText("Deckwarden");
    expect(word.className).toBe(
      "font-display text-lg font-semibold tracking-tight @max-[22.5rem]/site:hidden",
    );
    // The link is named by its aria-label, so the hidden wordmark takes no name with it.
    expect(mark.getAttribute("aria-label")).toBe("Deckwarden");
    // HEADER-SEARCH: the Appearance trigger hides below md (the phone Menu carries its
    // items) and reads as its icon below lg, where the card search needs the room.
    const appearance = screen.getByRole("button", { name: "Appearance" });
    expect(appearance.className).toContain("max-md:hidden");
    expect(within(appearance).getByText("Appearance").className).toBe("max-lg:sr-only");
  });

  it("HEADER-SEARCH: the phone Menu ends with the Appearance items, the theme choices and Background art", async () => {
    render(<SiteHeader />);
    open(screen.getByRole("button", { name: "Menu" }));
    const menu = await screen.findByRole("menu", { name: "Menu" });
    const group = within(menu).getByRole("group", { name: "Appearance" });
    expect(
      within(group)
        .getAllByRole("menuitemradio")
        .map((item) => item.textContent),
    ).toEqual(["Dark", "Light", "System"]);
    expect(within(group).getByRole("menuitemcheckbox", { name: "Background art" })).toBeTruthy();
  });

  it("HEADER-SEARCH: one card search opens the right-hand cluster: the Cards landmark around the Search all cards box, then the phone's Search all cards button, then the account slot", () => {
    render(<SiteHeader />);
    const banner = screen.getByRole("banner");
    expect(within(banner).getAllByRole("search")).toHaveLength(1);
    const search = within(banner).getByRole("search", { name: "Cards" });
    expect(search.getAttribute("action")).toBe("/cards");
    expect(search.getAttribute("method")).toBe("get");
    const box = within(search).getByRole("combobox", { name: "Search all cards" });
    expect(box.getAttribute("name")).toBe("q");
    const button = within(banner).getByRole("button", { name: "Search all cards" });
    expect(button.className).toContain("md:hidden");
    const cluster = search.parentElement!;
    expect([...cluster.children].slice(0, 3)).toEqual([
      search,
      button,
      screen.getByRole("link", { name: "Sign in" }),
    ]);
    // The row frames the phone's search row and hides its own children while it is open.
    const row = banner.firstElementChild!;
    expect(cluster.parentElement).toBe(row);
    expect(row.className).toContain("relative");
    expect(row.className).toContain("max-md:[&:has([data-search-open])>*]:invisible");
    // Nothing is asked of the page at render: no game param, the row shut.
    expect(search.querySelector('input[name="game"]')).toBeNull();
    expect(search.hasAttribute("data-search-open")).toBe(false);
  });

  it("HEADER-SEARCH: the phone's button opens the search row with its box focused in the same tap; Close hands focus back", () => {
    render(<SiteHeader />);
    const banner = screen.getByRole("banner");
    const button = within(banner).getByRole("button", { name: "Search all cards" });
    const search = within(banner).getByRole("search", { name: "Cards" });
    fireEvent.click(button);
    expect(document.activeElement).toBe(within(search).getByRole("combobox"));
    expect(search.hasAttribute("data-search-open")).toBe(true);
    expect(banner.firstElementChild!.matches(":has([data-search-open])")).toBe(true);
    fireEvent.click(within(search).getByRole("button", { name: "Close search" }));
    expect(search.hasAttribute("data-search-open")).toBe(false);
    expect(document.activeElement).toBe(button);
  });

  it("the header's row is h-14 over a hairline, and --site-header-height mirrors the pair for the editor's root (2026-10-17)", () => {
    render(<SiteHeader />);
    const banner = screen.getByRole("banner");
    expect(banner.className).toContain("border-b");
    expect(banner.firstElementChild!.className).toContain("h-14");
    const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
    expect(css).toContain("--site-header-height: calc(3.5rem + 1px);");
  });

  it("the appearance menu carries the Background art switch on every page (R2) — the editor routes included since 2026-10-17", async () => {
    render(<SiteHeader />);
    open(screen.getByRole("button", { name: "Appearance" }));
    const menu = await screen.findByRole("menu", { name: "Appearance" });
    expect(within(menu).getByRole("menuitemcheckbox", { name: "Background art" })).toBeTruthy();
  });

  it("Browse opens a menu of the six indexes as links (X4b: Sets after Cards)", async () => {
    render(<SiteHeader />);
    open(screen.getByRole("button", { name: "Browse" }));
    const menu = await screen.findByRole("menu", { name: "Browse" });
    const hrefs = within(menu)
      .getAllByRole("menuitem")
      .map((item) => [item.textContent, item.getAttribute("href")]);
    expect(hrefs).toEqual([
      ["Commanders", "/commanders"],
      ["Leaders", "/leaders"],
      ["Cards", "/cards"],
      ["Sets", "/sets"],
      ["Precons", "/precons"],
      ["Tournaments", "/tournaments"],
    ]);
  });

  it("signed in: the slot is a menu button named after the user, My decks goes to /account, no Sign in", () => {
    session.current = { user: { name: "Bobandis6", image: null } };
    render(<SiteHeader />);
    // W3 (WAVE2.md D1): the slot became a real <button> menu trigger.
    const trigger = screen.getByRole("button", { name: "Bobandis6" });
    expect(trigger.tagName).toBe("BUTTON");
    expect(screen.getByRole("link", { name: "My decks" }).getAttribute("href")).toBe("/account");
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
    expect(screen.getByText("B")).toBeTruthy(); // the initial fallback
  });

  it("the account menu: the name row, three /account sections and the collection's own page as links, then Sign out (D1; COLLECTION-PAGE)", async () => {
    session.current = { user: { name: "Bobandis6", image: null } };
    render(<SiteHeader />);
    open(screen.getByRole("button", { name: "Bobandis6" }));
    // Base UI names the popup after its trigger — the user's name.
    const menu = await screen.findByRole("menu", { name: "Bobandis6" });
    const items = within(menu)
      .getAllByRole("menuitem")
      .map((item) => [item.textContent, item.getAttribute("href")]);
    expect(items).toEqual([
      // X1 (WAVE3.md D1): the name alone, a link — no hash, so it is the top of the page.
      ["Bobandis6", "/account"],
      ["My decks", "/account#decks"],
      ["Bookmarks", "/account#bookmarks"],
      ["Collection", "/collection"],
      ["Profile & settings", "/account#settings"],
      ["Sign out", null],
    ]);
    expect(within(menu).getAllByRole("menuitem")[0].tagName).toBe("A");
  });

  it("X5: the 24 px UserAvatar, the first code point, no credit line without card art", async () => {
    session.current = { user: { name: "🦊 Fox", image: null, avatar: null } };
    render(<SiteHeader />);
    const trigger = screen.getByRole("button", { name: "🦊 Fox" });
    const avatar = trigger.querySelector('[data-slot="avatar"]')!;
    expect(avatar.className).toContain("size-6");
    expect(avatar.getAttribute("aria-hidden")).toBe("true");
    expect(within(trigger).getByText("🦊")).toBeTruthy(); // charAt(0) would split it
    open(trigger);
    const menu = await screen.findByRole("menu", { name: "🦊 Fox" });
    expect(within(menu).queryByText(/Picture:/)).toBeNull();
  });

  it("X5: card art's credit is one quiet line under the name row — text, not an item", async () => {
    session.current = {
      user: {
        name: "Bobandis6",
        image: null,
        avatar: {
          kind: "art",
          printingId: "1b59533a-3e16-4ab4-9b7a-4bd6a5d1f2d6",
          cardName: "Sol Ring",
          artist: "Mark Tedin",
        },
      },
    };
    render(<SiteHeader />);
    open(screen.getByRole("button", { name: "Bobandis6" }));
    const menu = await screen.findByRole("menu", { name: "Bobandis6" });
    const credit = within(menu).getByText(
      "Picture: Sol Ring · Art: Mark Tedin · ™ & © Wizards of the Coast",
    );
    expect(credit.closest('[role="menuitem"]')).toBeNull();
    // Right under the name row: the next element after it.
    const nameRow = within(menu).getAllByRole("menuitem")[0];
    expect(nameRow.nextElementSibling).toBe(credit);
  });

  it("X5 (REC-5): 'Public profile ↗' once the session carries a username", async () => {
    session.current = { user: { name: "Bobandis6", image: null, username: "bobandis6" } };
    render(<SiteHeader />);
    open(screen.getByRole("button", { name: "Bobandis6" }));
    const menu = await screen.findByRole("menu", { name: "Bobandis6" });
    const items = within(menu)
      .getAllByRole("menuitem")
      .map((item) => [item.textContent, item.getAttribute("href")]);
    expect(items).toEqual([
      ["Bobandis6", "/account"],
      ["My decks", "/account#decks"],
      ["Bookmarks", "/account#bookmarks"],
      ["Collection", "/collection"],
      ["Profile & settings", "/account#settings"],
      ["Public profile ↗", "/u/bobandis6"],
      ["Sign out", null],
    ]);
  });

  it("the name row scrolls to the very top in the same click, every time (X1)", async () => {
    // jsdom has no scrollTo; the mechanism is what is pinned here (the landing
    // itself was measured in a real browser — see landAtTop).
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    session.current = { user: { name: "Bobandis6", image: null } };
    render(<SiteHeader />);
    for (const expectedCalls of [1, 2]) {
      open(screen.getByRole("button", { name: "Bobandis6" }));
      const menu = await screen.findByRole("menu", { name: "Bobandis6" });
      fireEvent.click(within(menu).getByRole("menuitem", { name: "Bobandis6" }));
      expect(scrollTo).toHaveBeenCalledTimes(expectedCalls);
      expect(scrollTo).toHaveBeenLastCalledWith({ top: 0, left: 0, behavior: "instant" });
      // closeOnClick: the menu is gone before the second round opens it again.
      await waitFor(() => expect(screen.queryByRole("menu", { name: "Bobandis6" })).toBeNull());
    }
  });

  it("a modified click on the name row leaves this page where it is (it opens a tab)", async () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    session.current = { user: { name: "Bobandis6", image: null } };
    render(<SiteHeader />);
    open(screen.getByRole("button", { name: "Bobandis6" }));
    const menu = await screen.findByRole("menu", { name: "Bobandis6" });
    const row = within(menu).getByRole("menuitem", { name: "Bobandis6" });
    fireEvent.click(row, { metaKey: true });
    fireEvent.click(row, { ctrlKey: true });
    fireEvent.click(row, { shiftKey: true });
    fireEvent.click(row, { button: 1 });
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("the section links do not scroll to the top — they land on their sections", async () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    session.current = { user: { name: "Bobandis6", image: null } };
    render(<SiteHeader />);
    open(screen.getByRole("button", { name: "Bobandis6" }));
    const menu = await screen.findByRole("menu", { name: "Bobandis6" });
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Profile & settings" }));
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("Sign out signs out and refreshes; a failure keeps the menu open with the retry copy", async () => {
    session.current = { user: { name: "Bobandis6", image: null } };
    // First click fails (the menu must stay open), second succeeds.
    session.signOut
      .mockResolvedValueOnce({ data: null, error: { status: 500 } })
      .mockResolvedValueOnce({ data: { success: true }, error: null });
    render(<SiteHeader />);
    open(screen.getByRole("button", { name: "Bobandis6" }));
    const menu = await screen.findByRole("menu", { name: "Bobandis6" });

    open(within(menu).getByRole("menuitem", { name: "Sign out" }));
    await screen.findByRole("menuitem", { name: "Couldn't sign out. Try again" });
    expect(screen.getByRole("menu", { name: "Bobandis6" })).toBeTruthy();
    expect(session.refresh).not.toHaveBeenCalled();

    open(screen.getByRole("menuitem", { name: "Couldn't sign out. Try again" }));
    await waitFor(() => expect(session.refresh).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Bobandis6" })).toBeNull());
  });

  it("the phone menu lists every nav link, Escape closes it and focus returns to the trigger", async () => {
    render(<SiteHeader />);
    const trigger = screen.getByRole("button", { name: "Menu" });
    open(trigger);
    // Base UI names a popup after its trigger via aria-labelledby.
    const menu = await screen.findByRole("menu", { name: "Menu" });
    const hrefs = within(menu)
      .getAllByRole("menuitem")
      .map((item) => [item.textContent, item.getAttribute("href")]);
    expect(hrefs).toEqual([
      ["Build", "/decks/new"],
      ["Commanders", "/commanders"],
      ["Leaders", "/leaders"],
      ["Cards", "/cards"],
      ["Sets", "/sets"],
      ["Precons", "/precons"],
      ["Tournaments", "/tournaments"],
      ["My decks", "/account"],
    ]);
    fireEvent.keyDown(document.activeElement ?? menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Menu" })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  /** Everything in the header marked as the open page, by accessible text. */
  const currentEntries = () =>
    Array.from(screen.getByRole("banner").querySelectorAll("[aria-current]")).map((el) => [
      el.textContent,
      el.getAttribute("aria-current"),
    ]);

  it("U8: the open page's entry carries aria-current and the foreground ink; home names none", () => {
    expect(navLinkClass).toContain("aria-[current=page]:text-foreground");
    render(<SiteHeader />);
    expect(currentEntries()).toEqual([]);
  });

  it.each([
    ["/decks/new", "Build"],
    ["/account", "My decks"],
  ])("U8: %s marks %s, and nothing else", (pathname, label) => {
    session.pathname = pathname;
    render(<SiteHeader />);
    expect(currentEntries()).toEqual([[label, "page"]]);
    expect(screen.getByRole("link", { name: label }).className).toContain(
      "aria-[current=page]:text-foreground",
    );
  });

  it.each(BROWSE_LINKS.map((entry) => [entry.href, entry.label]))(
    "U8: %s marks the Browse trigger, and its menu marks %s",
    async (pathname, label) => {
      session.pathname = pathname;
      render(<SiteHeader />);
      const browse = screen.getByRole("button", { name: "Browse" });
      expect(currentEntries()).toEqual([["Browse", "page"]]);
      open(browse);
      const menu = await screen.findByRole("menu", { name: "Browse" });
      const marked = within(menu)
        .getAllByRole("menuitem")
        .filter((item) => item.hasAttribute("aria-current"))
        .map((item) => [item.textContent, item.getAttribute("aria-current")]);
      expect(marked).toEqual([[label, "page"]]);
    },
  );

  it.each([
    "/c/atraxa-praetors-voice",
    "/l/op01-001",
    "/cards/abc",
    "/tournaments/42",
    "/d/x1",
    // The editor of a saved deck (the header stands there since 2026-10-17): Build
    // opens a NEW deck, so it is not the open page here; a draft's /decks/new is.
    "/decks/abc12345/edit",
  ])("U8: %s (a hub, card, event, deck or editor page) names no entry", (pathname) => {
    session.pathname = pathname;
    render(<SiteHeader />);
    expect(currentEntries()).toEqual([]);
  });

  it("U8: the phone menu marks the open page's entry too", async () => {
    session.pathname = "/sets";
    render(<SiteHeader />);
    open(screen.getByRole("button", { name: "Menu" }));
    const menu = await screen.findByRole("menu", { name: "Menu" });
    const marked = within(menu)
      .getAllByRole("menuitem")
      .filter((item) => item.hasAttribute("aria-current"))
      .map((item) => [item.textContent, item.getAttribute("aria-current")]);
    expect(marked).toEqual([["Sets", "page"]]);
  });
});
