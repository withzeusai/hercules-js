/**
 * The route that serves the app's tools on its own domain, in front of the
 * real tool server: `fetch` answers for the two hosts a deployed app has.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { createViteServer } from "vitest/node";
import { tool, type ToolCtx } from "../convex";
import { handleMcpRoute } from "../tanstack-start";
import { createToolServer, type ToolServer } from "../tool-server";
import { createTestIssuer, ISSUER } from "./helpers";

const SITE = "https://happy-otter-123.convex.site";
const OWN_URL = "https://my-site.xyz/mcp";
const METADATA_PATH = "/.well-known/oauth-protected-resource/mcp";
const WHOAMI = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "whoami" } };

const whoami = tool({
  description: "Names the caller.",
  args: {},
  handler: (_ctx, _args, caller) => caller.tokenIdentifier,
});

let issuer: Awaited<ReturnType<typeof createTestIssuer>>;
let server: ToolServer;
/** The requests that reached Convex. */
let received: Request[];

beforeEach(async () => {
  issuer = await createTestIssuer();
  received = [];
  server = createToolServer({ externalClients: { url: OWN_URL }, tools: { whoami } });
  vi.stubEnv("HERCULES_OIDC_AUTHORITY", ISSUER);
  vi.stubEnv("CONVEX_SITE_URL", SITE);
  vi.stubEnv("VITE_CONVEX_URL", "https://happy-otter-123.convex.cloud");
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const { origin, pathname } = new URL(request.url);
    if (origin !== SITE) return issuer.fetch(input);
    received.push(request.clone());
    return pathname === METADATA_PATH
      ? server.handleMetadata(request)
      : server.handle({} as ToolCtx, request);
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** What a client sends to the app's own domain. */
function send(url: string, init: RequestInit = {}, options?: Parameters<typeof handleMcpRoute>[0]) {
  return handleMcpRoute(options)({ request: new Request(url, init) });
}

function call(token: string | null, url = OWN_URL): Promise<Response> {
  const headers = new Headers({ "content-type": "application/json", cookie: "session=secret" });
  if (token !== null) headers.set("authorization", `Bearer ${token}`);
  return send(url, { method: "POST", headers, body: JSON.stringify(WHOAMI) });
}

function accessToken(audience: string): Promise<string> {
  const nowSeconds = Math.floor(Date.now() / 1000);
  return issuer.sign(
    {
      iss: ISSUER,
      sub: "user_123",
      aud: audience,
      azp: "https://claude.ai/oauth/claude-code-client-metadata",
      iat: nowSeconds,
      exp: nowSeconds + 900,
    },
    { typ: "at+jwt" },
  );
}

describe("handleMcpRoute", () => {
  it("sends a client with no token to the metadata on the app's own domain", async () => {
    const refused = await call(null);
    expect(refused.status).toBe(401);
    expect(refused.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="https://my-site.xyz${METADATA_PATH}"`,
    );

    const metadata = await send(`https://my-site.xyz${METADATA_PATH}`);
    expect(metadata.status).toBe(200);
    expect(metadata.headers.get("cache-control")).toBe("no-store");
    // The URL the client was given, or it would drop the metadata.
    expect(await metadata.json()).toMatchObject({
      resource: OWN_URL,
      authorization_servers: [ISSUER],
    });
  });

  it("runs a tool as the user whose token is for the app's own domain", async () => {
    const response = await call(await accessToken(OWN_URL));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      result: { content: [{ type: "text", text: `${ISSUER}|user_123` }] },
    });
    expect((await call(await accessToken("https://other-site.xyz/mcp"))).status).toBe(401);
  });

  it("keeps the app's cookies to itself", async () => {
    await call(await accessToken(OWN_URL));
    expect(received).toHaveLength(1);
    expect(received[0]?.headers.get("cookie")).toBeNull();
    expect(received[0]?.headers.get("authorization")).toMatch(/^Bearer /);
  });

  it("reaches nothing on Convex but a tool server", async () => {
    for (const path of [
      "/",
      "/hercules/agents/events",
      "/mcp/",
      "/mcp/a/b",
      "/mcp/%2e%2e/hercules",
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/hercules",
      "/.well-known/openid-configuration",
    ]) {
      expect((await send(`https://my-site.xyz${path}`, { method: "POST" })).status).toBe(404);
    }
    expect((await send(OWN_URL, { method: "DELETE" })).headers.get("allow")).toBe("GET, POST");
    expect((await send(`https://my-site.xyz${METADATA_PATH}`, { method: "POST" })).status).toBe(
      405,
    );
    expect(received).toEqual([]);
  });

  it("answers 405 to a client that asks for an event stream, as Convex does", async () => {
    const response = await send(OWN_URL);
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
  });

  it("finds Convex when only Vite knows the URL, as on a published app", async () => {
    // Vite itself, since Vitest answers `import.meta.env` from `process.env`.
    vi.stubEnv("VITE_CONVEX_URL", undefined);
    const envDir = await mkdtemp(join(tmpdir(), "agents-env-"));
    onTestFinished(() => rm(envDir, { recursive: true, force: true }));
    await writeFile(join(envDir, ".env"), "VITE_CONVEX_URL=https://happy-otter-123.convex.cloud\n");
    const app = await createViteServer({
      configFile: false,
      envDir,
      logLevel: "silent",
      server: { middlewareMode: true, ws: false },
    });
    onTestFinished(() => app.close());

    const route = fileURLToPath(new URL("../tanstack-start.ts", import.meta.url));
    const loaded = (await app.ssrLoadModule(route)) as typeof import("../tanstack-start");
    const request = new Request(`https://my-site.xyz${METADATA_PATH}`);
    expect((await loaded.handleMcpRoute()({ request })).status).toBe(200);
    expect(received.map(({ url }) => url)).toEqual([`${SITE}${METADATA_PATH}`]);
  });

  it("takes the Convex site it is given, and says so when it knows none", async () => {
    vi.stubEnv("VITE_CONVEX_URL", "https://api.my-site.xyz");
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await send(OWN_URL)).status).toBe(500);
    expect(errors).toHaveBeenCalledOnce();
    expect((await send(OWN_URL, {}, { convexSiteUrl: `${SITE}/` })).status).toBe(405);
    expect(received.map(({ url }) => url)).toEqual([`${SITE}/mcp`]);
  });

  it("answers 502 when Convex cannot be reached", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("fetch failed")));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await call("token")).status).toBe(502);
    expect(errors).toHaveBeenCalledOnce();
  });
});

