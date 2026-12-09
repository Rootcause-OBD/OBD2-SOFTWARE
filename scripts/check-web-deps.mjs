#!/usr/bin/env node
// Fails if a package version the web app resolves changes without the web app asking
// for it, so adding apps/mobile (or anything else) can't move the web app's
// dependencies. Peer-resolution suffixes are ignored; versions are compared.
//
// A change is deliberate when the web app's own specifier for that package changed
// too (apps/web/package.json, as recorded in pnpm-lock.yaml). That is what a
// Dependabot or hand-made web bump does, so those pass; the snapshot can be
// refreshed afterwards. A version that moves while the specifier stays put fails.
//
// Usage: node scripts/check-web-deps.mjs          check against apps/web/resolved-versions.json
//        node scripts/check-web-deps.mjs --write  refresh the snapshot after a deliberate web change
import { readFileSync, writeFileSync } from "node:fs";

const lock = readFileSync(new URL("../pnpm-lock.yaml", import.meta.url), "utf8");
const snapshotUrl = new URL("../apps/web/resolved-versions.json", import.meta.url);

const start = lock.indexOf("\n  apps/web:\n");
if (start < 0) throw new Error("apps/web is not in pnpm-lock.yaml");
const rest = lock.slice(start + 1);
const next = rest.slice(3).search(/\n {2}\S[^\n]*:\n/);
const block = next < 0 ? rest : rest.slice(0, next + 3);

const current = {};
let name = null;
for (const line of block.split("\n")) {
  const n = line.match(/^ {6}('?)(.+?)\1:$/);
  if (n) name = n[2];
  const spec = line.match(/^ {8}specifier: (.+)$/);
  if (spec && name) current[name] = { ...current[name], specifier: spec[1].replace(/^'(.*)'$/, "$1") };
  const ver = line.match(/^ {8}version: (.+)$/);
  if (ver && name) current[name] = { ...current[name], version: ver[1].replace(/\(.*$/, "") };
}

if (process.argv.includes("--write")) {
  writeFileSync(snapshotUrl, JSON.stringify(current, null, 2) + "\n");
  console.log(`wrote ${Object.keys(current).length} web dependency versions`);
  process.exit(0);
}

const raw = JSON.parse(readFileSync(snapshotUrl, "utf8"));
// Older snapshots held only "name": "version".
const expected = Object.fromEntries(
  Object.entries(raw).map(([k, v]) => [k, typeof v === "string" ? { version: v } : v]),
);
let failed = false;
let deliberate = 0;
for (const k of new Set([...Object.keys(expected), ...Object.keys(current)])) {
  const was = expected[k];
  const now = current[k];
  if (was?.version === now?.version) continue;
  const asked = !was || !now || was.specifier === undefined || was.specifier !== now.specifier;
  if (asked) {
    deliberate += 1;
    console.log(`web dependency changed on purpose: ${k} ${was?.version ?? "(none)"} -> ${now?.version ?? "(removed)"}`);
  } else {
    failed = true;
    console.error(`web dependency moved without a web change: ${k} ${was.version} -> ${now.version} (specifier ${now.specifier})`);
  }
}
if (failed) {
  console.error("If this was deliberate, change apps/web/package.json, or run: node scripts/check-web-deps.mjs --write");
  process.exit(1);
}
if (deliberate) console.log("Refresh the snapshot when convenient: node scripts/check-web-deps.mjs --write");
console.log(`web dependencies checked (${Object.keys(current).length})`);
