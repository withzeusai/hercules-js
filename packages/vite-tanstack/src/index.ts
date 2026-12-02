import path from "node:path";
import {
  mergeConfig,
  type ConfigEnv,
  type PluginOption,
  type UserConfig,
  type UserConfigExport,
  type UserConfigFnPromise,
} from "vite";
import type { HerculesPluginOptions } from "@usehercules/vite";
import {
  importOptional,
  isHerculesDevMachine,
  isHerculesDevServer,
} from "@usehercules/vite-common";
import type { Options as ReactPluginOptions } from "@vitejs/plugin-react";
import type { PluginConfig as CloudflarePluginConfig } from "@cloudflare/vite-plugin";
import type { TanStackDevtoolsViteConfig } from "@tanstack/devtools-vite";
import type { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { herculesAliases } from "./aliases";
import { compileRouteFileFirst } from "./compile-route-file-first";
import { exactRouteTreeImports } from "./exact-route-tree-imports";
import { holdPagesDuringReload } from "./hold-pages-during-reload";
import { prebundleDependencies } from "./prebundle";
import { reloadAfterMissingImport } from "./reload-after-missing-import";
import { skipDeletedRouteUpdates } from "./skip-deleted-route-updates";

export type { Alias } from "vite";
export {
  HERCULES_DEV_MACHINE_ENV,
  HERCULES_DEV_SERVER_ENV,
  isHerculesDevMachine,
  isHerculesDevServer,
} from "@usehercules/vite-common";
export { herculesAliases, type AliasDirs } from "./aliases";
export { exactRouteTreeImports } from "./exact-route-tree-imports";
export { holdPagesDuringReload } from "./hold-pages-during-reload";
export { reloadAfterMissingImport } from "./reload-after-missing-import";
export { skipDeletedRouteUpdates } from "./skip-deleted-route-updates";
export {
  PREBUNDLED_ENTRIES,
  PREBUNDLED_EXPORT_MAPS,
  SSR_PREBUNDLED_ENTRIES,
  prebundleDependencies,
  dependenciesToPrebundle,
  type PrebundleOptions,
} from "./prebundle";

/** Options accepted by `tanstackStart()` from `@tanstack/react-start/plugin/vite`. */
export type TanStackStartPluginOptions = NonNullable<Parameters<typeof tanstackStart>[0]>;

const PACKAGE_NAME = "@usehercules/vite-tanstack";

/**
 * Directories written by agents and tooling rather than by the app. Changes
 * there must never trigger an HMR update or a full reload.
 */
export const TOOL_MANAGED_WATCH_IGNORES: readonly string[] = [
  "**/.agents/**",
  "**/.claude/**",
  "**/.hercules/**",
  "**/.tanstack/tmp/**",
  "**/.workspace/**",
  "**/.wrangler/**",
];

/** Packages that must resolve to a single copy or React and TanStack break at runtime. */
export const DEDUPE: readonly string[] = [
  "react",
  "react-dom",
  "react/jsx-runtime",
  "react/jsx-dev-runtime",
  "@tanstack/react-query",
  "@tanstack/query-core",
  "@tanstack/react-router",
];

export interface HerculesTanStackConfigOptions {
  /** Extra Vite plugins, appended after the Hercules plugin stack. */
  plugins?: PluginOption[];

  /**
   * Vite options merged over the generated config. Anything set here wins
   * over the defaults, so this is the escape hatch for one-off tweaks.
   */
  vite?: UserConfig;

  /**
   * Entries to bundle up front in the browser and on the server, on top of
   * the app's dependencies, {@link PREBUNDLED_ENTRIES} and
   * {@link PREBUNDLED_EXPORT_MAPS}. Use it for an entry a package name does
   * not cover, such as a subpath (`lodash/debounce`) or a dependency of an
   * excluded package (`excluded > nested`).
   */
  prebundle?: string[];

  /**
   * Bundle every runtime dependency in the app's `package.json` up front, and
   * restart the dev server when the dependencies change, so a package the
   * agent installs never makes Vite re-optimize mid-session. See
   * {@link prebundleDependencies}. `false` bundles only {@link PREBUNDLED_ENTRIES},
   * {@link PREBUNDLED_EXPORT_MAPS} and `prebundle`.
   * @default true
   */
  prebundleDependencies?: boolean;

  /**
   * Hold page requests while the dev server reloads the Worker, so the first
   * render after a full reload does not fail. See {@link holdPagesDuringReload}.
   * @default true
   */
  holdPagesDuringReload?: boolean;

  /**
   * Application source directory, relative to the Vite root. Mapped to `@`.
   * @default "src"
   */
  srcDir?: string;

  /**
   * Convex functions directory, relative to the Vite root. Mapped to
   * `@/convex`. Pass `false` for apps without Convex.
   * @default "convex"
   */
  convexDir?: string | false;

  /**
   * Olympus functions directory, relative to the Vite root. Mapped to
   * `@/olympus`. For apps on Olympus, which also pass `convexDir: false`.
   * @default false
   */
  olympusDir?: string | false;

  /** Options forwarded to `@vitejs/plugin-react`. */
  react?: ReactPluginOptions;

  /** Options forwarded to `tanstackStart()`. */
  tanstackStart?: TanStackStartPluginOptions;

  /**
   * Options forwarded to `@cloudflare/vite-plugin`. The plugin targets the
   * `ssr` environment so the TanStack Start server runs in workerd during
   * dev and builds into a Worker. Pass `false` to build without it.
   */
  cloudflare?: CloudflarePluginConfig | false;

  /**
   * Options forwarded to `@usehercules/vite`. Pass `false` to leave the
   * Hercules dev tooling (component tagger, visual editor endpoints) out of
   * the stack. Its dependency pre-bundling stays off: the
   * `hercules:prebundle-dependencies` plugin covers both environments.
   */
  hercules?: Omit<HerculesPluginOptions, "prebundleDependencies"> | false;

  /**
   * Options forwarded to `@tanstack/devtools-vite`. Console piping and
   * enhanced logs are off unless set here: server logs already reach the
   * terminal, and piping them into the browser prints each line twice.
   * Pass `false` to skip it.
   */
  devtools?: TanStackDevtoolsViteConfig | false;

  /**
   * Whether to include `@tailwindcss/vite`.
   * @default true
   */
  tailwind?: boolean;
}

const OPTION_KEYS: ReadonlySet<string> = new Set<keyof HerculesTanStackConfigOptions>([
  "vite",
  "prebundle",
  "prebundleDependencies",
  "holdPagesDuringReload",
  "srcDir",
  "convexDir",
  "olympusDir",
  "react",
  "tanstackStart",
  "cloudflare",
  "hercules",
  "devtools",
  "tailwind",
]);

async function normalizeOptions(
  config: HerculesTanStackConfigOptions | UserConfigExport | undefined,
  env: ConfigEnv,
): Promise<HerculesTanStackConfigOptions> {
  if (config === undefined) return {};
  if (typeof config === "function") return { vite: await config(env) };
  if (config instanceof Promise) return { vite: await config };
  const isOptions = Object.keys(config).some((key) => OPTION_KEYS.has(key));
  return isOptions ? (config as HerculesTanStackConfigOptions) : { vite: config as UserConfig };
}

/**
 * Build the Vite plugin stack. Everything is imported lazily so a disabled
 * plugin costs nothing at config load and optional peers stay optional.
 */
async function buildPlugins(
  options: HerculesTanStackConfigOptions,
  root: string,
): Promise<PluginOption[]> {
  const plugins: PluginOption[] = [];

  if (options.holdPagesDuringReload !== false) plugins.push(holdPagesDuringReload());
  plugins.push(reloadAfterMissingImport());
  plugins.push(skipDeletedRouteUpdates());
  plugins.push(exactRouteTreeImports());
  plugins.push(compileRouteFileFirst());

  plugins.push(
    prebundleDependencies({
      root,
      srcDir: options.srcDir ?? "src",
      dependencies: options.prebundleDependencies !== false,
      extra: options.prebundle ?? [],
    }),
  );

  if (options.devtools !== false) {
    const mod = await importOptional(
      "@tanstack/devtools-vite",
      () => import("@tanstack/devtools-vite"),
      { explicit: options.devtools !== undefined, owner: PACKAGE_NAME },
    );
    if (mod) {
      plugins.push(
        mod.devtools({
          consolePiping: { enabled: false },
          enhancedLogs: { enabled: false },
          ...options.devtools,
        }),
      );
    }
  }

  if (options.tailwind !== false) {
    const { default: tailwindcss } = await import("@tailwindcss/vite");
    plugins.push(tailwindcss());
  }

  if (options.hercules !== false) {
    const { hercules } = await import("@usehercules/vite");
    plugins.push(hercules({ ...options.hercules, prebundleDependencies: false }));
  }

  if (options.cloudflare !== false) {
    const mod = await importOptional(
      "@cloudflare/vite-plugin",
      () => import("@cloudflare/vite-plugin"),
      { explicit: options.cloudflare !== undefined, owner: PACKAGE_NAME },
    );
    if (mod) {
      plugins.push(mod.cloudflare({ viteEnvironment: { name: "ssr" }, ...options.cloudflare }));
    }
  }

  const { tanstackStart } = await import("@tanstack/react-start/plugin/vite");
  plugins.push(tanstackStart(options.tanstackStart));

  const { default: react } = await import("@vitejs/plugin-react");
  plugins.push(react(options.react));

  if (options.plugins) plugins.push(...options.plugins);
  return plugins;
}

function rootOf(options: HerculesTanStackConfigOptions): string {
  return path.resolve(options.vite?.root ?? process.cwd());
}

/**
 * Whether the dev server runs on a Hercules dev machine. The machine image
 * sets `HERCULES_DEV_MACHINE=1` and herculesd passes it on to the dev server
 * it starts. `HERCULES_DEV_SERVER=true` turns the same settings on elsewhere.
 */
function onHerculesDevMachine(): boolean {
  return isHerculesDevMachine() || isHerculesDevServer();
}

/**
 * Base config shared by every Hercules TanStack Start app. Kept separate from
 * `defineConfig` so the Vitest helper can reuse the same aliases.
 */
export function herculesBaseConfig(
  options: HerculesTanStackConfigOptions,
  { sandbox = onHerculesDevMachine() }: { sandbox?: boolean } = {},
): UserConfig {
  const root = rootOf(options);
  const { srcDir = "src", convexDir = "convex", olympusDir = false } = options;

  return {
    resolve: {
      alias: herculesAliases({ root, srcDir, convexDir, olympusDir }),
      // Any other `paths` in tsconfig.json resolve too. Vite 7 ignores this;
      // the aliases above cover `@`, `@/convex` and `@/olympus` on both.
      tsconfigPaths: true,
      dedupe: [...DEDUPE],
    },
    // Dependency pre-bundling for the browser and the "ssr" (Worker)
    // environment is set by the `hercules:prebundle-dependencies` plugin, which needs the
    // excludes other plugins add. See `prebundle.ts`.
    build: {
      chunkSizeWarningLimit: 1000,
    },
    server: {
      // The Hercules preview proxies to the dev server from another origin,
      // and the platform captures errors itself, so the overlay stays off.
      host: "0.0.0.0",
      port: 5173,
      allowedHosts: true,
      hmr: { overlay: false },
      ...(sandbox
        ? {
            // The platform routes to a fixed port; falling back to another
            // would leave the preview pointing at nothing.
            strictPort: true,
            watch: {
              ignored: [...TOOL_MANAGED_WATCH_IGNORES],
              // Agents write files in bursts. Wait for a file to settle so a
              // half-written module never reaches the browser.
              awaitWriteFinish: { stabilityThreshold: 1000, pollInterval: 100 },
            },
          }
        : {}),
    },
  };
}

/**
 * Vite config for a Hercules TanStack Start app.
 *
 * Accepts either the same values as Vite's own `defineConfig` (an object,
 * promise, or function) which are merged over the Hercules defaults, or a
 * {@link HerculesTanStackConfigOptions} object to tune the individual plugins.
 *
 * @example
 * ```ts
 * import { defineConfig } from "@usehercules/vite-tanstack";
 * export default defineConfig();
 * ```
 */
export function defineConfig(
  config?: HerculesTanStackConfigOptions | UserConfigExport,
): UserConfigFnPromise {
  return async (env) => {
    const options = await normalizeOptions(config, env);
    const base = herculesBaseConfig(options);
    base.plugins = await buildPlugins(options, rootOf(options));
    return options.vite ? mergeConfig(base, options.vite) : base;
  };
}

export default defineConfig;
