/**
 * The focus rule (LATER rows 560 and 565): focus lands on what took the
 * control's place. The pure half (`placeOf`, `standIn`) against small pieces
 * of markup, then `keepFocus` through the sequences the panels produce: a
 * button that gives way to a mark, a control disabled while its action is in
 * flight, an action that fails, a refreshed list that drops the row, a Save
 * link that leaves, and a person who has taken focus elsewhere.
 */
import { afterEach, describe, expect, it } from "vitest";

import { keepFocus, placeOf, standIn } from "./focus-keeper";

const undo: (() => void)[] = [];
afterEach(() => {
  for (const stop of undo.splice(0)) stop();
  document.body.innerHTML = "";
});

function mount(html: string): HTMLElement {
  const container = document.createElement("div");
  container.innerHTML = html;
  document.body.appendChild(container);
  return container;
}
const kept = (container: HTMLElement) => undo.push(keepFocus(container));
/** MutationObserver callbacks are microtasks; a turn of the loop lets them run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const q = <T extends HTMLElement = HTMLElement>(root: ParentNode, selector: string) =>
  root.querySelector<T>(selector)!;
const key = (el: Element, name = "Enter") =>
  el.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
const pointer = (el: Element) => el.dispatchEvent(new Event("pointerdown", { bubbles: true }));

const LIST = `
  <button id="outside">Refresh</button>
  <ul data-focus-list="suggestions">
    <li data-focus-row="a"><button class="open">Open A</button><button data-focus-slot="add">Add A</button></li>
    <li data-focus-row="b"><button class="open">Open B</button><button data-focus-slot="add">Add B</button></li>
    <li data-focus-row="c"><button class="open">Open C</button><button data-focus-slot="add">Add C</button></li>
  </ul>`;
const row = (container: HTMLElement, id: string) => q(container, `[data-focus-row="${id}"]`);
const add = (container: HTMLElement, id: string) =>
  q<HTMLButtonElement>(row(container, id), '[data-focus-slot="add"]');
/** The mark that takes a button's place: the same slot, focusable by script alone. */
function land(button: HTMLElement, text = "In deck ✓"): HTMLElement {
  const mark = document.createElement("span");
  mark.setAttribute("data-focus-slot", button.getAttribute("data-focus-slot")!);
  mark.tabIndex = -1;
  mark.textContent = text;
  button.replaceWith(mark);
  return mark;
}

describe("placeOf", () => {
  it("names the list, the row, the slot and the row's position", () => {
    const c = mount(LIST);
    expect(placeOf(c, add(c, "b"))).toEqual({
      list: "suggestions",
      row: "b",
      slot: "add",
      index: 1,
    });
    expect(placeOf(c, q(row(c, "c"), ".open"))).toEqual({
      list: "suggestions",
      row: "c",
      slot: null,
      index: 2,
    });
  });

  it("is null outside a row, and a row outside any list is its own", () => {
    const c = mount(`${LIST}<div data-focus-row="budget"><button id="tier">All</button></div>`);
    expect(placeOf(c, q(c, "#outside"))).toBeNull();
    expect(placeOf(c, q(c, "#tier"))).toEqual({ list: null, row: "budget", slot: null, index: 0 });
    // A row in another container is not this container's.
    const other = mount(LIST);
    expect(placeOf(c, add(other, "a"))).toBeNull();
  });
});

describe("standIn", () => {
  const place = { list: "suggestions", row: "b", slot: "add", index: 1 };

  it("the same slot of the same row: the mark that replaced the button", () => {
    const c = mount(LIST);
    const mark = land(add(c, "b"));
    expect(standIn(c, place)).toBe(mark);
  });

  it("waits for a slot whose control is disabled (an action in flight)", () => {
    const c = mount(LIST);
    add(c, "b").disabled = true;
    expect(standIn(c, place)).toBe("wait");
    add(c, "b").disabled = false;
    add(c, "b").setAttribute("aria-disabled", "true");
    expect(standIn(c, place)).toBe("wait");
  });

  it("no such slot left in the row: the row's first control a Tab press reaches", () => {
    const c = mount(`
      <div data-focus-row="budget">
        <button tabindex="-1">≤ $1</button><button disabled>≤ $5</button><button id="pressed">All</button>
        <input type="hidden" /><button id="refresh">Refresh</button>
      </div>`);
    expect(standIn(c, { list: null, row: "budget", slot: "save", index: 0 })).toBe(
      q(c, "#pressed"),
    );
  });

  it("the row has left: the same slot of the row now at its position, the last one past the end", () => {
    const c = mount(LIST);
    row(c, "b").remove();
    expect(standIn(c, place)).toBe(add(c, "c"));
    row(c, "c").remove();
    expect(standIn(c, place)).toBe(add(c, "a"));
    // A place with no slot lands on that row's first control.
    expect(standIn(c, { ...place, slot: null })).toBe(q(row(c, "a"), ".open"));
  });

  it("rows of another list are never the stand-in; an empty list falls to the fallback, then to the first control", () => {
    const c = mount(`
      <h3 data-focus-fallback tabindex="-1">One card away</h3>
      <ul data-focus-list="one-away"></ul>
      <ul data-focus-list="leader"><li data-focus-row="b"><button data-focus-slot="add">Add</button></li></ul>`);
    expect(standIn(c, { list: "one-away", row: "b", slot: "add", index: 0 })).toBe(q(c, "h3"));
    q(c, "h3").remove();
    expect(standIn(c, { list: "one-away", row: "b", slot: "add", index: 0 })).toBe(
      q(c, '[data-focus-slot="add"]'),
    );
    c.innerHTML = "<p>Nothing here.</p>";
    expect(standIn(c, { list: "one-away", row: "b", slot: "add", index: 0 })).toBeNull();
  });
});

