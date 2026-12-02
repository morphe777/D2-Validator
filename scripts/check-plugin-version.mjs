#!/usr/bin/env node
/**
 * check-plugin-version — fail if the Obsidian "D2 Standalone" plugin uses a different
 * @terrastruct/d2 version than this server.
 *
 * Reads the plugin's package-lock.json on GitHub at its latest release (or at PLUGIN_REF
 * if set: tag, branch or commit) and compares the locked @terrastruct/d2 version with
 * the one locked in this repository.
 *
 * Env:
 *   PLUGIN_REF     git ref to check instead of the latest release
 *   PLUGIN_REPO    owner/name (default m-haruki/obsidian-d2-standalone)
 *   GITHUB_TOKEN   optional, raises the GitHub API rate limit
 *
 * Exit codes: 0 = same version, 1 = different version, 2 = could not check.
 * Dev/CI tool only — the server itself never makes outbound requests.
 */

import { readFile } from "node:fs/promises";

const PKG = "@terrastruct/d2";
const repo = process.env.PLUGIN_REPO || "m-haruki/obsidian-d2-standalone";
const headers = { "User-Agent": "d2-validator-mcp-check", Accept: "application/vnd.github+json" };
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

function lockedVersion(lock, source) {
  const v = lock?.packages?.[`node_modules/${PKG}`]?.version ?? lock?.dependencies?.[PKG]?.version;
  if (!v) throw new Error(`${PKG} not found in ${source}`);
  return v;
}

async function getJson(url) {
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  return res.json();
}

async function main() {
  const localLock = JSON.parse(await readFile(new URL("../package-lock.json", import.meta.url), "utf8"));
  const localPkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const local = lockedVersion(localLock, "local package-lock.json");
  const declared = localPkg.dependencies?.[PKG];
  if (declared !== local) {
    console.error(`✗ package.json declares ${PKG}@"${declared}" but package-lock.json has ${local} (must be pinned exactly).`);
    process.exit(1);
  }

  let ref = process.env.PLUGIN_REF?.trim();
  let refLabel = ref ? `ref ${ref} (PLUGIN_REF)` : "";
  if (!ref) {
    const release = await getJson(`https://api.github.com/repos/${repo}/releases/latest`);
    ref = release.tag_name;
    refLabel = `latest release ${ref}`;
  }

  const lockUrl = `https://raw.githubusercontent.com/${repo}/${encodeURIComponent(ref)}/package-lock.json`;
  const plugin = lockedVersion(await getJson(lockUrl), `${repo}@${ref} package-lock.json`);

  console.log(`plugin  ${repo} ${refLabel}: ${PKG} ${plugin}`);
  console.log(`server  d2-validator-mcp: ${PKG} ${local}`);
  if (plugin !== local) {
    console.error(`✗ Version mismatch. Update this fork: see "Updating when the plugin changes D2 version" in README.md.`);
    process.exit(1);
  }
  console.log("✓ Same D2 engine version.");
}

main().catch((err) => {
  console.error(`✗ Could not check plugin version: ${err.message}`);
  process.exit(2);
});
