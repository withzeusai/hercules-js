/**
 * `@usehercules/agents/tanstack-start`: the app's tool server on the app's own
 * domain, for a TanStack Start app. The tools stay on Convex; two routes of
 * the app pass requests for them on.
 *
 * ```ts
 * // src/routes/mcp.ts
 * export const Route = createFileRoute("/mcp")({
 *   server: { handlers: { ANY: handleMcpRoute() } },
 * });
 *
 * // src/routes/[.]well-known.oauth-protected-resource.mcp.ts
 * export const Route = createFileRoute("/.well-known/oauth-protected-resource/mcp")({
 *   server: { handlers: { ANY: handleMcpRoute() } },
 * });
 * ```
 *
 * The server names the same URL: `defineTools({ externalClients: { url:
 * "https://my-site.xyz/mcp" } })`.
 */
import { deploymentOrigins } from "./jwt";
import { MCP_URL_HEADER, METADATA_PREFIX } from "./mcp-url";

declare const process: { env: Record<string, string | undefined> } | undefined;

export interface HandleMcpRouteOptions {
  /**
   * Where the app's Convex HTTP actions are served, such as
   * `https://happy-otter-123.convex.site`. Defaults to the one that goes with
   * `VITE_CONVEX_URL`. An app whose Convex deployment has a custom domain
   * sets it.
   */
  convexSiteUrl?: string;
}

/** `/mcp` or `/mcp/<name>`, or the metadata of either. No other path of Convex's is reached. */
const MCP_PATH = /^\/mcp(?:\/[a-z0-9][a-z0-9-]*)?$/;

/**
 * The headers passed on, by name. The app's cookies are its users' sessions,
 * and the tool server has no use for them.
 */
const REQUEST_HEADERS = ["accept", "authorization", "content-type", "mcp-protocol-version"];
const RESPONSE_HEADERS = ["allow", "content-type", "retry-after", "www-authenticate"];

/**
 * A handler for the app's `/mcp` route, and for the route of its metadata: it
 * passes the request on to the tool server on Convex and answers with what
 * that says.
 */
export function handleMcpRoute(options: HandleMcpRouteOptions = {}) {
  return async ({ request }: { request: Request }): Promise<Response> => {
    const { origin, pathname } = new URL(request.url);
    const isMetadata = pathname.startsWith(`${METADATA_PREFIX}/`);
    const path = isMetadata ? pathname.slice(METADATA_PREFIX.length) : pathname;
    if (!MCP_PATH.test(path)) return answer(404, "not_found");
    const methods = isMetadata ? ["GET"] : ["GET", "POST"];
    if (!methods.includes(request.method)) {
      return answer(405, "method_not_allowed", { allow: methods.join(", ") });
    }

    const [convexSite] = deploymentOrigins(options.convexSiteUrl, appConvexUrl());
    if (convexSite === undefined) {
      console.error(
        "The /mcp route does not know where Convex is: set convexSiteUrl, or VITE_CONVEX_URL to the deployment's convex.cloud URL",
      );
      return answer(500, "not_configured");
    }

    const headers = pickHeaders(request.headers, REQUEST_HEADERS);
    headers.set(MCP_URL_HEADER, `${origin}${path}`);
    let response: Response;
    try {
      response = await fetch(`${convexSite}${pathname}`, {
        method: request.method,
        headers,
        // The token is for the tool server, so it goes nowhere that redirects to.
        redirect: "manual",
        ...(request.method === "POST" && { body: await request.arrayBuffer() }),
      });
    } catch (error) {
      console.error("The /mcp route could not reach Convex", error);
      return answer(502, "unavailable");
    }
    const answered = pickHeaders(response.headers, RESPONSE_HEADERS);
    // Each answer is one user's.
    answered.set("cache-control", "no-store");
    return new Response(response.body, { status: response.status, headers: answered });
  };
}

/**
 * The app's `VITE_CONVEX_URL`. A published app's server has no such variable:
 * Vite writes the value into the code instead, wherever it finds exactly
 * `import.meta.env.VITE_CONVEX_URL`. One set where the server runs wins.
 */
function appConvexUrl(): string | undefined {
  const set = typeof process === "undefined" ? undefined : process.env["VITE_CONVEX_URL"];
  return set || (import.meta as { env?: { VITE_CONVEX_URL?: string } }).env?.VITE_CONVEX_URL;
}

function pickHeaders(from: Headers, names: readonly string[]): Headers {
  const picked = new Headers();
  for (const name of names) {
    const value = from.get(name);
    if (value !== null) picked.set(name, value);
  }
  return picked;
}

function answer(status: number, error: string, headers: Record<string, string> = {}): Response {
  return Response.json({ error }, { status, headers: { "cache-control": "no-store", ...headers } });
}
