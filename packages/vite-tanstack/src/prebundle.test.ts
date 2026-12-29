import { EventEmitter } from "node:events";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EnvironmentOptions, Plugin, ViteDevServer } from "vite";
import { BUILD_TOOL_PACKAGES, packageNameOf, sourceEntries } from "@usehercules/vite-common";
import { appRoot, declare, install, lib } from "@usehercules/vite-common/testing";
import {
  PREBUNDLED_ENTRIES,
  PREBUNDLED_ENTRY_NEEDS,
  PREBUNDLED_EXPORT_MAPS,
  dependenciesToPrebundle,
  prebundleDependencies,
  type PrebundleOptions,
} from "./prebundle";

type ConfigEnvironmentHook = (
  name: string,
  config: EnvironmentOptions,
) => EnvironmentOptions | undefined;

function configEnvironment(plugin: Plugin, name: string, config: EnvironmentOptions = {}) {
  return (plugin.configEnvironment as unknown as ConfigEnvironmentHook)(name, config);
}

function options(root: string, overrides: Partial<PrebundleOptions> = {}): PrebundleOptions {
  return { root, srcDir: "src", dependencies: true, extra: [], ...overrides };
}

describe("dependenciesToPrebundle", () => {
  it("leaves out React and the TanStack packages Start loads from source", () => {
    const root = appRoot(
      {
        react: "*",
        "react-dom": "*",
        "@tanstack/react-start": "*",
        "@tanstack/react-router": "*",
        "@tanstack/react-router-devtools": "*",
        zod: "*",
      },
      {
        react: lib,
        "react-dom": lib,
        "@tanstack/react-start": lib,
        "@tanstack/react-router": lib,
        "@tanstack/react-router-devtools": lib,
        zod: lib,
      },
    );
    expect(dependenciesToPrebundle(root)).toEqual(["zod"]);
  });
});

describe("prebundleDependencies", () => {
  const templateDependencies = Object.fromEntries(
    [...PREBUNDLED_ENTRIES, ...Object.values(PREBUNDLED_ENTRY_NEEDS)].map((entry) => [
      packageNameOf(entry),
      "*",
    ]),
  );

  it("runs only on the dev server, after the framework plugins", () => {
    const plugin = prebundleDependencies(options(appRoot({})));
    expect(plugin.apply).toBe("serve");
    expect(plugin.enforce).toBe("post");
  });

  it("bundles the dependencies and the declared template entries in the browser", () => {
    const root = appRoot({ ...templateDependencies, papaparse: "*" }, { papaparse: lib });
    const result = configEnvironment(prebundleDependencies(options(root)), "client");
    expect(result?.optimizeDeps?.include).toEqual(["papaparse", ...PREBUNDLED_ENTRIES]);
    expect(result?.optimizeDeps?.entries).toBeUndefined();
  });

  it("leaves out an entry that imports a backend the app does not declare", () => {
    const olympusApp = {
      "@usehercules/auth-tanstack": "*",
      "@usehercules/olympus": "*",
      "@tanstack/react-query": "*",
    };
    const onOlympus = configEnvironment(
      prebundleDependencies(options(appRoot(olympusApp))),
      "client",
    );
    expect(onOlympus?.optimizeDeps?.include).toEqual([
      "@usehercules/auth-tanstack/client",
      "@usehercules/olympus/client",
      "@usehercules/olympus/react",
      "@usehercules/olympus/react-query",
      "@usehercules/olympus/server",
    ]);

    const withoutQuery = configEnvironment(
      prebundleDependencies(options(appRoot({ "@usehercules/olympus": "*" }))),
      "client",
    );
    expect(withoutQuery?.optimizeDeps?.include).toEqual([
      "@usehercules/olympus/client",
      "@usehercules/olympus/react",
      "@usehercules/olympus/server",
    ]);
  });

  it("adds the server entries and a source scan in the Worker", () => {
    const root = appRoot({ convex: "*", papaparse: "*" }, { papaparse: lib });
    const result = configEnvironment(
      prebundleDependencies(options(root, { srcDir: "app" })),
      "ssr",
    );
    expect(result?.optimizeDeps?.include).toEqual([
      "papaparse",
      "convex/react",
      "convex/server",
      "convex/values",
      "convex/browser",
    ]);
    expect(result?.optimizeDeps?.entries).toEqual(sourceEntries("app"));
  });

  describe("Base UI", () => {
    const baseUi = {
      exports: {
        ".": "./index.js",
        "./dialog": { import: "./dialog/index.mjs", require: "./dialog/index.js" },
        "./menu": "./menu/index.js",
        "./package.json": "./package.json",
        "./internals/use-button": "./internals/use-button/index.js",
      },
    };

    it("bundles every component entry of a declared Base UI in both environments", () => {
      expect(Object.keys(PREBUNDLED_EXPORT_MAPS)).toEqual(["@base-ui/react"]);
      const root = appRoot({ "@base-ui/react": "*" }, { "@base-ui/react": baseUi });
      const plugin = prebundleDependencies(options(root));
      for (const environment of ["client", "ssr"]) {
        expect(configEnvironment(plugin, environment)?.optimizeDeps?.include).toEqual([
          "@base-ui/react",
          "@base-ui/react/dialog",
          "@base-ui/react/menu",
        ]);
      }
    });

    it("skips Base UI when the app does not declare it", () => {
      const root = appRoot({ zod: "*" }, { zod: lib, "@base-ui/react": baseUi });
      const result = configEnvironment(prebundleDependencies(options(root)), "client");
      expect(result?.optimizeDeps?.include).toEqual(["zod"]);
    });

    it("keeps the component entries when dependencies are off", () => {
      const root = appRoot({ "@base-ui/react": "*" }, { "@base-ui/react": baseUi });
      const result = configEnvironment(
        prebundleDependencies(options(root, { dependencies: false })),
        "client",
      );
      expect(result?.optimizeDeps?.include).toEqual([
        "@base-ui/react/dialog",
        "@base-ui/react/menu",
      ]);
    });
  });

  it("leaves other environments alone", () => {
    const plugin = prebundleDependencies(options(appRoot({ papaparse: "*" }, { papaparse: lib })));
    expect(configEnvironment(plugin, "rsc")).toBeUndefined();
  });

  it("excludes Vite and its plugins in both environments, even when listed as dependencies", () => {
    const root = appRoot(
      { "@tailwindcss/vite": "*", zod: "*" },
      { "@tailwindcss/vite": lib, zod: lib },
    );
    const plugin = prebundleDependencies(options(root));
    for (const environment of ["client", "ssr"]) {
      const result = configEnvironment(plugin, environment);
      expect(result?.optimizeDeps?.exclude).toEqual([...BUILD_TOOL_PACKAGES]);
      expect(result?.optimizeDeps?.include).toEqual(["zod"]);
    }
  });

  it("leaves native addon files out of the optimizer in both environments", () => {
    const plugin = prebundleDependencies(options(appRoot({})));
    for (const environment of ["client", "ssr"]) {
      const plugins = configEnvironment(plugin, environment)?.optimizeDeps?.rolldownOptions
        ?.plugins;
      expect(plugins).toEqual([
        expect.objectContaining({ name: "hercules:native-addons-external" }),
      ]);
    }
  });

  it("drops what another plugin excludes, by entry or by package", () => {
    const root = appRoot(
      { "@tanstack/react-router": "*", papaparse: "*", "start-lib": "*" },
      { papaparse: lib, "start-lib": lib },
    );
    const result = configEnvironment(prebundleDependencies(options(root)), "client", {
      optimizeDeps: { exclude: ["@tanstack/react-router", "start-lib"] },
    });
    expect(result?.optimizeDeps?.include).toEqual(["papaparse"]);
  });

  it("adds the extra entries, and only those when dependencies are off", () => {
    const root = appRoot({ papaparse: "*" }, { papaparse: lib });
    const result = configEnvironment(
      prebundleDependencies(options(root, { dependencies: false, extra: ["lodash/debounce"] })),
      "client",
    );
    expect(result?.optimizeDeps?.include).toEqual(["lodash/debounce"]);
  });
});

