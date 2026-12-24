---
"@usehercules/vite": patch
"@usehercules/vite-tanstack": patch
---

Fix the dev server failing to pre-bundle any dependency when the app depends on a server package, such as `twilio`. The plugin bundled every runtime dependency for the browser, including packages that only Convex Node actions import. `twilio` requires `https`, so the optimizer failed with "Failed to resolve entry for package "https"" on every run, and pages hung on their pre-bundled dependencies. Dependencies listed under `node.externalPackages` in `convex.json` are now left out, since Convex installs them on its server and never bundles them for the browser. The wildcard `"*"` leaves every dependency in. The dev server also restarts when `convex.json` changes the set of dependencies to bundle.
