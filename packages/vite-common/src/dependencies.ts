import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * Dependencies of packages that ship a native addon. The optimizer cannot
 * bundle a `.node` binary, and one failing entry fails the whole run, which
 * leaves the dev server without any pre-bundled dependency.
 */
const NATIVE_ADDON_LOADERS: ReadonlySet<string> = new Set([
  "bindings",
  "nan",
  "node-addon-api",
  "node-gyp-build",
  "node-pre-gyp",
  "@mapbox/node-pre-gyp",
  "prebuild-install",
]);

/**
 * Vite and its React and Tailwind plugins. They run only in Node, but a Node
 * script under `src`, such as a prerender runner, can import them, and an app
 * can list one under `dependencies`. The optimizer must neither scan nor
 * bundle them: `@tailwindcss/vite` and `@vitejs/plugin-react-swc` load native
 * binaries, which fail the whole run.
 */
export const BUILD_TOOL_PACKAGES: readonly string[] = [
  "vite",
  "@tailwindcss/vite",
  "@vitejs/plugin-react",
  "@vitejs/plugin-react-swc",
];

/** Platform builds of a napi-rs or sharp style package, such as `@img/sharp-linux-x64`. */
export const PLATFORM_PACKAGE = /-(?:darwin|linux|win32|freebsd|android)-(?:x64|arm64|arm|ia32)\b/;

/** Matches what Vite's optimizer accepts as an entry, minus type declarations. */
const JS_ENTRY = /\.[cm]?[jt]s$/;
// `.d.ts` and `.d.mts`, and declarations for other file types, such as the
// `index.d.css.ts` a fontsource package lists for its stylesheet.
const TYPE_DECLARATION = /\.d\.(?:[^./]+\.)?[cm]?ts$/;

export interface Manifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  exports?: unknown;
  module?: unknown;
  main?: unknown;
  browser?: unknown;
  gypfile?: unknown;
  binary?: unknown;
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

export function readManifest(file: string): Manifest | undefined {
  return readJson(file) as Manifest | undefined;
}

/**
 * The package that owns an `optimizeDeps.include` entry:
 * `@scope/name/sub > nested` gives `@scope/name`.
 */
export function packageNameOf(entry: string): string {
  const first = entry.split(">")[0]!.trim();
  const parts = first.split("/");
  return first.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
}

/** The dependency names the app's `package.json` declares, or `undefined` if it cannot be read. */
export function readDeclaredDependencies(root: string): Set<string> | undefined {
  const pkg = readManifest(path.join(root, "package.json"));
  if (!pkg) return undefined;
  return new Set([
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
  ]);
}

/**
 * Keeps the entries whose package the app declares. An app that removes a
 * template package must not get "Failed to resolve dependency" on every start.
 */
export function onlyDeclared(
  entries: readonly string[],
  declared: Set<string> | undefined,
): string[] {
  if (!declared) return [...entries];
  return entries.filter((entry) => declared.has(packageNameOf(entry)));
}

/** Every file path a conditional `exports` target can point at. */
function exportTargets(target: unknown): string[] {
  if (typeof target === "string") return [target];
  if (Array.isArray(target)) return target.flatMap(exportTargets);
  if (target && typeof target === "object") return Object.values(target).flatMap(exportTargets);
  return [];
}

function isJsEntry(file: string): boolean {
  return JS_ENTRY.test(file) && !TYPE_DECLARATION.test(file);
}

/**
 * The files `import "name"` can load JavaScript from, relative to the
 * package. None for a CSS-only package such as a font, a types-only package,
 * or one that exports only subpaths: the optimizer has nothing to bundle
 * under its bare name.
 */
function jsRootEntries(manifest: Manifest, packageDir: string): string[] {
  const { exports } = manifest;
  if (exports !== undefined && exports !== null) {
    if (typeof exports === "string" || Array.isArray(exports)) {
      return exportTargets(exports).filter(isJsEntry);
    }
    if (typeof exports === "object") {
      const keys = Object.keys(exports);
      const isSubpathMap = keys.some((key) => key.startsWith("."));
      const root = isSubpathMap ? (exports as Record<string, unknown>)["."] : exports;
      return exportTargets(root).filter(isJsEntry);
    }
  }
  for (const field of [manifest.module, manifest.main]) {
    if (typeof field !== "string" || field === "") continue;
    // `"main": "lib/index"` resolves like a bare path, so only reject a
    // field that names a file of another type.
    return isJsEntry(field) || path.extname(field) === "" ? [field] : [];
  }
  if (typeof manifest.browser === "string") {
    return isJsEntry(manifest.browser) ? [manifest.browser] : [];
  }
  return existsSync(path.join(packageDir, "index.js")) ? ["index.js"] : [];
}

/** Whether the package loads a compiled `.node` addon. */
function hasNativeAddon(manifest: Manifest): boolean {
  if (manifest.gypfile === true || manifest.binary !== undefined) return true;
  const dependencies = [
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.optionalDependencies ?? {}),
  ];
  return dependencies.some((name) => NATIVE_ADDON_LOADERS.has(name) || PLATFORM_PACKAGE.test(name));
}