describe("restart on dependency changes", () => {
  interface FakeServer {
    server: ViteDevServer;
    watcher: EventEmitter & { add: ReturnType<typeof vi.fn> };
    restart: ReturnType<typeof vi.fn>;
  }

  function fakeServer(): FakeServer {
    const watcher = Object.assign(new EventEmitter(), { add: vi.fn() });
    const restart = vi.fn(() => new Promise<void>(() => {}));
    const server = {
      watcher,
      restart,
      config: { logger: { info: vi.fn() } },
      httpServer: new EventEmitter(),
      ws: { send: vi.fn() },
      environments: { client: { hot: { send: vi.fn() } } },
    } as unknown as ViteDevServer;
    return { server, watcher, restart };
  }

  function start(root: string, overrides: Partial<PrebundleOptions> = {}): FakeServer {
    const plugin = prebundleDependencies(options(root, overrides));
    configEnvironment(plugin, "client");
    const fake = fakeServer();
    (plugin.configureServer as (server: ViteDevServer) => void)(fake.server);
    return fake;
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("restarts once a newly installed package can be bundled", () => {
    const root = appRoot({ zod: "*" }, { zod: lib });
    const { watcher, restart } = start(root);
    expect(watcher.add).toHaveBeenCalledWith(
      expect.arrayContaining([path.join(root, "package.json"), path.join(root, "pnpm-lock.yaml")]),
    );

    install(root, "papaparse", lib);
    declare(root, { zod: "*", papaparse: "*" });
    watcher.emit("change", path.join(root, "package.json"));
    vi.advanceTimersByTime(1000);
    expect(restart).toHaveBeenCalledTimes(1);
  });

  it("does not watch when dependency bundling is off", () => {
    const root = appRoot({});
    const { watcher } = start(root, { dependencies: false });
    expect(watcher.add).not.toHaveBeenCalled();
  });
});
