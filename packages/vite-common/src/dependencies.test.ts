import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  dependenciesToPrebundle,
  exportedSubpaths,
  onlyDeclared,
  packageNameOf,
  sourceEntries,
  withoutExcluded,
} from "./dependencies";
import { appRoot, lib } from "./testing";

const none: ReadonlySet<string> = new Set();

/** Writes each file under `dir`, creating its directories. */
function writeFiles(dir: string, files: Record<string, string>): void {
  for (const [name, contents] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), contents);
  }
}

describe("packageNameOf", () => {
  it.each([
    ["clsx", "clsx"],
    ["convex/react", "convex"],
    ["motion/react", "motion"],
    ["@hookform/resolvers/zod", "@hookform/resolvers"],
    ["@tanstack/react-router > @tanstack/react-store", "@tanstack/react-router"],
  ])("maps %s to %s", (entry, name) => {
    expect(packageNameOf(entry)).toBe(name);
  });
});

describe("onlyDeclared", () => {
  it("keeps every entry when package.json cannot be read", () => {
    expect(onlyDeclared(["clsx", "zod"], undefined)).toEqual(["clsx", "zod"]);
  });

  it("drops entries whose package the app does not declare", () => {
    expect(onlyDeclared(["clsx", "convex/react", "zod"], new Set(["convex", "zod"]))).toEqual([
      "convex/react",
      "zod",
    ]);
  });
});

