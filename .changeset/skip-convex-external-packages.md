---
"@usehercules/vite": patch
"@usehercules/vite-tanstack": patch
---

Fix the dev server failing to pre-bundle any dependency when the app depends on a server-only package such as `twilio`. Dependencies listed under `node.externalPackages` in `convex.json` are no longer bundled for the browser up front, and the dev server restarts when that list changes which dependencies it bundles. A listed package that browser code imports is still bundled.
