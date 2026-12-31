/**
 * What the two halves of a tool server on the app's own domain agree on: the
 * route that passes a request on (`./tanstack-start`) and the server that
 * answers it on Convex (`./tool-server`). Not exported from the package.
 */

/**
 * The URL a request was sent to, when a route of the app passed it on. Convex
 * sees only its own. The server uses it to pick among the URLs the app
 * declared and for nothing else, so anyone may send it.
 */
export const MCP_URL_HEADER = "hercules-mcp-url";

/** Where RFC 9728 puts the metadata of the server at a path: this, then the path. */
export const METADATA_PREFIX = "/.well-known/oauth-protected-resource";
