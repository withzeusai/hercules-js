---
"@usehercules/agents": patch
---

`handleMcpRoute` finds the app's Convex deployment on a published app. It read `VITE_CONVEX_URL` only as a variable of the server, which such an app does not have, and answered 500 unless `convexSiteUrl` was set. It now also uses the value Vite builds into the app's code.
