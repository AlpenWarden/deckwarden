/**
 * Focus keeps its place when the control that held it goes away (LATER rows
 * 560 and 565; the owner's word of 2026-12-10: "build the focus rule").
 *
 * A row's button gives way to a mark once its action lands ("In deck ✓",
 * "In Maybe", "All pieces in deck ✓"), a Save link leaves once it is pressed,
 * and a second later the refreshed list drops the row altogether. Each time
 * the browser left focus on the page itself, so a keyboard or screen-reader
 * user lost their place in the panel. One rule covers all of them:
 *
 *   focus lands on what took the control's place.
 *
 * In order: whatever stands in the same slot of the same row (the mark, or
 * the control itself when a failed action brings it back); else that row's
 * first control (a Save link's own control, the one it sat beside); else,
 * when the row itself has left, the same slot of the row now at its position
 * in the same list; else the panel's fallback, or its first control.
 *
 * The markup says where things stand, and nothing else is needed from a row:
 *
 *   data-focus-list   on a list of rows (a row outside any list is its own)
 *   data-focus-row    on a row, a key that survives a re-render
 *   data-focus-slot   on a control that can give way AND on what replaces it;
 *                     a mark also takes tabIndex -1 so it can hold focus
 *   data-focus-fallback on the element a panel with no row left falls to
 *
 * `keepFocus` remembers the last place focus or a press was inside the
 * container and gives it up the moment the person takes focus elsewhere: a
 * focus outside, or any pointer press. After every change inside the
 * container it looks once: only when focus has fallen to the page does it
 * move, so it never takes focus from where a person put it. A slot whose
 * control is merely disabled (an action in flight) is waited for.
 *
 * A place reached with a pointer is kept more narrowly: focus goes to what
 * stands in the same slot of the same row and nowhere else. A person who
 * clicked Add has no focus to lose, and focus they cannot see on the next
 * row's button would turn a Space press meant to scroll into an add; a text
 * field focused behind a tap would raise a phone's keyboard.
 */

export const FOCUS_LIST = "data-focus-list";
export const FOCUS_ROW = "data-focus-row";
export const FOCUS_SLOT = "data-focus-slot";
export const FOCUS_FALLBACK = "data-focus-fallback";

/** A mark that can hold focus draws the ring a control draws. */
export const FOCUS_MARK_CLASS =
  "rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

export interface FocusPlace {
  /** The row's list, or null for a row outside any list. */
  list: string | null;
  row: string;
  /** The slot the element stood in, or null for any other control of the row. */
  slot: string | null;
  /** The row's position in its list when focus was last there. */
  index: number;
}

const CANDIDATES = "a[href], button, input, select, textarea, [tabindex]";

/** Whether an element can take focus now: there, enabled and not hidden away. */
function usable(el: Element): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (el.matches(":disabled") || el.getAttribute("aria-disabled") === "true") return false;
  if (el instanceof HTMLInputElement && el.type === "hidden") return false;
  return el.closest("[hidden], [inert]") === null;
}

/** The first control of a subtree a Tab press would reach. */
function firstTabbable(root: Element): HTMLElement | null {
  for (const el of root.querySelectorAll(CANDIDATES)) {
    if (usable(el) && el.tabIndex >= 0) return el;
  }
  return null;
}

const listOf = (row: Element): string | null =>
  row.closest(`[${FOCUS_LIST}]`)?.getAttribute(FOCUS_LIST) ?? null;

/** The container's rows of one list, in document order. */
function rowsOf(container: HTMLElement, list: string | null): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(`[${FOCUS_ROW}]`)].filter(
    (row) => listOf(row) === list,
  );
}

