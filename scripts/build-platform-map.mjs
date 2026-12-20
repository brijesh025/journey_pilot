// Rebuilds src/lib/platforms/station-map.ts from OpenStreetMap (© OpenStreetMap contributors, ODbL).
// Run by hand: node scripts/build-platform-map.mjs. The site itself never calls a map service.
import { writeFileSync } from "node:fs";

const SERVERS = ["https://overpass.openstreetmap.fr/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter"];
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const CODES = "ADI AGC ANVT ASN ASR BBS BDTS BE BPL BRC BSB BSP BZA CDG CNB CSMT DDU DHN DLI ERS ET GAYA GHY GKP GWL HWH INDB JAT JBP JP KGP KOTA KYN LDH LKO LTT MAS MB MMCT MTJ NDLS NGP NZM PNBE PRYJ PUNE R RNC RTM SBC SC TATA UJN UMB VGLJ VSKP".split(" ");
const RADIUS = 700;
const MAX_GAP = 150;

async function overpass(query) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      const response = await fetch(SERVERS[attempt % SERVERS.length], { method: "POST", headers: { "User-Agent": "platform-map-builder/1.0" }, body: new URLSearchParams({ data: `[out:json][timeout:25];${query}` }), signal: AbortSignal.timeout(35_000) });
      const body = response.ok ? await response.json() : null;
      if (body && !body.remark) return body.elements;
    } catch { /* try the other server */ }
    await pause(1500 * (attempt + 1));
  }
  return null;
}

/** "Platform 4-5", "4;5", "PF 4 & 5" → ["4", "5"]. Returns [] when the label is not a plain platform number. */
function numbers(tags) {
  const label = String(tags.ref ?? tags.local_ref ?? tags.name ?? "").toUpperCase().replace(/PLATFORMS?|PF|NO\.?|NUMBER/g, " ");
  const parts = label.split(/[;,/&\-–]|\bAND\b/).map((part) => part.trim()).filter(Boolean);
  return parts.length && parts.length <= 4 && parts.every((part) => /^\d{1,2}[A-Z]?$/.test(part)) ? parts : [];
}

function shape(way, origin) {
  const points = way.geometry.map(({ lat, lon }) => [(lon - origin.lon) * 111320 * Math.cos(origin.lat * Math.PI / 180), (lat - origin.lat) * 110540]);
  let length = 0, x = 0, y = 0, c2 = 0, s2 = 0;
  for (let i = 1; i < points.length; i += 1) {
    const [a, b] = [points[i - 1], points[i]], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
    if (!l) continue;
    length += l; x += l * (a[0] + b[0]) / 2; y += l * (a[1] + b[1]) / 2;
    const angle = 2 * Math.atan2(dy, dx); c2 += l * Math.cos(angle); s2 += l * Math.sin(angle);
  }
  return { length, x: x / length, y: y / length, c2, s2 };
}

const result = {};
for (const code of CODES) {
  const found = await overpass(`nwr["ref"="${code}"]["railway"="station"](6,68,36,98);out tags center;`);
  const station = found?.[0] && (found[0].center ?? found[0]);
  if (!station) { console.log(code, found ? "station not found" : "map server failed"); continue; }
  const origin = { lat: station.lat, lon: station.lon };
  const ways = await overpass(`way["railway"="platform"](around:${RADIUS},${origin.lat},${origin.lon});out tags geom;`);
  if (!ways) { console.log(code, "map server failed"); continue; }
  const best = new Map();
  for (const way of ways) {
    const platforms = numbers(way.tags);
    if (!platforms.length || !way.geometry || way.tags.subway === "yes" || /metro/i.test(JSON.stringify(way.tags))) continue;
    const item = { platforms, ...shape(way, origin) };
    const key = platforms.join(";");
    if (!best.has(key) || best.get(key).length < item.length) best.set(key, item);
  }
  const islands = [...best.values()];
  // Two separate places for one number cannot be trusted, so that number is left out.
  const seen = new Map();
  for (const island of islands) for (const p of island.platforms) seen.set(p, (seen.get(p) ?? 0) + 1);
  for (const island of islands) island.platforms = island.platforms.filter((p) => seen.get(p) === 1);
  let usable = islands.filter((island) => island.platforms.length);
  const turn = Math.atan2(usable.reduce((s, i) => s + i.s2, 0), usable.reduce((s, i) => s + i.c2, 0)) / 2;
  const across = ({ x, y }) => -x * Math.sin(turn) + y * Math.cos(turn);
  // A platform far from every other one is a mapping mistake or a different station.
  usable = usable.filter((a) => usable.some((b) => b !== a && Math.abs(across(a) - across(b)) <= MAX_GAP));
  if (usable.length < 2) { console.log(code, "too few numbered platforms", ways.length); continue; }
  // Turn the map so x runs across the tracks and y along them: people walk along, then across a bridge.
  result[code] = usable.map((island) => ({ platforms: island.platforms, across: Math.round(across(island)), along: Math.round(island.x * Math.cos(turn) + island.y * Math.sin(turn)) })).sort((a, b) => a.across - b.across);
  console.log(code, result[code].map((i) => `${i.platforms.join("/")}@${i.across},${i.along}`).join("  "));
  await pause(1000);
}

const lines = Object.entries(result).map(([code, islands]) => `  ${code}: [\n${islands.map((i) => `    { platforms: ${JSON.stringify(i.platforms)}, across: ${i.across}, along: ${i.along} },`).join("\n")}\n  ],`);
writeFileSync(new URL("../src/lib/platforms/station-map.ts", import.meta.url), `// Generated by scripts/build-platform-map.mjs. Map data © OpenStreetMap contributors, ODbL: https://www.openstreetmap.org/copyright
/** Middle of one physical platform, in metres: \`across\` the tracks and \`along\` them. Numbers listed together share an island. */
export type PlatformIsland = { platforms: string[]; across: number; along: number };

export const stationMap: Record<string, PlatformIsland[]> = {\n${lines.join("\n")}\n};\n`);
console.log(Object.keys(result).length, "stations");
