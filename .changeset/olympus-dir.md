---
"@usehercules/vite-tanstack": minor
---

Support apps on Olympus. `olympusDir` maps `@/olympus` to the app's Olympus functions in both the Vite and Vitest configs, and adds an `olympus` Vitest project that runs them on a local `olympus-server`. The `@usehercules/olympus` client entries are bundled up front when the app declares the package, and `@usehercules/auth-tanstack/convex` only when the app declares `convex`.