describe("externalClients.url", () => {
  it("still answers clients that use the deployment's own URL, as that URL", async () => {
    const metadata = server.handleMetadata(new Request(`${SITE}${METADATA_PATH}`));
    expect(await metadata.json()).toMatchObject({ resource: `${SITE}/mcp` });
  });

  // Anyone can send the header the route sends.
  it("never names a URL the app did not declare", async () => {
    const metadata = server.handleMetadata(
      new Request(`${SITE}${METADATA_PATH}`, {
        headers: { "hercules-mcp-url": "https://evil.example/mcp" },
      }),
    );
    expect(await metadata.json()).toMatchObject({ resource: `${SITE}/mcp` });
  });

  it.each([
    "http://my-site.xyz/mcp",
    "https://my-site.xyz",
    "https://my-site.xyz/mcp/",
    "https://my-site.xyz/mcp/support",
    "https://MY-SITE.xyz/mcp",
    "my-site.xyz/mcp",
  ])("fails the deploy for %s", (url) => {
    expect(() => createToolServer({ externalClients: { url }, tools: {} })).toThrow(
      /externalClients\.url .* such as "https:\/\/my-site\.xyz\/mcp"/,
    );
  });

  it("takes a named server's own path", () => {
    const url = "https://my-site.xyz/mcp/support";
    expect(() =>
      createToolServer({ name: "support", externalClients: { url }, tools: {} }),
    ).not.toThrow();
  });
});
