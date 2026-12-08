/**
 * /leaders, the name box's cap (LATER row 365), on the real page with its
 * one loader mocked: `?q=` is cut to NAME_RAW_MAX characters as it is read,
 * as /commanders cuts it, so the loader, the box and every link the page
 * builds get the cut value and nothing after it is normalized or echoed.
 */
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ loadOpLeaderIndex: vi.fn() }));

vi.mock("@/lib/hub/queries", () => ({ loadOpLeaderIndex: mocks.loadOpLeaderIndex }));
/** The app router (VIEW-TRANSITIONS): the grid asks it for a hub's payload on intent. */
vi.mock("next/navigation", () => ({ useRouter: () => ({ prefetch: vi.fn() }) }));
vi.mock("next/link", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/link")>()),
  useLinkStatus: () => ({ pending: false }),
}));

import { NAME_RAW_MAX } from "@/lib/search/name-key";

import LeadersPage from "./page";

type Query = Record<string, string | string[] | undefined>;

async function page(query: Query) {
  return LeadersPage({ params: Promise.resolve({}), searchParams: Promise.resolve(query) });
}

beforeEach(() => {
  mocks.loadOpLeaderIndex.mockReset().mockResolvedValue([]);
});

describe("/leaders — the name box's cap (LATER row 365)", () => {
  it("reads the first NAME_RAW_MAX characters of ?q= and nothing after", async () => {
    const kept = `luffy${" ".repeat(NAME_RAW_MAX - 5)}`;
    const tail = "zzzz-never-read";
    const html = renderToString(await page({ q: `${kept}${tail}${"x".repeat(16_000)}` }));
    expect(mocks.loadOpLeaderIndex).toHaveBeenCalledWith({ colorsMask: null, q: kept });
    expect(html).not.toContain(tail);
    // The echo is bounded: the page with a 16 KB query is no bigger than with one at the cap.
    const atCap = renderToString(await page({ q: kept }));
    expect(html.length).toBe(atCap.length);
  });

  it("a value inside the cap is read whole, as before", async () => {
    renderToString(await page({ q: "Monkey.D.Luffy" }));
    expect(mocks.loadOpLeaderIndex).toHaveBeenCalledWith({
      colorsMask: null,
      q: "Monkey.D.Luffy",
    });
  });
});
