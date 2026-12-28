import { TSESLint, TSESTree } from "@typescript-eslint/utils";
import { createRule } from "./_helpers";

type Options = [];
type MessageIds = "requireTypeImport";

/**
 * Check if the import path is a convex dataModel import
 * Matches any path ending with convex/_generated/dataModel (with optional .d.ts extension)
 * Examples:
 * - convex/_generated/dataModel
 * - convex/_generated/dataModel.d.ts
 * - @/convex/_generated/dataModel
 * - ../convex/_generated/dataModel
 * - ~/convex/_generated/dataModel
 * - src/convex/_generated/dataModel.d.ts
 */
function isConvexDataModelImport(importPath: string): boolean {
  // Regex: any characters (or none) followed by convex/_generated/dataModel with optional .d.ts extension
  const convexDataModelRegex = /^(.*)convex\/_generated\/dataModel(\.d\.ts)?$/;
  return convexDataModelRegex.test(importPath);
}

/**
 * Turns the import into an `import type` one. Returns null for the imports
 * where adding the keyword is a syntax error: a default import next to named
 * or namespace ones, and `import "..."`, which imports no names.
 */
function fixToTypeImport(
  fixer: TSESLint.RuleFixer,
  sourceCode: Readonly<TSESLint.SourceCode>,
  node: TSESTree.ImportDeclaration,
): TSESLint.RuleFix[] | null {
  const importKeyword = sourceCode.getFirstToken(node);
  const hasDefault = node.specifiers.some((spec) => spec.type === "ImportDefaultSpecifier");
  if (
    !importKeyword ||
    sourceCode.getTokenAfter(importKeyword) === sourceCode.getFirstToken(node.source) ||
    (hasDefault && node.specifiers.length > 1)
  ) {
    return null;
  }

  const fixes = [fixer.insertTextAfter(importKeyword, " type")];
  // `import type { type Id }` does not compile, so drop the inline keywords
  for (const spec of node.specifiers) {
    if (spec.type !== "ImportSpecifier" || spec.importKind !== "type") continue;
    const typeKeyword = sourceCode.getFirstToken(spec)!;
    const next = sourceCode.getTokenAfter(typeKeyword, { includeComments: true })!;
    fixes.push(fixer.removeRange([typeKeyword.range[0], next.range[0]]));
  }
  return fixes;
}

export default createRule<Options, MessageIds>({
  name: "require-type-import-for-convex",
  meta: {
    type: "problem",
    docs: {
      description: "Require 'type' keyword when importing from convex/_generated/dataModel",
    },
    schema: [], // No configuration options
    messages: {
      requireTypeImport:
        "Imports from 'convex/_generated/dataModel' must use the 'type' keyword since it's not a module",
    },
    fixable: "code",
  },
  defaultOptions: [],
  create(context) {
    return {
      ImportDeclaration(node: TSESTree.ImportDeclaration) {
        // Check if the import is from convex/_generated/dataModel
        if (typeof node.source.value === "string" && isConvexDataModelImport(node.source.value)) {
          // Check if it's not a type import
          if (node.importKind !== "type") {
            context.report({
              node,
              messageId: "requireTypeImport",
              fix: (fixer) => fixToTypeImport(fixer, context.sourceCode, node),
            });
          }
        }
      },
    };
  },
});
