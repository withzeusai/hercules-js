---
"@usehercules/vite": patch
"@usehercules/vite-tanstack": patch
---

Fix the dev server exiting when the app depends on a package whose entry requires a file the package does not ship, such as `tesseract.js-core`, whose `index.js` requires a `./tesseract-core.asm` that no published version contains. Every runtime dependency was bundled up front, so that one import failed the whole dependency optimizer run even when the app only imports a file from the package with `?url`. Such a package is now left out of the up-front list, and Vite bundles it only if the app imports it.