describe("dependenciesToPrebundle", () => {
  it("keeps installed runtime dependencies that load JavaScript", () => {
    const root = appRoot(
      { papaparse: "*", zod: "*", clsx: "*", "lib-noext": "*", "lib-index": "*" },
      {
        papaparse: { main: "papaparse.min.js" },
        zod: { exports: { ".": { types: "./index.d.ts", import: "./index.js" } } },
        clsx: { exports: { import: "./dist/clsx.mjs", default: "./dist/clsx.js" } },
        "lib-noext": { main: "lib/index" },
        "lib-index": {},
      },
    );
    writeFileSync(path.join(root, "node_modules/lib-index/index.js"), "");
    expect(dependenciesToPrebundle(root, none)).toEqual([
      "clsx",
      "lib-index",
      "lib-noext",
      "papaparse",
      "zod",
    ]);
  });

  it("leaves out packages the optimizer cannot bundle", () => {
    const root = appRoot(
      {
        "@types/papaparse": "*",
        "@fontsource-variable/geist": "*",
        "@fontsource-variable/geist-mono": "*",
        "subpaths-only": "*",
        "native-gyp": "*",
        "native-loader": "*",
        sharp: "*",
        "not-installed": "*",
      },
      {
        "@types/papaparse": { types: "index.d.ts" },
        "@fontsource-variable/geist": { main: "index.css", exports: { ".": "./index.css" } },
        // The shape fontsource publishes: a declaration for the stylesheet.
        "@fontsource-variable/geist-mono": {
          main: "index.css",
          exports: {
            ".": { types: "./index.d.css.ts", sass: "./index.css", default: "./index.css" },
            "./*": { sass: "./*.css", default: "./*.css" },
          },
        },
        "subpaths-only": { exports: { "./client": "./client.js" } },
        "native-gyp": { main: "index.js", gypfile: true },
        "native-loader": { main: "index.js", dependencies: { "node-gyp-build": "*" } },
        sharp: { main: "lib/index.js", optionalDependencies: { "@img/sharp-linux-x64": "*" } },
      },
    );
    expect(dependenciesToPrebundle(root, none)).toEqual([]);
  });

  it("leaves out a package whose entry requires a file it does not ship", () => {
    // The shape of tesseract.js-core 7: `./tesseract-core.asm` is in no published version.
    const root = appRoot({ "tesseract.js-core": "*", "broken-conditions": "*" });
    writeFiles(path.join(root, "node_modules/tesseract.js-core"), {
      "package.json": JSON.stringify({ main: "index.js" }),
      "index.js":
        "// try { legacy }\nmodule.exports = typeof WebAssembly === 'object'\n  ? require('./tesseract-core')\n  : require('./tesseract-core.asm');",
      "tesseract-core.js": "",
    });
    writeFiles(path.join(root, "node_modules/broken-conditions"), {
      "package.json": JSON.stringify({
        exports: { ".": { require: "./index.cjs", default: "./main.cjs" } },
        // Vite ignores a `browser` string next to `exports`.
        browser: "./browser.js",
      }),
      "index.cjs":
        'const url = "https://example.com"; module.exports = require( "../lib/gone.js" );',
      "main.cjs": 'const note = "try { it }"; module.exports = require("./gone");',
      "browser.js": "",
    });
    expect(dependenciesToPrebundle(root, none)).toEqual([]);
  });

  it("keeps a package whose entry requires only files it ships", () => {
    const root = appRoot({
      "browser-entry": "*",
      "browser-mapped": "*",
      "cjs-lib": "*",
      "esm-lib": "*",
      "require-condition": "*",
      "try-guarded": "*",
    });
    writeFiles(path.join(root, "node_modules/cjs-lib"), {
      "package.json": JSON.stringify({ main: "lib/index" }),
      "lib/index.js": [
        'require("./util"); require("../data.json"); require("./dir"); require("bare");',
        '// const old = require("./removed");',
        '/* require("./removed") */',
        'const template = `require("./${name}")`;',
        'const example = `require("./gone")`;',
        'module.exports = \'Example: require("./not-a-module")\'; require("./util.js");',
        'const url = "http://example.com"; require("./util");',
      ].join("\n"),
      "lib/util.js": "",
      "lib/dir/index.js": "",
      "data.json": "{}",
    });
    // The `browser` field disables a file the browser never loads, so its absence is fine.
    writeFiles(path.join(root, "node_modules/browser-mapped"), {
      "package.json": JSON.stringify({
        main: "index.js",
        browser: {
          "./server-only.js": false,
          "./lib/node.js": "./lib/browser.js",
          "./worker/index.js": false,
        },
      }),
      "index.js": 'require("./server-only"); require("./lib/node.js"); require("./worker");',
      "lib/browser.js": "",
    });
    // The optimizer loads `browser.js` or `index.mjs`, so a broken Node entry does not matter.
    writeFiles(path.join(root, "node_modules/browser-entry"), {
      "package.json": JSON.stringify({ main: "index.js", browser: "browser.js" }),
      "index.js": 'require("./server-only");',
      "browser.js": "",
    });
    writeFiles(path.join(root, "node_modules/require-condition"), {
      "package.json": JSON.stringify({
        exports: { ".": { import: "./index.mjs", require: "./index.cjs" } },
      }),
      "index.mjs": "",
      "index.cjs": 'module.exports = require("../lib/gone.js");',
    });
    // Import-like text in a string, as in @babel/parser's error messages, is not an import.
    writeFiles(path.join(root, "node_modules/esm-lib"), {
      "package.json": JSON.stringify({ module: "index.mjs" }),
      "index.mjs": "export const message = 'Only `import x from \"./module\"` is valid.';",
    });
    // Both optimizers let a require inside `try` fail.
    writeFiles(path.join(root, "node_modules/try-guarded"), {
      "package.json": JSON.stringify({ main: "index.js" }),
      "index.js": 'try { module.exports = require("./optional"); } catch { module.exports = {}; }',
    });
    expect(dependenciesToPrebundle(root, none)).toEqual([
      "browser-entry",
      "browser-mapped",
      "cjs-lib",
      "esm-lib",
      "require-condition",
      "try-guarded",
    ]);
  });

  it("leaves out the names the caller never bundles", () => {
    const root = appRoot({ react: "*", zod: "*" }, { react: lib, zod: lib });
    expect(dependenciesToPrebundle(root, new Set(["react"]))).toEqual(["zod"]);
  });

  it("leaves out a package a project-root file shadows", () => {
    const root = appRoot({ convex: "*", zod: "*" }, { convex: lib, zod: lib });
    writeFileSync(path.join(root, "convex.json"), "{}");
    expect(dependenciesToPrebundle(root, none)).toEqual(["zod"]);
  });

  it("leaves out the packages convex.json keeps on the server", () => {
    const root = appRoot({ twilio: "*", zod: "*" }, { twilio: lib, zod: lib });
    writeFileSync(
      path.join(root, "convex.json"),
      JSON.stringify({ node: { externalPackages: ["jspdf", "twilio"] } }),
    );
    expect(dependenciesToPrebundle(root, none)).toEqual(["zod"]);
  });

  it.each([
    ["is not JSON", "{"],
    ["is null", "null"],
    ["has no node key", "{}"],
    ["has a null node key", JSON.stringify({ node: null })],
    ["lists no array", JSON.stringify({ node: { externalPackages: "twilio" } })],
    ["lists non-string entries", JSON.stringify({ node: { externalPackages: [1, null, {}] } })],
    ["lists the wildcard", JSON.stringify({ node: { externalPackages: ["*"] } })],
  ])("keeps every dependency when convex.json %s", (_, contents) => {
    const root = appRoot({ twilio: "*", zod: "*" }, { twilio: lib, zod: lib });
    writeFileSync(path.join(root, "convex.json"), contents);
    expect(dependenciesToPrebundle(root, none)).toEqual(["twilio", "zod"]);
  });

  it("ignores devDependencies", () => {
    const root = appRoot({}, { vitest: lib });
    writeFileSync(
      path.join(root, "package.json"),
      JSON.stringify({ dependencies: {}, devDependencies: { vitest: "*" } }),
    );
    expect(dependenciesToPrebundle(root, none)).toEqual([]);
  });

  it("returns nothing when package.json cannot be read", () => {
    expect(dependenciesToPrebundle(path.join(tmpdir(), "does-not-exist"), none)).toEqual([]);
  });
});

