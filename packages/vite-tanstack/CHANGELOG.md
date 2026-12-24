# @usehercules/vite-tanstack

## 1.2.1

### Patch Changes

- [#291](https://github.com/withzeusai/hercules-js/pull/291) [`fd3f753`](https://github.com/withzeusai/hercules-js/commit/fd3f753002aa37e26970a2a1a188022bfe5dd683) Thanks [@delbyte](https://github.com/delbyte)! - Fix the dev server failing to pre-bundle any dependency when the app depends on a server-only package such as `twilio`. Dependencies listed under `node.externalPackages` in `convex.json` are no longer bundled for the browser up front, and the dev server restarts when that list changes which dependencies it bundles. A listed package that browser code imports is still bundled.
- Updated dependencies [[`fd3f753`](https://github.com/withzeusai/hercules-js/commit/fd3f753002aa37e26970a2a1a188022bfe5dd683)]:
  - @usehercules/vite@2.1.2

## 1.2.0

### Minor Changes

- [#281](https://github.com/withzeusai/hercules-js/pull/281) [`94a0581`](https://github.com/withzeusai/hercules-js/commit/94a05814c673547d0f71bd543a7ecbe8ff105c3c) Thanks [@grant0417](https://github.com/grant0417)! - The `olympus` test project's global setup is now `@usehercules/olympus-cli/test/setup`: Olympus 0.0.4 moved its test harness from `@usehercules/olympus` into `@usehercules/olympus-cli`. Apps on Olympus 0.0.4 need `@usehercules/olympus-cli` as a dev dependency.

## 1.1.0

### Minor Changes

- [#277](https://github.com/withzeusai/hercules-js/pull/277) [`7320b41`](https://github.com/withzeusai/hercules-js/commit/7320b4134ce5aff1a0dac0cf8c0eca0645bc0e9d) Thanks [@grant0417](https://github.com/grant0417)! - Support apps on Olympus. `olympusDir` maps `@/olympus` to the app's Olympus functions in both the Vite and Vitest configs, and adds an `olympus` Vitest project that runs them on a local `olympus-server`. The `@usehercules/olympus` client entries are bundled up front when the app declares the package, and `@usehercules/auth-tanstack/convex` only when the app declares `convex`.

## 1.0.6

### Patch Changes

- [#268](https://github.com/withzeusai/hercules-js/pull/268) [`8786d37`](https://github.com/withzeusai/hercules-js/commit/8786d37fa1b3193f463a7f17001ecddc55db36f8) Thanks [@delbyte](https://github.com/delbyte)! - Fix "Importing binding name 'x' is not found" in dev for a route whose loader and component use the same module-level value, such as a query. TanStack Router moves that value into a shared module (`?tsr-shared=1`), but it only learns what to move when it compiles the route file. When the dev server compiled the shared module first, it served the whole route file in its place, without the export, and the page failed until the route file changed or the dev server restarted. The route file is now compiled first, so the shared module and the split component always match it. This works around TanStack/router#8754 and will be removed once TanStack Router ships the fix.

- [#269](https://github.com/withzeusai/hercules-js/pull/269) [`664d5e8`](https://github.com/withzeusai/hercules-js/commit/664d5e8f34f9ad88221c71c093b6a42e9300d30e) Thanks [@delbyte](https://github.com/delbyte)! - Fix the dev server exiting when the dependency optimizer reaches a napi-rs package, such as `@napi-rs/canvas`. These packages load their native addon through a platform package, such as `@napi-rs/canvas-linux-x64-gnu`, whose entry is the `.node` file itself. The plugin that keeps `.node` files out of the optimizer only matched relative `.node` imports, so the optimizer tried to bundle the binary and failed with "stream did not contain valid UTF-8". Platform packages that resolve to a `.node` file are now kept external too, on both Vite 8 and Vite 7.
- Updated dependencies [[`664d5e8`](https://github.com/withzeusai/hercules-js/commit/664d5e8f34f9ad88221c71c093b6a42e9300d30e)]:
  - @usehercules/vite@2.1.1

## 1.0.5

### Patch Changes

- [#263](https://github.com/withzeusai/hercules-js/pull/263) [`775659e`](https://github.com/withzeusai/hercules-js/commit/775659ecdc5547a9d9921b8050ac7bb5146c55bc) Thanks [@delbyte](https://github.com/delbyte)! - Build the browser bundle for Safari and iOS 16. Vite 8 targets Safari 16.4 by default and leaves newer syntax from dependencies in place, such as the class static block in `@radix-ui/react-collection` 1.2.0. Safari and iPadOS 16.0 to 16.3 cannot parse it, so the whole app rendered as a blank page. CSS keeps Vite's default target. An app that sets `build.target` itself keeps its own target, and Vite 7 apps, which already target Safari 16, are unchanged.
- Updated dependencies [[`775659e`](https://github.com/withzeusai/hercules-js/commit/775659ecdc5547a9d9921b8050ac7bb5146c55bc)]:
  - @usehercules/vite@2.1.0

## 1.0.4

### Patch Changes

- [#253](https://github.com/withzeusai/hercules-js/pull/253) [`f5e5ec9`](https://github.com/withzeusai/hercules-js/commit/f5e5ec919c4d263426673e01995cd49ecd2e4ca7) Thanks [@delbyte](https://github.com/delbyte)! - Fix the dev server exiting on Vite 7 when a dependency loads a native addon, such as `ssh2-sftp-client` through `cpu-features`. The plugin that keeps `.node` files out of the dependency optimizer was only given to Rolldown, which Vite 8 uses. Vite 7 runs the optimizer on esbuild, so it now gets an esbuild version of the same plugin.
- Updated dependencies [[`f5e5ec9`](https://github.com/withzeusai/hercules-js/commit/f5e5ec919c4d263426673e01995cd49ecd2e4ca7)]:
  - @usehercules/vite@2.0.4

## 1.0.3

### Patch Changes

- [#234](https://github.com/withzeusai/hercules-js/pull/234) [`68610ea`](https://github.com/withzeusai/hercules-js/commit/68610ea583fdd45771855e1cedcfad084fce17a2) Thanks [@delbyte](https://github.com/delbyte)! - Keep native addon files out of dependency pre-bundling. `ssh2-sftp-client` is plain JavaScript, but its `ssh2` dependency loads `cpu-features`, which requires `../build/Release/cpufeatures.node`, an addon pnpm does not build by default. Pre-bundling failed with "Could not resolve '../build/Release/cpufeatures.node'", so the dev server exited on every start. The optimizer now leaves such files to be loaded when the code runs, so the package is still pre-bundled in the browser and the Worker.

- [#238](https://github.com/withzeusai/hercules-js/pull/238) [`85394fc`](https://github.com/withzeusai/hercules-js/commit/85394fc5aaeca01e902c190898ef74b9614ae7bb) Thanks [@delbyte](https://github.com/delbyte)! - Stop the dev server from failing every page with "Duplicate routes found with id" after a route file is turned into a folder, such as `routes/feria.tsx` replaced by `routes/feria/index.tsx`. The route tree imports routes without their extension, so a page requested in the moment between deleting `feria.tsx` and TanStack Router rewriting the route tree resolved `./routes/feria` to `routes/feria/index.tsx`, and the index route became its own child. The rewritten tree did not undo that, so every page answered 500 until the dev server restarted. The route tree's imports now resolve to route files only; the stale import fails like any missing file, and the rewritten tree loads cleanly.

- [#232](https://github.com/withzeusai/hercules-js/pull/232) [`bb02af3`](https://github.com/withzeusai/hercules-js/commit/bb02af3fc075efdbaa4f1812e33fad6ffd87dab8) Thanks [@grant0417](https://github.com/grant0417)! - Stop reporting a deleted route file as a bug in the Hercules preview. Vite handled a deleted file like an edited one: the browser was told to import the route again and logged "[vite] Failed to reload" and "[vite] Internal Server Error ENOENT", and the Worker reloaded with the old route tree and logged "Failed to load url /src/routes/... in routeTree.gen.ts", all in the second before TanStack Router rewrote the route tree and reloaded the page. On Hercules dev machines this came up whenever the agent removed a route or moved the home page under a layout, and was about 30% of the preview's automatic reloads on November 8. A deleted file that only the route tree imports now gets no update; one that other modules still import is left to Vite, so the broken import still shows.
- Updated dependencies [[`68610ea`](https://github.com/withzeusai/hercules-js/commit/68610ea583fdd45771855e1cedcfad084fce17a2), [`bb02af3`](https://github.com/withzeusai/hercules-js/commit/bb02af3fc075efdbaa4f1812e33fad6ffd87dab8)]:
  - @usehercules/vite@2.0.3

## 1.0.2

### Patch Changes

- [#224](https://github.com/withzeusai/hercules-js/pull/224) [`b1140ad`](https://github.com/withzeusai/hercules-js/commit/b1140adc64b88e5d1e630a9e9915f825f93f5087) Thanks [@delbyte](https://github.com/delbyte)! - Exclude Vite and its plugins (`vite`, `@tailwindcss/vite`, `@vitejs/plugin-react`, `@vitejs/plugin-react-swc`) from the dependency optimizer. A Node script under `src` that imports them, such as a prerender runner, or an app that lists one under `dependencies`, made Vite bundle `@tailwindcss/vite` and its native binary for the browser, which failed every dev server start.

- [#212](https://github.com/withzeusai/hercules-js/pull/212) [`fb2ad1f`](https://github.com/withzeusai/hercules-js/commit/fb2ad1f7ab1f51db1daa67315be1d0d3bf6a37f9) Thanks [@delbyte](https://github.com/delbyte)! - Render a page requested right after an edit with the edited code on Hercules dev machines. The watcher there waits about a second for a written file to settle before Vite reloads the Worker, and a page requested in that second was server-rendered from the old module while the browser loaded the new one, so React reported a hydration mismatch, often on `data-hercules-id` attributes shifted by the edit's line count. Page requests now wait while a write to a module the Worker loaded is pending, then follow the reload as before. A request is still never held longer than 3 seconds.

- [#231](https://github.com/withzeusai/hercules-js/pull/231) [`a40ef31`](https://github.com/withzeusai/hercules-js/commit/a40ef313e43094ba394b25328221e1cf07bb5979) Thanks [@delbyte](https://github.com/delbyte)! - Recover server rendering in dev when a file is created after a relative import of it failed. 1.0.1 recovered only from bare and aliased imports (`@/components/x`). A relative import (`./-lib/filters.ts`) failed with a different error, so the Worker kept answering `{"status":500,"unhandled":true,"message":"HTTPError"}` on every page after the file was written, until the importing file changed again or the dev server restarted. The next file created now re-transforms the importer and reloads the Worker for relative imports too.
- Updated dependencies [[`b1140ad`](https://github.com/withzeusai/hercules-js/commit/b1140adc64b88e5d1e630a9e9915f825f93f5087)]:
  - @usehercules/vite@2.0.2

## 1.0.1

### Patch Changes

- [#209](https://github.com/withzeusai/hercules-js/pull/209) [`bc895fd`](https://github.com/withzeusai/hercules-js/commit/bc895fd895e41dd4aa00838493d83401e7e588f2) Thanks [@delbyte](https://github.com/delbyte)! - Recover server rendering in dev when a file is created after an import of it failed. When code imported a file that did not exist yet, the Worker kept the failed import after the file was written, and every page answered `{"status":500,"statusText":"","unhandled":true,"message":"HTTPError"}` until the importing file changed again. The next file created now re-transforms the importer and reloads the Worker.

- [#223](https://github.com/withzeusai/hercules-js/pull/223) [`b299c5d`](https://github.com/withzeusai/hercules-js/commit/b299c5d24fbcfd7ff0de2aae912d5ad3a07ff6c9) Thanks [@grant0417](https://github.com/grant0417)! - Bundle `date-fns/locale`, `react-day-picker/locale`, `@phosphor-icons/react/ssr`, `@phosphor-icons/react/dist/ssr` and `zustand/middleware` up front when the app declares their package. A package name does not cover a subpath, so the first import of one after the server started made Vite bundle the dependencies again in the browser and the Worker and reload the page, which dropped requests in flight. On Hercules dev machines from October 29 to November 4 `date-fns/locale` did this in about 200 TanStack Start apps and the Phosphor server entry in 60.

## 1.0.0

### Major Changes

- [#203](https://github.com/withzeusai/hercules-js/pull/203) [`c545016`](https://github.com/withzeusai/hercules-js/commit/c5450167dbfbde5fd6ea9f6162466d02cbb63b3e) Thanks [@grant0417](https://github.com/grant0417)! - Release 1.0.0 with no source changes. From here on, a breaking change bumps the major version. Apps on a `^0.x` range do not pick this up on their own and need their range raised to `^1.0.0`.

## 0.1.1

### Patch Changes

- [#200](https://github.com/withzeusai/hercules-js/pull/200) [`a2c69d5`](https://github.com/withzeusai/hercules-js/commit/a2c69d54bf0053ca033f3b33a9bd0cb34a5a2c98) Thanks [@grant0417](https://github.com/grant0417)! - Release 0.1.1 with no source changes.
- Updated dependencies [[`6a8b36e`](https://github.com/withzeusai/hercules-js/commit/6a8b36ef32f8a9ba3063d2f77fc5eea9be5f3d10)]:
  - @usehercules/vite@2.0.1

## 0.1.0

### Minor Changes

- [#146](https://github.com/withzeusai/hercules-js/pull/146) [`2565481`](https://github.com/withzeusai/hercules-js/commit/2565481e8fead471e530b3bb28ba8d2489ebe1f6) Thanks [@grant0417](https://github.com/grant0417)! - Add `@usehercules/vite-tanstack`, a shared Vite and Vitest configuration for Hercules TanStack Start applications.

  `defineConfig()` assembles the standard plugin stack (TanStack devtools, Tailwind, `@usehercules/vite`, the Cloudflare Vite plugin targeting the `ssr` environment, TanStack Start, and plugin-react), the `@` and `@/convex` aliases, React and TanStack dedupe, up-front pre-bundling of the template packages in the browser and the Worker, a dev-only plugin that holds page requests while the Worker reloads, and the dev-server shape the Hercules preview expects. When `HERCULES_DEV_SERVER=true` it also pins the port, ignores changes under agent-managed directories, and waits for files to settle before triggering HMR. Plain Vite config values or a per-plugin options object can be passed to customise it.

  `defineVitestConfig()` from `@usehercules/vite-tanstack/vitest` shares the same aliases and defines the `convex` (edge runtime) and `frontend` (jsdom) test projects.

- [#185](https://github.com/withzeusai/hercules-js/pull/185) [`6ad2a56`](https://github.com/withzeusai/hercules-js/commit/6ad2a5625c5adde0b97874ce51dd9460f93dae28) Thanks [@grant0417](https://github.com/grant0417)! - Pre-bundle the app's own dependencies instead of a fixed list. `defineConfig()` now reads the runtime `dependencies` in `package.json` and bundles them up front in the browser and the `ssr` environment, skipping CSS-only and types-only packages, native addons, React, and anything another plugin excludes. The `ssr` environment also scans every file under `src` for imports. When `package.json` or the lockfile changes, the dev server restarts once the new packages are installed, so a package added mid-session is bundled before code imports it and Vite no longer re-optimizes while the app runs (which showed up as 504 "Outdated Optimize Dep", "Failed to fetch dynamically imported module", and unexplained reloads). `PREBUNDLED_PACKAGES` is replaced by `PREBUNDLED_ENTRIES`, which keeps only the subpath entries a package name does not cover. Set `prebundleDependencies: false` to opt out.

  `holdPagesDuringReload` now holds page requests only after the Worker receives a reload. It used to hold any page request within 500 ms of a file event, and miniflare writes its trace store under `.wrangler` on every request, so back-to-back page loads (such as a sign-in redirect) took about 500 ms each.

### Patch Changes

- [#195](https://github.com/withzeusai/hercules-js/pull/195) [`d42e0ab`](https://github.com/withzeusai/hercules-js/commit/d42e0ab6d4fb6521dd46d71829bba5d2aa4caeb0) Thanks [@grant0417](https://github.com/grant0417)! - Require `@tanstack/react-start` 1.169.3 or later. Earlier versions, and the `@tanstack/start-server-core` they pull in, are affected by GHSA-qx66-fv34-fjm8.

- [#193](https://github.com/withzeusai/hercules-js/pull/193) [`f76f96e`](https://github.com/withzeusai/hercules-js/commit/f76f96ec6e9d68f4f9043b4cb56ed68f50a08977) Thanks [@grant0417](https://github.com/grant0417)! - Turn the dev machine settings (`strictPort`, the watch ignores for agent-managed directories, and `awaitWriteFinish`) on when `HERCULES_DEV_MACHINE=1`, which the Hercules dev machine image sets and herculesd passes on to the dev server. They were gated on `HERCULES_DEV_SERVER=true` alone, which nothing on the platform sets, so they never turned on. `HERCULES_DEV_SERVER=true` still works as an alternate trigger.

  Pre-bundle every Base UI component entry when the app declares `@base-ui/react`: each one (`@base-ui/react/dialog`, ...) is its own optimizer entry, read from the package's export map minus `./internals/*`, so the first component the app imports no longer triggers a re-bundle and a full reload. `@shadcn/react/message-scroller` joins `PREBUNDLED_ENTRIES`.

  Turn on `resolve.tsconfigPaths` in the Vite and Vitest configs, next to the `@` and `@/convex` aliases, so any other `paths` the app adds to `tsconfig.json` resolve as well (Vite 8).

  Dependency pre-bundling in both `@usehercules/vite` and `@usehercules/vite-tanstack` now skips CSS-only fontsource packages (`@fontsource-variable/geist` and the like). Their export map lists an `index.d.css.ts` declaration, which was taken for a JavaScript entry, so Vite was asked to bundle a stylesheet.

- [#192](https://github.com/withzeusai/hercules-js/pull/192) [`5128d5d`](https://github.com/withzeusai/hercules-js/commit/5128d5d93275d5589404a738ef8e61ea86273ac6) Thanks [@grant0417](https://github.com/grant0417)! - Turn off `@usehercules/vite`'s new dependency pre-bundling inside the stack, since `hercules:prebundle-dependencies` already covers the browser and the Worker, and drop `prebundleDependencies` from the `hercules` option's type. The package no longer publishes its `src` directory.
- Updated dependencies [[`0c1da2b`](https://github.com/withzeusai/hercules-js/commit/0c1da2ba38fdf594cff1cb34d9dc535ec2c1ade2), [`c277313`](https://github.com/withzeusai/hercules-js/commit/c2773132579db4287f266ebde345a8f7b11c02a5), [`5128d5d`](https://github.com/withzeusai/hercules-js/commit/5128d5d93275d5589404a738ef8e61ea86273ac6), [`f76f96e`](https://github.com/withzeusai/hercules-js/commit/f76f96ec6e9d68f4f9043b4cb56ed68f50a08977)]:
  - @usehercules/vite@2.0.0