/** Where an element stands, or null when it is in no row of the container. */
export function placeOf(container: HTMLElement, el: Element): FocusPlace | null {
  const row = el.closest<HTMLElement>(`[${FOCUS_ROW}]`);
  if (!row || !container.contains(row)) return null;
  const slot = el.closest(`[${FOCUS_SLOT}]`);
  const list = listOf(row);
  return {
    list,
    row: row.getAttribute(FOCUS_ROW) ?? "",
    slot: slot && row.contains(slot) ? slot.getAttribute(FOCUS_SLOT) : null,
    index: rowsOf(container, list).indexOf(row),
  };
}

/**
 * What stands at a place now, by the rule above: the element to focus, "wait"
 * when the slot's control is there but disabled, or null when nothing can
 * take focus.
 */
export function standIn(container: HTMLElement, place: FocusPlace): HTMLElement | "wait" | null {
  const rows = rowsOf(container, place.list);
  const inRow = (row: HTMLElement): HTMLElement | "wait" | null => {
    if (place.slot !== null) {
      const held = [...row.querySelectorAll<HTMLElement>(`[${FOCUS_SLOT}]`)].find(
        (el) => el.getAttribute(FOCUS_SLOT) === place.slot,
      );
      if (held) return usable(held) ? held : "wait";
    }
    return firstTabbable(row);
  };
  const same = rows.find((row) => row.getAttribute(FOCUS_ROW) === place.row);
  const row = same ?? rows[Math.min(Math.max(place.index, 0), rows.length - 1)];
  const found = row ? inRow(row) : null;
  if (found) return found;
  const fallback = container.querySelector<HTMLElement>(`[${FOCUS_FALLBACK}]`);
  return fallback && usable(fallback) ? fallback : firstTabbable(container);
}

/**
 * Keep focus inside `container` by the rule above; returns the undo. A plain
 * function, so a panel hands it to its root as a ref (`focusKeeperRef`).
 */
export function keepFocus(container: HTMLElement): () => void {
  const doc = container.ownerDocument;
  let last: FocusPlace | null = null;
  // Whether the last thing the person did was a pointer press (a key since
  // then says otherwise), and whether `last` was reached that way.
  let pointing = false;
  let lastByPointer = false;

  const remember = (event: Event) => {
    const target = event.target;
    last =
      target instanceof Element && container.contains(target) ? placeOf(container, target) : null;
    lastByPointer = pointing;
  };
  const onPointerDown = () => {
    pointing = true;
    last = null;
  };
  const onKeyDown = () => {
    pointing = false;
  };
  const look = () => {
    if (!last) return;
    const active = doc.activeElement;
    const lost =
      !active || active === doc.body || active === doc.documentElement || !active.isConnected;
    if (!lost) return;
    const next = standIn(container, last);
    if (!next || next === "wait") return;
    if (lastByPointer) {
      const sameSlot =
        last.slot !== null &&
        next.getAttribute(FOCUS_SLOT) === last.slot &&
        next.closest(`[${FOCUS_ROW}]`)?.getAttribute(FOCUS_ROW) === last.row;
      if (!sameSlot) return;
    }
    next.focus({ preventScroll: true });
  };

  // Focus anywhere: inside a row it is the new place, anywhere else the place
  // is given up. A pointer press gives it up too; the click behind it names
  // the place again (Safari and touch browsers do not focus a pressed button).
  doc.addEventListener("focusin", remember, true);
  doc.addEventListener("pointerdown", onPointerDown, true);
  doc.addEventListener("keydown", onKeyDown, true);
  container.addEventListener("click", remember, true);
  const observer = new MutationObserver(look);
  observer.observe(container, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["disabled", "aria-disabled", "hidden"],
  });

  return () => {
    observer.disconnect();
    doc.removeEventListener("focusin", remember, true);
    doc.removeEventListener("pointerdown", onPointerDown, true);
    doc.removeEventListener("keydown", onKeyDown, true);
    container.removeEventListener("click", remember, true);
  };
}

/** `ref={focusKeeperRef}` on a panel's root: kept while it is mounted. */
export function focusKeeperRef(container: HTMLElement | null): (() => void) | undefined {
  return container ? keepFocus(container) : undefined;
}
