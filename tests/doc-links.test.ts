import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const checker = resolve("scripts/check-doc-links.py");

async function withDocuments(files: Record<string, string>, run: (root: string) => void) {
  const root = await mkdtemp(join(tmpdir(), "pi-doc-links-"));
  try {
    for (const [name, content] of Object.entries(files)) {
      await writeFile(join(root, name), content);
    }
    run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function check(root: string, ...files: string[]) {
  const result = spawnSync("python3", [checker, ...files], { cwd: root, encoding: "utf8" });
  assert.ifError(result.error);
  return result;
}

test("documentation checker handles local links, images, encoded paths, and duplicate heading anchors", async () => {
  await withDocuments({
    "source.md": [
      "[intro](target.md#hello-world)",
      "[repeat](target.md#hello-world-1)",
      "[collision](target.md#hello-world-1-1)",
      "[code heading](target.md#tool_name)",
      "[setext](target.md#setext-heading)",
      "[custom](target.md#custom)",
      "[space](file%20name.md \"Optional title\")",
      "[parentheses](file(one).md)",
      "![image](image.png)",
      "[external](https://invalid.example/missing#anchor)",
      "[email](mailto:person@example.invalid)",
      "[protocol-relative](//invalid.example/missing)",
    ].join("\n"),
    "target.md": "# Hello, **World**!\n# Hello, **World**!\n# Hello World-1\n# `tool_name`\nSetext heading\n---\n<a id=\"custom\"></a>\n",
    "file name.md": "# File\n",
    "file(one).md": "# File\n",
    "image.png": "fixture",
  }, (root) => {
    const result = check(root, "source.md");
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Checked 9 local links.*0 errors/);
  });
});

test("documentation checker supports full, collapsed, shortcut, and image references", async () => {
  await withDocuments({
    "source.md": [
      "[full][File Label]", "[collapsed][]", "[shortcut]", "![image][picture]",
      "[file label]: target.md#present \"Title\"", "[collapsed]: <target.md#present>",
      "[shortcut]: target.md", "[picture]: image.png",
    ].join("\n"),
    "target.md": "# Present\n",
    "image.png": "fixture",
  }, (root) => {
    const result = check(root, "source.md");
    assert.equal(result.status, 0, result.stderr);
  });
});

test("documentation checker reports every missing file, anchor, reference, and input document", async () => {
  await withDocuments({
    "source.md": "[file](absent.md)\n[anchor](target.md#absent)\n![image](absent.png)\n[reference][undefined]\n",
    "target.md": "# Present\n",
  }, (root) => {
    const result = check(root, "source.md", "missing.md");
    assert.equal(result.status, 1);
    assert.match(result.stderr, /source.md:1: missing target: absent.md/);
    assert.match(result.stderr, /source.md:2: missing anchor: target.md#absent/);
    assert.match(result.stderr, /source.md:3: missing target: absent.png/);
    assert.match(result.stderr, /source.md:4: undefined reference \[undefined\]/);
    assert.match(result.stderr, /missing.md: cannot read document/);
    assert.match(result.stdout, /5 errors/);
  });
});

test("documentation checker ignores examples in code and comments", async () => {
  await withDocuments({
    "source.md": [
      "`[inline](absent.md)`", "``[ticks ` inside](absent.md)``",
      "~~~md", "[fenced](absent.md)", "~~~",
      "````md", "```", "[long fence](absent.md)", "````",
      "    [indented](absent.md)", "<!-- [comment](absent.md) -->",
      "[valid](#present)", "# Present",
    ].join("\n"),
  }, (root) => {
    const result = check(root, "source.md");
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Checked 1 local links.*0 errors/);
  });
});

test("documentation checker defaults to repository README and docs", () => {
  const result = spawnSync("python3", [checker], { cwd: tmpdir(), encoding: "utf8" });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /in 5 documents; 0 errors/);
});
