import { createRuleTester } from "./test-helper";
import rule from "./require-type-import-for-convex";

const ruleTester = createRuleTester("require-type-import-for-convex", rule);

const validCases = [
  // Valid: type import from convex/_generated/dataModel
  {
    code: `
      import type { Doc, Id } from "convex/_generated/dataModel";
    `,
  },
  {
    code: `
      import type { User, Post } from "convex/_generated/dataModel";
    `,
  },
  {
    code: `
      import type * as DataModel from "convex/_generated/dataModel";
    `,
  },
  {
    code: `
      import type { } from "convex/_generated/dataModel";
    `,
  },
  // Valid: type import with .d.ts extension
  {
    code: `
      import type { Doc, Id } from "convex/_generated/dataModel.d.ts";
    `,
  },
  {
    code: `
      import type * as DataModel from "convex/_generated/dataModel.d.ts";
    `,
  },
  // Valid: type import with @/ path alias
  {
    code: `
      import type { Doc, Id } from "@/convex/_generated/dataModel";
    `,
  },
  {
    code: `
      import type { User } from "@/convex/_generated/dataModel";
    `,
  },
  {
    code: `
      import type * as DataModel from "@/convex/_generated/dataModel";
    `,
  },
  // Valid: type import with @/ path alias and .d.ts extension
  {
    code: `
      import type { Doc, Id } from "@/convex/_generated/dataModel.d.ts";
    `,
  },
  {
    code: `
      import type * as DataModel from "@/convex/_generated/dataModel.d.ts";
    `,
  },
  // Valid: regular imports from other modules
  {
    code: `
      import { api } from "convex/_generated/api";
    `,
  },
  {
    code: `
      import { mutation, query } from "convex/_generated/server";
    `,
  },
  {
    code: `
      import React from "react";
    `,
  },
  {
    code: `
      import { useState } from "react";
    `,
  },
  // Valid: other convex paths without type requirement
  {
    code: `
      import { Id } from "convex/_generated/other";
    `,
  },
  {
    code: `
      import { Doc } from "convex/values";
    `,
  },
  // Valid: type imports with various path prefixes
  {
    code: `
      import type { Doc } from "../convex/_generated/dataModel";
    `,
  },
  {
    code: `
      import type { Doc } from "~/convex/_generated/dataModel";
    `,
  },
  {
    code: `
      import type { Doc } from "../../convex/_generated/dataModel";
    `,
  },
  {
    code: `
      import type { Doc } from "./convex/_generated/dataModel";
    `,
  },
  {
    code: `
      import type { Doc } from "src/convex/_generated/dataModel";
    `,
  },
  {
    code: `
      import type { Doc } from "../convex/_generated/dataModel.d.ts";
    `,
  },
  {
    code: `
      import type { Doc } from "~/convex/_generated/dataModel.d.ts";
    `,
  },
  // Valid: paths that don't match the pattern (no enforcement)
  {
    code: `
      import { Doc } from "convex/_generated/other";
    `,
  },
  {
    code: `
      import { Doc } from "convex/dataModel";
    `,
  },
  {
    code: `
      import { Doc } from "convex_generated_dataModel";
    `,
  },
];

const invalidCases = [
  // Invalid: regular import from convex/_generated/dataModel
  {
    code: `
      import { Doc, Id } from "convex/_generated/dataModel";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  {
    code: `
      import { User } from "convex/_generated/dataModel";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  {
    code: `
      import * as DataModel from "convex/_generated/dataModel";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  {
    code: `
      import { } from "convex/_generated/dataModel";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  // Invalid: default import from convex/_generated/dataModel
  {
    code: `
      import DataModel from "convex/_generated/dataModel";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  // Invalid: mixed named and default imports
  {
    code: `
      import DataModel, { Doc, Id } from "convex/_generated/dataModel";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  // Invalid: regular import with .d.ts extension
  {
    code: `
      import { Doc, Id } from "convex/_generated/dataModel.d.ts";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  {
    code: `
      import * as DataModel from "convex/_generated/dataModel.d.ts";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  {
    code: `
      import DataModel from "convex/_generated/dataModel.d.ts";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  // Invalid: regular import with @/ path alias
  {
    code: `
      import { Doc, Id } from "@/convex/_generated/dataModel";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  {
    code: `
      import { User } from "@/convex/_generated/dataModel";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  {
    code: `
      import * as DataModel from "@/convex/_generated/dataModel";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  {
    code: `
      import DataModel from "@/convex/_generated/dataModel";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  // Invalid: regular import with @/ path alias and .d.ts extension
  {
    code: `
      import { Doc, Id } from "@/convex/_generated/dataModel.d.ts";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  {
    code: `
      import * as DataModel from "@/convex/_generated/dataModel.d.ts";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  {
    code: `
      import DataModel from "@/convex/_generated/dataModel.d.ts";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  // Invalid: regular imports with various path prefixes
  {
    code: `
      import { Doc } from "../convex/_generated/dataModel";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  {
    code: `
      import { Doc } from "~/convex/_generated/dataModel";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  {
    code: `
      import { Doc } from "../../convex/_generated/dataModel";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  {
    code: `
      import { Doc } from "./convex/_generated/dataModel";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  {
    code: `
      import { Doc } from "src/convex/_generated/dataModel";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  {
    code: `
      import { Doc } from "../convex/_generated/dataModel.d.ts";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  {
    code: `
      import { Doc } from "~/convex/_generated/dataModel.d.ts";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  {
    code: `
      import * as DataModel from "./convex/_generated/dataModel.d.ts";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  // Fix: adds the type keyword
  {
    code: `
      import { Doc, Id } from "@/convex/_generated/dataModel";
    `,
    output: `
      import type { Doc, Id } from "@/convex/_generated/dataModel";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  {
    code: `
      import * as DataModel from "@/convex/_generated/dataModel";
    `,
    output: `
      import type * as DataModel from "@/convex/_generated/dataModel";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  // Fix: `import type { type Id }` is a compile error, so inline type keywords go
  {
    code: `
      import { type Id } from "@/convex/_generated/dataModel";
    `,
    output: `
      import type { Id } from "@/convex/_generated/dataModel";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  {
    code: `
      import { Doc, type Id as DocId } from "@/convex/_generated/dataModel";
    `,
    output: `
      import type { Doc, Id as DocId } from "@/convex/_generated/dataModel";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  {
    code: `
      import { type /* row id */ Id } from "@/convex/_generated/dataModel";
    `,
    output: `
      import type { /* row id */ Id } from "@/convex/_generated/dataModel";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  // Fix: an import that is itself named `type` keeps its name
  {
    code: `
      import { type as Kind } from "@/convex/_generated/dataModel";
    `,
    output: `
      import type { type as Kind } from "@/convex/_generated/dataModel";
    `,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  // No fix: `import type` cannot hold a default import next to other names
  {
    code: `
      import DataModel, { type Id } from "@/convex/_generated/dataModel";
    `,
    output: null,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  {
    code: `
      import DataModel, * as All from "@/convex/_generated/dataModel";
    `,
    output: null,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
  // No fix: a side-effect import has no names to mark as types
  {
    code: `
      import "@/convex/_generated/dataModel";
    `,
    output: null,
    errors: [
      {
        messageId: "requireTypeImport",
      },
    ],
  },
];

ruleTester.run(validCases, invalidCases);
