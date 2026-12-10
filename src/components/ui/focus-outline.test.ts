// @vitest-environment node
/**
 * A focus outline needs its style (LATER row 446). In Tailwind 4 the class
 * that removes an element's outline also sets the outline-style variable to
 * `none`, and a width class under `focus-visible:` takes its style from that
 * variable. So a class string that removes the outline and then gives the
 * focused state a width draws nothing: the chip's keyboard focus had its
 * 2 px width, its offset and its accent color, and no line. The focused state
 * has to name the style itself. This scans every class string under `src`
 * for that pair, so the next control cannot repeat it.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

import { chipVariants } from "./chip";

const ROOT = join(process.cwd(), "src");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (name.endsWith(".tsx") && !name.endsWith(".test.tsx")) out.push(path);
  }
  return out;
}

const REMOVES_OUTLINE = /(^|[\s"'`])outline-none(?=$|[\s"'`])/;
const FOCUS_WIDTH = /focus-visible:outline-\d/;
const FOCUS_STYLE = /focus-visible:outline-(solid|dashed|dotted|double)/;

describe("focus outlines", () => {
  it("the chip's focused state names its outline style", () => {
    const tokens = chipVariants().split(/\s+/);
    expect(tokens).toContain("outline-none");
    expect(tokens).toContain("focus-visible:outline-2");
    expect(tokens).toContain("focus-visible:outline-solid");
  });

  it("no class string removes the outline and then draws a focus outline without a style", () => {
    const offenders: string[] = [];
    for (const file of walk(ROOT)) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, i) => {
        if (REMOVES_OUTLINE.test(line) && FOCUS_WIDTH.test(line) && !FOCUS_STYLE.test(line)) {
          offenders.push(`${relative(process.cwd(), file)}:${i + 1}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});