/** The path as written, then with each extension Vite's resolver adds by default. */
const RESOLVE_EXTENSIONS: readonly string[] = [
  "",
  ".json",
  ".js",
  ".mjs",
  ".ts",
  ".mts",
  ".jsx",
  ".tsx",
];

/** The first path that exists among `file` and `file` with each resolve extension. */
function existingFile(file: string): string | undefined {
  return RESOLVE_EXTENSIONS.map((extension) => file + extension).find((candidate) =>
    existsSync(candidate),
  );
}

/**
 * Comments, string and template literals, `require("./x")` calls, and `try`
 * blocks. Matched together, each comment or literal is consumed from its first
 * character, so a `require` inside one, such as an example in an error
 * message, does not count. `specifier` is the relative path of a real call,
 * and `tryBlock` is set on a `try` outside literals. Regex literals and
 * nested templates are not modeled: a quote in a regex literal can shift what
 * counts as a literal on that line.
 */
const REQUIRE_OUTSIDE_LITERALS =
  /\/\*[\s\S]*?\*\/|\/\/[^\n]*|`(?:\\[\s\S]|[^\\`])*`|(["'])(?:\\.|(?!\1)[^\\\n])*\1|\brequire\s*\(\s*(["'])(?<specifier>\.\.?\/[^"'{}\n]+)\2\s*\)|(?<tryBlock>\btry\s*\{)/g;

/**
 * The relative paths a file requires outside comments and literals. None if
 * it cannot be read, as a directory cannot, or if it has a `try` block: both
 * optimizers let a require inside `try` fail, and a regex cannot tell which
 * calls the block guards.
 */
function relativeRequires(file: string): string[] {
  try {
    const specifiers: string[] = [];
    for (const { groups } of readFileSync(file, "utf8").matchAll(REQUIRE_OUTSIDE_LITERALS)) {
      if (groups?.tryBlock) return [];
      if (groups?.specifier) specifiers.push(groups.specifier);
    }
    return specifiers;
  } catch {
    return [];
  }
}

/** The paths a `browser` field object remaps or disables, such as `./server-only.js`. */
function browserMappedFiles(manifest: Manifest, packageDir: string): ReadonlySet<string> {
  const { browser } = manifest;
  if (!browser || typeof browser !== "object") return new Set();
  return new Set(Object.keys(browser).map((key) => path.join(packageDir, key)));
}

/**
 * Whether a required path names a file, with or without an extension the
 * optimizer adds, or one the `browser` field maps, as Vite matches it: the
 * key itself, or the key without `.js` or `/index.js`.
 */
function resolves(file: string, browserMapped: ReadonlySet<string>): boolean {
  return (
    RESOLVE_EXTENSIONS.some(
      (extension) => existsSync(file + extension) || browserMapped.has(file + extension),
    ) || browserMapped.has(path.join(file, "index.js"))
  );
}

/**
 * Whether every root entry file requires a relative file the package does not
 * ship. `tesseract.js-core` requires `./tesseract-core.asm`, which no
 * published version contains. One import the optimizer cannot resolve fails
 * the whole run, so a dependency the app never imports would crash the dev
 * server.
 *
 * Only `require` calls in the entry files are read. CommonJS published
 * without a build step is where such a path survives; an ES module entry is
 * almost always build output whose imports were resolved, and matching
 * `import` syntax also matches import-like text inside strings, as in
 * `@babel/parser`'s error messages. A missing file deeper in the package
 * still fails the run.
 *
 * The entries are those of every export condition, plus a `browser` string
 * when there are no `exports`, and the package is dropped only when none of
 * them works, so whichever one the optimizer picks would fail. A path the
 * `browser` field remaps or disables, such as `{ "./server-only.js": false }`,
 * resolves for the optimizer even when the file is missing.
 */
function requiresMissingFile(
  manifest: Manifest,
  packageDir: string,
  entries: readonly string[],
): boolean {
  const browserMapped = browserMappedFiles(manifest, packageDir);
  // Conditions often name one file several times, as lucide-react's `node` and `require` do.
  const candidates = new Set(entries);
  // Vite reads a `browser` string only when there are no `exports`.
  const { exports } = manifest;
  if ((exports === undefined || exports === null) && typeof manifest.browser === "string") {
    candidates.add(manifest.browser);
  }
  return [...candidates].every((entry) => {
    const file = existingFile(path.join(packageDir, entry));
    // An entry that is not shipped is not read, and it keeps the package.
    if (!file) return false;
    return relativeRequires(file).some(
      (specifier) => !resolves(path.resolve(path.dirname(file), specifier), browserMapped),
    );
  });
}

/**
 * Whether a file or directory in the project root has the package's name.
 * With `resolve.tsconfigPaths`, a bare name is looked up from the root first,
 * so `convex` resolves to the app's `convex.json`, and the optimizer warns
 * "Cannot optimize dependency" on every start.
 */
function isShadowedByProjectPath(root: string, name: string): boolean {
  return existingFile(path.join(root, name)) !== undefined;
}

interface ConvexConfig {
  node?: { externalPackages?: unknown };
}

/**
 * The packages the app's `convex.json` lists under `node.externalPackages`.
 * Convex installs them for its Node runtime instead of bundling them, so they
 * are server code, and bundling one for the browser can fail the whole
 * optimizer run: `twilio` requires `https`, for one. The wildcard `"*"`,
 * which makes every package external, says nothing about what the browser
 * imports, and it matches no package name, so it leaves every dependency in.
 */
function convexExternalPackages(root: string): ReadonlySet<string> {
  const config = readJson(path.join(root, "convex.json")) as ConvexConfig | null | undefined;
  const packages = config?.node?.externalPackages;
  if (!Array.isArray(packages)) return new Set();
  return new Set(packages.filter((name): name is string => typeof name === "string"));
}

/**
 * The app's runtime `dependencies` that can be bundled up front, read from
 * the installed packages, minus the names in `never` and the packages
 * `convex.json` keeps on the server. A dependency that is declared but not
 * installed yet is left out until it is, so a restart in the middle of an
 * install does not drop it with a "Failed to resolve dependency" warning.
 */
export function dependenciesToPrebundle(root: string, never: ReadonlySet<string>): string[] {
  const pkg = readManifest(path.join(root, "package.json"));
  const names = Object.keys(pkg?.dependencies ?? {}).sort();
  const serverOnly = convexExternalPackages(root);
  return names.filter((name) => {
    if (never.has(name) || serverOnly.has(name) || name.startsWith("@types/")) return false;
    if (isShadowedByProjectPath(root, name)) return false;
    const packageDir = path.join(root, "node_modules", name);
    const manifest = readManifest(path.join(packageDir, "package.json"));
    if (!manifest) return false;
    const entries = jsRootEntries(manifest, packageDir);
    return (
      entries.length > 0 &&
      !hasNativeAddon(manifest) &&
      !requiresMissingFile(manifest, packageDir, entries)
    );
  });
}

export interface ExportedSubpathsOptions {
  /** Leaves out a subpath, given as its export map key, such as `./internals/noop`. */
  exclude?: (subpath: string) => boolean;
}

/**
 * The subpath entries an installed package publishes in its `exports` map,
 * such as `@base-ui/react/dialog` for `"./dialog"`. A package that ships one
 * entry per component has each one treated as its own package by the
 * optimizer, so listing them all covers a component the app starts using
 * later. Left out: the root entry (a dependency like any other), pattern keys
 * such as `./*`, and subpaths that load no JavaScript, such as
 * `./package.json` or a stylesheet. Returns nothing when the package is not
 * installed.
 */
