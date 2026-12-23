/* Writes the Golden Experiences part of public/llms.txt from data/experiences.json, so the plain-text summary that
   AI assistants read (ChatGPT, Claude, Perplexity, Gemini) always matches the tour pages: one entry per tour or
   day pass with where it is, what it is, how long, pickup and the lowest published visitor price.
   Only the block between the two marker lines is rewritten; the rest of llms.txt stays hand-written.
   Run: node scripts/build-llms.mjs  (also part of npm run status) */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const X = JSON.parse(fs.readFileSync(path.join(ROOT, "data/experiences.json"), "utf8"));
const FILE = path.join(ROOT, "public/llms.txt");
const START = "<!-- experiences:start (written by scripts/build-llms.mjs from data/experiences.json) -->";
const END = "<!-- experiences:end -->";
const ORIGIN = "https://goldenvacays.com";
const TODAY = new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10); // Jamaica date
const live = (p) => !p.until || p.until >= TODAY;
const AREAS = Object.fromEntries(X.hub.areas);
const noDash = (s) => String(s || "").replace(/\s*[—–]\s*/g, ", ");
const usd = (n) => `US$${Number(n).toLocaleString("en-US")}`;

function from(v) {
  const ps = v.products.filter(live);
  const u = ps.filter((p) => p.visitor).map((p) => p.visitor.usd);
  return u.length ? Math.min(...u) : null;
}
const howBooked = (v) =>
  v.booking === "instant" ? (v.rates ? "Visitor rate booked and paid by card on the page, confirmed straight away; resident rate (Jamaican ID) booked through the team" : "Booked and paid by card on the page, confirmed straight away")
    : v.booking === "request" ? "Golden confirms the date first, then the guest pays"
    : "Golden replies with availability, then sends a card link";

const venues = X.venues.filter((v) => v.products.some(live));
const byArea = {};
for (const v of venues) (byArea[v.area] = byArea[v.area] || []).push(v);

const lines = [];
lines.push("## Jamaica tours, day passes and airport lounges (Golden Experiences)");
lines.push("");
lines.push(`Golden Experiences is the tours section of goldenvacays.com, sold by Golden Vacation and Travel, a Jamaican travel agency. Prices are the published per-person visitor prices in US$ (residents see J$ rates on the same pages). Hotel pickup is included where it says so. Guests book on the tour's page, or ask the team on WhatsApp (+1 876 360 1567). Full list: ${ORIGIN}/experiences/`);
lines.push("");
for (const [key, label] of Object.entries(AREAS)) {
  const vs = byArea[key];
  if (!vs || !vs.length) continue;
  lines.push(`### ${noDash(label)}`);
  lines.push("");
  for (const v of vs) {
    const f = from(v);
    const facts = (v.facts || []).map(noDash).join("; ");
    const bits = [noDash(v.blurb), facts && `${facts}.`, v.pickupShort && `${noDash(v.pickupShort)}.`, f != null && `From ${usd(f)} per person.`, `${howBooked(v)}.`].filter(Boolean);
    lines.push(`- [${v.name}](${ORIGIN}/experiences/${v.slug}): ${v.parish}, Jamaica. ${bits.join(" ")}`);
  }
  lines.push("");
}
lines.push("### Find tours by where you are staying");
lines.push("");
lines.push(`- Shore excursions for cruise guests, by port and all-aboard time, showing only the days out that get the guest back to the pier an hour before all-aboard: ${ORIGIN}/experiences/shore-excursions (open it on a port with ?port=montego-bay-cruise-port, ?port=falmouth-cruise-port or ?port=ocho-rios-cruise-port).`);
lines.push(`- Things to do near each Jamaica resort and cruise port, with drive times and pickup: ${ORIGIN}/experiences/near/<resort-name> (for example ${ORIGIN}/experiences/near/riu-ocho-rios and ${ORIGIN}/experiences/near/falmouth-cruise-port).`);
lines.push(`- By area: ${["ocho-rios", "montego-bay", "negril", "falmouth", "lucea", "south-coast"].map((a) => `${ORIGIN}/experiences/area/${a}`).join(", ")}`);
lines.push(`- Cruise passengers: the Ocho Rios, Falmouth and Montego Bay port pages show which tours get guests back to the ship in time.`);
lines.push(`- En español: ${ORIGIN}/experiences/es/jamwest, ${ORIGIN}/experiences/es/mystic-mountain, ${ORIGIN}/experiences/es/poko-loko, ${ORIGIN}/experiences/es/jamwest-catamaran`);

const block = `${START}\n${lines.join("\n")}\n${END}`;
let txt = fs.readFileSync(FILE, "utf8");
if (txt.includes(START) && txt.includes(END)) txt = txt.slice(0, txt.indexOf(START)) + block + txt.slice(txt.indexOf(END) + END.length);
else txt = txt.replace(/\n## About\n/, `\n${block}\n\n## About\n`);
fs.writeFileSync(FILE, txt);
console.log(`llms.txt: ${venues.length} tours and passes written`);
