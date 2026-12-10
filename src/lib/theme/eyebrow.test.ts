// @vitest-environment node
/**
 * The uppercase eyebrow is one class (LATER row 221). `.type-eyebrow` is the
 * four utilities the older headings spelled out (12 px on a 16 px line,
 * +0.025em, medium, uppercase) plus the sans face they inherited anyway, so
 * the twenty-three sites that still carried the long form took the class
 * with nothing visible changing. This pins the class's values and keeps the
 * long form from coming back.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(process.cwd(), "src");
const css = readFileSync(join(ROOT, "app/globals.css"), "utf8");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

/** The four utilities in one class string, in any order. */
const LONG_FORM = ["text-xs", "font-medium", "tracking-wide", "uppercase"];
const holdsLongForm = (line: string) =>
  LONG_FORM.every((token) => new RegExp(`(^|[\\s"'\`])${token}(?=$|[\\s"'\`])`).test(line));

describe("the eyebrow", () => {
  it(".type-eyebrow is 12 / 16, +0.025em, medium, uppercase, in the sans face", () => {
    const body = css.match(/\.type-eyebrow\s*\{([^}]*)\}/)?.[1] ?? "";
    const decls = Object.fromEntries(
      [...body.matchAll(/([a-z-]+):\s*([^;]+);/g)].map((d) => [d[1], d[2].trim()]),
    );
    expect(decls).toEqual({
      "font-family": "var(--font-sans)",
      "font-size": "0.75rem",
      "line-height": "1rem",
      "letter-spacing": "0.025em",
      "font-weight": "500",
      "text-transform": "uppercase",
    });
  });

  it("no source file spells the eyebrow out as its four utilities", () => {
    const offenders: string[] = [];
    for (const file of walk(ROOT)) {
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (holdsLongForm(line)) offenders.push(`${relative(process.cwd(), file)}:${i + 1}`);
        });
    }
    expect(offenders).toEqual([]);
  });
});