export function exportedSubpaths(
  root: string,
  name: string,
  { exclude }: ExportedSubpathsOptions = {},
): string[] {
  const manifest = readManifest(path.join(root, "node_modules", name, "package.json"));
  const { exports } = manifest ?? {};
  if (!exports || typeof exports !== "object" || Array.isArray(exports)) return [];
  return Object.entries(exports as Record<string, unknown>)
    .filter(
      ([key, target]) =>
        key.startsWith("./") &&
        !key.includes("*") &&
        !exclude?.(key) &&
        exportTargets(target).some(isJsEntry),
    )
    .map(([key]) => `${name}/${key.slice(2)}`);
}

/** Drops entries whose package the environment excludes from optimization. */
export function withoutExcluded(
  entries: string[],
  exclude: readonly string[] | undefined,
): string[] {
  if (!exclude?.length) return entries;
  const excluded = new Set(exclude);
  return entries.filter((entry) => !excluded.has(entry) && !excluded.has(packageNameOf(entry)));
}

export interface SourceEntriesOptions {
  /**
   * Scan server modules too: `*.server.*` files and the `server` directory.
   * An environment that never runs them leaves them out, so their Node-only
   * imports never become optimizer entries.
   * @default true
   */
  serverFiles?: boolean;
}

/**
 * `optimizeDeps.entries` globs for every source file under `srcDir`, minus
 * tests, stories and type declarations. Routes load lazily, so scanning only
 * the entry's static imports would meet a package first when a page that
 * imports it renders.
 */
export function sourceEntries(
  srcDir: string,
  { serverFiles = true }: SourceEntriesOptions = {},
): string[] {
  const dir = srcDir.replace(/\/+$/, "");
  return [
    `${dir}/**/*.{js,jsx,ts,tsx,mjs,mts}`,
    `!${dir}/**/*.d.{ts,mts}`,
    `!${dir}/**/*.{test,spec,stories}.{js,jsx,ts,tsx,mjs,mts}`,
    `!${dir}/**/__tests__/**`,
    `!${dir}/**/__mocks__/**`,
    ...(serverFiles ? [] : [`!${dir}/**/*.server.{js,jsx,ts,tsx,mjs,mts}`, `!${dir}/server/**`]),
  ];
}
