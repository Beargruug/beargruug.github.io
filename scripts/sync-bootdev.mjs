#!/usr/bin/env node
/*
 * Pulls the public boot.dev profile and updates js/data.js.
 *
 *   node scripts/sync-bootdev.mjs            write the changes
 *   node scripts/sync-bootdev.mjs --dry-run  only print them
 *
 * - BD_STATS is rewritten from the live profile.
 * - Completed courses and projects missing from JOURNEY are added
 *   (matched by certificate id, so renaming an entry is fine).
 * - Roles and Master/Grandmaster achievements unlocked after the newest
 *   JOURNEY entry are added (skipped if an entry already starts with the title).
 * - Existing JOURNEY lines are never changed, so hand-written entries,
 *   repo links and custom titles stay as they are.
 *
 * The site can't call this API itself: boot.dev only allows CORS from www.boot.dev.
 */
import { readFile, writeFile } from "node:fs/promises";

const USER = "beargruug";
const API = `https://api.boot.dev/v1/users/public/${USER}`;
const FILE = new URL("../js/data.js", import.meta.url);
const DRY = process.argv.includes("--dry-run");
const LOW_TIER = /: (Bronze|Silver|Gold|Platinum|Diamond)$/;

async function get(path){
  const r = await fetch(API + path);
  if (!r.ok) throw new Error(`${API + path}: HTTP ${r.status}`);
  return (await r.json()).data;
}

const [profile, stats, pc, achievements] = await Promise.all([
  get(""), get("/stats"), get("/paths_and_courses"), get("/achievements"),
]);

let src = await readFile(FILE, "utf8");

// --- JOURNEY ---------------------------------------------------------------
const block = src.match(/^const JOURNEY = \[\n([\s\S]*?)^\];/m);
if (!block) throw new Error("couldn't find `const JOURNEY = [` in js/data.js");

const entries = block[1].split("\n").filter(l => l.trim()).map(text => ({
  text,
  d: text.match(/d:"([^"]+)"/)?.[1] ?? "",
  t: JSON.parse(`"${text.match(/t:"((?:[^"\\]|\\.)*)"/)?.[1] ?? ""}"`),
  cert: text.match(/CERT\("([^"]+)"\)/)?.[1],
}));
const newest = entries.reduce((m, e) => e.d > m ? e.d : m, "");
const certs = new Set(entries.map(e => e.cert).filter(Boolean));
const line = (d, t, uuid) =>
  `  {${`d:"${d}",`.padEnd(15)} t:${JSON.stringify(t)}${uuid ? `, url:CERT("${uuid}")` : ""}},`;

const added = [];
for (const c of pc.courses ?? []) {
  if (!c.completedAt || !c.completionUUID || certs.has(c.completionUUID)) continue;
  added.push({d: c.completedAt.slice(0, 10), t: c.title, uuid: c.completionUUID});
}
for (const a of achievements ?? []) {
  if (!a.unlockedAt || LOW_TIER.test(a.title)) continue;
  const d = a.unlockedAt.slice(0, 10);
  if (d <= newest || entries.some(e => e.t.startsWith(a.title))) continue;
  added.push({d, t: a.title});
}

added.sort((a, b) => a.d.localeCompare(b.d));
for (const n of added) {
  let i = entries.length;
  while (i > 0 && entries[i - 1].d > n.d) i--;
  entries.splice(i, 0, {...n, text: line(n.d, n.t, n.uuid)});
}
src = src.replace(block[0], `const JOURNEY = [\n${entries.map(e => e.text).join("\n")}\n];`);

// --- BD_STATS --------------------------------------------------------------
const next = {
  level: profile.level,
  role: profile.role,
  xpLevel: profile.xpForLevel,
  xpLevelMax: profile.xpTotalForLevel,
  xp: profile.xp,
  lessons: stats.lessonsCompleted,
  top: stats.leaderboardXPPercentileAlltime,
  synced: new Date().toISOString().slice(0, 10),
};
const statsRe = /^const BD_STATS = (\{.*\});$/m;
const prevSrc = src.match(statsRe);
if (!prevSrc) throw new Error("couldn't find `const BD_STATS = {...};` in js/data.js");
const prev = Function(`return ${prevSrc[1]}`)();
const body = Object.entries(next).map(([k, v]) => `${k}:${JSON.stringify(v)}`).join(", ");
src = src.replace(statsRe, `const BD_STATS = {${body}};`);

// --- report ----------------------------------------------------------------
for (const n of added) console.log(`+ ${n.d}  ${n.t}`);
if (!added.length) console.log("journey: nothing new");
const changed = Object.keys(next).filter(k => k !== "synced" && prev[k] !== next[k]);
for (const k of changed) console.log(`~ ${k}: ${prev[k]} -> ${next[k]}`);

if (!added.length && !changed.length) console.log("\nup to date, js/data.js not written");
else if (DRY) console.log("\n--dry-run: js/data.js not written");
else { await writeFile(FILE, src); console.log("\nwrote js/data.js"); }
