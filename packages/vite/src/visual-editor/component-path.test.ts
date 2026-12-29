import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { onTestFinished, test } from "vitest";
import { analyzeElement } from "./ast-analyzer";
import { deleteComponent, updateComponentElement } from "./ast-transformer";
import { resolveComponentPath } from "./component-path";

async function setupProject() {
  const temp = await mkdtemp(path.join(tmpdir(), "visual-editor-paths-"));
  onTestFinished(() => rm(temp, { recursive: true, force: true }));
  const root = path.join(temp, "project");
  const outside = path.join(temp, "project-private");
  await mkdir(path.join(root, "src"), { recursive: true });
  await mkdir(outside);
  const source = 'export const App = () => <div className="before">Hello</div>;';
  const file = path.join(root, "src", "App.tsx");
  const secret = path.join(outside, "Secret.tsx");
  await writeFile(file, source);
  await writeFile(secret, source);
  await symlink(outside, path.join(root, "escape"), "dir");
  await symlink(secret, path.join(root, "secret.tsx"));
  await symlink(file, path.join(root, "alias.tsx"));
  await symlink(root, path.join(temp, "linked-project"), "dir");

  return { temp, root, file, secret, source };
}

test.each([
  "../project-private/Secret.tsx",
  "src/../../project-private/Secret.tsx",
  null, // Absolute path to the file outside the project.
  "C:\\outside\\Secret.tsx",
  "\\\\server\\share\\Secret.tsx",
  "escape/Secret.tsx",
  "secret.tsx",
  ".",
  "src/App.tsx\0",
])("rejects out-of-project or invalid paths (%#)", async (relative) => {
  const { root, secret, source, file } = await setupProject();
  const candidate = relative ?? secret;
  await assert.rejects(resolveComponentPath(root, candidate));
  const id = `${candidate}:1:24`;
  assert.equal((await analyzeElement(id, root)).success, false);
  assert.equal((await updateComponentElement(id, { className: "owned" }, root)).success, false);
  assert.equal((await deleteComponent(id, root)).success, false);
  assert.equal(await readFile(secret, "utf8"), source);
  assert.equal(await readFile(file, "utf8"), source);
});

test("allows project files and symlinks that stay within the root", async () => {
  const { root, file, temp } = await setupProject();
  assert.equal(await resolveComponentPath(root, "src/App.tsx"), await realpath(file));
  assert.equal(await resolveComponentPath(root, "alias.tsx"), await realpath(file));
  assert.equal(
    await resolveComponentPath(path.join(temp, "linked-project"), "src/App.tsx"),
    await realpath(file),
  );
  const id = "src/App.tsx:1:24";
  assert.equal((await analyzeElement(id, root)).success, true);
  assert.equal((await updateComponentElement(id, { className: "after" }, root)).success, true);
  assert.match(await readFile(file, "utf8"), /className="after"/);
  assert.equal((await deleteComponent(id, root)).success, true);
  assert.doesNotMatch(await readFile(file, "utf8"), /<div/);
});
