---
"@usehercules/agents": minor
---

A TanStack Start app can serve its tools to Claude, ChatGPT and other MCP clients on its own domain, such as `https://my-site.xyz/mcp`. Name the URL with `externalClients: { url }` on `defineTools`, and mount `handleMcpRoute` from the new entry point `@usehercules/agents/tanstack-start` at `/mcp` and at `/.well-known/oauth-protected-resource/mcp`. The tools stay on Convex, and the Convex URL keeps working.
