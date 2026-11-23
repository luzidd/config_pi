#!/usr/bin/env node
import { createHash, randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir, homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const bundleDirectory = fileURLToPath(new URL("../patches/pi-mcp-adapter/", import.meta.url));
const fileNames = ["index.ts", "mcp-status.ts"];
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function regularFile(path) {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error(`Not a regular file: ${path}`);
  return { bytes: await readFile(path), mode: info.mode & 0o777 };
}

async function privateDirectory(path) {
  try { await mkdir(path, { mode: 0o700 }); }
  catch (error) { if (error.code !== "EEXIST") throw error; }
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid?.() || (info.mode & 0o077)) {
    throw new Error(`Unsafe temporary directory: ${path}`);
  }
}

function gitApply(cwd, args, patchPath) {
  const result = spawnSync("git", ["apply", "--no-index", ...args, patchPath], { cwd, encoding: "utf8", timeout: 10_000 });
  if (result.error || result.status !== 0) throw new Error(`Patch operation failed: ${result.error?.message ?? result.stderr.trim()}`);
  return result.stdout;
}

/** Exported for isolated fixture tests; the CLI always uses the reviewed bundle. */
export async function applyAdapterPatch(packageDirectory, { check = false, bundle = bundleDirectory } = {}) {
  const target = resolve(packageDirectory);
  const root = await lstat(target);
  if (!root.isDirectory() || root.isSymbolicLink()) throw new Error("Package directory must not be a symlink");
  const packageInfo = await regularFile(join(target, "package.json"));
  const metadata = JSON.parse(packageInfo.bytes);
  // The bundle is selected by the installed version, so an upgrade fails loudly
  // instead of silently reusing a patch written for different sources.
  const bundleName = `${metadata.version}-startup-status`;
  const manifest = JSON.parse((await regularFile(join(bundle, `${bundleName}.json`))).bytes);
  if (manifest.name !== "pi-mcp-adapter" || manifest.version !== metadata.version
    || manifest.patch !== `${bundleName}.patch`
    || JSON.stringify(Object.keys(manifest.files ?? {}).sort()) !== JSON.stringify(fileNames)) {
    throw new Error("Unexpected patch manifest");
  }
  for (const value of [manifest.patchSha256, ...Object.values(manifest.files).flatMap((file) => [file.original, file.patched])]) {
    if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) throw new Error("Invalid hash manifest");
  }
  if (metadata.name !== manifest.name) throw new Error(`Only pi-mcp-adapter is supported, not ${metadata.name}`);
  const patchPath = resolve(bundle, manifest.patch);
  const patch = (await regularFile(patchPath)).bytes;
  if (hash(patch) !== manifest.patchSha256) throw new Error("Patch checksum mismatch");
  const originals = new Map();
  for (const name of fileNames) originals.set(name, await regularFile(join(target, name)));
  if (fileNames.every((name) => hash(originals.get(name).bytes) === manifest.files[name].patched)) return "already patched";
  if (!fileNames.every((name) => hash(originals.get(name).bytes) === manifest.files[name].original)) {
    throw new Error("Source checksum mismatch or partially applied patch; no files changed");
  }

  const cwd = process.cwd();
  const label = basename(cwd).replace(/[^a-zA-Z0-9_-]/g, "-") || "project";
  const temporaryRoot = join(tmpdir(), "pi-agent");
  await privateDirectory(temporaryRoot);
  const projectRoot = join(temporaryRoot, `${label}-${hash(cwd).slice(0, 12)}`);
  await privateDirectory(projectRoot);
  const workspace = await mkdtemp(join(projectRoot, "patch-mcp-adapter."));
  const replacements = new Map();
  const temporaryFiles = new Map();
  const replaced = [];
  try {
    // Freeze the checked patch bytes against concurrent edits to the bundle.
    const frozenPatch = join(workspace, "reviewed.patch");
    await writeFile(frozenPatch, patch, { mode: 0o600, flag: "wx" });
    const paths = gitApply(workspace, ["--numstat"], frozenPatch).trim().split("\n").map((line) => line.split("\t")[2]).sort();
    if (JSON.stringify(paths) !== JSON.stringify(fileNames)) throw new Error("Patch touches unexpected files");
    for (const name of fileNames) await writeFile(join(workspace, name), originals.get(name).bytes, { mode: 0o600, flag: "wx" });
    gitApply(workspace, ["--check", "--whitespace=error-all"], frozenPatch);
    gitApply(workspace, ["--whitespace=error-all"], frozenPatch);
    for (const name of fileNames) {
      const bytes = (await regularFile(join(workspace, name))).bytes;
      if (hash(bytes) !== manifest.files[name].patched) throw new Error(`Patched checksum mismatch: ${name}`);
      replacements.set(name, bytes);
    }
    if (check) return "ready to patch";
    // Stage all replacements before changing either installed source file.
    for (const name of fileNames) {
      const temporary = join(target, `.${name}.${randomUUID()}.tmp`);
      temporaryFiles.set(name, temporary);
      await writeFile(temporary, replacements.get(name), { mode: originals.get(name).mode, flag: "wx" });
      await chmod(temporary, originals.get(name).mode);
    }
    if (hash((await regularFile(join(target, "package.json"))).bytes) !== hash(packageInfo.bytes)) {
      throw new Error("Package metadata changed during patch preparation");
    }
    for (const name of fileNames) {
      if (hash((await regularFile(join(target, name))).bytes) !== manifest.files[name].original) {
        throw new Error(`Source changed during patch preparation: ${name}`);
      }
    }
    for (const name of fileNames) {
      await rename(temporaryFiles.get(name), join(target, name));
      replaced.push(name);
    }
    for (const name of fileNames) {
      if (hash((await regularFile(join(target, name))).bytes) !== manifest.files[name].patched) throw new Error(`Installed checksum mismatch: ${name}`);
    }
    return "patched and verified";
  } catch (error) {
    // Roll back our own replacements only; do not clobber concurrent changes.
    const rollbackErrors = [];
    for (const name of replaced.reverse()) {
      try {
        if (hash((await regularFile(join(target, name))).bytes) !== manifest.files[name].patched) {
          throw new Error(`Cannot safely roll back concurrently changed file: ${name}`);
        }
        await writeFile(temporaryFiles.get(name), originals.get(name).bytes, { mode: originals.get(name).mode, flag: "wx" });
        await chmod(temporaryFiles.get(name), originals.get(name).mode);
        await rename(temporaryFiles.get(name), join(target, name));
      } catch (rollbackError) { rollbackErrors.push(rollbackError); }
    }
    if (rollbackErrors.length) throw new AggregateError([error, ...rollbackErrors], "Patch failed and rollback needs manual review");
    throw error;
  } finally {
    for (const path of temporaryFiles.values()) await rm(path, { force: true });
    await rm(workspace, { recursive: true, force: true });
  }
}

/** Report the installed version in CLI output without trusting the bundle. */
async function installedVersion(packageDirectory) {
  try {
    return JSON.parse((await regularFile(join(packageDirectory, "package.json"))).bytes).version ?? "unknown";
  } catch {
    return "unknown";
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let check = false;
  let target = join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi/agent"), "npm/node_modules/pi-mcp-adapter");
  try {
    const args = process.argv.slice(2);
    for (let index = 0; index < args.length; index++) {
      if (args[index] === "--check") check = true;
      else if (args[index] === "--package-dir" && args[index + 1]) target = args[++index];
      else throw new Error("Usage: node scripts/patch-mcp-adapter.mjs [--check] [--package-dir DIRECTORY]");
    }
    console.log(`pi-mcp-adapter ${await installedVersion(target)}: ${await applyAdapterPatch(target, { check })}`);
  } catch (error) {
    console.error(error.message);
    if (error instanceof AggregateError) for (const cause of error.errors) console.error(cause.message);
    process.exitCode = 1;
  }
}
