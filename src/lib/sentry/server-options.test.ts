/**
 * @vitest-environment node
 *
 * The server runtimes' Sentry options (S2, SECURITY-AUDIT-report.md M3) on
 * the real SDK: @sentry/nextjs's Node build, a NodeClient whose transport
 * keeps the serialized envelope instead of sending it. Each event is
 * captured the way captureRequestError captures a server error — the
 * request's headers and the client address on the scope's SDK metadata —
 * for a guest editing a deck while signed in:
 *  - the SDK defaults mask known cookies but include the client address,
 *    custom headers and query parameters;
 *  - the collection policy and the final scrubber are tested separately
 *    and together against the serialized event.
 * A failed statement's text — the 2026-10-30 finding — is bound-params.test.ts,
 * on production's whole init.
 */
import * as Sentry from "@sentry/nextjs";
import { describe, expect, it } from "vitest";

import { beforeSend, SENTRY_PRIVACY_OPTIONS } from "./options";
import { serverSentryOptions } from "./server-options";

const DSN = "https://probe@o0.ingest.sentry.invalid/1";

const MARKERS = {
  session: "SESSION-TOKEN-MARKER",
  data: "SESSION-DATA-MARKER",
  claim: "DECK-TOKEN-MARKER",
  ip: "203.0.113.9",
  query: "PRIVATE-QUERY-MARKER",
  privateHeader: "PRIVATE-HEADER-MARKER",
} as const;

/** What captureRequestError puts on the scope for the error. */
const REQUEST_URL = "https://deckwarden.gg/decks/abc/edit";
const REQUEST = {
  headers: {
    cookie: `__Secure-better-auth.session_token=${MARKERS.session}; __Secure-better-auth.session_data=${MARKERS.data}`,
    "x-deck-token": MARKERS.claim,
    "x-forwarded-for": MARKERS.ip,
    "user-agent": "vitest",
    "x-custom": MARKERS.privateHeader,
  },
  method: "GET",
  url: `${REQUEST_URL}?name=${MARKERS.query}`,
  query_string: `name=${MARKERS.query}`,
};

type ClientOptions = ConstructorParameters<typeof Sentry.NodeClient>[0];

/** Captures one exception through a client built from `options`; answers the envelope and its event. */
async function envelopeFor(options: Omit<ClientOptions, "transport" | "stackParser">) {
  const bodies: string[] = [];
  const client = new Sentry.NodeClient({
    ...options,
    transport: (transportOptions) =>
      Sentry.createTransport(transportOptions, async (request) => {
        bodies.push(
          typeof request.body === "string" ? request.body : new TextDecoder().decode(request.body),
        );
        return { statusCode: 200 };
      }),
    stackParser: Sentry.defaultStackParser,
  });
  client.init();
  const scope = new Sentry.Scope();
  scope.setClient(client);
  scope.setSDKProcessingMetadata({ normalizedRequest: REQUEST, ipAddress: MARKERS.ip });
  client.captureException(new Error("boom"), {}, scope);
  expect(await client.flush(5_000)).toBe(true);
  await client.close(1_000);
  expect(bodies).toHaveLength(1);
  const body = bodies[0] ?? "";
  // An envelope is JSON lines: the envelope header, then an item header and its payload per item.
  const lines = body.split("\n");
  const header = lines.findIndex((line, i) => i > 0 && line.includes('"type":"event"'));
  expect(header).toBeGreaterThan(0);
  const event = JSON.parse(lines[header + 1] ?? "{}") as Sentry.Event;
  return { body, event };
}

describe("serverSentryOptions", () => {
  it("carries the DSN and environment, tracing off, PII off, the scrubber, one RequestData integration and an empty ContextLines", () => {
    const options = serverSentryOptions({ dsn: DSN, environment: "probe" });
    expect(options.dsn).toBe(DSN);
    expect(options.environment).toBe("probe");
    expect(options.tracesSampleRate).toBe(0);
    expect(options.enableRuntimeChannelInjection).toBe(false);
    expect(options.dataCollection).toEqual(SENTRY_PRIVACY_OPTIONS.dataCollection);
    expect(options.beforeSend).toBe(beforeSend);
    expect(options.integrations.map((integration) => integration.name)).toEqual([
      "RequestData",
      "ContextLines",
    ]);
    // The replacement has no hook at all: nothing opens a file, nothing touches a frame.
    expect(options.integrations[1]).toEqual({ name: "ContextLines" });
  });
});

describe("on the real SDK", () => {
  it("v11 defaults filter session cookies but still transmit private request data", async () => {
    const { body, event } = await envelopeFor({
      dsn: DSN,
      tracesSampleRate: 0,
      integrations: [Sentry.requestDataIntegration()],
    });
    expect(event.request?.cookies?.["__Secure-better-auth.session_token"]).toBe("[Filtered]");
    expect(body).not.toContain(MARKERS.session);
    expect(body).not.toContain(MARKERS.data);
    expect(event.request?.headers?.["x-forwarded-for"]).toBe(MARKERS.ip);
    expect(body).toContain(MARKERS.privateHeader);
    expect(body).toContain(MARKERS.query);
  });

  it.each(["collection only", "scrubber only", "both"] as const)(
    "sends only the request method and URL path with %s",
    async (mode) => {
      const options = serverSentryOptions({ dsn: DSN, environment: "test" });
      const { body, event } = await envelopeFor({
        ...options,
        dataCollection: mode === "scrubber only" ? undefined : options.dataCollection,
        beforeSend: mode === "collection only" ? undefined : options.beforeSend,
      });
      expect(event.request).toEqual({ method: "GET", url: REQUEST_URL });
      expect(event.user?.ip_address).toBeUndefined();
      for (const marker of Object.values(MARKERS)) expect(body).not.toContain(marker);
    },
  );
});