describe("keepFocus", () => {
  it("a button pressed from the keyboard gives way to its mark: focus lands on the mark", async () => {
    const c = mount(LIST);
    kept(c);
    const button = add(c, "b");
    button.focus();
    key(button);
    const mark = land(button);
    expect(document.activeElement).toBe(document.body);
    await settle();
    expect(document.activeElement).toBe(mark);
  });

  it("disabled while its action is in flight, then replaced: nothing moves until the mark is there", async () => {
    const c = mount(LIST);
    kept(c);
    const button = add(c, "a");
    button.focus();
    key(button);
    // Chrome drops focus from a control once it is disabled (jsdom leaves it,
    // and will not blur a disabled one, so the two steps run the other way round).
    button.blur();
    button.disabled = true;
    await settle();
    expect(document.activeElement).toBe(document.body);
    const mark = land(button);
    await settle();
    expect(document.activeElement).toBe(mark);
  });

  it("an action that fails brings the button back: focus returns to it", async () => {
    const c = mount(LIST);
    kept(c);
    const button = add(c, "a");
    button.focus();
    key(button);
    button.blur();
    button.disabled = true;
    await settle();
    expect(document.activeElement).toBe(document.body);
    button.disabled = false;
    await settle();
    expect(document.activeElement).toBe(button);
  });

  it("the refreshed list drops the row: focus moves to the same slot of the row now there, then on down to the fallback", async () => {
    const c = mount(`<h3 data-focus-fallback tabindex="-1">Suggestions</h3>${LIST}`);
    kept(c);
    const button = add(c, "b");
    button.focus();
    key(button);
    const mark = land(button);
    await settle();
    expect(document.activeElement).toBe(mark);

    row(c, "b").remove();
    await settle();
    expect(document.activeElement).toBe(add(c, "c"));
    row(c, "c").remove();
    await settle();
    expect(document.activeElement).toBe(add(c, "a"));
    row(c, "a").remove();
    await settle();
    expect(document.activeElement).toBe(q(c, "h3"));
  });

  it("a Save link that leaves: focus lands on the control it sat beside", async () => {
    const c = mount(`
      <div data-focus-row="total">
        <input id="total" /><button data-focus-slot="save">Save $100 as this deck's total</button>
      </div>`);
    kept(c);
    const link = q(c, '[data-focus-slot="save"]');
    link.focus();
    key(link);
    link.remove();
    await settle();
    expect(document.activeElement).toBe(q(c, "#total"));
  });

  it("never takes focus from where a person put it", async () => {
    const c = mount(LIST);
    kept(c);
    const button = add(c, "b");
    button.focus();
    key(button);
    // Tab to a control outside the rows before the action lands.
    q(c, "#outside").focus();
    land(button);
    await settle();
    expect(document.activeElement).toBe(q(c, "#outside"));
    // And once focus has been elsewhere the place is forgotten: a later loss moves nothing.
    q(c, "#outside").blur();
    row(c, "c").remove();
    await settle();
    expect(document.activeElement).toBe(document.body);
  });

  it("a press that focuses nothing (a screen reader's click, Safari) still names the place", async () => {
    const c = mount(LIST);
    kept(c);
    const button = add(c, "c");
    button.click();
    expect(document.activeElement).toBe(document.body);
    const mark = land(button);
    await settle();
    expect(document.activeElement).toBe(mark);
  });

  it("a pointer press keeps to the same slot of the same row: the mark, never another row or a text field", async () => {
    const c = mount(`
      ${LIST}
      <div data-focus-row="total">
        <input id="total" /><button data-focus-slot="save">Save</button>
      </div>`);
    kept(c);
    const button = add(c, "b");
    pointer(button);
    button.focus();
    button.click();
    const mark = land(button);
    await settle();
    expect(document.activeElement).toBe(mark);
    // The refreshed list drops the row: a pointer user's focus is left where the browser puts it.
    row(c, "b").remove();
    await settle();
    expect(document.activeElement).toBe(document.body);

    const link = q(c, '[data-focus-slot="save"]');
    pointer(link);
    link.focus();
    link.click();
    link.remove();
    await settle();
    expect(document.activeElement).toBe(document.body);

    // A key press since the pointer: the whole rule again.
    const again = add(c, "a");
    again.focus();
    key(again, " ");
    again.click();
    row(c, "a").remove();
    await settle();
    expect(document.activeElement).toBe(add(c, "c"));
  });

  it("its undo stops it", async () => {
    const c = mount(LIST);
    const stop = keepFocus(c);
    const button = add(c, "b");
    button.focus();
    key(button);
    stop();
    land(button);
    await settle();
    expect(document.activeElement).toBe(document.body);
  });
});
