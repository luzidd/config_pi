#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { chmod, copyFile, lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const [mode, sourcePath, destinationPath, backupRoot, kind = "settings"] = process.argv.slice(2);
if (!(["plan", "apply"].includes(mode) && sourcePath && destinationPath && backupRoot && ["settings", "mcp", "mcp-adapter"].includes(kind))) {
  console.error("Usage: merge-settings.mjs <plan|apply> SOURCE DESTINATION BACKUP_ROOT [settings|mcp|mcp-adapter]");
  process.exit(2);
}

const managedKeys = [
  "theme", "outputPad", "externalEditor", "defaultTools", "defaultProjectTrust",
  "enableInstallTelemetry", "steeringMode", "followUpMode",
];
const seedKeys = ["enabledModels", "modelThinkingLevels"];
const has = (object, key) => Object.hasOwn(object, key);
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

async function readConfig(path, optional = false) {
  try {
    const file = await lstat(path);
    if (!file.isFile()) throw new Error(`${path} must be a regular file`);
    const value = JSON.parse(await readFile(path, "utf8"));
    if (!isObject(value)) throw new Error(`${path} must contain a JSON object`);
    return { value, exists: true };
  } catch (error) {
    if (optional && error.code === "ENOENT") return { value: {}, exists: false };
    if (error instanceof SyntaxError) throw new Error(`${path} contains invalid JSON`);
    throw error;
  }
}

function packageSource(entry) {
  const source = typeof entry === "string" ? entry : isObject(entry) ? entry.source : undefined;
  if (typeof source !== "string" || source.length === 0) throw new Error("settings packages must have string sources");
  return source;
}

function packageIdentity(entry) {
  const source = packageSource(entry);
  // npm:@scope/name@version and npm:name@version share an identity across upgrades.
  const npm = /^npm:(@[^/]+\/[^@]+|[^@]+)(?:@[^@]+)?$/.exec(source);
  return npm ? `npm:${npm[1]}` : source;
}

function mergePackages(current, source) {
  if (!Array.isArray(current) || !Array.isArray(source)) throw new Error("settings packages must be arrays");
  for (const entry of [...current, ...source]) packageSource(entry);
  const merged = [...current];
  for (const entry of source) {
    const index = merged.findIndex((existing) => packageIdentity(existing) === packageIdentity(entry));
    if (index < 0) merged.push(entry);
    else if (isObject(merged[index])) {
      merged[index] = { ...merged[index], ...(typeof entry === "string" ? { source: entry } : entry) };
    } else merged[index] = entry;
  }
  return merged;
}

function mergeSettings(source, destination) {
  const next = { ...destination };
  const changed = [];
  for (const key of managedKeys) {
    if (has(source, key) && !same(next[key], source[key])) {
      next[key] = source[key];
      changed.push(key);
    }
  }
  if (has(source, "extensions")) {
    const current = next.extensions ?? [];
    if (!Array.isArray(source.extensions) || !Array.isArray(current) ||
        source.extensions.some((entry) => typeof entry !== "string" || !/^[+-]builtin:[a-z0-9.-]+$/.test(entry)) ||
        current.some((entry) => typeof entry !== "string")) {
      throw new Error("settings extensions must be string arrays; template entries must be explicit built-in controls");
    }
    const identity = (entry) => entry.replace(/^[+!-]/, "");
    const extensions = [
      ...current.filter((entry) => !source.extensions.some((control) => identity(control) === identity(entry))),
      ...source.extensions,
    ];
    if (!same(next.extensions, extensions)) {
      next.extensions = extensions;
      changed.push("extensions");
    }
  }
  if (has(source, "packages")) {
    const packages = mergePackages(next.packages ?? [], source.packages);
    if (!same(next.packages, packages)) {
      next.packages = packages;
      changed.push("packages");
    }
  }
  if (has(source, "terminal") && has(source.terminal ?? {}, "showTerminalProgress")) {
    if (!isObject(source.terminal) || (has(next, "terminal") && !isObject(next.terminal))) {
      throw new Error("settings terminal must be a JSON object");
    }
    if (!same(next.terminal?.showTerminalProgress, source.terminal.showTerminalProgress)) {
      next.terminal = { ...next.terminal, showTerminalProgress: source.terminal.showTerminalProgress };
      changed.push("terminal.showTerminalProgress");
    }
  }
  for (const key of seedKeys) {
    if (has(source, key) && !has(next, key)) {
      next[key] = source[key];
      changed.push(key);
    }
  }
  return { next, changed };
}

function mergeMcp(source, destination) {
  for (const config of [source, destination]) {
    if (has(config, "autoEnableCodemode") && typeof config.autoEnableCodemode !== "boolean") {
      throw new Error("mcp autoEnableCodemode must be a boolean");
    }
    if (has(config, "mcpServers") && !isObject(config.mcpServers)) {
      throw new Error("mcp mcpServers must be a JSON object");
    }
    for (const server of Object.values(config.mcpServers ?? {})) {
      if (!isObject(server)) throw new Error("mcp server definitions must be JSON objects");
    }
  }
  const next = { ...destination };
  const changed = [];
  if (has(source, "autoEnableCodemode") && !has(next, "autoEnableCodemode")) {
    next.autoEnableCodemode = source.autoEnableCodemode;
    changed.push("autoEnableCodemode");
  }
  if (has(source, "mcpServers")) {
    const current = next.mcpServers ?? {};
    const servers = Object.fromEntries([
      ...Object.entries(current),
      ...Object.entries(source.mcpServers).filter(([name]) => !has(current, name)),
    ]);
    if (!has(next, "mcpServers") || !same(current, servers)) {
      next.mcpServers = servers;
      changed.push("mcpServers");
    }
  }
  return { next, changed };
}

function mergeMcpAdapter(source, destination) {
  for (const config of [source, destination]) {
    if (has(config, "settings") && !isObject(config.settings)) {
      throw new Error("mcp-adapter settings must be a JSON object");
    }
  }
  const { next, changed } = mergeMcp(source, destination);
  if (has(source, "settings")) {
    const settings = { ...source.settings, ...destination.settings };
    if (!has(destination, "settings") || !same(destination.settings, settings)) {
      next.settings = settings;
      changed.push("settings");
    }
  }
  return { next, changed };
}

try {
  const source = (await readConfig(sourcePath)).value;
  const destination = await readConfig(destinationPath, true);
  const merge = kind === "mcp-adapter" ? mergeMcpAdapter : kind === "mcp" ? mergeMcp : mergeSettings;
  const { next, changed } = merge(source, destination.value);
  if (changed.length === 0) {
    console.log("unchanged");
  } else if (mode === "plan") {
    console.log(`merge ${changed.join(", ")}`);
  } else {
    const directory = dirname(destinationPath);
    await mkdir(directory, { recursive: true });
    const temporary = join(directory, `.${kind}-${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600, flag: "wx" });
      if (destination.exists) {
        await mkdir(backupRoot, { recursive: true, mode: 0o700 });
        await chmod(backupRoot, 0o700);
        await copyFile(destinationPath, join(backupRoot, `${kind}.json`));
      }
      await rename(temporary, destinationPath);
    } finally {
      await rm(temporary, { force: true });
    }
    console.log(`merge ${changed.join(", ")}`);
  }
} catch (error) {
  console.error(`${kind} merge failed: ${error.message}`);
  process.exitCode = 1;
}
