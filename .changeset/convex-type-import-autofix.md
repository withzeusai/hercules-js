---
"@usehercules/eslint-plugin": patch
---

Fix `require-type-import-for-convex`'s autofix writing code that does not compile. `import { type Id }` became `import type { type Id }`; it now becomes `import type { Id }`. The rule still reports a default import next to named ones and a side-effect import, but no longer rewrites them, since neither can be a single `import type`.
