"use client";

/**
 * Compact segmented toggle (extracted from DeckListPane in P1.7 — the share
 * page's view controls use the same widget), plus the canonical option lists
 * for the deck-view toggles shared by editor and share pages.
 *
 * R3 (F11): reimplemented over the ToggleGroup primitive — one value at a
 * time (roving focus, `aria-pressed` per item) inside a `role="group"` named
 * by the label — with an active background that slides between equal-width
 * segments (`motion-safe:` only; two CSS variables, nothing measured). The
 * `label / options / value / onChange` contract is unchanged, so neither
 * call site moved. Deselecting the pressed item is ignored: a view always
 * has a value. `touch` (R4, the editor) grows the items to 44 px on coarse
 * pointers; R6 turns it on by default — every Segmented is a control, the
 * rule is inert on a fine pointer, and the share page and the index view
 * had been the two left at 28 px on a phone.
 *
 * Y4b (the Why sheet's answers): `value` may be null — a question not
 * answered yet presses nothing and shows no thumb, rather than reading as
 * its first option — and the visible label is optional, for a choice whose
 * question sits above it (the group keeps its name through `ariaLabel`).
 * More than four options (the target's 1–5 · Not set) take 8 px of side
 * padding on coarse pointers instead of 12: equal segments as wide as the
 * widest label then fit a 360 px phone — each still at least 44 px wide.
 *
 * Y9a (the Games dialog's Players, 2–8): one-character labels made 24 px
 * segments on a phone, so a touch item is never narrower than 44 px — a
 * no-op wherever a label already made it wider (every other call site).
 *
 * U1 (WAVE5.md D1): 28 px on a fine pointer, like the `sm` Button beside it
 * (was about 22) — 13 px labels on an 18 px line plus 4 px padding each
 * side, inside the 1 px edge; the line-height is set, not inherited, so the
 * height doesn't depend on the surrounding text size. The container's edge
 * is `--border-control`, and the thumb slides in 120 ms.
 *
 * AUTOFILL-OWNED: `disabled` switches the whole choice off and keeps its
 * value in view, dimmed (the Autofill sheet's Budget while "Only cards I
 * own" is ticked). A choice that is off says why in a line of the caller's,
 * named by `describedBy` (D1: a disabled control's reason is visible text,
 * on every pointer).
 */
import type { CSSProperties } from "react";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { GroupKey, SortKey } from "@/lib/decks/view-model";
import type { DeckViewMode } from "@/lib/decks/view-prefs";
import { cn } from "@/lib/utils";

export const VIEW_OPTIONS: { value: DeckViewMode; label: string }[] = [
  { value: "text", label: "Text" },
  { value: "grid", label: "Grid" },
];
export const GROUP_OPTIONS: { value: GroupKey; label: string }[] = [
  { value: "primaryType", label: "Type" },
  { value: "costValue", label: "Cost" },
  { value: "tags", label: "Tags" },
];
export const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "name", label: "Name" },
  { value: "cost", label: "Cost" },
  { value: "price", label: "Price" },
];

/** A labeled single-value toggle group with a sliding active background. */
export function Segmented<T extends string>({
  label,
  ariaLabel,
  options,
  value,
  onChange,
  touch = true,
  disabled = false,
  describedBy,
}: {
  /** The visible label before the group; omit it when the question sits above (then pass ariaLabel). */
  label?: string;
  /** The group's accessible name when the visible label is too terse for it (R5a: "Index view"). */
  ariaLabel?: string;
  options: { value: T; label: string }[];
  /** null = nothing chosen yet: no item pressed, no thumb (Y4b). */
  value: T | null;
  onChange: (value: T) => void;
  /** 44 px items on coarse pointers; on by default since R6. */
  touch?: boolean;
  /** The choice is off: every item disabled, the value still shown. */
  disabled?: boolean;
  /** The id of the line that says why the choice is off (the group's `aria-describedby`). */
  describedBy?: string;
}) {
  const index = options.findIndex((option) => option.value === value);
  return (
    <div className="flex items-center gap-1">
      {label && <span className="text-muted-foreground text-xs">{label}</span>}
      <ToggleGroup
        aria-label={ariaLabel ?? label}
        aria-describedby={describedBy}
        disabled={disabled}
        value={value === null ? [] : [value]}
        onValueChange={(next: unknown[]) => {
          const picked = next[0];
          if (typeof picked === "string" && picked !== value) onChange(picked as T);
        }}
        spacing={0}
        style={
          {
            gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`,
            "--seg-index": Math.max(0, index),
            "--seg-count": options.length,
          } as CSSProperties
        }
        className="relative isolate grid w-fit overflow-hidden rounded-md border border-(--border-control)"
      >
        {index >= 0 && (
          <span
            aria-hidden
            data-slot="segmented-thumb"
            className={cn(
              "bg-accent pointer-events-none absolute inset-y-0 left-0 -z-10 w-[calc(100%/var(--seg-count))] translate-x-[calc(var(--seg-index)*100%)] motion-safe:transition-transform motion-safe:duration-[120ms] motion-safe:ease-settle-120",
              // Off: the thumb fades with its label (the items' own `disabled:opacity-50`).
              disabled && "opacity-50",
            )}
          />
        )}
        {options.map((option) => (
          <ToggleGroupItem
            key={option.value}
            value={option.value}
            size="sm"
            className={cn(
              "text-muted-foreground hover:text-foreground active:text-foreground motion-safe:active:scale-[0.98] h-auto min-w-0 rounded-none px-2 py-1 text-[0.8125rem] leading-4.5 font-normal hover:bg-transparent aria-pressed:bg-transparent aria-pressed:text-accent-foreground data-[state=on]:bg-transparent",
              // The group clips what is drawn outside a segment (it hides the
              // sliding thumb's overflow), so the keyboard ring is drawn
              // inside it (LATER row 470: only slivers of it showed).
              "focus-visible:ring-inset",
              touch && "pointer-coarse:min-h-11 pointer-coarse:min-w-11",
              touch && (options.length > 4 ? "pointer-coarse:px-2" : "pointer-coarse:px-3"),
            )}
          >
            {option.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}
