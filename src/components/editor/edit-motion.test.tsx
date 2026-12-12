import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useEditMotion } from "./edit-motion";

function Controls() {
  const { moment, record } = useEditMotion();
  return <button onClick={() => record([], "move")}>{moment?.kind ?? "still"}</button>;
}
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("never borrows an earlier click for keyboard, synthetic or reduced-motion activation", () => {
  render(<Controls />);
  const button = screen.getByRole("button");
  fireEvent.click(button, { detail: 1 });
  expect(button.textContent).toBe("move");
  fireEvent.keyDown(button, { key: "Enter" });
  expect(button.textContent).toBe("still");
  vi.advanceTimersByTime(250);
  fireEvent.click(button, { detail: 0 });
  expect(button.textContent).toBe("still");
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  vi.advanceTimersByTime(250);
  fireEvent.click(button, { detail: 1 });
  expect(button.textContent).toBe("still");
});
it("interrupts a transfer, skips a burst under 150 ms, and releases after a pause", () => {
  const { unmount } = render(<Controls />);
  const button = screen.getByRole("button");
  const move = () => fireEvent.click(button, { detail: 1 });
  move();
  fireEvent.scroll(document);
  expect(button.textContent).toBe("move");
  vi.advanceTimersByTime(149);
  move();
  expect(button.textContent).toBe("still");
  for (const event of ["resize", "touchmove", "dragstart", "pointerdown", "visibilitychange"]) {
    vi.advanceTimersByTime(151);
    move();
    expect(button.textContent).toBe("move");
    fireEvent(window, new Event(event));
    expect(button.textContent).toBe("still");
  }
  vi.advanceTimersByTime(151);
  move();
  unmount();
  vi.runAllTimers();
});
