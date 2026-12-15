// Spot-check of the app's at / near matching against the bundled data.
// The charger list (NREL/NLR) often names the host business ("TARGET T-1234 ...",
// "COSTCO #123"), which gives an independent check: a charger named after the brand should
// match it, and a charger named after another business that matches "at" may be wrong.
// Usage: node scripts/check-matches.mjs [--list=target] [--near=50]
import { readFileSync } from "node:fs";

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")).map(([k, v]) => [k, v ?? true])
);
const root = new URL("../mobile/", import.meta.url);
const chargers = JSON.parse(readFileSync(new URL("data/chargers.json", root))).chargers;
const places = JSON.parse(readFileSync(new URL("data/places.json", root))).brands;
const presets = JSON.parse(readFileSync(new URL("data/place-presets.json", root)));

// Same numbers and maths as mobile/src/poi.ts.
const T = {
  outline: { at: Number(args["outline-at"] ?? 160), near: 500 },
  point: { at: Number(args["point-at"] ?? 200), near: 600 },
};
const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;
function pointM(a, b) {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function outlineM(p, outline) {
  const cos = Math.cos(rad(p.lat));
  const pts = outline.map(([lat, lng]) => [rad(lng - p.lng) * R * cos, rad(lat - p.lat) * R]);
  let inside = false, best = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (yi > 0 !== yj > 0 && 0 < ((xj - xi) * (0 - yi)) / (yj - yi) + xi) inside = !inside;
    const dx = xj - xi, dy = yj - yi, len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, -(xi * dx + yi * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(xi + t * dx, yi + t * dy));
  }
  return inside ? 0 : best;
}
function toPois(list) {
  return list.map((p) => {
    let outline = null;
    if (p.g?.length) {
      outline = [];
      for (let k = 0; k + 1 < p.g.length; k += 2) outline.push([p.g[k], p.g[k + 1]]);
    }
    return { id: p.i, lat: p.a, lng: p.o, outline };
  });
}
function match(c, pois) {
  let best = null;
  for (const poi of pois) {
    if (Math.abs(poi.lat - c.lat) > 0.01 || Math.abs(poi.lng - c.lng) > 0.012) continue;
    const kind = poi.outline ? "outline" : "point";
    const d = poi.outline ? outlineM(c, poi.outline) : pointM(c, poi);
    const score = d / T[kind].near;
    if (!best || score < best.score) best = { poi, d, kind, score };
  }
  if (!best || best.d > T[best.kind].near) return null;
  return { ...best, match: best.d <= T[best.kind].at ? "at" : "near" };
}

// Words in a charger name that point at a brand.
const NAME_RE = {
  target: /\btarget\b/i,
  costco: /\bcostco\b/i,
  walmart: /\bwal-?mart\b/i,
  homedepot: /\bhome depot\b/i,
  traderjoes: /\btrader joe/i,
  wholefoods: /\bwhole foods\b/i,
  starbucks: /\bstarbucks\b/i,
  innout: /\bin-?n-?out\b/i,
  chickfila: /\bchick-?fil-?a\b/i,
};
// Other well-known hosts: an "at" match on a charger named after one of these is suspect.
const OTHER_HOST = /\b(target|costco|wal-?mart|home depot|lowe'?s|safeway|vons|ralphs|albertsons|kroger|whole foods|trader joe|best buy|ikea|kohl'?s|macy'?s|hotel|inn\b|marriott|hilton|hyatt|chevron|shell|arco|76|mobil|7-eleven|circle k|mcdonald'?s|jack in the box|denny'?s|wawa|sheetz|buc-ee'?s|electrify america|evgo|chargepoint|tesla|dealership|nissan|chevrolet|ford|kia|hyundai|toyota|bmw|honda)\b/i;

const label = Object.fromEntries(presets.map((p) => [p.id, p.label]));
const rows = [];
for (const [brand, list] of Object.entries(places)) {
  const pois = toPois(list);
  const re = NAME_RE[brand];
  const s = { brand: label[brand] ?? brand, at: 0, near: 0, atOutline: 0, named: 0, namedAt: 0, namedNear: 0, namedMissed: [], suspect: [] };
  for (const c of chargers) {
    const m = match(c, pois);
    const named = re?.test(`${c.name} ${c.address}`);
    if (m) s[m.match]++;
    if (m?.match === "at" && m.kind === "outline") s.atOutline++;
    if (named) {
      s.named++;
      if (m?.match === "at") s.namedAt++;
      else if (m?.match === "near") s.namedNear++;
      else s.namedMissed.push(c);
    }
    if (m?.match === "at" && !named) {
      const other = `${c.name}`.match(OTHER_HOST);
      if (other && !re.test(other[0])) s.suspect.push({ c, d: Math.round(m.d), kind: m.kind, host: other[0] });
    }
  }
  rows.push(s);
}

console.log("brand            at   near  at-by-outline | named-after-brand: at / near / missed");
for (const s of rows) {
  console.log(
    `${s.brand.padEnd(15)} ${String(s.at).padStart(4)} ${String(s.near).padStart(6)} ${String(s.atOutline).padStart(14)} | ` +
      `${String(s.named).padStart(4)}: ${s.namedAt} / ${s.namedNear} / ${s.namedMissed.length}`
  );
}
// Distances: chargers named after this brand (real hosts) against chargers named after
// another big store that still matched this brand. A good "at" limit sits between them.
const STORE_RE = /\b(target|costco|wal-?mart|home depot|lowe'?s|safeway|ikea|whole foods|trader joe|albertsons|vons|ralphs)\b/i;
const q = (a, p) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]) : "-";
};
console.log("\nDistance to the brand (m): own = named after it, other = named after another store");
for (const [brand, list] of Object.entries(places)) {
  const pois = toPois(list);
  const own = { outline: [], point: [] }, other = { outline: [], point: [] };
  for (const c of chargers) {
    const m = match(c, pois);
    if (!m) continue;
    if (NAME_RE[brand].test(`${c.name} ${c.address}`)) own[m.kind].push(m.d);
    else if (STORE_RE.test(c.name)) other[m.kind].push(m.d);
  }
  for (const k of ["outline", "point"]) {
    if (!own[k].length && !other[k].length) continue;
    console.log(
      `  ${(label[brand] ?? brand).padEnd(13)} ${k.padEnd(7)} own n=${own[k].length} median ${q(own[k], 0.5)} max ${q(own[k], 1)}` +
        ` | other n=${other[k].length}: ${other[k].map(Math.round).sort((a, b) => a - b).join(", ")}`
    );
  }
}

const show = args.list ? rows.filter((s) => s.brand.toLowerCase().replace(/\W/g, "").startsWith(String(args.list).replace(/\W/g, ""))) : rows;
for (const s of show) {
  if (s.namedMissed.length) {
    console.log(`\n${s.brand}: named after the brand but not matched`);
    for (const c of s.namedMissed.slice(0, 10)) console.log(`  ${c.name} | ${c.address}, ${c.city} | ${c.lat},${c.lng}`);
  }
  // Generic host words (tesla, chargepoint) are too common to mean much; show hotels, shops, fuel.
  const sus = s.suspect.filter((x) => !/^(tesla|chargepoint|electrify america|evgo)$/i.test(x.host));
  if (sus.length) {
    console.log(`\n${s.brand}: "at" match on a charger named after another business (${sus.length})`);
    for (const x of sus.slice(0, 10)) console.log(`  ${x.d} m (${x.kind}) | ${x.c.name} | ${x.c.address}, ${x.c.city} | ${x.c.lat},${x.c.lng}`);
  }
}