describe("exportedSubpaths", () => {
  const conditional = (file: string) => ({
    import: { types: `./${file}.d.mts`, default: `./${file}.mjs` },
    require: { types: `./${file}.d.ts`, default: `./${file}.js` },
  });

  it("lists the JavaScript subpaths in the export map", () => {
    const root = appRoot(
      { "@base-ui/react": "*" },
      {
        "@base-ui/react": {
          exports: {
            ".": conditional("index"),
            "./dialog": conditional("dialog/index"),
            "./use-render": "./use-render/index.js",
            "./package.json": "./package.json",
            "./types": { types: "./types/index.d.ts" },
            "./styles.css": "./styles.css",
            "./locale/*": "./locale/*.js",
          },
        },
      },
    );
    expect(exportedSubpaths(root, "@base-ui/react")).toEqual([
      "@base-ui/react/dialog",
      "@base-ui/react/use-render",
    ]);
  });

  it("leaves out the subpaths the predicate excludes", () => {
    const root = appRoot(
      { "@base-ui/react": "*" },
      {
        "@base-ui/react": {
          exports: {
            "./dialog": "./dialog/index.js",
            "./internals/noop": "./internals/noop/index.js",
          },
        },
      },
    );
    const exclude = (subpath: string) => subpath.startsWith("./internals/");
    expect(exportedSubpaths(root, "@base-ui/react", { exclude })).toEqual([
      "@base-ui/react/dialog",
    ]);
  });

  it("returns nothing without a subpath export map", () => {
    const root = appRoot(
      { lib: "*", conditions: "*", entry: "*" },
      {
        lib,
        conditions: { exports: { import: "./index.mjs", default: "./index.js" } },
        entry: { exports: "./index.js" },
      },
    );
    expect(exportedSubpaths(root, "lib")).toEqual([]);
    expect(exportedSubpaths(root, "conditions")).toEqual([]);
    expect(exportedSubpaths(root, "entry")).toEqual([]);
    expect(exportedSubpaths(root, "not-installed")).toEqual([]);
  });
});

describe("withoutExcluded", () => {
  it("drops entries excluded by entry or by package", () => {
    expect(
      withoutExcluded(["clsx", "convex/react", "zod", "lodash/debounce"], ["convex", "zod"]),
    ).toEqual(["clsx", "lodash/debounce"]);
  });

  it("keeps every entry when nothing is excluded", () => {
    expect(withoutExcluded(["clsx"], undefined)).toEqual(["clsx"]);
  });
});

describe("sourceEntries", () => {
  it("scans the source tree without tests or type declarations", () => {
    expect(sourceEntries("app/")).toEqual([
      "app/**/*.{js,jsx,ts,tsx,mjs,mts}",
      "!app/**/*.d.{ts,mts}",
      "!app/**/*.{test,spec,stories}.{js,jsx,ts,tsx,mjs,mts}",
      "!app/**/__tests__/**",
      "!app/**/__mocks__/**",
    ]);
  });

  it("leaves out server modules on request", () => {
    expect(sourceEntries("src", { serverFiles: false })).toEqual([
      ...sourceEntries("src"),
      "!src/**/*.server.{js,jsx,ts,tsx,mjs,mts}",
      "!src/server/**",
    ]);
  });
});
