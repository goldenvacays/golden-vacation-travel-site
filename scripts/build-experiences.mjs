#!/usr/bin/env node
/*
  Golden Experiences: the Jamaica tours, day passes and airport lounges section of goldenvacays.com.
  Reads data/experiences.json and writes:
    public/experiences/index.html                 the hub
    public/experiences/<venue>.html               one page per venue, served at /experiences/<venue> (Netlify serves .html files at the bare path)
    public/experiences/booked.html                the page a guest lands on after paying
    public/experiences/shore-excursions.html      the shore excursions page for cruise guests (script: /assets/shore.js)
    public/experiences/near/<hotel>.html          one page per hotel, served at /experiences/near/<hotel>
    public/experiences/es/<venue>.html            Spanish copies of the tours in data/experiences-es.json, at /experiences/es/<venue>
    public/experiences/es/booked.html             the Spanish booked page
  Flat files on purpose: the section goes up through GitHub's web uploader, which commits one directory at a time.
  Bold design: /getaways/assets/getaways.css (tokens) + /assets/experiences.css (this section's components).

  Usage:
    node scripts/build-experiences.mjs                       write the pages
    node scripts/build-experiences.mjs --bundle out.html     single-file preview (all pages, hash router, inline CSS/JS/images)
    node scripts/build-experiences.mjs --bundle out.html --artifact   same, without the html/head/body shell (for the Artifact tool)
*/
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { roundRing, ringPath, jpegSize } from "./lib-island.mjs";
import { nearMap } from "./lib-nearmap.mjs";
import { orgNode, venueNodes, listItem } from "./lib-ai.mjs"; // structured data for search engines and AI assistants

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const X = JSON.parse(fs.readFileSync(path.join(ROOT, "data/experiences.json"), "utf8"));
const JM = JSON.parse(fs.readFileSync(path.join(ROOT, "data/jamaica.json"), "utf8"));
const H = JSON.parse(fs.readFileSync(path.join(ROOT, "data/home.json"), "utf8"));
const G = JSON.parse(fs.readFileSync(path.join(ROOT, "data/getaways.json"), "utf8"));
const S = { ...G.site, ...X.site };
const BASE = "/experiences";
const ASSETS = "/assets";
const IMG = `${ASSETS}/img/exp`;
const IMG_DIR = path.join(ROOT, "public/assets/img/exp");
const args = process.argv.slice(2);
const BUNDLE = args.includes("--bundle") ? args[args.indexOf("--bundle") + 1] : null;
const ARTIFACT = args.includes("--artifact");
const NOINDEX = args.includes("--noindex");
const TODAY = new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10) /* today in Jamaica (UTC-5 all year), never the UTC date, which runs ahead in the evening */;
/* a short fingerprint of the section's CSS and JS goes on their URLs, so a browser never keeps an old copy after a deploy */
/* near.css (the near-hotel and area pages, the hub's hotel list, the tour pages' "Staying nearby?") carries its own fingerprint */
const NEAR_STAMP = crypto.createHash("md5").update(fs.readFileSync(path.join(ROOT, "public/assets/near.css"), "utf8")).digest("hex").slice(0, 8);
const STAMP = crypto.createHash("md5").update(["public/assets/experiences.css", "public/assets/experiences.js", "public/assets/reef.css"].map((f) => fs.readFileSync(path.join(ROOT, f), "utf8")).join("\n")).digest("hex").slice(0, 8);

/* ---------- helpers ---------- */
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmt = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
/* US dollars keep their cents when there are any (a child price such as US$76.30); whole amounts print as before */
const usd = (n) => { const c = Math.round(n * 100), w = Math.floor(Math.abs(c) / 100), f = Math.abs(c) % 100; return `${c < 0 ? "-" : ""}US$${String(w).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${f ? `.${String(f).padStart(2, "0")}` : ""}`; };
const jmd = (n) => `J$${fmt(n)}`;
const jmdOf = (n) => `≈ J$${fmt(Math.round((n * S.jmdRate) / 100) * 100)}`;
const noDash = (s) => String(s).replace(/—/g, ",").replace(/–/g, "to");
const usedImages = new Set();
const img = (file) => { usedImages.add(file); return `${IMG}/${file}`; };
const small = (file) => file.replace(/\.jpg$/, "-s.jpg");
/* the photo on a tour's ticket: its first photo, small, unless the tour names a crop made for tickets (cardPhoto.file, used as it
   is, and cardPhoto.of: which of its photos the crop is cut from, so the words come from that photo, in either language) */
const cardPhoto = (v) => (v.cardPhoto ? { file: v.cardPhoto.file, alt: (v.photos[v.cardPhoto.of] || v.photos[0]).alt } : { file: small(v.photos[0].file), alt: v.photos[0].alt });
const pic = (file, alt, extra = "") => `<img src="${img(file)}" alt="${esc(alt)}"${/loading=/.test(extra) ? "" : ' loading="lazy"'} decoding="async"${extra}>`; // a hero image passes loading="eager" itself; the first loading attribute is the one browsers honour
const wa = (text) => `https://wa.me/${S.whatsapp}?text=${encodeURIComponent(text)}`;
const waHome = wa("Hi Golden Vacation! I'm looking at your tours and day passes and I'd like some help choosing. Ref GV-EXP");
const waHomeEs = wa("¡Hola Golden Vacation! Estoy viendo sus excursiones y quisiera ayuda para elegir. Ref GV-EXP-ES");
const live = (p) => !p.until || p.until >= TODAY;

/* ---------- Spanish ----------
   The tours listed in data/experiences-es.json also get a Spanish page at /experiences/es/<slug>, with a Spanish booked page
   at /experiences/es/booked. That file carries text only, so prices, dates, times and rules are changed once, in
   data/experiences.json. LANG is the language of the page being written: L() looks up a fixed string in the Spanish file's
   ui list (the English text is the key), esVenue() lays the Spanish text over a tour. Anything missing stays English and
   the build lists it at the end. English pages never change because of any of this, except the EN/ES switch and the
   hreflang lines on the tours that have a Spanish page. */
const ES = fs.existsSync(path.join(ROOT, "data/experiences-es.json")) ? JSON.parse(fs.readFileSync(path.join(ROOT, "data/experiences-es.json"), "utf8")) : null;
const ES_SLUGS = new Set(ES ? Object.keys(ES.venues || {}) : []);
const ES_BASE = `${BASE}/es`;
let LANG = "en";
const ES_MISSING = new Set();
const L = (s) => { if (LANG !== "es") return s; const t = (ES.ui || {})[s]; if (t == null) { ES_MISSING.add(s); return s; } return t; };
const Lf = (s, vars) => Object.entries(vars).reduce((t, [k, v]) => t.split(`{${k}}`).join(String(v)), L(s));
const hasEs = (slug) => ES_SLUGS.has(slug);
/* a tour's page in the language being written: a Spanish page links to the Spanish copy when there is one */
const venueHref = (slug) => (LANG === "es" && hasEs(slug) ? `${ES_BASE}/${slug}` : `${BASE}/${slug}`);
/* "10:00am" shows as "10:00 a. m." on Spanish pages; the value the checkout gets never changes, only what is shown */
const showTime = (t) => {
  if (LANG !== "es") return t;
  const m = String(t).trim().toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm|noon|midnight)?$/); if (!m) return t;
  const ap = m[3] === "noon" ? "pm" : m[3] === "midnight" ? "am" : m[3];
  return `${m[1]}:${m[2] || "00"}${ap ? ` ${ap === "am" ? "a. m." : "p. m."}` : ""}`;
};
/* the EN / ES switch: the currency pill's look, but links, because each language has its own address */
const langPill = (slug) => hasEs(slug) ? `<div class="curr lang" role="group" aria-label="${LANG === "es" ? "Idioma" : "Language"}"><a href="${BASE}/${slug}" hreflang="en" lang="en"${LANG === "en" ? ' class="on" aria-current="page"' : ""}>EN</a><a href="${ES_BASE}/${slug}" hreflang="es" lang="es"${LANG === "es" ? ' class="on" aria-current="page"' : ""}>ES</a></div>` : "";
/* a tour with its Spanish text laid over it. The Spanish pages are for visitors: resident-only options, the resident rate and
   J$ prices are left out. Choice labels are translated but the values stay English, because the checkout checks them. */
function esVenue(v) {
  const e = ES.venues[v.slug]; if (!e) return v;
  const take = (where, en, es, quiet = false) => { if (es != null) return es; if (!quiet && en != null && en !== "" && !(Array.isArray(en) && !en.length)) ES_MISSING.add(`${v.slug}: ${where}`); return en; };
  const products = v.products.filter((p) => p.audience !== "resident").map((p) => {
    const t = (e.products || {})[p.id] || {}, tc = t.choose || {};
    const out = { ...p, name: take(`${p.id}.name`, p.name, t.name, true), badge: take(`${p.id}.badge`, p.badge, t.badge), hours: take(`${p.id}.hours`, p.hours, t.hours), desc: take(`${p.id}.desc`, p.desc, t.desc), notes: take(`${p.id}.notes`, p.notes, t.notes) };
    delete out.resident;
    if (p.choose) out.choose = { ...p.choose, label: take(`${p.id}.choose.label`, p.choose.label, tc.label), ...(p.choose.fixed ? { fixed: take(`${p.id}.choose.fixed`, p.choose.fixed, tc.fixed) } : {}), labels: Object.fromEntries(p.choose.from.map((c) => [c, take(`${p.id}.choice ${c}`, c, (tc.labels || {})[c])])) };
    return out;
  });
  const groups = v.groups ? v.groups.filter((g) => products.some((p) => p.group === g.key)) : null;
  return {
    ...v,
    word: e.word || v.word, wordSize: e.word ? e.wordSize : v.wordSize, tags: take("tags", v.tags, e.tags), facts: take("facts", v.facts, e.facts), blurb: take("blurb", v.blurb, e.blurb), card: take("card", v.card, e.card), optionNoun: take("optionNoun", v.optionNoun, e.optionNoun),
    photos: v.photos.map((ph, i) => ({ ...ph, alt: take(`photo ${i + 1}`, ph.alt, (e.photos || [])[i]) })),
    groups: groups && groups.length > 1 ? groups.map((g) => ({ ...g, ...((e.groups || {})[g.key] || {}) })) : null,
    rates: null, products,
    included: take("included", v.included, e.included), notIncluded: take("notIncluded", v.notIncluded, e.notIncluded), before: take("before", v.before, e.before), gettingThere: take("gettingThere", v.gettingThere, e.gettingThere),
    childDaysText: take("childDaysText", v.childDaysText, e.childDaysText), shipDayNote: take("shipDayNote", v.shipDayNote, e.shipDayNote),
    pickups: v.pickups ? v.pickups.map((pk) => ({ ...pk, label: take(`pickup ${pk.key}`, pk.label, (e.pickups || {})[pk.key]) })) : v.pickups,
    pickupNote: take("pickupNote", v.pickupNote, e.pickupNote), pickupNotListed: take("pickupNotListed", v.pickupNotListed, e.pickupNotListed), pickupAreas: take("pickupAreas", v.pickupAreas, e.pickupAreas), pickupShort: take("pickupShort", v.pickupShort, e.pickupShort),
    addOn: v.addOn ? { ...v.addOn, label: take("addOn.label", v.addOn.label, (e.addOn || {}).label, true), time: take("addOn.time", v.addOn.time, (e.addOn || {}).time) } : v.addOn,
    often: (v.often || []).map((o) => ({ ...o, why: take(`often ${o.slug}`, o.why, (e.often || {})[o.slug]) })),
    enquiries: v.enquiries ? (e.enquiries ? { ...v.enquiries, ...e.enquiries } : (ES_MISSING.add(`${v.slug}: enquiries`), v.enquiries)) : v.enquiries,
  };
}

const ICONS = {
  sun: '<circle cx="12" cy="12" r="4"></circle><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"></path>',
  kids: '<circle cx="8" cy="7.5" r="3"></circle><path d="M2.5 20v-1.5a5.5 5.5 0 0 1 11 0V20"></path><circle cx="17.5" cy="11" r="2.2"></circle><path d="M14.5 20v-1a3 3 0 0 1 6 0v1"></path>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6z"></path><path d="M9 12l2 2 4-4"></path>',
  wa: '<path d="M4 20l1.3-4.2A8 8 0 1 1 8.4 19z"></path><path d="M9.3 8.8c-.3 1 .3 2.5 1.8 4s3 2.1 4 1.8l.8-1.2-1.8-1-1 .7c-.7-.3-1.6-1.2-1.9-1.9l.7-1-1-1.8z"></path>',
  bed: '<path d="M3 18V7M3 13h18v5M21 13v-1.5a3 3 0 0 0-3-3h-6v4.5"></path><circle cx="7.5" cy="10.5" r="1.8"></circle>',
  arrow: '<path d="M5 12h14"></path><path d="M13 6l6 6-6 6"></path>',
  pin: '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"></rect><path d="M3 7l9 6 9-6"></path>',
  chat: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"></path>',
  menu: '<path d="M3 12h18M3 6h18M3 18h18"></path>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"></rect><path d="M16 2v4M8 2v4M3 10h18"></path>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"></path>',
  clock: '<circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 2"></path>',
  check: '<path d="M20 6L9 17l-5-5"></path>',
  x: '<path d="M18 6L6 18M6 6l12 12"></path>',
  alert: '<path d="M12 9v4M12 17h.01"></path><path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"></path>',
  car: '<path d="M5 17h14M6 17l1.5-5h9L18 17M4 17v2h2v-2M18 17v2h2v-2"></path><path d="M7.5 12L9 8h6l1.5 4"></path>',
  plane: '<path d="M17.8 19.2L16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 11l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 2.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"></path>',
  card: '<rect x="2" y="5" width="20" height="14" rx="2"></rect><path d="M2 10h20"></path>',
  bolt: '<path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"></path>',
  ship: '<path d="M2 20c2 1.5 4 1.5 6 0s4-1.5 6 0 4 1.5 6 0"></path><path d="M4 16l-1-5 9-3 9 3-1 5"></path><path d="M12 8V3M9 5h6"></path>',
  id: '<rect x="3" y="5" width="18" height="14" rx="2"></rect><circle cx="9" cy="12" r="2.2"></circle><path d="M14 10h4M14 14h4M6 17c0-1.7 1.3-3 3-3s3 1.3 3 3"></path>',
  star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"></path>',
  home: '<path d="M4 11l8-6 8 6"></path><path d="M6 10v9h12v-9"></path>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"></rect><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"></rect><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"></rect><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"></rect>',
  ticket: '<path d="M4 7.5h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4z"></path><path d="M14.5 7.5v10"></path>',
  wave: '<path d="M2 15c2 1.5 4 1.5 6 0s4-1.5 6 0 4 1.5 6 0"></path><path d="M2 9.5c2 1.5 4 1.5 6 0s4-1.5 6 0 4 1.5 6 0"></path>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"></path>',
  back: '<path d="M19 12H5"></path><path d="M11 6l-6 6 6 6"></path>',
  chev: '<path d="M6 9l6 6 6-6"></path>',
  photo: '<rect x="3" y="5" width="18" height="14" rx="2"></rect><circle cx="8.5" cy="10" r="1.5"></circle><path d="M21 16l-5-5-8 8"></path>',
};
const icon = (name, size = 20, sw = 2.2) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none;display:block">${ICONS[name]}</svg>`;
const tag = (text, tone = "black") => `<span class="tag tag-${tone}">${esc(text)}</span>`;
const kicker = (text, light = false) => `<span class="kicker${light ? " kicker-light" : ""}">${esc(text)}</span>`;
const biglink = (label, href, extra = "") => `<a class="biglink" href="${href}"${extra}>${esc(label)}${icon("arrow", 20, 2.4)}</a>`;
const btn = (label, href, kind = "black", size = "", iconName = "arrow", extra = "") => `<a class="btn btn-${kind}${size ? ` btn-${size}` : ""}" href="${href}"${extra}>${esc(label)}${iconName ? icon(iconName, 18) : ""}</a>`;
const currency = () => `<div class="curr" role="group" aria-label="Currency"><button type="button" data-c="USD" class="on">US$</button><button type="button" data-c="JMD">J$</button></div>`;
const ticker = (items) => { const one = items.map((it) => `<span class="t hh">${esc(it)}</span><span class="dot"></span>`).join(""); return `<div class="ticker" aria-hidden="true"><div class="ticker-in">${one}${one}</div></div>`; };
const longShort = (long, short) => `<span class="long">${esc(long)}</span><span class="short">${esc(short || long)}</span>`;
const dual = (n) => `<span class="usd-v">${usd(n)}</span><span class="jmd-v">${jmdOf(n)}</span>`;

const NAV = [["Getaways", "/getaways/"], ["Staycations", "/resorts/"], ["Jamaica", "/#coming"], ["Experiences", `${BASE}/`], ["Transfers", "/transfers/"], ["Groups", "/groups/"], ["Resort status", "/hotel-status/"]];
const CATS = Object.fromEntries(X.hub.categories);
const AREAS = Object.fromEntries(X.hub.areas);
const venueBySlug = Object.fromEntries(X.venues.map((v) => [v.slug, v]));
const areaName = (k) => (LANG === "es" && ES && ES.areas && ES.areas[k]) || AREAS[k];
const NAV_ES = [["Escapadas", "/getaways/"], ["Resorts", "/resorts/"], ["Jamaica", "/jamaica/es/"], ["Excursiones", "/jamaica/es/#do"], ["Traslados", "/transfers/"], ["Grupos", "/groups/"], ["Estado de resorts", "/hotel-status/"]];
/* Bing's limits: titles under 70 characters, descriptions 160 or less. fit() returns the first candidate that fits
   (the last one if none do); clauses() cuts a blurb back at its last comma or "with" that fits, never mid-phrase. */
const fit = (max, ...c) => c.find((s) => s && s.length <= max) || c[c.length - 1];
const clauses = (s, max) => { if (s.length <= max) return s; for (const at of [...s.matchAll(/,\s| with /g)].map((m) => m.index).reverse()) if (at + 1 <= max) return `${s.slice(0, at)}.`; return s; };

/* ---------- hotels (from the resort list the status page uses) and drive times ---------- */
const resortsJs = fs.readFileSync(path.join(ROOT, "public/map/resorts.js"), "utf8");
const RESORTS = JSON.parse(resortsJs.slice(resortsJs.indexOf("["), resortsJs.lastIndexOf("]") + 1));
const slugify = (s) => String(s).toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
/* the smaller hotels (boutique, cliff and beach hotels, B&Bs) the site already knows from the transfers list, by area.
   They are not on the resort status list, so each carries the middle of its area instead of its own pin (drive times
   come from the area), and its page points at an airport transfer instead of the status page. */
const T_ZONES = JSON.parse(fs.readFileSync(path.join(ROOT, "data/transfers.json"), "utf8")).zones || [];
const ZONE_REGION = { negril: "negril", mobay: "mobay", "mobay-nonai": "mobay", "rose-hall": "mobay", lucea: "lucea", "hanover-villas": "lucea", falmouth: "falmouth", "runaway-bay": "ocho", "ocho-rios": "ocho", "south-coast": "south", "treasure-beach": "south" };
const ZONE_POINT = { negril: [18.27, -78.34], mobay: [18.49, -77.92], "mobay-nonai": [18.49, -77.9], "rose-hall": [18.51, -77.83], lucea: [18.45, -78.17], "hanover-villas": [18.45, -78.0], falmouth: [18.49, -77.65], "runaway-bay": [18.45, -77.33], "ocho-rios": [18.41, -77.11], "south-coast": [18.07, -77.95], "treasure-beach": [17.88, -77.76] };
const ZONE_AREA = { negril: "Negril", mobay: "Montego Bay", "mobay-nonai": "Montego Bay", "rose-hall": "Rose Hall", lucea: "Hanover", "hanover-villas": "Hanover", falmouth: "Trelawny", "runaway-bay": "Runaway Bay", "ocho-rios": "Ocho Rios", "south-coast": "South Coast", "treasure-beach": "Treasure Beach" };
const sameHotel = (a, b) => { const k = (x) => String(x).toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9 ]/g, " ").replace(/\b(the|hotel|resort|resorts|and|spa|villas?|inn|jamaica|negril)\b/g, " ").replace(/\s+/g, " ").trim(); return k(a) === k(b); };
/* only the all-inclusives get a near page of their own; hotels, villas and boutique stays fold into their area page */
const isAllInclusive = (r) => !/hotel/i.test(r.category || "All-inclusive");
const RESORT_HOTELS = RESORTS.filter((r) => isAllInclusive(r) && r.status !== "Permanently closed" && r.region && X.regions[r.region] && r.lat && r.lng)
  .map((r) => ({ name: r.name, slug: slugify(r.name), region: r.region, lat: r.lat, lng: r.lng, status: r.status, area: r.area }));
/* transfers-list names that are a resort already on the status list under its newer name */
const SAME_AS_RESORT = new Set(["Braco Village", "Bahia Principe Grand Jamaica", "Jewel Paradise Cove"]);
const SMALL_HOTELS = [];
for (const z of T_ZONES) for (const name of z.places || []) {
  const region = ZONE_REGION[z.key];
  if (!region || !X.regions[region] || !ZONE_POINT[z.key] || SAME_AS_RESORT.has(name)) continue;
  if (RESORTS.some((r) => isAllInclusive(r) && sameHotel(r.name, name) || (r.formerly && sameHotel(r.formerly, name))) || SMALL_HOTELS.some((h) => sameHotel(h.name, name))) continue;
  SMALL_HOTELS.push({ name, slug: slugify(name), region, lat: ZONE_POINT[z.key][0], lng: ZONE_POINT[z.key][1], status: "Open", area: ZONE_AREA[z.key] || X.regions[region].label, small: true });
}
const HOTELS = RESORT_HOTELS.concat(SMALL_HOTELS)
  .concat((X.ports || []).map((p) => ({ name: p.name, slug: p.slug, region: p.region, lat: p.lat, lng: p.lng, status: "Open", area: "Cruise port", port: true, short: p.short, note: p.note })))
  .sort((a, b) => a.name.localeCompare(b.name));
const km = (a, b) => { const R = 6371, dLat = (b.lat - a.lat) * Math.PI / 180, dLng = (b.lng - a.lng) * Math.PI / 180; const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLng / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
function driveMin(hotel, venue) {
  const anchor = venue.drive && venue.drive[hotel.region];
  if (anchor == null) return null;
  const centre = X.regions[hotel.region];
  const nudge = Math.max(-20, Math.min(20, (km(hotel, venue) - km(centre, venue)) * 1.2));
  return Math.max(5, Math.round((anchor + nudge) / 5) * 5);
}
const driveLabel = (m) => m == null ? "" : m < 60 ? `about ${m} min` : `about ${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, "0")}` : ""}`;
/* what the browser needs per tour: where it is, its drive anchors, ship days, and its pickups (key, extra per adult and child,
   the edge and exceptions, resorts only, by request), so a card can say what pickup from the guest's own hotel costs */
const venueDriveData = X.venues.map((v) => ({ slug: v.slug, lat: v.lat, lng: v.lng, drive: v.drive || {}, sd: v.shipDay === false ? 0 : 1,
  pk: (v.pickups || []).filter((p) => p.key !== "own").map((p) => ({ k: p.key, a: p.add || 0, ...(p.addChild != null ? { c: p.addChild } : {}), ...(p.except ? { x: p.except } : {}), ...(p.lngMax != null ? { lx: p.lngMax } : {}), ...(p.lngMin != null ? { ln: p.lngMin } : {}), ...(p.resortsOnly ? { r: 1 } : {}), ...(p.request ? { q: 1 } : {}) })),
  ...(v.panel === "pass" && v.resortPass === true ? { ride: 1 } : {}), ...(v.pickupIncluded ? { pi: v.pickupIncluded } : {}) }));

/* ---------- ship days ----------
   Cruise guests get every tour checked against their port: the drive there and back, and whether a start time
   gets them back to the pier in time. The clock and duration of each option are read from its "times" and "hours"
   text (a product can pin "mins" or "shipDay": false in the data when the text is not enough). */
const SHIP = X.site.shipDay || { arrive: "8:30am", backBy: "3:30pm", okDrive: 100, askDrive: 130 };
let SHIP_CFG = null; // filled once clockMins exists, below
const clockMins = (s) => {
  if (!s) return null;
  const m = String(s).trim().toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm|noon|midnight)?$/);
  if (!m) return /^12 noon$/i.test(String(s).trim()) ? 720 : null;
  let h = +m[1], mi = +(m[2] || 0);
  const ap = m[3] || "";
  if (ap === "noon") return 720; if (ap === "midnight") return 0;
  if (ap === "pm" && h < 12) h += 12; if (ap === "am" && h === 12) h = 0;
  return h * 60 + mi;
};
const durationMins = (hours) => {
  const t = String(hours || "").toLowerCase();
  let m = t.match(/(\d+(?:\.\d+)?)\s*(?:to\s*(\d+(?:\.\d+)?)\s*)?hours?/); if (m) return Math.round(+(m[2] || m[1]) * 60);
  m = t.match(/(\d+)\s*(?:to\s*(\d+)\s*)?min/); if (m) return +(m[2] || m[1]);
  if (/half day/.test(t)) return 240; if (/full day|all day/.test(t)) return 480;
  return null;
};
SHIP_CFG = { arrive: clockMins(SHIP.arrive), backBy: clockMins(SHIP.backBy), backByText: SHIP.backBy, okDrive: SHIP.okDrive, askDrive: SHIP.askDrive, offShip: SHIP.offShip || 30, buf: SHIP.returnBuffer || 0 };
/* per product: starts (minutes since midnight, from "times" or an "h:mm to h:mm" range), mins, and whether it can never fit a ship day */
function shipDayOf(p, v) {
  const range = String(p.hours || "").match(/(\d{1,2}(?::\d{2})?\s*(?:am|pm))\s*to\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm))/i);
  const starts = (p.times || []).map(clockMins).filter((n) => n != null);
  let start = starts.length ? null : range ? clockMins(range[1]) : null;
  let end = range ? clockMins(range[2]) : null;
  if (end != null && start != null && end < start) end += 24 * 60;
  const mins = p.mins || (range && start != null && end != null ? end - start : durationMins(p.hours));
  const pass = v.panel === "pass";
  const no = p.shipDay === false || v.shipDay === false || (start != null && start >= 16 * 60) || (starts.length && Math.min(...starts) >= 16 * 60);
  /* a venue that opens later than the ship gets in (Mystic Mountain at 11am, Hana 22 Dec 2026): an untimed visit can't start before it */
  const open = !starts.length && start == null && v.opens ? clockMins(v.opens) : null;
  return { starts: starts.length ? starts : (start != null ? [start] : []), mins: mins || (pass ? 120 : 180), flex: pass, no: !!no, ...(open != null ? { open } : {}) };
}
/* which tier a tour falls in for a ship day from a port: ok (books on the spot), ask (WhatsApp first), no (not offered) */
const shipTier = (v, minsOneWay) => v.shipDay === false ? "no" : minsOneWay == null ? "ok" : minsOneWay > SHIP.askDrive ? "no" : minsOneWay > SHIP.okDrive ? "ask" : "ok";
/* does an option get the guest back to the pier in time (default all-aboard rule) from a port that is `drive` minutes away? Same arithmetic as the page script and the checkout function */
const productFits = (p, v, drive) => {
  const s = shipDayOf(p, v); if (s.no || v.shipDay === false) return false;
  const stay = s.flex ? Math.min(s.mins, 120) : s.mins, d = drive || 0, back = d + SHIP_CFG.buf;
  if (s.starts.length) return s.starts.some((st) => st + stay + back <= SHIP_CFG.backBy);
  return Math.max(SHIP_CFG.arrive + d, s.open || 0) + stay + back <= SHIP_CFG.backBy;
};
const venueShipOk = (v, drive) => v.shipDay !== false && v.products.filter(live).some((p) => productFits(p, v, drive));
const portsThatWork = (v) => (X.ports || []).map((pt) => ({ pt, min: driveMin(pt, v) })).filter((r) => r.min != null && shipTier(v, r.min) === "ok" && venueShipOk(v, r.min)).sort((a, b) => a.min - b.min);
if (args.includes("--ship-check")) {
  for (const v of X.venues) for (const p of v.products.filter(live)) { const s = shipDayOf(p, v); console.log(`${v.slug.padEnd(28)} ${p.name.padEnd(32)} starts=${s.starts.map((n) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`).join(",").padEnd(24)} mins=${String(s.mins).padEnd(4)} flex=${s.flex ? 1 : 0} no=${s.no ? 1 : 0}`); }
  process.exit(0);
}

/* hero photo tags: the picture names the tour it shows and its printed price, so the star of the page sells something */
function mosaicTag(slug, productId, label, resident = false) {
  const v = venueBySlug[slug]; if (!v) return label;
  const p = productId ? v.products.find((x) => x.id === productId) : null;
  if (resident) { const r = p && p.resident ? p.resident.jmd : null; return r == null ? label : `${label} · ${jmd(r)}`; } // the locals' ticket prints the resident rate
  const price = p && p.visitor ? p.visitor.usd : (fromPrice(v) && fromPrice(v).usd != null ? fromPrice(v).usd : null);
  return price == null ? label : `${label} · ${p ? "" : "from "}${usd(price)}`;
}
/* lowest visitor price of a venue's live products (adult), for the card */
function fromPrice(v) {
  const ps = v.products.filter(live);
  const usdPrices = ps.filter((p) => p.visitor).map((p) => p.visitor.usd);
  const jmdPrices = ps.filter((p) => !p.visitor && p.resident).map((p) => p.resident.jmd);
  if (usdPrices.length) return { usd: Math.min(...usdPrices), same: new Set(usdPrices).size === 1 };
  if (jmdPrices.length) return { jmd: Math.min(...jmdPrices), same: new Set(jmdPrices).size === 1 };
  return null;
}
const bookingWord = (v) => v.booking === "instant" ? "Book on the spot" : v.booking === "request" ? "We confirm first" : "We reply first";
const bookingTone = (v) => v.booking === "instant" ? "gold" : "white";

/* ---------- chrome ---------- */
function head({ title, description, pathname, image, jsonld = [], noindex = false, bodyClass = "", near = false, alternates = null, word = false }) {
  const url = `${S.origin}${pathname}`;
  const og = `${S.origin}${image ? img(image) : `${ASSETS}/img/${H.meta.ogImage}`}`;
  const ld = jsonld.map((o) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`).join("\n");
  /* Analytics loads after the page has painted, so it stops competing with the page the visitor is waiting on. */
  const ga = S.ga4 ? `<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${S.ga4}');
addEventListener('load',function(){setTimeout(function(){var s=document.createElement('script');s.async=1;s.src='https://www.googletagmanager.com/gtag/js?id=${S.ga4}';document.head.appendChild(s);},1200);});</script>` : "";
  /* a tour with a Spanish copy names both versions, English as the default */
  const alt = alternates ? `\n${alternates.map(([hl, p]) => `<link rel="alternate" hreflang="${hl}" href="${S.origin}${p}">`).join("\n")}\n<link rel="alternate" hreflang="x-default" href="${S.origin}${alternates[0][1]}">` : "";
  return `<!DOCTYPE html>
<html lang="${LANG}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${url}">${alt}
<meta name="robots" content="${NOINDEX || noindex ? "noindex,follow" : "index,follow"}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(S.brand)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${og}">
<meta property="og:locale" content="${LANG === "es" ? "es_LA" : "en_JM"}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${og}">
<meta name="theme-color" content="#0E3B43">
<link rel="icon" type="image/x-icon" href="/favicon.ico">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">
<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
<link rel="preload" href="/assets/fonts/dm-sans-500.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/assets/fonts/fraunces-600.woff2" as="font" type="font/woff2" crossorigin>${word ? `\n<link rel="preload" href="/assets/fonts/unbounded-900.woff2" as="font" type="font/woff2" crossorigin>` : ""}
<style>@layer legacy;@import url("/getaways/assets/getaways.css") layer(legacy);@import url("/assets/home.css") layer(legacy);@import url("${ASSETS}/experiences.css?v=${STAMP}") layer(legacy);${near ? `@import url("${ASSETS}/near.css?v=${NEAR_STAMP}") layer(legacy);` : ""}</style>
<link rel="stylesheet" href="${ASSETS}/reef.css?v=${STAMP}">
${ld}
${ga}
<script>window.GV_CONFIG=${JSON.stringify({ base: BASE, whatsapp: S.whatsapp, jmdRate: S.jmdRate })};</script>
</head>
<body class="${bodyClass ? `${bodyClass} ` : ""}reef">`;
}

function nav(pill = "") {
  const es = LANG === "es", wh = es ? waHomeEs : waHome;
  const links = (es ? NAV_ES : NAV).map(([l, h]) => `<a href="${h}"${h === (es ? "/jamaica/es/#do" : `${BASE}/`) ? ' aria-current="page"' : ""}>${esc(l)}</a>`).join("");
  return `<header class="nav rf-nav" role="banner">
  <a class="wordmark rf-mark" href="${es ? "/jamaica/es/#do" : `${BASE}/`}">Golden Experiences</a>
  <nav class="rf-links" aria-label="${es ? "Principal" : "Main"}">${links}</nav>
  <div class="rf-nav-r">
    ${pill ? `${pill}\n    ` : ""}${currency()}
    <a class="rf-wa" href="${wh}" data-where="nav">${icon("wa", 18, 2)}${es ? "WhatsApp" : "WhatsApp us"}</a>
    <button class="rf-menu-btn" type="button" aria-label="${es ? "Menú" : "Menu"}" aria-expanded="false" aria-controls="menu">${icon("menu", 19, 2.2)}</button>
  </div>
</header>
<nav id="menu" class="rf-menu" aria-label="${es ? "Menú" : "Menu"}" hidden>${links}${pill}<a class="rf-menu-wa" href="${wh}" data-where="menu">${icon("wa", 18, 2)}${es ? "Escríbenos por WhatsApp" : "WhatsApp us"}</a></nav>`;
}

function footer() {
  if (LANG === "es") return footerEs();
  const F = H.footer;
  const comingHref = (key) => wa(H.coming.doors.find((d) => d.key === key).message);
  const col = (t, items) => `<div class="foot-col"><span>${esc(t)}</span>${items.map(([l, h]) => `<a href="${h}">${esc(l)}</a>`).join("")}</div>`;
  const fix = (h) => (h === "whatsapp" ? waHome : h.startsWith("#") ? `/${h}` : h === "#experiences" ? `${BASE}/` : h);
  const book = F.book.map(([l, h]) => [l, h === "#experiences" ? `${BASE}/` : fix(h)]);
  const help = F.help.map(([l, h]) => [l, fix(h)]);
  const coming = F.coming.map(([l, k]) => [l, comingHref(k)]);
  return `<footer class="foot" role="contentinfo"><div class="wrap" style="display:flex;flex-direction:column;gap:32px">
  <div class="foot-grid">
    <div class="foot-brand"><a class="wordmark hh" href="/">GOLDEN VACATION</a><p>${esc(S.footerAddress)}<br>WhatsApp ${esc(S.whatsappDisplay)} · <a href="tel:+1${String(S.phone).replace(/\D/g, "")}">Call ${esc(S.phone)}</a><br>${esc(S.iata)}</p></div>
    ${col("Book", book)}
    ${col("Coming to Jamaica", coming)}
    ${col("Help", help)}
  </div>
  <div class="foot-links mob">${[...NAV, ...(F.mob || [])].map(([l, h]) => `<a href="${h}">${esc(l)}</a>`).join("")}<a href="${waHome}">Contact</a></div>
  <div class="foot-bot"><span>© 2026 Golden Vacation &amp; Travel Limited · St Ann, Jamaica · <a href="/terms/">Terms</a> · <a href="/privacy/">Privacy</a></span><span><a href="${S.instagram}" rel="noopener">Instagram</a> · <a href="${S.facebook}" rel="noopener">Facebook</a></span></div>
</div></footer>`;
}

/* the Spanish pages' footer: the same layout, with the four Coming to Jamaica pages instead of WhatsApp links */
function footerEs() {
  const col = (t, items) => `<div class="foot-col"><span>${esc(t)}</span>${items.map(([l, h]) => `<a href="${h}">${esc(l)}</a>`).join("")}</div>`;
  const book = [["Viajes desde Jamaica", "/getaways/"], ["Resorts en Jamaica", "/resorts/"], ["Qué está abierto en Jamaica", "/hotel-status/"], ["Excursiones", "/jamaica/es/#do"], ["Traslados desde el aeropuerto", "/transfers/"], ["Viajes en grupo", "/groups/"]];
  const coming = [["Desde EE. UU.", "/jamaica/usa/"], ["De vuelta a casa", "/jamaica/coming-home/"], ["En español", "/jamaica/es/"], ["Reino Unido y Canadá", "/jamaica/uk-canada/"]];
  const help = [["Estado de los resorts", "/hotel-status/"], ["Mapa de resorts", "/hotel-status-map"], ["Depósitos y pagos", "/getaways/#questions"], ["Escríbenos", waHomeEs]];
  return `<footer class="foot" role="contentinfo"><div class="wrap" style="display:flex;flex-direction:column;gap:32px">
  <div class="foot-grid">
    <div class="foot-brand"><a class="wordmark hh" href="/">GOLDEN VACATION</a><p>${esc(S.footerAddress)}<br>WhatsApp ${esc(S.whatsappDisplay)} · Llama al ${esc(S.phone)}<br>Agencia acreditada por IATA · 85500310</p></div>
    ${col("Reserva", book)}
    ${col("Viajar a Jamaica", coming)}
    ${col("Ayuda", help)}
  </div>
  <div class="foot-links mob">${NAV_ES.map(([l, h]) => `<a href="${h}">${esc(l)}</a>`).join("")}<a href="${waHomeEs}">Contacto</a></div>
  <div class="foot-bot"><span>© 2026 Golden Vacation &amp; Travel Limited · St Ann, Jamaica · <a href="/terms/">Términos</a> · <a href="/privacy/">Privacidad</a></span><span><a href="${S.instagram}" rel="noopener">Instagram</a> · <a href="${S.facebook}" rel="noopener">Facebook</a></span></div>
</div></footer>`;
}

const scripts = (cfg) => `<script>window.GV_EXP=${JSON.stringify(cfg)};</script>
<script src="/getaways/assets/getaways.js" defer></script>
<script src="/assets/home.js" defer></script>
<script src="${ASSETS}/experiences.js?v=${STAMP}" defer></script>`;

/* ---------- pieces ---------- */
function priceLine(p) {
  if (p.visitor && p.resident) {
    return `<span class="op-price"><b>${dual(p.visitor.usd)}</b><small>visitor</small></span><span class="op-price res"><b>${jmd(p.resident.jmd)}</b><small>resident</small></span>`;
  }
  if (p.visitor) {
    const pp = p.perParty ? L(" for two") : "";
    return `<span class="op-price"><b>${dual(p.visitor.usd)}</b><small>${p.usdChild || p.visitor.usdChild ? `${L("adult")}${pp} · ${L("child")} ${usd(p.visitor.usdChild)}` : `${L("per person")}${pp}`}</small></span>`;
  }
  if (p.resident) {
    return `<span class="op-price res"><b>${jmd(p.resident.jmd)}</b><small>${p.resident.jmdChild ? `adult · child ${jmd(p.resident.jmdChild)}` : "per person"} · resident</small></span>`;
  }
  return `<span class="op-price"><b>${L("Price on request")}</b></span>`;
}

const featured = (v) => (X.hub.featured || []).includes(v.slug);
/* The island in the hub band: the coastline from data/jamaica.json, projected the same way the transfers map
   projects it, with a dot where each tour is. It fills the right of the band, which was empty black, and it
   makes the claim the hub is actually making: these are spread across the whole island, not one resort strip. */
const ISLAND = (() => {
  const ring = JM.ring, lons = ring.map((p) => p[0]), lats = ring.map((p) => p[1]);
  const minLon = Math.min(...lons), maxLon = Math.max(...lons), minLat = Math.min(...lats), maxLat = Math.max(...lats);
  const kx = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const W = 1000, scale = W / ((maxLon - minLon) * kx), H = (maxLat - minLat) * scale;
  const proj = (lng, lat) => [+((lng - minLon) * kx * scale).toFixed(1), +((maxLat - lat) * scale).toFixed(1)];
  const d = ringPath(roundRing(ring.map(([lo, la]) => proj(lo, la))));
  /* several tours share a site (the three Rose Hall resorts, the two JamWest parks): one dot per place, sized
     by how many tours sit there, so twelve tours do not draw twelve dots on top of each other */
  const at = new Map();
  for (const v of X.venues) {
    if (v.lat == null || v.lng == null) continue;
    const k = `${v.lat},${v.lng}`;
    const e = at.get(k) || { p: proj(v.lng, v.lat), n: 0, feat: false };
    e.n += 1; e.feat = e.feat || featured(v);
    at.set(k, e);
  }
  return { W, H: +H.toFixed(1), d, dots: [...at.values()], proj };
})();

const islandSvgHub = () => `<div class="hub-map" aria-hidden="true">
  <svg class="hub-map-svg" viewBox="-14 -34 ${ISLAND.W + 28} ${(ISLAND.H + 68).toFixed(0)}">
    <path class="hub-map-land" d="${ISLAND.d}"/>
    ${ISLAND.dots.map((o) => `<g class="hub-map-dot${o.feat ? " on" : ""}" transform="translate(${o.p[0]} ${o.p[1]})"><circle class="halo" r="${o.n > 1 ? 30 : 22}"/><circle class="pip" r="${o.n > 1 ? 11 : 8}"/></g>`).join("\n    ")}
  </svg>
</div>`;

/* the grid leads with the hub's own first row (hub.lead, in that order: a mix of tours, areas and a day pass), then the other popular
   tours (hub.featured, in that order), then the rest in catalogue order. "Popular" on a ticket still comes from hub.featured alone. */
const gridOrder = () => {
  const at = (list, v) => (list || []).indexOf(v.slug), led = (v) => at(X.hub.lead, v) >= 0;
  const rest = X.venues.filter((v) => !led(v));
  return [...X.venues.filter(led).sort((a, b) => at(X.hub.lead, a) - at(X.hub.lead, b)), ...rest.filter(featured).sort((a, b) => at(X.hub.featured, a) - at(X.hub.featured, b)), ...rest.filter((v) => !featured(v))];
};
/* A card a guest can compare at a glance: the name, one line of what it is, then a foot carrying the price
   and the single fact that decides it. The region moved into that foot, because "where" is one of the things
   being compared, and the other two facts moved to the tour's own page: five stacked levels of text in a
   200px card read as a spec sheet, and the price disappeared into them. */
function venueCard(v) {
  const fp = fromPrice(v);
  const price = fp ? (fp.usd != null ? `<b>${dual(fp.usd)}</b><small>${fp.same ? "each" : "from"}</small>` : `<b>${jmd(fp.jmd)}</b><small>${fp.same ? "each" : "from"}</small>`) : `<b>Price on request</b>`;
  const n = v.products.filter(live).length;
  const doors = (v.doors || []).join(" ");
  const where = `${esc(AREAS[v.area])}`;
  const fact = v.facts && v.facts.length ? esc(noDash(v.facts[0])) : `${n} ${n === 1 ? "option" : "options"}`;
  return `<a class="vcard${featured(v) ? " feat" : ""}" href="${BASE}/${v.slug}" data-slug="${v.slug}" data-cats="${esc(v.categories.join(" "))}" data-area="${v.area}" data-doors="${esc(doors)}" data-booking="${v.booking}">
    <span class="vcard-photo">${pic(small(v.photos[0].file), v.photos[0].alt)}${featured(v) ? `<span class="tag tag-gold top-tag">Popular</span>` : ""}<span class="tag tag-white drive-tag" hidden></span></span>
    <span class="vcard-t">
      <span class="h hh">${esc(v.name)}</span>
      <small>${esc(v.card)}</small>
    </span>
    <span class="vcard-foot">
      <span class="vcard-p">${price}</span>
      <span class="vcard-facts"><span class="vf-where">${where}</span><span class="vf-fact">${fact}</span></span>
    </span>
  </a>`;
}

/* ---------- hub ----------
   One question first ("Where are you staying?"), then the days out by area, west to east. Pick a hotel or a cruise
   port and the same cards line up nearest first, each saying whether pickup from that hotel is included. Every card
   says how booking works, and its Tripadvisor rating loads when it scrolls into view (Tripadvisor's terms say the
   numbers are fetched live, never stored). The airport lounges have their own strip; the resort list folds by area. */
const TA_MAP = JSON.parse(fs.readFileSync(path.join(ROOT, "data/tripadvisor-map.json"), "utf8"));
const taKey = (v) => { const t = TA_MAP[v.slug]; return t && !t.skip ? String(t.locationId || v.slug) : ""; };
const HUB_GROUPS = [
  ["negril", "Negril", "JamWest's home park, its water park and the sunset catamaran, plus passes at Royalton Negril and the two Couples resorts.", "negril"],
  ["lucea", "Lucea and Green Island", "Day and evening passes at the two Princess resorts at Green Island, between Negril and Lucea.", "lucea"],
  ["ocho", "Ocho Rios", "Mystic Mountain and Poko Loko, minutes from the cruise pier, plus passes at the two Couples resorts.", "ocho"],
  ["trelawny", "Falmouth and Trelawny", "The two Ocean resorts, Royalton Blue Waters and JamWest's park at Braco.", "falmouth"],
  ["mobay", "Montego Bay and Rose Hall", "Day passes at the three Rose Hall resorts, fifteen minutes from Montego Bay.", "mobay"],
];
const HUB_TABS = [["all", "All", "grid"], ["passes", "Day passes", "ticket"], ["tours", "Tours and adventure", "bolt"], ["water", "On the water", "wave"], ["night", "Evenings", "moon"], ["family", "Family days", "users"]];
const BOOK_LINE = { instant: ["bolt", "Book now, confirmed straight away"], request: ["clock", "We confirm the date first"], enquiry: ["chat", "We reply first, then you book"] };
const isDayOut = (v) => v.panel !== "flight";
/* a day pass at an all-inclusive resort (resortPass in the data), as against a park's own pass. Hana, Dec 2026: these sell to locals,
   cruise passengers and guests at villas, B&Bs and room-only hotels. A guest at an all-inclusive rarely buys one, and nobody adds a
   second pass to a pass. So: no pass under "Often booked with this" on a pass page, and tours lead for guests at an all-inclusive. */
const isResortPass = (v) => !!v && v.panel === "pass" && v.resortPass === true;
/* a ticket's pickup tag, in a few words. A resort day pass has no pickup of its own but we send a car at a price, so its tag reads
   "Pickup available" (Hana, 5 Dec 2026). pickupIncluded: the regions where pickup comes with the ticket though its page has no
   pickup picker (the water park); pickupChip: that tour's own words for the tag before a hotel is known. */
const PICK_WORDS = { yes: "Pickup included", add: "Pickup available", no: "No hotel pickup" };
const rideOnAsk = (v) => isResortPass(v);
function pickDefault(v) {
  const pk = (v.pickups || []).filter((p) => p.key !== "own");
  const kind = pk.length ? (pk.some((p) => !p.add && !p.request) ? "yes" : "add") : (v.pickupIncluded || []).length ? "yes" : rideOnAsk(v) ? "add" : "no";
  return [kind, v.pickupChip || PICK_WORDS[kind]];
}
/* short names for an area: on the island's tags, and in "Montego Bay is about 1 h 25 away" */
const HUB_SHORT = { negril: "Negril", lucea: "Lucea", ocho: "Ocho Rios", trelawny: "Falmouth", mobay: "Montego Bay" };
/* A ticket: a tall photo with its leaf corner that carries where it is and the name, then two or three tags of what is there
   (venue.chips), the pickup tag, the price and the button. Hana's pick of 5 Dec 2026 ("3 but add 1 the tag"). The place and the
   name are real text laid over the photo by the stylesheet (.rf-card-t), so they still read in order and the name is the link.
   The one-line description stays in the markup for the hub's wide tickets (30 min or less, on a laptop), the only place with
   room for it. The pickup tag starts as the tour's own and turns into the guest's once a hotel is picked. */
function hubCard(v, more = false) {
  const own = isResortPass(v) ? RESORT_HOTELS.find((h) => samePlace(h, v)) : null; // the resort this pass is at: its own guests aren't shown it
  const fp = fromPrice(v), href = `${BASE}/${v.slug}`, [pk, pt] = pickDefault(v);
  const grp = HUB_GROUPS.find(([k]) => k === v.area), where = grp ? grp[1] : (AREAS[v.area] || v.area);
  const price = fp ? `<span class="ecard-p"><small>${fp.same ? "Per person" : "From"}</small><b>${fp.usd != null ? dual(fp.usd) : jmd(fp.jmd)}</b></span>` : `<span class="ecard-p"><b>On request</b></span>`;
  return `<article class="ecard rf-card${more ? " eh-more" : ""}" data-slug="${v.slug}" data-cats="${esc(v.categories.join(" "))}" data-area="${v.area}" data-an="${esc(HUB_SHORT[v.area] || where)}" data-doors="${esc((v.doors || []).join(" "))}" data-booking="${v.booking}"${isResortPass(v) ? ` data-rp="1"${own ? ` data-at="${own.slug}"` : ""}` : ""}>
      <a class="ecard-ph" href="${href}" tabindex="-1" aria-hidden="true">${pic(cardPhoto(v).file, cardPhoto(v).alt)}${featured(v) ? `<span class="rf-card-top">Popular</span>` : ""}${isResortPass(v) ? PASS_TAG : ""}<span class="ecard-drive rf-card-drive" hidden></span></a>
      <div class="rf-card-b">
        <span class="ecard-drive rf-card-drive rf-card-drive2" hidden></span>
        <div class="rf-card-t"><p class="rf-card-w">${icon("pin", 14, 2.2)}${esc(where)}${isResortPass(v) ? `<span class="sr">, a resort day pass</span>` : ""}</p><h3><a href="${href}">${esc(v.name)}</a></h3></div>
        <p class="ecard-b">${esc(noDash(v.card))}</p>
        <ul class="ecard-sell">${cardChips(v).map(chipHtml).join("")}<li class="ecard-pick ${pk}" data-def="${esc(pt)}" data-def-kind="${pk}"><span class="t">${esc(pt)}</span></li></ul>
        <div class="ecard-foot">${price}<a class="rf-card-go" href="${href}">${v.booking === "instant" ? "Book now" : "See the options"}</a></div>
      </div>
    </article>`;
}

/* ---------- the island in the hub's top panel ----------
   One pin an area with how many days out are there, a tag with its lowest price that opens the area's page, and a line from each
   tag to its pin. Two layouts are worked out here, one for phones (346 wide) and one for wider screens (470 wide), and the page
   scales whichever applies to the room it has. A tag's width comes from the letter widths of DM Sans, measured once in a browser
   (site-test/reef/measure_chars.py), so the builder needs no browser. Once a hotel is picked the script swaps each price for the
   drive time and marks the guest's own area "You're here": where that label can sit without covering a pin is worked out here too. */
const DM_PACK = {
  500: { 0.17: "'", 0.2: ",", 0.21: ".", 0.24: "l", 0.25: "Iij", 0.26: " ", 0.33: "1", 0.35: "f", 0.38: "r", 0.41: "t", 0.47: "z", 0.51: "Js", 0.52: "x", 0.53: "Tek", 0.54: "7FLv", 0.55: "Zao≈-", 0.56: "c", 0.57: "Egy", 0.58: "2", 0.59: "3PShnu$", 0.6: "Y", 0.61: "5BKRbdpq", 0.62: "48X", 0.63: "69", 0.67: "U", 0.68: "AV", 0.69: "0DH", 0.7: "N", 0.72: "C", 0.75: "&", 0.76: "G", 0.78: "OQw", 0.85: "M", 0.91: "m", 0.98: "W" },
  700: { 0.2: "'", 0.23: " ", 0.25: ",.", 0.27: "Iijl", 0.36: "1", 0.37: "f", 0.41: "r", 0.43: "t", 0.49: "z", 0.53: "s", 0.54: "7Je", 0.55: "≈", 0.56: "FLTov", 0.57: "ax", 0.58: "EZck-", 0.59: "2", 0.6: "3Sgy$", 0.61: "P", 0.62: "5hnu", 0.63: "68Rbdpq", 0.64: "9BY", 0.65: "4K", 0.67: "X", 0.69: "U", 0.7: "0", 0.71: "ADHV", 0.73: "N", 0.74: "C", 0.78: "GOQ&", 0.82: "w", 0.89: "M", 0.94: "m", 1.02: "W" },
};
const DM_W = Object.fromEntries(Object.entries(DM_PACK).map(([wt, by]) => [wt, Object.fromEntries(Object.entries(by).flatMap(([w, cs]) => [...cs].map((c) => [c, +w])))]));
const textW = (s, wt, px) => [...String(s)].reduce((t, c) => t + (DM_W[wt][c] ?? 0.62), 0) * px;
const ISLE_SPECS = {
  p: { W: 346, H: 242, mapL: 2, mapW: 342, mapT: 89, topY: 28, botY: 197, f1: 12, f2: 11, padX: 7, tagH: 41, gap: 3, r: 11, hf: 12, hpx: 8, hh: 24 },
  d: { W: 470, H: 258, mapL: 10, mapW: 440, mapT: 96.4, topY: 30, botY: 211, f1: 13.5, f2: 12.5, padX: 11, tagH: 46, gap: 8, r: 12, hf: 13, hpx: 10, hh: 27 },
};
function isleLayout(areas, Sp) {
  const mapH = (Sp.mapW * ISLAND.H) / ISLAND.W;
  const out = areas.map((a) => ({ key: a.key, row: a.pct[1] >= 0.2 ? "bot" : "top", px: Sp.mapL + Sp.mapW * a.pct[0], py: Sp.mapT + mapH * a.pct[1],
    w: Math.ceil(Math.max(textW(a.short, 700, Sp.f1), textW(`From ${usd(a.from)}`, 500, Sp.f2), textW("about 1 h 25", 500, Sp.f2)) + 2 * Sp.padX + 1) }));
  /* two pins that would sit on each other move apart, one up and one down */
  for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
    const A = out[i], B = out[j], dx = A.px - B.px, dy = A.py - B.py, need = 2 * Sp.r + 1;
    if (Math.abs(dx) < need && Math.hypot(dx, dy) < need) { const push = (Math.sqrt(need * need - dx * dx) - Math.abs(dy)) / 2, s = dy <= 0 ? -1 : 1; A.py += s * push; B.py -= s * push; }
  }
  /* a row of tags: each wants to sit over its pin, none may overlap and all stay inside (least squares, neighbours pooled) */
  const pack = (row) => {
    const ts = out.filter((t) => t.row === row).sort((a, b) => a.px - b.px);
    if (!ts.length) return;
    let c = 0;
    const offs = ts.map((t) => { const o = c; c += t.w + Sp.gap; return o; });
    const blocks = ts.map((t, i) => ({ sum: t.px - t.w / 2 - offs[i], n: 1 }));
    for (let i = 0; i < blocks.length - 1;) {
      if (blocks[i].sum / blocks[i].n > blocks[i + 1].sum / blocks[i + 1].n) { blocks.splice(i, 2, { sum: blocks[i].sum + blocks[i + 1].sum, n: blocks[i].n + blocks[i + 1].n }); i = Math.max(0, i - 1); } else i++;
    }
    const us = blocks.flatMap((b) => Array(b.n).fill(b.sum / b.n)), maxU = Math.max(0, Sp.W - ts[ts.length - 1].w - offs[offs.length - 1]);
    ts.forEach((t, i) => {
      t.left = Math.min(Math.max(us[i], 0), maxU) + offs[i]; t.top = row === "top" ? Sp.topY : Sp.botY;
      const lx = Math.min(Math.max(t.px, t.left + 10), t.left + t.w - 10);
      t.line = row === "top" ? [lx, Sp.topY + Sp.tagH - 1, t.px, t.py] : [t.px, t.py, lx, Sp.botY + 1];
    });
  };
  pack("top"); pack("bot");
  /* "You're here": under the pin if nothing is in the way, otherwise beside it, wherever it covers least */
  const hw = Math.ceil(textW("You're here", 700, Sp.hf) + 2 * Sp.hpx + 1);
  const hit = (a, b) => Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
  for (const t of out) {
    const others = out.filter((o) => o.key !== t.key).flatMap((o) => [[o.px - Sp.r - 2, o.py - Sp.r - 2, 2 * Sp.r + 4, 2 * Sp.r + 4], [o.left, o.top, o.w, Sp.tagH]]);
    const cands = [];
    for (let dx = -hw + 14; dx <= -14; dx += 4) cands.push([t.px + dx, t.py + Sp.r + 6, 0]);
    for (let dy = -Sp.hh - 2; dy <= 8; dy += 4) cands.push([t.px + Sp.r + 6, t.py + dy, 1], [t.px - Sp.r - 6 - hw, t.py + dy, 1]);
    let best = null;
    for (const [x, y, pref] of cands) {
      const xx = Math.min(Math.max(x, 0), Sp.W - hw), yy = Math.min(Math.max(y, 0), Sp.H - Sp.hh), box = [xx, yy, hw, Sp.hh];
      const score = others.reduce((s, o) => s + hit(box, o), 0) * 10 + (Math.abs(xx - x) + Math.abs(yy - y)) * 4 + pref * 3 + Math.abs(xx + hw / 2 - t.px) * 0.02;
      if (!best || score < best[0]) best = [score, xx, yy];
    }
    t.here = [best[1], best[2]];
  }
  return out;
}
function hubIsland(days) {
  const areas = HUB_GROUPS.map(([key, name, , region]) => {
    const vs = days.filter((v) => v.area === key && v.lat != null && v.lng != null);
    if (!vs.length) return null;
    const p = ISLAND.proj(vs.reduce((t, v) => t + v.lng, 0) / vs.length, vs.reduce((t, v) => t + v.lat, 0) / vs.length);
    const prices = vs.map((v) => fromPrice(v)).filter((f) => f && f.usd != null).map((f) => f.usd), ap = AREA_BY_REGION[region];
    return { key, region, n: vs.length, short: HUB_SHORT[key] || name, from: prices.length ? Math.min(...prices) : null, pct: [p[0] / ISLAND.W, p[1] / ISLAND.H], href: ap ? `${BASE}/area/${ap.slug}` : `${BASE}/` };
  }).filter((a) => a && a.from != null);
  const P = isleLayout(areas, ISLE_SPECS.p), D = isleLayout(areas, ISLE_SPECS.d), f = (n) => +n.toFixed(1);
  const xy = (a, b) => `--x1:${f(a[0])};--y1:${f(a[1])};--x2:${f(b[0])};--y2:${f(b[1])}`;
  const lines = (L) => L.map((t) => `<line data-ha="${t.key}" x1="${f(t.line[0])}" y1="${f(t.line[1])}" x2="${f(t.line[2])}" y2="${f(t.line[3])}"/>`).join("");
  const sp = ISLE_SPECS;
  return `<div class="rf-isle" id="rf-isle">
      <div class="rf-isle-in">
        <p class="rf-isle-cap" data-def="Or tap where you're staying. Numbers are days out.">Or tap where you're staying. Numbers are days out.</p>
        <svg class="rf-isle-land" viewBox="0 0 ${ISLAND.W} ${ISLAND.H}" preserveAspectRatio="none" aria-hidden="true" style="--x1:${sp.p.mapL};--y1:${sp.p.mapT};--w1:${sp.p.mapW};--x2:${sp.d.mapL};--y2:${sp.d.mapT};--w2:${sp.d.mapW};--k:${f((ISLAND.H / ISLAND.W) * 1000) / 1000}"><path d="${ISLAND.d}" vector-effect="non-scaling-stroke"/></svg>
        <svg class="rf-isle-ln rf-isle-p" viewBox="0 0 ${sp.p.W} ${sp.p.H}" aria-hidden="true">${lines(P)}</svg>
        <svg class="rf-isle-ln rf-isle-d" viewBox="0 0 ${sp.d.W} ${sp.d.H}" aria-hidden="true">${lines(D)}</svg>
        ${areas.map((a, i) => `<span class="rf-pin" data-ha="${a.key}" aria-hidden="true" style="${xy([P[i].px, P[i].py], [D[i].px, D[i].py])}">${a.n}</span>`).join("")}
        ${areas.map((a, i) => `<a class="rf-it" data-a="${a.key}" data-r="${a.region}" href="${a.href}" style="${xy([P[i].left, P[i].top], [D[i].left, D[i].top])}"><b>${esc(a.short)}</b><span class="rf-sr">, ${a.n} ${a.n === 1 ? "day out" : "days out"}, </span><span class="rf-it-p"><span class="usd-v">From ${usd(a.from)}</span><span class="jmd-v">${jmdOf(a.from)}</span></span><span class="rf-it-d"></span></a>`).join("")}
        ${areas.map((a, i) => `<span class="rf-here" data-ha="${a.key}" hidden style="${xy(P[i].here, D[i].here)}">You're here</span>`).join("")}
      </div>
    </div>`;
}

function hubPage() {
  const hb = X.hub;
  const heroImg = "jamwest-zipline-rider.jpg";
  const all = gridOrder().filter(isDayOut), lounges = X.venues.filter((v) => !isDayOut(v));
  const vb = (s) => venueBySlug[s];
  const zip = (vb("jamwest") && vb("jamwest").products.find((p) => p.id === "zipline")) || null;
  const days = all, FIRST = 8; /* eight cards first, "Show all" opens the rest */
  /* the small tour tickets under the headline on phones: the hero's own tour (JamWest) is left out, the rest of the tours follow */
  const TIX_FIRST = ["jamwest-catamaran", "poko-loko", "mystic-mountain"], TIX_NAME = { "jamwest-catamaran": "Sunset catamaran" };
  const tixVs = [...TIX_FIRST.map(vb).filter(Boolean), ...all.filter((v) => !isResortPass(v) && v.slug !== "jamwest" && !TIX_FIRST.includes(v.slug))];
  const tix = tixVs.map((v, i) => {
    const fp = fromPrice(v), ph = v.slug === "jamwest-catamaran" ? v.photos.find((p) => /sunset/i.test(p.alt)) || v.photos[0] : v.photos[0];
    const price = fp && fp.usd != null ? (fp.same ? `${dual(fp.usd)} per person` : `From ${dual(fp.usd)}`) : fp ? `From ${jmd(fp.jmd)}` : "";
    return `<a class="rf-tk${i % 2 ? " alt" : ""}" href="${BASE}/${v.slug}" data-slug="${v.slug}"><span class="rf-tk-ph">${pic(small(ph.file), ph.alt, i < 3 ? ' loading="eager"' : "")}<span class="rf-tk-d" hidden></span></span><b>${esc(TIX_NAME[v.slug] || v.short || v.name)}</b><span class="rf-tk-p">${price}</span></a>`;
  }).join("");
  const ticks = [["Prices, in US$ and J$"], ["Pickup shown for your hotel"], ["Booked by people in Jamaica"], [S.iata && /IATA/.test(S.iata) ? S.iata.replace(/\s*·\s*/, ", ").replace("IATA-accredited", "IATA accredited") : "IATA accredited, 85500310"]].map(([t]) => `<li>${icon("check", 16, 2.6)}<span>${esc(t)}</span></li>`).join("");
  const tabs = HUB_TABS.map(([k, l], n) => `<button type="button" data-cat="${k}" aria-pressed="${n === 0}">${esc(l)}</button>`).join("");
  const loungeCards = lounges.map((v) => { const fp = fromPrice(v); return `<a class="rf-lg" href="${BASE}/${v.slug}">${pic(small(v.photos[0].file), v.photos[0].alt)}<span><b>${esc(v.name)}</b><small>${v.area === "kingston" ? "Kingston airport" : "Montego Bay airport"}</small>${fp && fp.usd != null ? `<i>From ${dual(fp.usd)}</i>` : ""}</span></a>`; }).join("");
  const faqs = hb.questions.map(([q, a]) => `<div class="rf-qa"><h3>${esc(q)}</h3><p>${esc(a)}</p></div>`).join("");
  const lead = "Ziplines, ATV trails, resort day passes, Jamaica's floating bar and so much more";
  const jsonld = [
    { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "Golden Vacation & Travel", item: S.origin }, { "@type": "ListItem", position: 2, name: "Golden Experiences", item: `${S.origin}${BASE}/` }] },
    orgNode(S),
    { "@context": "https://schema.org", "@type": "ItemList", name: "Golden Experiences in Jamaica", itemListElement: gridOrder().map((v, i) => listItem(S, v, i, `${S.origin}${BASE}/${v.slug}`, `${S.origin}${img(v.photos[0].file)}`, fromPrice(v))) },
    { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: hb.questions.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
  ];
  return `${head({ title: "Golden Experiences | Jamaica tours, day passes and airport lounges", description: "Day passes at Ocean and the Rose Hall resorts, JamWest and Mystic Mountain tours, the Negril catamaran, Poko Loko and airport lounges. Prices in US$ and J$.", pathname: `${BASE}/`, image: heroImg, jsonld, bodyClass: "exp exp-hub", near: true, word: true })}
<div class="rf-page">
${nav()}
<main class="rf-hub">
<section class="rf-top rf-htop" aria-labelledby="eh-h1">
  <div class="rf-w rf-hin">
    <div class="rf-hw">
      <span class="rf-cable" aria-hidden="true"></span>
      <span class="rf-ring rf-hring" aria-hidden="true"></span>
      <h1 class="rf-word rf-hword" id="eh-h1">See <br class="rf-br1">the<br>island</h1>
      <div class="rf-zm">
        <img class="rf-rider" src="${IMG}/reef-rider.webp" alt="A guest laughing on the JamWest zipline" width="407" height="646" loading="eager" decoding="async">
        <a class="rf-ztag" href="${BASE}/jamwest${zip ? `?option=${zip.id}` : ""}"><span class="rf-zline" aria-hidden="true"></span><span class="rf-zbox"><b>JamWest zipline</b><span class="rf-zp">From ${zip ? dual(zip.visitor.usd) : dual(fromPrice(vb("jamwest")).usd)}</span></span></a>
      </div>
    </div>
    <div class="rf-tix" id="rf-tix">${tix}</div>
    <div class="rf-h2c">
      <div class="rf-hl">
        <p class="rf-hlead" id="rf-hlead" data-def="${esc(lead)}">${esc(lead)}</p>
        <div class="eh-q rf-box">
          <label class="rf-box-f" for="hotel-in">${icon("pin", 20, 2)}<span class="rf-box-t"><span class="rf-box-l">Where are you staying?</span><input type="search" id="hotel-in" placeholder="Type your hotel, area or cruise port" autocomplete="off" aria-autocomplete="list" aria-controls="hotel-list"></span></label>
          <button type="button" id="hotel-clear" class="rf-box-x" aria-label="Clear hotel" hidden>${icon("x", 16, 2.6)}</button>
          <button type="button" class="rf-box-go" data-go>Show me where to go</button>
          <button type="button" class="rf-box-ch" id="hotel-change">Change hotel</button>
          <ul class="hotel-list" id="hotel-list" role="listbox" hidden></ul>
        </div>
        <div class="rf-chips" role="group" aria-label="Or start with"><a class="rf-chip" href="${BASE}/shore-excursions" data-where="hub-ship">${icon("ship", 16, 2)}Off a cruise ship</a><button type="button" class="rf-chip" data-local aria-pressed="false">${icon("home", 16, 2)}I live in Jamaica</button></div>
      </div>
      ${hubIsland(all)}
    </div>
  </div>
  <div class="rf-w rf-ticks-w"><ul class="rf-ticks">${ticks}</ul></div>
</section>

<section class="rf-w rf-cat" id="all" aria-labelledby="eh-cat-h">
  <div class="rf-cat-head">
    <div class="rf-cat-t">
      <p class="rf-kick"><span class="rf-kick-def">${all.length} days out across Jamaica</span><span class="rf-kick-near" id="hotel-note" hidden><span class="eh-mode-t"></span></span></p>
      <h2 class="rf-h2 rf-cat-h" id="eh-cat-h" data-def="Choose your style." data-near="Nearest first.">Choose your style.</h2>
    </div>
    <div class="eh-tabs rf-tabs" role="group" aria-label="What kind of day">${tabs}</div>
  </div>
  <div id="eh-groups">
    <section class="eh-group" data-group="all" aria-label="Every day out">
      <div class="eh-grid rf-grid">${days.map((v, i) => hubCard(v, i >= FIRST)).join("\n")}</div>
      ${days.length > FIRST ? `<div class="rf-all"><button type="button" class="eh-all rf-all-b" aria-expanded="false" data-n="${days.length}" data-label="Show all ${days.length} days out">Show all ${days.length} days out</button></div>` : ""}
    </section>
  </div>
  <div id="eh-near" hidden>
    <section class="eh-band" data-band="30"><div class="rf-band-h"><h3 class="rf-h3">30 min or less</h3><span>Easy for a morning or an afternoon.</span></div><div class="eh-grid rf-grid"></div></section>
    <section class="eh-band" data-band="60"><div class="rf-band-h"><h3 class="rf-h3">Within the hour</h3><span>A short drive, then the whole day or evening there.</span></div><div class="eh-grid rf-grid"></div></section>
    <section class="eh-band" data-band="far"><details class="eh-far rf-far"><summary><span class="rf-far-t"><b class="eh-far-t"></b><small class="eh-far-x"></small></span><span class="eh-far-s rf-far-b"><span class="eh-far-st rf-far-show">Show them</span><span class="rf-far-hide">Show fewer</span></span></summary><div class="eh-grid rf-grid"></div></details></section>
    <section class="eh-band" data-band="pass"><details class="eh-far rf-far"><summary><span class="rf-far-t"><b class="eh-far-t"></b><small>You're staying all-inclusive, so these come last.</small></span><span class="eh-far-s rf-far-b"><span class="rf-far-show">Show them</span><span class="rf-far-hide">Show fewer</span></span></summary><div class="eh-grid rf-grid"></div></details></section>
    <div class="rf-near-foot"><a class="rf-near-link" id="eh-near-link" href="${BASE}/"><b></b></a><p>Drive times are rounded and say about. Traffic and the road decide the rest.</p></div>
  </div>
  <div class="rf-empty" id="vempty" hidden>
    <b>Nothing here fits that yet.</b>
    <p>We book more of this island than what's listed. Clear the filters, or tell us what you're after and we'll price it.</p>
    <div class="rf-empty-b"><button class="rf-btn-line" type="button" id="clear-filters">Clear filters</button><a class="rf-btn-lime" href="${waHome}">${icon("wa", 18, 2)}Ask on WhatsApp</a></div>
  </div>
  <ul class="rf-ticks rf-ticks-2">${ticks}</ul>
</section>

${loungeCards ? `<section class="rf-w rf-fly" aria-labelledby="eh-lounge-h"><div class="rf-fly-in"><div class="rf-fly-t"><h2 id="eh-lounge-h">Flying home?</h2><p>Fast track through the airport and a lounge before your flight.</p></div><div class="rf-fly-c">${loungeCards}</div></div></section>` : ""}

${hubDirectory()}

<section class="rf-w rf-qs" id="questions" aria-labelledby="rf-qs-h">
  <div class="rf-qs-side"><h2 class="rf-h2" id="rf-qs-h">Before you book</h2><p class="rf-sub">Straight answers. If yours isn't here, ask on WhatsApp.</p></div>
  <div class="rf-qs-list">${faqs}</div>
</section>

<section class="rf-w rf-ops"><p><b>Run tours or excursions in Jamaica?</b> Get them in front of visitors, cruise passengers and locals, sold at your published prices.</p><a href="${BASE}/partners">List your tours${icon("arrow", 16, 2.4)}</a></section>

<section class="rf-w rf-ask"><div><b>Not sure which day out fits?</b><p>One of our travel professionals replies on WhatsApp within working hours.</p></div><a class="rf-btn-lime" href="${waHome}" data-where="hub-ask">${icon("wa", 18, 2)}Ask on WhatsApp</a></section>
</main>
${footer()}
</div>
${scripts({ page: "hub", whatsapp: S.whatsapp, hotels: HOTELS.map((h) => [h.name, h.slug, h.region, h.lat, h.lng, h.port ? 1 : 0, h.small ? 0 : 1]), venues: venueDriveData, regions: X.regions, base: BASE, shipDay: SHIP_CFG, areaPages: Object.fromEntries(AREA_PAGES.map((a) => [a.region, a.slug])) })}
</body></html>`;
}

/* ---------- the new look ("Reef", Dec 2026): pieces every page shares ----------
   One big word opens each tour and day pass page, in water letters, the same size on every page. So a word is five letters or
   fewer, and its width (in em, Unbounded 900 at -0.03em, measured in a browser) is listed here: the page sizes the word from it.
   Every resort day pass says "Chill". */
const WORD_EM = { Ride: 2.696, Chill: 2.651, Roar: 2.974, Play: 2.737, Sail: 2.297, Slide: 3.012, Float: 3.288, Glide: 3.124, Fly: 1.869, Rush: 3.144, Bask: 3.199, Relax: 3.416,
  Raft: 2.837, Drift: 2.98, Tube: 3.1, Dive: 2.688, Rev: 2.271, Trek: 2.827, Zip: 1.924, Sube: 3.136, Ruge: 3.131, Zarpa: 3.782, Flota: 3.265, Baja: 2.836 };
function wordOf(v) {
  const w = v.word || (isResortPass(v) ? "Chill" : "");
  if (!w) throw new Error(`${v.slug}: give it a "word" (five letters or fewer) in data/experiences.json`);
  if (w.length > 5) throw new Error(`${v.slug}: the word "${w}" is longer than five letters`);
  if (!WORD_EM[w]) throw new Error(`${v.slug}: measure the word "${w}" and add it to WORD_EM (site-test/reef/measure_words.py)`);
  /* A word fills the line, so a short one comes out taller than the rest. "wordSize" (0.5 to 1) sets it that much smaller:
     the page is told the word is wider than it is, and sizes it down to fit. Rev at 0.855 stands as tall as Chill. */
  const size = v.wordSize == null ? 1 : Number(v.wordSize);
  if (!(size >= 0.5 && size <= 1)) throw new Error(`${v.slug}: wordSize must be between 0.5 and 1`);
  return [w, +(WORD_EM[w] / size).toFixed(3)];
}
/* which small icon goes with a quick fact, read from its words */
const factIcon = (t) => /pickup|\bride\b/i.test(t) ? "car" : /refund/i.test(t) ? "shield" : /child|kid|famil|adults only|18 years/i.test(t) ? "kids" : /closed|open daily|every day|fridays|mondays|sundays/i.test(t) ? "calendar"
  : /flight|gate|fast track/i.test(t) ? "plane" : /night|until 2am/i.test(t) ? "moon" : /hour|session|\d(am|pm)|\bmin\b/i.test(t) ? "clock" : /day|evening/i.test(t) ? "sun" : "check";

/* ---------- venue page ---------- */
function optionRow(v, p, i, only = false) {
  const attrs = [`data-id="${p.id}"`, p.until ? ` data-until="${p.until}"` : "", p.group ? ` data-group="${p.group}"` : ""].join("");
  /* a badge like "best value" only means something next to another option */
  const badge = p.badge && !only ? `<span class="op-badge">${esc(p.badge)}</span>` : "";
  const notes = (p.notes || []).map((n) => `<li>${esc(noDash(n))}</li>`).join("");
  const choose = p.choose ? `<div class="op-choose" data-pick="${p.choose.pick}">${p.choose.fixed ? `<span class="fixed">${esc(p.choose.fixed)}<small>${L("always in")}</small></span>` : ""}<span class="op-choose-l">${esc(p.choose.label)}${p.choose.pick > 1 ? ` (${p.choose.pick})` : ""}</span><span class="op-choose-c">${p.choose.from.map((c) => `<button type="button" class="chip" data-choice="${esc(c)}">${esc((p.choose.labels && p.choose.labels[c]) || c)}</button>`).join("")}</span></div>` : "";
  const times = p.times && p.times.length ? `<span class="op-times">${icon("clock", 14)}${esc(p.times.map(showTime).join(" · "))}</span>` : "";
  /* the price on the card's right, who it is for under it, and the other rate (a child, a resident) beside the hours */
  const child = p.visitor && (p.usdChild || p.visitor.usdChild), pp = p.perParty ? L(" for two") : "";
  let main = L("Price on request"), per = "", alt = "";
  if (p.visitor && p.resident) { main = dual(p.visitor.usd); per = L("visitor"); alt = `${jmd(p.resident.jmd)} ${L("resident")}`; }
  else if (p.visitor) { main = dual(p.visitor.usd); per = `${child ? L("per adult") : L("per person")}${pp}`; alt = child ? `${usd(p.visitor.usdChild)} ${L("per child")}` : ""; }
  else if (p.resident) { main = jmd(p.resident.jmd); per = p.resident.jmdChild ? L("per adult") : L("per person"); alt = p.resident.jmdChild ? `${jmd(p.resident.jmdChild)} ${L("per child")}` : ""; }
  const hoursIcon = /evening|night|pm to \d+(:\d+)?\s?am/i.test(`${p.name} ${p.hours}`) ? "moon" : v.panel === "pass" ? "sun" : "clock";
  return `<label class="op${only ? " op-only" : ""}"${attrs}>
    <input type="radio" name="product" value="${p.id}"${i === 0 ? " checked" : ""}${only ? ' tabindex="-1"' : ""}>
    <span class="op-body">
      <span class="op-head"><span class="op-name">${esc(p.name)}</span>${badge}</span>
      <span class="op-prices"><b>${main}</b>${per ? `<small>${per}</small>` : ""}</span>
      <span class="op-desc">${esc(noDash(p.desc))}</span>
      <span class="op-meta"><span class="op-hours">${p.hours ? `${icon(hoursIcon, 16, 2)}${esc(noDash(p.hours))}` : ""}</span>${alt ? `<span class="op-alt">${alt}</span>` : ""}</span>
      ${times}
      <span class="op-more">${choose}${notes ? `<ul class="op-notes">${notes}</ul>` : ""}</span>
    </span>
  </label>`;
}

/* an add-on (v.addOn: { product, label, time, with: [option ids] }): one more activity on the same booking and the same payment,
   priced per person on top of whichever option it goes with. Its price is the named option's own price (visitor, child, resident),
   so there is one place to change it. The booking box (experiences.js) and the card checkout (_exp-shared.mjs) both add it up
   themselves: keep the two in step. It never takes an early booking saving, the same as a pickup charge. */
const addOnOf = (v) => {
  const a = v.addOn; if (!a) return null;
  const find = (id) => v.products.find((x) => x.id === id);
  const p = find(a.product);
  if (!p) throw new Error(`${v.slug}: the add-on names "${a.product}", which is not one of its options`);
  if (!live(p)) return null; // an add-on whose own option has ended goes with it
  if (!p.visitor || p.perParty || p.request || p.choose) throw new Error(`${v.slug}: the add-on "${a.product}" must be a plain option with a visitor price`);
  if (v.rates && !p.resident) throw new Error(`${v.slug}: the add-on "${a.product}" needs a resident price too`);
  const fits = (a.with || []).filter((id) => { const q = find(id); if (!q || id === a.product || q.perParty) throw new Error(`${v.slug}: the add-on can't go with "${id}"`); return live(q); });
  if (p.visitor.usdChild == null && fits.some((id) => find(id).visitor && find(id).visitor.usdChild != null)) throw new Error(`${v.slug}: the add-on "${a.product}" needs a child price, because options it goes with have one`);
  return fits.length ? { product: a.product, label: a.label || p.name, time: a.time || "", with: fits } : null;
};

/* early booking: a tour whose price drops the further ahead it is booked (v.early.tiers, each { days, off }, nearest step first).
   The booking box (experiences.js) and the card checkout (_exp-shared.mjs) both count the days themselves, so the page only explains it. */
const earlyTiers = (v) => {
  const t = v.early && v.early.tiers;
  if (!t || !t.length) return null;
  t.forEach((x, i) => { if (!(Number.isInteger(x.days) && x.days > 0 && Number.isInteger(x.off) && x.off > 0 && x.off < 100) || (i && (x.days <= t[i - 1].days || x.off <= t[i - 1].off))) throw new Error(`${v.slug}: early booking steps must rise, in days and in the saving`); });
  return t;
};
function earlyBlock(v) {
  const t = earlyTiers(v);
  if (!t) return "";
  return `
      <div class="early" id="early">
        <b class="early-h">${icon("clock", 16, 2.4)}Book ahead and save</b>
        <ul class="early-g">${t.map((x, i) => `<li><b>${x.off}% off</b><small>${x.days} days ${i ? "or more" : "or more ahead"}</small></li>`).join("")}</ul>
        <p class="early-n">Counted from the day you book to the day of your tour. The saving comes off as soon as you pick a date.</p>
      </div>`;
}

function listBlock(title, items, iconName, cls) {
  if (!items || !items.length) return "";
  return `<div class="ib ${cls}"><b>${esc(title)}</b><ul>${items.map((t) => `<li>${icon(iconName, 16, 2.6)}<span>${esc(noDash(t))}</span></li>`).join("")}</ul></div>`;
}

function panel(v) {
  const isFlight = v.panel === "flight";
  const isTour = v.panel === "tour";
  const instant = v.booking === "instant", live = v.calendar === "rezdy";
  const cta = L(instant ? "Book and pay" : v.booking === "request" ? "Request this date" : "Send enquiry");
  const ctaSub = L(instant ? (live ? "Confirmed straight away, paid by card on a secure page. You'll get the confirmation by email." : "Paid by card on a secure page and confirmed straight away. We send your booking details shortly.") : v.booking === "request" ? "We confirm availability first. Nothing is charged now." : "We reply within working hours. Nothing is charged now.");
  const rate = v.rates ? `<div class="pf pf-rate" id="pf-rate"><span class="pf-l">Your rate</span><div class="rate-opts">
      <label class="rate-opt"><input type="radio" name="rate" value="visitor" checked><span><b>${esc(v.rates.visitor.label)}</b><small>${esc(v.rates.visitor.who)}</small></span></label>
      <label class="rate-opt"><input type="radio" name="rate" value="resident"><span><b>${esc(v.rates.resident.label)}</b><small>${esc(v.rates.resident.who)}</small></span></label>
    </div><p class="rate-note" id="rate-note">${esc(noDash(v.rates.visitor.note))}</p></div>` : "";
  /* cruise guests: the question only opens when the guest asks for it (or the site already knows their port); residents never see it */
  /* a tour that picks up from the cruise ports takes the port in its pickup box; any other tour keeps the cruise question */
  const portPickups = (v.pickups || []).some((p) => (X.ports || []).some((pt) => pt.slug === p.key));
  const cruiseLink = isFlight || portPickups || v.shipDay === false ? "" : `<button type="button" class="link-btn" id="cruise-link" hidden>${L("Off a cruise ship?")}</button>`;
  const date = isFlight
    ? `<div class="pf two"><label class="pf-f"><span class="pf-l" id="pf-date-l">Arrival date</span><span class="pf-in">${icon("calendar", 18)}<input type="date" id="pf-date" required></span></label><label class="pf-f" id="pf-date2-wrap"><span class="pf-l" id="pf-date2-l">Departure date</span><span class="pf-in">${icon("calendar", 18)}<input type="date" id="pf-date2"></span></label></div>
       <div class="pf two"><label class="pf-f" id="pf-flight-in-wrap"><span class="pf-l">Flight in</span><span class="pf-in">${icon("plane", 18)}<input type="text" id="pf-flight-in" placeholder="e.g. BA2263" autocapitalize="characters"></span></label><label class="pf-f" id="pf-flight-out-wrap"><span class="pf-l">Flight out</span><span class="pf-in">${icon("plane", 18)}<input type="text" id="pf-flight-out" placeholder="e.g. BA2262" autocapitalize="characters"></span></label></div>
       <p class="pf-hint" id="date-note" hidden></p>
       <p class="pf-hint">We check your flight and send the lounge details to your email and WhatsApp.</p>`
    : `<div class="pf"><label class="pf-f"><span class="pf-l">${L("Date")}</span><span class="pf-in">${icon("calendar", 18)}<input type="date" id="pf-date" required></span></label><p class="pf-hint" id="date-note" hidden></p>${cruiseLink}</div>`;
  const anyTimes = v.products.some((p) => p.times && p.times.length);
  const times = isTour || anyTimes ? `<div class="pf" id="pf-times-wrap"><span class="pf-l">${L(v.panel === "pass" ? "Entry time" : "Start time")}</span><div class="chip-row" id="pf-times"></div><p class="pf-hint" id="times-note" hidden></p></div>` : "";
  const guests = `<div class="pf pf-guests"><span class="pf-l">${L("Guests")}</span>
      <div class="stepper"><span><b>${L("Adults")}</b><small id="adult-unit"></small></span><span class="step-c"><button type="button" data-step="adults" data-d="-1" aria-label="${L("Fewer adults")}">−</button><output id="adults">2</output><button type="button" data-step="adults" data-d="1" aria-label="${L("More adults")}">+</button></span></div>
      <div class="stepper" id="child-step"><span><b>${L("Children")}</b><small id="child-unit"></small></span><span class="step-c"><button type="button" data-step="children" data-d="-1" aria-label="${L("Fewer children")}">−</button><output id="children">0</output><button type="button" data-step="children" data-d="1" aria-label="${L("More children")}">+</button></span></div>
      <p class="pf-hint" id="child-note" hidden></p>
      <p class="pf-hint" id="guests-note" hidden>${L("Up to 16 guests here. More than 16?")} <a href="mailto:${esc(S.email)}?subject=${encodeURIComponent(`${L("Group booking:")} ${v.name}`)}">${L("Email us")}</a> ${L("and we'll price it.")}</p>
    </div>`;
  /* an add-on: one white row under the guest counters with an Add button. The script shows it only on the options it goes with,
     fills in the price for the rate and the party, and flips the button to Added. The button's name for a screen reader is its own
     word plus the add-on's name ("Add Push kart"). */
  const AO = addOnOf(v);
  const addOnRow = AO ? `<div class="pf rf-addon" id="pf-addon" hidden><div class="rf-add"><span class="rf-add-t"><b id="addon-name">${esc(AO.label)}</b><small id="addon-unit"></small></span><button type="button" class="chip rf-add-b" id="addon-btn" aria-pressed="false" aria-labelledby="addon-btn-t addon-name">${icon("check", 14, 3)}<span id="addon-btn-t">${L("Add")}</span></button></div></div>` : "";
  /* tours without a bookable pickup say so where the pickup picker would sit, so nobody goes looking for it */
  const noPickup = isTour && !v.pickups ? `<p class="pf-hint" id="no-pickup-note">${v.pickupPriced ? Lf("Hotel pickup from {where} is priced by hotel. Ask us on WhatsApp and we add it to your booking.", { where: esc(v.pickupPriced.where) }) : L("No hotel pickup on this one. Ask us on WhatsApp if you need a ride.")}</p>` : "";
  /* a resort day pass has no pickup of its own, but we send a car at a price: the guest types where from and the price comes with
     our reply. It rides on the request as its pickup line. */
  const ride = rideOnAsk(v) ? `<div class="pf" id="pf-ride-wrap"><label class="pf-f"><span class="pf-l">${L("Need a ride?")}</span><span class="pf-in">${icon("car", 18)}<input type="text" id="pf-ride" maxlength="120" placeholder="${L("Hotel or address to pick you up from")}" autocomplete="off"></span></label><p class="pf-hint">${L("Optional. Pickup is priced by where you are staying, and the price comes with our reply.")}</p></div>` : "";
  /* pickup: the guest picks their hotel from the resort list (the area, and any transfer charge, follow from it);
     "somewhere else" opens a free-text line plus the area list; "my own way" skips pickup */
  const pickup = v.pickups ? `<div class="pf" id="pf-pickup-wrap">
      <div class="hotel-q pf-f"><span class="pf-l">${L("Pickup from")}</span>
        <label class="pf-f hotel-f"><span class="pf-in">${icon("pin", 18)}<input type="search" id="pf-hotel-in" placeholder="${L("Type your hotel, area or cruise port")}" autocomplete="off" autocapitalize="words" aria-label="${L("Pickup hotel, area or cruise port")}"></span></label><ul class="hotel-list" id="pf-hotel-list" role="listbox" hidden></ul></div>
      <label class="pf-f" id="pf-pickup-other-wrap" hidden><span class="pf-in">${icon("pin", 18)}<input type="text" id="pf-pickup-hotel" placeholder="${L("Villa or hotel name, for the driver")}" autocomplete="off"></span></label>
      <div class="chip-row pickup-alts"><button type="button" class="chip chip-sm" data-pick="own" aria-pressed="false">${L("I'll make my own way")}</button></div>
      <p class="pf-hint" id="pickup-note">${v.pickupNote ? esc(v.pickupNote) : L(v.pickups.some((p) => p.add) ? "Pickup from Negril hotels is included. Lucea and Montego Bay pickups are priced per person." : "Hotel pickup from Negril and Montego Bay is included.")}</p>
    </div>` : "";
  /* ship day: the port chips open from the "Off a cruise ship?" link under the date, or on their own when the site already knows the port
     (picked on the hub, or arrived from a port page). Tours with a pickup picker take the port through that picker instead. */
  const cruisePick = isFlight || portPickups ? "" : `<div class="pf" id="pf-cruise-wrap" hidden><span class="pf-l">${L("Off a cruise ship?")}</span><div class="chip-row port-chips" id="pf-ports">${(X.ports || []).map((pt) => `<button type="button" class="chip chip-sm" data-port="${pt.slug}" aria-pressed="false">${esc(L(pt.name.replace(" cruise port", " port")))}</button>`).join("")}</div><p class="pf-hint">${L("Tell us your port and we only show what gets you back to the pier in time.")}</p></div>`;
  const aboard = v.panel === "flight" ? "" : `${cruisePick}<div class="pf" id="pf-aboard-wrap" hidden><span class="pf-l">${L("All-aboard time")}</span><div class="chip-row aboard-chips" id="pf-aboard">${[["", "Not sure"], ["960", "4:00pm"], ["1020", "5:00pm"], ["1080", "6:00pm"], ["1140", "7:00pm or later"]].map(([m, l]) => `<button type="button" class="chip chip-sm" data-aboard="${m}" aria-pressed="${m === "" ? "true" : "false"}">${L(l)}</button>`).join("")}</div><p class="pf-hint" id="ship-note"></p><button type="button" class="link-btn" id="ship-clear">${L("Not off a ship today? Clear this")}</button></div>`;
  /* who's booking: asked on every path. A paid booking needs it for the confirmation, and a request goes to the team by email
     with the guest's own copy, so it needs it too. The note box only shows on a request (the client decides). */
  const contact = `<div class="pf pf-contact" id="pf-contact"><span class="pf-l">${L("Who's booking")}</span>
      <div class="pf two"><label class="pf-f"><span class="pf-in"><input type="text" id="pf-first" placeholder="${L("First name")}" autocomplete="given-name"></span></label><label class="pf-f"><span class="pf-in"><input type="text" id="pf-last" placeholder="${L("Last name")}" autocomplete="family-name"></span></label></div>
      <label class="pf-f"><span class="pf-in"><input type="email" id="pf-email" placeholder="${L("Email for the confirmation")}" autocomplete="email"></span></label>
      <label class="pf-f"><span class="pf-in"><input type="tel" id="pf-phone" placeholder="${L("WhatsApp or phone")}" autocomplete="tel"></span></label>
      <label class="pf-f" id="pf-ship-wrap"><span class="pf-in">${icon("ship", 18)}<input type="text" id="pf-ship" placeholder="${L("On a cruise? Ship name")}"></span></label>
    </div>
    <div class="pf pf-note" id="pf-note-wrap"${instant ? " hidden" : ""}><label class="pf-f"><span class="pf-l">${L("Anything we should know?")}</span><span class="pf-in pf-area"><textarea id="pf-note" rows="2" maxlength="600" placeholder="${L("A ride, a birthday, a question. Optional.")}"></textarea></span></label></div>`;
  /* the box opens with what is being booked (one tap back to the options) and closes its first step with the receipt */
  const many = v.products.filter((p) => !p.until || p.until >= TODAY).length > 1;
  const pkg = `<div class="pf rf-pkg"><span class="rf-pkg-t"><span class="pf-l">${Lf("Your {noun}", { noun: esc(v.optionNoun) })}</span><b id="rf-pkg-name"></b><small id="rf-pkg-sub"></small></span>${many ? `<a class="rf-pkg-a" href="#options">${L("Change")}</a>` : ""}</div>`;
  const receipt = `<div class="rf-receipt"><div class="rf-rows" id="rf-rows"></div><div class="rf-total"><span>${L("Total")}</span><b id="total-lead">${usd(0)}</b></div><p class="rf-total-n">${L("Tax and service included.")} <span id="total-caption"></span><small id="total-sub" hidden></small></p></div>`;
  /* two steps: first the booking itself with its total (the guest settles on that), then their details and the payment */
  return `<aside class="panel" id="panel" data-panel="${v.panel}" data-booking="${v.booking}">
    <div class="panel-head"><h2 class="rf-box-h">${L(instant ? "Book on the spot" : v.booking === "request" ? "Request a date" : "Send an enquiry")}</h2><p class="rf-box-sub">${L(instant ? "Paid by card on a secure page and confirmed straight away." : v.booking === "request" ? "We confirm availability, then you pay." : "We reply within working hours. Nothing is charged now.")}</p></div>
    <form id="book" novalidate>
      <div class="bstep" id="step-1">
      ${pkg}
      ${rate}
      ${date}
      ${times}
      ${guests}
      ${addOnRow}
      ${noPickup}
      ${ride}
      ${pickup}
      ${aboard}
      ${receipt}
      <button class="btn btn-black btn-lg btn-full" type="button" id="next"><span id="next-label">${L("Continue")}</span></button>
      <p class="pf-sub" id="next-sub"></p>
      </div>
      <div class="bstep" id="step-2" hidden>
      <button type="button" class="link-btn step-back" id="step-back">${icon("arrow", 14, 2.6)}${L("Change the booking")}</button>
      <div class="sum" id="sum"></div>
      ${contact}
      ${/^jamwest/.test(v.slug) ? `<div class="pf pay-when" id="pay-when" hidden><span class="pf-l">${L("How you'd like to pay")}</span><div class="pw-opts" role="radiogroup" aria-label="${L("How you'd like to pay")}"><label class="pw"><input type="radio" name="paywhen" value="card" checked><span><b>${L("Card now")}</b><small>${L("On the secure card page")}</small></span></label><label class="pw"><input type="radio" name="paywhen" value="arrival"><span><b>${L("Pay on arrival")}</b><small>${L("Nothing charged now")}</small></span></label></div></div>` : ""}
      <button class="btn btn-black btn-lg btn-full" type="submit" id="cta">${instant ? icon("card", 18) : icon("mail", 18)}<span id="cta-label">${cta}</span></button>
      <p class="pf-sub" id="cta-sub">${ctaSub}</p>
      <p class="pf-alt" id="cta-alt"><span id="cta-alt-q">${L(instant ? "Rather talk to a person first?" : "Prefer WhatsApp?")}</span> <a href="#" id="cta-wa">${L("Send this as a WhatsApp request instead")}</a>.</p>
      <p class="pf-fine">${L("Nothing is charged until you see the total. Tax and service included. A person reads every request.")}</p>
      </div>
    </form>
  </aside>`;
}

/* JamWest-style pages (venue.buildDay, English only): a row of four facts under the title, a "build your day" picker
   that puts the guest on the right package in the booking panel, and the day in five steps. The picker only selects;
   the panel, the live calendar and the checkout stay exactly as they are. */
function buildDayParts(v) {
  if (LANG !== "en" || (!v.stats && !v.buildDay && !v.day)) return null;
  const B = v.buildDay, fp = fromPrice(v);
  const fromTxt = fp && fp.usd != null ? usd(fp.usd) : fp && fp.jmd ? jmd(fp.jmd) : "";
  const stats = v.stats ? `<div class="vstats">${v.stats.map(([a, b]) => `<div><b>${esc(a.replace("{from}", fromTxt))}</b><small>${esc(b)}</small></div>`).join("")}</div>` : "";
  const tile = (t) => `<button type="button" class="bd-tile${t.addon ? " bd-addon" : ""}" data-bd="${esc(t.key)}" data-product="${esc(t.product)}" aria-pressed="false" style="--c:${t.color};--t:${t.tint}">
      <span class="bd-ph${t.photo ? "" : " bd-nop"}">${t.photo ? pic(small(t.photo), t.label) : ""}<span class="bd-tick">${icon("check", 14, 3)}</span></span>
      <span class="bd-t"><b>${esc(t.label)}</b><small>${esc(t.addon ? `Add-on · ${t.time}` : t.time)}</small></span>
    </button>`;
  /* the other combos (packages that join tours together), listed under the one the tiles add up to. The script hides whichever is
     showing in the card above, and "Choose this" lights the tiles for that combo. The page opens on the Super Deal, so that one starts hidden. */
  const combos = B ? v.products.filter(live).filter((p) => p.choose) : [];
  const firstLine = (t) => { const m = String(t || "").match(/^.*?[.!?](?=\s|$)/); return m ? m[0] : String(t || ""); };
  const more = combos.length > 1 ? `<div class="bd-more" id="bd-more">
        <p class="bd-more-h">Other combos</p>
        ${combos.map((p) => `<div class="bd-res bd-opt" data-combo="${p.id}"${p.id === "super-deal" ? " hidden" : ""}>
          <div class="bd-res-t"><span class="bd-res-h"><b>${esc(p.name)}</b></span><small>${esc(noDash(firstLine(p.desc)))}</small>${p.hours ? `<small class="bd-times">${icon("clock", 14, 2)}<span>${esc(noDash(p.hours))}</span></small>` : ""}</div>
          <div class="bd-res-p">${p.visitor ? `<span class="bd-pv"><b>${usd(p.visitor.usd)}</b><small>visitor</small></span>` : ""}${p.resident ? `<span class="bd-pr"><b>${jmd(p.resident.jmd)}</b><small>resident</small></span>` : ""}</div>
          <button type="button" class="btn btn-outline btn-sm bd-pick" data-combo-go="${p.id}">Choose this${icon("arrow", 16)}</button>
        </div>`).join("\n        ")}
      </div>` : "";
  const picker = B ? `<div class="bd" id="bd">
      <div class="sec-head"><div><h2 class="hh">${esc(B.title)}</h2><p class="sec-sub">${esc(B.sub)}</p></div></div>
      <div class="bd-grid">${[...B.tiles.filter((t) => t.photo), ...B.tiles.filter((t) => !t.photo)].map(tile).join("")}</div>
      <div class="bd-res" id="bd-res" aria-live="polite">
        <div class="bd-res-t"><span class="bd-res-h"><b id="bd-name">Tap what you want to do</b><span class="bd-save" id="bd-save" hidden></span></span><small id="bd-note"></small><small class="bd-times" id="bd-times" hidden>${icon("clock", 14, 2)}<span id="bd-times-t"></span></small></div>
        <div class="bd-res-p" id="bd-prices" hidden><span class="bd-pv"><b id="bd-pv"></b><small>visitor</small></span><span class="bd-pr" id="bd-pr-w"><b id="bd-pr"></b><small>resident</small></span></div>
        <button type="button" class="btn btn-gold btn-sm" id="bd-go" hidden>Pick a date${icon("arrow", 16)}</button>
      </div>
      ${more}
    </div>` : "";
  const day = v.day ? `<div class="vday"><div class="sec-head"><div><h2 class="hh">How the day works</h2></div></div><ol class="vday-l${v.day.length === 4 ? " four" : ""}">${v.day.map(([ic, t, d], i) => `<li><span class="vday-i">${icon(ic, 22, 2)}</span><span class="vday-t"><small>Step ${i + 1}</small><b>${esc(t)}</b><span>${esc(d)}</span></span></li>`).join("")}</ol></div>` : "";
  return { stats, picker, day, tiles: B ? B.tiles.map((t) => ({ key: t.key, product: t.product, alone: !!t.alone, addon: !!t.addon, label: t.label })) : null };
}

function venuePage(v) {
  const hero = v.photos[0];
  const BD = buildDayParts(v);
  const gallery = v.photos.slice(1, 5).map((p, i) => `<button type="button" class="gph lb-open" data-i="${i + 1}" aria-label="${Lf("Open photo {n} of {total}", { n: i + 2, total: v.photos.length })}">${pic(small(p.file), p.alt)}</button>`).join(""); // every photo opens the viewer at its own place; the hero is photo 1
  /* no count: "2 photos" tells a guest how few there are, which is worse than saying nothing */
  const photosBtn = v.photos.length > 1 ? `<button type="button" class="tag tag-white photos-btn lb-open" data-i="0">${icon("photo", 14, 2.2)}${L("See photos")}</button>` : "";
  // the hero is a strip of every photo: a swipe on a phone, arrows on a laptop, dots for where you are; the first one loads first, the rest lazily
  const slides = v.photos.map((p, i) => `<div class="hero-slide">${pic(p.file, p.alt, i === 0 ? ' loading="eager" fetchpriority="high" class="lb-open" data-i="0"' : ` class="lb-open" data-i="${i}"`)}</div>`).join("");
  const dots = v.photos.length > 1 ? `<div class="hero-dots" role="tablist" aria-label="${L("Which photo")}">${v.photos.map((p, i) => `<button type="button" role="tab" aria-selected="${i === 0 ? "true" : "false"}" aria-label="${Lf("Photo {n} of {total}", { n: i + 1, total: v.photos.length })}" data-i="${i}"></button>`).join("")}</div>` : "";
  const arrows = v.photos.length > 1 ? `<button type="button" class="hero-arrow hero-prev" aria-label="${L("Previous photo")}">${icon("arrow", 18, 2.4)}</button><button type="button" class="hero-arrow hero-next" aria-label="${L("Next photo")}">${icon("arrow", 18, 2.4)}</button>` : "";
  const groups = v.groups ? v.groups : [{ key: "all", label: "", sub: "" }];
  const onlyOne = v.products.filter(live).length === 1;
  const options = groups.map((g) => {
    const ps = v.products.filter((p) => (g.key === "all" || p.group === g.key));
    const rows = ps.map((p, i) => optionRow(v, p, i === 0 && g === groups[0], onlyOne)).join("\n");
    return `${g.label ? `<div class="op-group"><b>${esc(g.label)}</b><small>${esc(noDash(g.sub))}</small></div>` : ""}${rows}`;
  }).join("\n");
  const enquiries = v.enquiries ? `<div class="enq"><div class="enq-t">${kicker(L("Price on request"))}<b class="hh">${esc(v.enquiries.title)}</b><p>${esc(v.enquiries.sub)}</p></div><ul class="enq-list">${v.enquiries.items.map(([t, d]) => `<li><b>${esc(t)}</b><span>${esc(noDash(d))}</span></li>`).join("")}</ul>${btn(v.enquiries.cta, wa(LANG === "es" && v.enquiries.wa ? v.enquiries.wa : `Hi Golden Vacation! I'm interested in ${v.enquiries.title.toLowerCase()} at ${v.name}. Ref GV-EXP-ENQ`), "outline", "", "chat")}</div>` : "";
  const often = (v.often || []).filter((o) => !(isResortPass(v) && isResortPass(venueBySlug[o.slug]))).map((o) => { const t = venueBySlug[o.slug]; const fp = fromPrice(t); return `<a class="pair" href="${venueHref(t.slug)}"><span class="pair-img">${pic(cardPhoto(t).file, cardPhoto(t).alt)}</span><span class="pair-t"><b>${esc(t.name)}</b><small>${esc(o.why)}</small></span><span class="pair-p">${fp && fp.usd != null ? dual(fp.usd) : fp && fp.jmd ? jmd(fp.jmd) : ""}</span>${icon("arrow", 18, 2.4)}</a>`; }).join("");
  const es = LANG === "es", here = es ? `${ES_BASE}/${v.slug}` : `${BASE}/${v.slug}`; // this page's own address
  const jsonld = [
    { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "Golden Vacation & Travel", item: S.origin }, es ? { "@type": "ListItem", position: 2, name: "Jamaica en español", item: `${S.origin}/jamaica/es/` } : { "@type": "ListItem", position: 2, name: "Golden Experiences", item: `${S.origin}${BASE}/` }, { "@type": "ListItem", position: 3, name: v.name, item: `${S.origin}${here}` }] },
    orgNode(S),
    ...venueNodes(S, v, { url: `${S.origin}${here}`, images: v.photos.map((p) => `${S.origin}${img(p.file)}`), products: v.products.filter(live), areaLabel: areaName(v.area) }),
  ];
  /* Spanish pages: the browser gets the language, its strings, and the region and cruise-port names in Spanish */
  const esCfg = es ? { lang: "es", t: ES.client || {}, booked: `${ES_BASE}/booked` } : {};
  const regions = es ? Object.fromEntries(Object.entries(X.regions).map(([k, r]) => [k, { ...r, label: (ES.regions || {})[k] || r.label }])) : X.regions;
  const portName = (h) => (es && h.port && (ES.ports || {})[h.slug]) || h.name;
  const cfg = {
    page: "venue", whatsapp: S.whatsapp, origin: S.origin, jmdRate: S.jmdRate, today: TODAY, ...esCfg,
    hotels: HOTELS.map((h) => [portName(h), h.slug, h.region, h.lat, h.lng, h.port ? 1 : 0, h.small ? 0 : 1]), regions, shipDay: SHIP_CFG,
    venue: { slug: v.slug, name: v.name, panel: v.panel, booking: v.booking, calendar: v.calendar || null, area: areaName(v.area), adultsOnly: !!v.adultsOnly, blackout: v.blackout || [], closedWeekdays: v.closedWeekdays || [], ...(v.childDays ? { childDays: v.childDays, childDaysText: v.childDaysText || "" } : {}), ...(earlyTiers(v) ? { early: { tiers: v.early.tiers } } : {}), rates: v.rates || null, pickups: v.pickups || null, pickupNote: v.pickupNote || "", pickupAreas: v.pickupAreas || "", pickupNotListed: v.pickupNotListed || "", lat: v.lat, lng: v.lng, drive: v.drive || {}, sd: v.shipDay === false ? 0 : 1,
      photos: v.photos.map((p) => [img(p.file), p.alt]), // the photo viewer: full-size file and caption, hero first
      buildDay: BD && BD.tiles ? BD.tiles : null,
      addOn: addOnOf(v),
      products: v.products.filter(live).map((p) => ({ id: p.id, name: p.name, hours: p.hours, times: p.times || [], audience: p.audience, visitor: p.visitor || null, resident: p.resident || null, perParty: p.perParty || 0, choose: p.choose || null, legs: p.legs || null, request: !!p.request, until: p.until || null, sd: shipDayOf(p, v) })) },
  };
  // Bing wants titles under 70 characters and descriptions of 160 or less: fit() takes the first that fits,
  // so the extra categories go first, then the bracketed town, then ", Jamaica"; on descriptions the booked-by line shortens, then goes
  const cats = v.categories.map((c) => CATS[c]), where = AREAS[v.area], town = where.replace(/\s*\(.*\)$/, "");
  const esCats = es ? v.categories.map((c) => (ES.cats || {})[c] || CATS[c]) : null, esWhere = es ? areaName(v.area) : "", esTown = esWhere.replace(/\s*\(.*\)$/, "");
  const esFrom = es && fromPrice(v) && fromPrice(v).usd != null ? ` Desde ${usd(fromPrice(v).usd)} por persona.` : "";
  const title = es ? fit(69, `${v.name} | ${esCats.join(", ")} en ${esWhere}, Jamaica`, `${v.name} | ${esCats[0]} en ${esWhere}, Jamaica`, `${v.name} | ${esCats[0]} en ${esTown}, Jamaica`, `${v.name} | ${esCats[0]} en ${esTown}`, `${v.name}, Jamaica`) : fit(69, `${v.name} | ${cats.join(", ")} in ${where}, Jamaica`, `${v.name} | ${cats[0]} in ${where}, Jamaica`, `${v.name} | ${cats[0]} in ${town}, Jamaica`, `${v.name} | ${cats[0]} in ${where}`, `${v.name} | ${cats[0]} in ${town}`, `${v.name} | ${cats[0]}, Jamaica`, `${v.name}, Jamaica`);
  const fromLine = fromPrice(v) && fromPrice(v).usd != null ? ` From ${usd(fromPrice(v).usd)} per person.` : "";
  const metaDesc = es ? fit(160, `${v.blurb}${esFrom} Reserva en español con Golden Vacation & Travel, St Ann, Jamaica.`, `${v.blurb}${esFrom} Reserva con Golden Vacation & Travel.`, `${v.blurb}${esFrom}`, `${clauses(v.blurb, 160 - esFrom.length)}${esFrom}`) : fit(160, `${v.blurb}${fromLine} Published prices in US$ and J$, booked by Golden Vacation & Travel, St Ann, Jamaica.`, `${v.blurb}${fromLine} Prices in US$ and J$, booked by Golden Vacation & Travel.`, `${v.blurb}${fromLine} Booked by Golden Vacation & Travel.`, `${v.blurb}${fromLine}`, `${clauses(v.blurb, 160 - fromLine.length)}${fromLine}`);
  const alternates = hasEs(v.slug) ? [["en", `${BASE}/${v.slug}`], ["es", `${ES_BASE}/${v.slug}`]] : null;
  /* ---- the new look: the top of the page ---- */
  const [word, wordEm] = wordOf(v);
  const fpv = fromPrice(v);
  const perLabel = v.products.filter(live).some((p) => p.visitor && p.visitor.usdChild != null) ? L("per adult") : L("per person");
  const sticker = fpv ? `<p class="rf-sticker"><b>${fpv.same ? "" : `${L("From")} `}${fpv.usd != null ? dual(fpv.usd) : jmd(fpv.jmd)}</b><span>${perLabel}</span></p>` : "";
  const areaLabel = areaName(v.area).replace(/\s*\(.*\)$/, ""), whereText = areaLabel === v.parish ? (v.area === "trelawny" && !es ? `Near Falmouth, ${v.parish}` : areaLabel) : areaLabel.includes(v.parish) ? areaLabel : `${areaLabel}, ${v.parish}`;
  /* quick facts: how long, pickup, the fact that sets it apart, and the refund promise. No drive times here: the photo carries the one to the guest's hotel */
  const plainFacts = (v.facts || []).filter((f) => !/pickup|\bmin from\b/i.test(f));
  const refund = (v.before || []).find((t) => /refund/i.test(t));
  const factList = (isLounge(v) ? plainFacts.slice(0, 3) : [plainFacts[0], pickDefault(v)[1], plainFacts[1]]).concat(refund ? [refund.replace(/\.$/, "")] : []).filter(Boolean);
  const quickFacts = `<ul class="rf-facts">${factList.map((t) => `<li>${icon(factIcon(t), 18, 2)}<span>${esc(noDash(t))}</span></li>`).join("")}</ul>`;
  const tagPill = featured(v) ? `<span class="rf-pill">${L("Popular")}</span>` : v.tags && v.tags[0] && v.tags[0].length <= 22 ? `<span class="rf-pill">${esc(noDash(v.tags[0]))}</span>` : "";
  const side = v.photos.slice(1, 3).map((p, i) => `<button type="button" class="gph lb-open" data-i="${i + 1}" aria-label="${Lf("Open photo {n} of {total}", { n: i + 2, total: v.photos.length })}">${pic(small(p.file), p.alt)}</button>`).join("");
  /* ---- the rest of the page ---- */
  const dayHtml = v.day && LANG === "en" ? `<h2 class="rf-h2">How the day works</h2><ol class="rf-steps" style="--n:${v.day.length}">${v.day.map(([, t, d], i) => `<li><span class="rf-n" aria-hidden="true">${i + 1}</span><span class="rf-st"><b>${esc(t)}</b><span>${esc(noDash(d))}</span></span></li>`).join("")}</ol>` : "";
  const dayInColumn = !!dayHtml && v.products.filter(live).length <= 2;   // few options: the day sits under them, beside the booking box
  const ul = (items, ic) => `<ul class="rf-ul">${items.map((t) => `<li>${ic ? icon(ic, 17, 2.4) : '<i aria-hidden="true"></i>'}<span>${esc(noDash(t))}</span></li>`).join("")}</ul>`;
  const has = (a) => a && a.length;
  const incCard = has(v.included) || has(v.notIncluded) || has(v.before) ? `<section class="rf-w rf-inc-w"><div class="rf-inc">${has(v.included) ? `<div><h2>${L("What's included")}</h2>${ul(v.included, "check")}</div>` : ""}${has(v.notIncluded) ? `<div class="rf-inc-no"><h2>${L("Not included")}</h2>${ul(v.notIncluded, "x")}</div>` : ""}${has(v.before) ? `<div class="rf-inc-b"><h2>${L("Before you book")}</h2>${ul(v.before, "")}</div>` : ""}</div></section>` : "";
  const thereHtml = has(v.gettingThere) ? `<div class="rf-there"><h2 class="rf-h3">${L("Getting there")}</h2><ul class="rf-ul">${v.gettingThere.map((t, i) => `<li>${icon(i === 0 ? "pin" : /cruise|pier|ship/i.test(t) ? "ship" : /pickup|drive|road/i.test(t) ? "car" : "pin", 17, 2.2)}<span>${esc(noDash(t))}</span></li>`).join("")}</ul></div>` : "";
  const oftenCards = (v.often || []).filter((o) => !(isResortPass(v) && isResortPass(venueBySlug[o.slug]))).map((o) => { const t = venueBySlug[o.slug]; const fp = fromPrice(t); const pr = fp && fp.usd != null ? `${fp.same ? "" : `${L("From")} `}${dual(fp.usd)}${fp.same ? ` ${L("per person")}` : ""}` : fp && fp.jmd ? jmd(fp.jmd) : ""; return `<a class="rf-lg" href="${venueHref(t.slug)}">${pic(cardPhoto(t).file, cardPhoto(t).alt)}<span><b>${esc(t.name)}</b><small>${esc(noDash(o.why))}</small>${pr ? `<i>${pr}</i>` : ""}</span></a>`; }).join("");
  const oftenHtml = oftenCards ? `<div class="rf-often"><h2 class="rf-h3">${L("Often booked with this")}</h2>${oftenCards}</div>` : "";
  const nearHtml = es ? "" : stayingNearby(v);
  const askHtml = `<section class="rf-w rf-ask"><div><b>${Lf("Questions about {name}?", { name: esc(v.short) })}</b><p>${L("One of our travel professionals replies on WhatsApp within working hours.")}</p></div><a class="rf-btn-line" href="${wa(es ? `Hola Golden Vacation, tengo una pregunta sobre ${v.name}. Ref GV-EXP` : `Hi Golden Vacation! I have a question about ${v.name}. Ref GV-EXP`)}" data-where="venue-ask">${icon("wa", 18, 2)}${L("Ask on WhatsApp")}</a></section>`;
  return `${head({ title, description: metaDesc, pathname: here, image: hero.file, jsonld, bodyClass: "exp exp-venue", near: true, alternates, word: true })}
<div class="rf-page">
${nav(langPill(v.slug))}
<main class="venue" data-venue="${v.slug}">
<section class="rf-top rf-vtop">
  <nav class="rf-crumbs rf-w" aria-label="${es ? "Ruta" : "Breadcrumb"}"><a href="${es ? "/jamaica/es/#do" : `${BASE}/`}">${icon("back", 17, 2.2)}<span class="rf-c-all">${L("All experiences")}</span><span class="rf-c-home">${es ? "Excursiones" : "Golden Experiences"}</span></a><span class="rf-c-rest"><span aria-hidden="true">/</span><span>${esc(v.short)}</span></span></nav>
  <div class="rf-w rf-hg">
    <div class="rf-title" style="--em:${wordEm}">
      <span class="rf-ring" aria-hidden="true"></span>
      <p class="rf-word" aria-hidden="true">${esc(word)}</p>
      ${sticker}
      <h1 class="rf-name${v.name.length > 16 ? " rf-name-long" : ""}">${esc(v.name)}</h1>
      <p class="rf-area">${icon("pin", 16, 2)}${esc(whereText)}</p>
    </div>
    <div class="rf-photos${side ? " rf-has-side" : ""}">
      <div class="rf-photo"><div class="rf-frame"><div class="hero-track" id="hero-track">${slides}</div>${dots}${arrows}</div>${tagPill}<span class="rf-drive" id="fact-hotel" hidden>${icon("car", 17, 2)}<span id="fact-hotel-t"></span></span></div>
      ${side ? `<div class="rf-side">${side}</div>` : ""}
    </div>
    ${quickFacts}
  </div>
</section>

<div class="rf-w rf-body">
  <div class="rf-main">
    ${BD ? BD.picker : ""}
    ${BD && BD.tiles ? `<details class="bd-all" id="bd-all"><summary><span>See all ${v.products.filter(live).length} packages</span>${icon("chev", 18, 2.4)}</summary>` : ""}<section class="opts-sec rf-opts" id="options">
      <h2 class="rf-h2">${BD && BD.tiles ? "All packages" : onlyOne ? L("What you get") : Lf("Choose your {noun}", { noun: esc(v.optionNoun) })}</h2>${v.rates ? `<p class="rf-sub">Two rates, both printed. Visitor rate: ${esc(noDash(v.rates.visitor.note))} Resident rate: ${esc(noDash(v.rates.resident.note))}</p>` : ""}${es ? "" : earlyBlock(v)}
      <div class="ops" id="ops">
${options}
      </div>
    </section>${BD && BD.tiles ? "</details>" : ""}
    ${enquiries}
    ${dayInColumn ? `<section class="rf-day rf-day-col">${dayHtml}</section>` : ""}
  </div>
  ${panel(v)}
</div>
${dayHtml && !dayInColumn ? `<section class="rf-w rf-day rf-day-row">${dayHtml}</section>` : ""}
${incCard}
${thereHtml || oftenHtml || nearHtml ? `<section class="rf-w rf-more">${thereHtml}${oftenHtml}${nearHtml}</section>` : ""}
${askHtml}
<div id="ta-sentinel" class="ta-sentinel" aria-hidden="true"></div>
<section class="ta-sec" id="ta-sec" hidden aria-label="${L("Reviews on Tripadvisor")}">
  <div class="wrap ta-in">
    <div class="ta-head"><div>${kicker(L("Traveller reviews"))}<h2 class="hh">${L("What people say about")} <a id="ta-name" href="#" target="_blank" rel="noopener nofollow">${esc(v.name)}</a></h2></div><a class="ta-brand" id="ta-link" href="#" target="_blank" rel="noopener nofollow" aria-label="Tripadvisor"><img id="ta-logo" src="https://static.tacdn.com/img2/brand_refresh/Tripadvisor_lockup_horizontal_secondary_registered.svg" alt="Tripadvisor" width="160" height="32" onerror="this.style.display='none';this.nextElementSibling.style.display='inline'"><span class="ta-brand-txt">Tripadvisor</span></a></div>
    <div class="ta-grid">
      <div class="ta-score">
        <span class="lbl">${L("Tripadvisor rating")}</span>
        <b id="ta-rating"></b>
        <img id="ta-bubbles" src="" alt="" width="120" height="22">
        <a id="ta-count" href="#" target="_blank" rel="noopener nofollow"></a>
        <span id="ta-ranking"></span>
        <span class="ta-award" id="ta-award" hidden></span>
      </div>
      <div class="ta-reviews" id="ta-reviews"></div>
    </div>
    <div class="ta-foot"><div class="ta-btns"><a class="btn btn-black btn-sm" id="ta-more" href="#" target="_blank" rel="noopener nofollow">${L("More on Tripadvisor")}${icon("arrow", 16)}</a><a class="btn btn-outline btn-sm" id="ta-write" href="#" target="_blank" rel="noopener nofollow" hidden>${L("Write a review")}</a></div><p>${L("Reviews are written by Tripadvisor travellers about the tour, not about us.")} <span id="ta-sample" hidden>${L("Sample data shown until the Tripadvisor key is in.")}</span></p></div>
  </div>
</section>
<div class="sticky-bar" id="sticky-bar"><div class="rf-bar"><div class="rf-bar-p"><b id="sticky-total"></b><small id="sticky-sub"></small></div><div class="rf-bar-d" id="rf-bar-d"><b></b><span></span></div><button type="button" class="rf-bar-btn" id="sticky-cta">${L("Continue")}</button></div></div>
</main>
${footer()}
</div>
${scripts(cfg)}
</body></html>`;
}

/* ---------- near-hotel, port and area pages ----------
   One page per resort on the status list and per cruise port. It leads with what only that place has: the map around
   it, the days out grouped by how far they are, pickup from that hotel or not, the airport rides to it, the resorts
   next to it and questions about it. The smaller hotels, villas and guesthouses on the transfers list carry their
   area's middle point instead of their own pin, so their pages were the same page under different names: they fold
   into six area pages (301s in public/_redirects, written below). */
const T = JSON.parse(fs.readFileSync(path.join(ROOT, "data/transfers.json"), "utf8"));
const TR = JSON.parse(fs.readFileSync(path.join(ROOT, "data/transfer-rates.json"), "utf8"));
const RES_BY_NAME = Object.fromEntries(RESORTS.map((r) => [r.name, r]));
const NEAR_HOTELS = HOTELS.filter((h) => !h.small);
const AREA_PAGES = [
  { region: "ocho", slug: "ocho-rios", name: "Ocho Rios and Runaway Bay", prep: "in" },
  { region: "mobay", slug: "montego-bay", name: "Montego Bay and Rose Hall", prep: "in" },
  { region: "negril", slug: "negril", name: "Negril", prep: "in" },
  { region: "falmouth", slug: "falmouth", name: "Falmouth and Trelawny", prep: "in" },
  { region: "lucea", slug: "lucea", name: "Lucea and Green Island", prep: "in" },
  { region: "south", slug: "south-coast", name: "the South Coast", prep: "on" },
];
const AREA_BY_REGION = Object.fromEntries(AREA_PAGES.map((a) => [a.region, a]));
const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);
const shortTime = (m) => driveLabel(m).replace(/^about /, "");
const placeOf = (v) => (/Rose Hall/.test(v.name) ? "Rose Hall" : String(AREAS[v.area] || "").replace(/\s*\(.*\)$/, ""));
/* sites several tours share: map = the pin's label (a newline breaks it over two lines), full = in a sentence, desc = in the meta description */
const GROUP_NAMES = {
  "iberostar-selection-rose-hall iberostar-waves-rose-hall joia-rose-hall": { map: "Iberostar and JOIA\nRose Hall", full: "Day passes at Iberostar and JOIA Rose Hall", desc: "Iberostar and JOIA Rose Hall day passes" },
  "ocean-coral-spring ocean-eden-bay": { map: "Ocean Eden Bay and\nOcean Coral Spring", full: "Day passes at Ocean Eden Bay and Ocean Coral Spring", desc: "Ocean Eden Bay and Ocean Coral Spring day passes" },
  "jamwest jamwest-water-park": { map: "JamWest and the Water Park", full: "JamWest and the Water Park", desc: "JamWest and the Water Park" },
};
const andList = (a) => (a.length <= 1 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);
const normName = (s) => String(s).toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
/* a day pass at the resort the guest is already staying at is not a day out */
const samePlace = (h, v) => { const a = normName(h.name), b = normName(v.name); return a.startsWith(b) || b.startsWith(a); };
const isLounge = (v) => v.panel === "flight";
const disp = (n) => String(n).replace(/\s*—\s*/g, ", ");
const cleanNote = (n) => noDash(String(n || "").split(" · ")[0]).replace(/\s*,\s*/g, ", ").trim();
function statusLine(r) {
  const s = (r && r.status) || "Open", w = String((r && r.when) || "").trim(), cat = String((r && r.category) || "All-inclusive").toLowerCase();
  if (s === "Open") return ["o", `Open now, ${cat}`];
  if (s === "New") return ["o", /\d/.test(w) ? `New, opening ${w}` : "New and open"];
  if (s === "Reopening") return ["s", /\d/.test(w) ? `Reopening ${w}` : "Reopening, date to be confirmed"];
  if (s === "Closing soon") return ["s", /\d/.test(w) ? `Open now, closing ${w}` : "Open now, closing soon"];
  if (s === "Coming soon") return ["s", /\d/.test(w) ? `Opening ${w}` : "Coming soon"];
  return ["c", "Closed for now"];
}
function pill(r) {
  const s = (r && r.status) || "Open", w = String((r && r.when) || "").trim();
  const cls = s === "Open" || s === "New" ? "" : /^(Reopening|Closing soon|Coming soon)$/.test(s) ? " s" : " c";
  return `<span class="nr-pill${cls}">${esc(s === "Reopening" && /\d/.test(w) ? `Reopens ${w}` : s)}</span>`;
}
const thumbOf = (h) => { const f = `near/${h.slug}.jpg`; return fs.existsSync(path.join(IMG_DIR, f)) ? f : null; };
function photoTag(ph, sizes, extra = "") {
  const f = ph.file, sf = small(f), hasS = fs.existsSync(path.join(IMG_DIR, sf));
  if (!hasS) return pic(f, ph.alt, extra);
  const [w] = jpegSize(path.join(IMG_DIR, f)), [ws] = jpegSize(path.join(IMG_DIR, sf));
  return pic(sf, ph.alt, `${extra} srcset="${img(sf)} ${ws}w, ${img(f)} ${w}w" sizes="${sizes}"`);
}
function priceBlock(v) {
  const fp = fromPrice(v);
  if (!fp) return `<span class="nr-price"><small>Price</small><b>On request</b></span>`;
  return `<span class="nr-price"><small>${fp.same ? "Per person" : "From"}</small><b>${fp.usd != null ? dual(fp.usd) : jmd(fp.jmd)}</b></span>`;
}
const ctaOf = (v) => (v.panel === "tour" ? "See times and book" : v.panel === "pass" ? "See the passes" : "See the options");
const cardFacts = (v, n) => (v.facts || []).filter((f) => !/pickup|\bmin from\b/i.test(f)).slice(0, n);
/* a ticket's tags: what is there, in two or three words each (venue.chips), or its first two facts when it has none yet */
const cardChips = (v) => (v.chips && v.chips.length ? v.chips : cardFacts(v, 2)).slice(0, 3);
const chipHtml = (t) => `<li>${esc(noDash(t))}</li>`;
const factsHtml = (list) => (list.length ? `<div class="nr-facts">${list.map((f) => `<span>${esc(noDash(f))}</span>`).join("")}</div>` : "");
/* pickup from this hotel: a tour's pickups are keyed by the region they run from */
function pickupOf(v, h) {
  const p = (v.pickups || []).find((x) => x.key === (h.port ? h.slug : h.region));
  if (!p || p.key === "own" || p.request) return null;
  if ((p.except || []).includes(h.slug) || (p.resortsOnly && h.small)) return null;
  if ((p.lngMax != null && h.lng > p.lngMax) || (p.lngMin != null && h.lng < p.lngMin)) return null;
  return p;
}
const pricedPickup = (v, h) => !h.port && !!v.pickupPriced && v.pickupPriced.regions.includes(h.region);
const perWho = (v, p) => (v.adultsOnly || p.addChild == null ? "per person" : "per adult");
function pickupText(v, h, who) {
  const p = pickupOf(v, h), from = h.port ? "the pier" : p && p.resortsOnly && h.isArea ? who.replace(/ hotels$/, " resorts") : who;
  /* listing cards never show a pickup surcharge (Hana, Oct 2026): it shows in the tour's own booking box once the tour is picked */
  if (p) return [true, p.add ? `Pickup from ${from} available.` : `Pickup from ${from} included.`];
  if (pricedPickup(v, h)) return [false, `Pickup from ${who} available, priced by hotel.`, "priced"];
  return [false, h.port ? "No pickup from the pier." : h.isArea ? `No hotel pickup in ${h.areaName}.` : `No hotel pickup from ${who}.`];
}

/* the kind of a ticket's pickup tag from one place: included, available (at a price, or a car we send), or none */
function pickKindAt(v, h) {
  const p = pickupOf(v, h);
  if (p) return p.add ? "add" : "yes";
  if (pricedPickup(v, h)) return "add";
  if (!h.port && (v.pickupIncluded || []).includes(h.region)) return "yes";
  return rideOnAsk(v) ? "add" : "no";
}

/* the transfer zone a hotel prices in, the same way the transfers page decides it */
function zoneFor(h) {
  const ovr = (T.site.hotelZones || {})[h.name];
  if (ovr) return ovr;
  for (const z of T.zones) {
    const rule = z.rule;
    if (!rule || rule.region !== h.region) continue;
    if (rule.lngMax != null && !(h.lng < rule.lngMax)) continue;
    if (rule.lngMin != null && !(h.lng >= rule.lngMin)) continue;
    return z.key;
  }
  for (const z of T.zones) if (z.regions && z.regions.includes(h.region)) return z.key;
  return null;
}
const AIRPORT_NAMES = { MBJ: "Montego Bay", OCJ: "Ian Fleming, Ocho Rios", KIN: "Kingston" };
const minsOf = (s) => { const m = String(s).match(/(\d+)\s*h(?:\s*(\d+))?/); if (m) return +m[1] * 60 + (+m[2] || 0); const n = String(s).match(/(\d+)\s*min/); return n ? +n[1] : 999; };
function airportRows(h) {
  const z = zoneFor(h), rates = z && TR.zones && TR.zones[z];
  if (!rates) return [];
  const rows = ["MBJ", "OCJ", "KIN"].map((ap) => {
    const car = rates[ap] && rates[ap].in && rates[ap].in[0], drive = ((T.drive || {})[ap] || {})[z];
    return car && drive ? { ap, name: AIRPORT_NAMES[ap], seats: car[2], price: car[3], drive, mins: minsOf(drive) } : null;
  }).filter(Boolean).sort((a, b) => a.mins - b.mins);
  return rows.filter((r, i) => i === 0 || r.mins <= 150);
}
const onTransfers = (h) => !!zoneFor(h) && !(T.site.hide || []).includes(h.name);

/* the days out from a place, nearest first, lounges and the place itself left out */
/* a day pass at a resort that is closed right now (JOIA before it reopens, say) is left off the near pages until
   resorts.js says it's open again (npm run status rebuilds them) */
const venueShut = (v) => { const r = RES_BY_NAME[v.name]; return !!r && !["Open", "New", "Closing soon"].includes(r.status); };
const daysOut = (h) => X.venues.filter((v) => !isLounge(v) && !samePlace(h, v) && !venueShut(v)).map((v) => ({ v, min: driveMin(h, v) })).filter((r) => r.min != null).sort((a, b) => a.min - b.min || a.v.name.localeCompare(b.v.name));
/* one pin per site: the three Rose Hall resorts, the two Ocean resorts and the two JamWest parks share one each */
function mapGroups(rows) {
  const at = new Map();
  for (const r of rows) { const k = `${r.v.lat},${r.v.lng}`; if (!at.has(k)) at.set(k, []); at.get(k).push(r); }
  return [...at.values()].map((rs) => {
    const key = rs.map((r) => r.v.slug).sort().join(" "), min = Math.min(...rs.map((r) => r.min));
    return { kind: rs.every((r) => isResortPass(r.v)) ? (rs.length > 1 ? "Day passes" : "Day pass") : "", lat: rs[0].v.lat, lng: rs[0].v.lng, label: GROUP_NAMES[key] ? GROUP_NAMES[key].map : andList(rs.map((r) => r.v.short)), full: GROUP_NAMES[key] ? GROUP_NAMES[key].full : andList(rs.map((r) => r.v.name)), desc: GROUP_NAMES[key] ? GROUP_NAMES[key].desc : andList(rs.map((r) => r.v.name)), time: driveLabel(min), timeShort: shortTime(min), min, place: placeOf(rs[0].v) };
  }).sort((a, b) => a.min - b.min);
}
const groupIsMany = (g) => /^Day passes | and /.test(g.full);
const lowerThe = (s) => s.replace(/^(The|Day) /, (m, w) => `${w.toLowerCase()} `);
/* the lead's first sentence, from the map's sites: "Mystic Mountain is about 15 min away and Poko Loko about 25 min." */
function leadFrom(groups, fromText) {
  const [g1, g2] = groups;
  if (!g1) return "";
  if (g1.min > 60) return `The closest day out is ${lowerThe(g1.full)}, ${g1.time} ${fromText}.`;
  return `${g1.full} ${groupIsMany(g1) ? "are" : "is"} ${g1.time} ${fromText}${g2 && g2.min <= 90 ? `, and ${lowerThe(g2.full)} ${g2.time}` : ""}.`;
}
const descFrom = (groups, n = 3) => groups.slice(0, n).map((g) => `${g.desc} ${g.time}`);
const arrowIcon = (dir) => icon(dir === "l" ? "back" : "arrow", 15, 2.6);

/* the sections: under half an hour, within the hour, then one per place further out (a day trip under 2 hours, a long
   day from 2 hours). A cruise port groups by what fits a ship day instead. */
function bandsFor(h, rows, fromWhat) {
  if (h.port) {
    const tierOf = (v, min) => (shipTier(v, min) === "no" ? "no" : !venueShipOk(v, min) ? "no" : shipTier(v, min));
    const fits = rows.filter((r) => tierOf(r.v, r.min) === "ok"), longDay = rows.filter((r) => tierOf(r.v, r.min) === "ask"), no = rows.filter((r) => tierOf(r.v, r.min) === "no");
    const out = [];
    const f1 = fits.filter((r) => r.min <= 30), f2 = fits.filter((r) => r.min > 30 && r.min <= 60), f3 = fits.filter((r) => r.min > 60);
    if (f1.length) out.push({ id: "near-30", chip: "30 min or less", big: "30 min", sub: `or less from the pier. Plenty of time before all-aboard.`, kind: "big", rows: f1 });
    if (f2.length) out.push({ id: "near-60", chip: "Within the hour", big: "1 hour", sub: `or less from the pier. Still an easy ship day.`, kind: "mid", rows: f2 });
    if (f3.length) out.push({ id: "near-ship", chip: `Up to ${shortTime(Math.max(...f3.map((r) => r.min)))}`, big: shortTime(Math.max(...f3.map((r) => r.min))), sub: `or less each way. It fits, with less time there.`, kind: "small", rows: f3 });
    if (longDay.length) out.push({ id: "long-day", chip: "A long day", big: "Long day", sub: `${cap(driveLabel(SHIP.okDrive))} to ${shortTime(SHIP.askDrive)} each way. Send the request and we check it against your all-aboard time before anything is charged.`, kind: "rows", rows: longDay });
    if (no.length) out.push({
      id: "not-today", chip: "Not on a ship day", big: "Not today", sub: "Too far for the hours in port, or an evening thing. Each one says which port it works from.", kind: "rows", off: true, rows: no.map((r) => {
        const works = portsThatWork(r.v)[0];
        return { ...r, note: shipTier(r.v, r.min) !== "no" ? cap(noDash(r.v.shipDayNote || "runs in the evening")) : `${cap(driveLabel(r.min))} each way${works ? `, works from ${works.pt.name}` : ""}` };
      }),
    });
    return out;
  }
  const out = [], b1 = rows.filter((r) => r.min <= 30), b2 = rows.filter((r) => r.min > 30 && r.min <= 60), rest = rows.filter((r) => r.min > 60);
  if (b1.length) out.push({ id: "near-30", chip: "30 min or less", big: "30 min", sub: `or less from ${fromWhat}. Easy for a morning or an afternoon.`, kind: "big", rows: b1 });
  if (b2.length) out.push({ id: "near-60", chip: "Within the hour", big: "1 hour", sub: `or less from ${fromWhat}. A short drive, then the whole day or evening there.`, kind: "mid", rows: b2 });
  const byPlace = new Map();
  for (const r of rest) { const p = placeOf(r.v); if (!byPlace.has(p)) byPlace.set(p, []); byPlace.get(p).push(r); }
  for (const [place, rs] of byPlace) {
    const m = Math.min(...rs.map((r) => r.min)), far = m >= 120;
    out.push({ id: `near-${slugify(place)}`, chip: place, big: shortTime(m), sub: far ? `${place}, a long day each way from here. Easier with a night or two in ${place}.` : `${place}, a full day out from here.`, kind: far ? "rows" : "small", rows: rs, place });
  }
  return out;
}

function bandHtml(b, h, who, ask) {
  const href = (v) => `${BASE}/${v.slug}${h.port ? `?hotel=${h.slug}` : ""}`;
  const timeTag = (r) => `<span class="nr-time">${icon("clock", 15, 2.6)}${esc(cap(driveLabel(r.min)))}</span>`;
  const pick = (v, links) => {
    const [yes, text, priced] = pickupText(v, h, who);
    return `<p class="nr-pick${yes ? " yes" : ""}">${icon(yes ? "check" : "car", 18, yes ? 2.6 : 2.2)}<span>${esc(text)}</span>${!yes && links ? `<a href="${ask}">${priced ? "Ask for the price" : "Ask us for a ride"}</a>` : ""}</p>`;
  };
  let body = "";
  if (b.kind === "big" || b.kind === "mid") {
    body = `<div class="nr-cards${b.kind === "mid" ? " mid" : ""}">${b.rows.map((r) => { const v = r.v; return `<article class="nr-card">
      <a class="nr-ph" href="${href(v)}" tabindex="-1" aria-hidden="true">${photoTag(v.photos[0], "(min-width: 900px) 36vw, 92vw")}${timeTag(r)}</a>
      <h3 class="hh"><a href="${href(v)}">${esc(v.name)}</a></h3>
      <p class="nr-blurb">${esc(noDash(v.card))}</p>
      ${factsHtml(cardFacts(v, 2))}
      ${pick(v, true)}
      <div class="nr-foot">${priceBlock(v)}${btn(ctaOf(v), href(v), "black", "sm", "arrow")}</div>
    </article>`; }).join("\n")}</div>`;
  } else if (b.kind === "small") {
    body = `<div class="nr-smalls">${b.rows.map((r) => { const v = r.v; return `<a class="nr-small" href="${href(v)}">
      <span class="nr-ph">${photoTag(v.photos[0], "(min-width: 900px) 24vw, 92vw")}${timeTag(r)}</span>
      <b class="hh">${esc(v.name)}</b>
      <span class="nr-blurb">${esc(noDash(v.card))}</span>
      ${pick(v, false).replace(/^<p/, "<span").replace(/<\/p>$/, "</span>")}
      <span class="nr-small-f">${priceBlock(v)}<span class="nr-go">${esc(v.panel === "tour" ? "See times" : "See the passes")}${icon("arrow", 16, 2.4)}</span></span>
    </a>`; }).join("\n")}</div>`;
  } else {
    const pickNote = !h.port && b.rows.some((r) => (r.v.pickups || []).some((p) => X.regions[p.key])) && !b.rows.some((r) => pickupOf(r.v, h))
      ? `Pickup runs from ${andList([...new Set(b.rows.flatMap((r) => (r.v.pickups || []).filter((p) => X.regions[p.key]).map((p) => X.regions[p.key].label.replace(/\s*\(.*\)$/, ""))))])} hotels, not from ${esc(who)}.` : "";
    body = `<div class="nr-panel">${b.place || pickNote ? `<div class="nr-panel-h">${b.place ? `<h3>${esc(b.place)}</h3>` : ""}${pickNote ? `<p>${pickNote}</p>` : ""}</div>` : ""}${b.rows.map((r) => { const v = r.v, fp = fromPrice(v); return `<a class="nr-row${b.off ? " off" : ""}" href="${href(v)}">
      <span class="nr-row-t"><b>${esc(v.name)}${isResortPass(v) ? `<i class="nr-row-pass">Day pass</i>` : ""}</b><small>${esc(noDash(v.card))}</small></span>
      <span class="nr-row-d">${icon("clock", 15)}${esc(r.note || cap(driveLabel(r.min)))}</span>
      <span class="nr-row-p"><span><small>${fp && !fp.same ? "From" : "Per person"}</small><b>${fp ? (fp.usd != null ? dual(fp.usd) : jmd(fp.jmd)) : "On request"}</b></span>${icon("arrow", 18, 2.4)}</span>
    </a>`; }).join("\n")}${b.more ? `\n<a class="nr-row" href="${b.more.href}"><span class="nr-row-t"><b>${esc(b.more.text)}</b><small>${esc(b.more.sub)}</small></span><span class="nr-row-p">${icon("arrow", 18, 2.4)}</span></a>` : ""}</div>`;
  }
  return `<section class="nr-band" id="${b.id}" aria-labelledby="${b.id}-h">
  <div class="nr-rail"><span class="hh" aria-hidden="true">${esc(b.big)}</span><p>${esc(b.sub)}</p></div>
  <div class="nr-body"><h2 class="sr" id="${b.id}-h">${esc(b.chip)}</h2>${body}</div>
</section>`;
}

function airportHtml(h, who, rows, transfersHref) {
  if (!rows.length) return "";
  const tr = rows.map((r) => `<tr><th scope="row"><span class="ap">${icon("plane", 18, 2)}${esc(r.name)}<span class="code">${r.ap}</span></span></th><td>${esc(r.drive)}</td><td class="p"><b>${dual(r.price)}</b></td></tr>`).join("");
  const nearestAp = rows[0].ap, lounge = nearestAp === "KIN" ? venueBySlug["club-kingston"] : rows.some((r) => r.ap === "MBJ") ? venueBySlug["club-mobay"] : null;
  const lfp = lounge ? fromPrice(lounge) : null;
  return `<section class="nr-air" id="getting-here" aria-labelledby="getting-here-h">
  <div class="wrap nr-air-in">
    <div class="nr-air-t">
      <h2 class="hh" id="getting-here-h">Getting to ${esc(who)}.</h2>
      <p>A private ride from the airport, one price per vehicle with taxes included. Your driver waits at arrivals with your name on a board.</p>
      ${btn("Price my ride", transfersHref, "black", "", "arrow")}
    </div>
    <div class="nr-air-r">
      <div class="nr-tab"><table>
        <caption>One way, private car for up to ${rows[0].seats} people. Minivans and return trips are priced on the transfers page.</caption>
        <thead><tr><th scope="col">Airport</th><th scope="col">Drive</th><th scope="col" class="p">Car, from</th></tr></thead>
        <tbody>${tr}</tbody>
      </table></div>
      ${lounge ? `<a class="nr-lounge" href="${BASE}/${lounge.slug}">${pic(small(lounge.photos[0].file), lounge.photos[0].alt)}<span><b>Flying home from ${lounge.slug === "club-kingston" ? "Kingston" : "Montego Bay"}?</b><small>${esc(lounge.name)}: ${esc(noDash(lounge.card))}${lfp && lfp.usd != null ? ` From ${usd(lfp.usd)}.` : ""}</small></span>${icon("arrow", 20, 2.4)}</a>` : ""}
    </div>
  </div>
</section>`;
}

function questionsHtml(title, qs) {
  return `<section class="nr-qs" aria-labelledby="nr-qs-h"><div class="wrap nr-qs-in">
  <h2 class="hh" id="nr-qs-h">${esc(title)}</h2>
  <div class="nr-q">${qs.map(([q, a], i) => `<details${i === 0 ? " open" : ""}><summary>${esc(q)}${icon("chev", 20, 2.6)}</summary><p>${esc(a)}</p></details>`).join("\n")}</div>
</div></section>`;
}
const faqLd = (qs) => ({ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: qs.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) });
/* "JamWest Adventure Park includes pickup from Royalton Negril. JamWest Catamaran picks up from Royalton Negril too, at a price shown when you book." */
function pickupSentence(withPick, h) {
  const incl = withPick.filter((x) => !pickupOf(x.v, h).add), extra = withPick.filter((x) => pickupOf(x.v, h).add);
  const where = h.isArea ? `${h.areaName} hotels` : h.name;
  return [incl.length ? `${andList(incl.map((x) => x.v.name))} ${incl.length === 1 ? "includes" : "include"} pickup from ${where}.` : "", extra.length ? `${andList(extra.map((x) => x.v.name))} ${extra.length === 1 ? "picks" : "pick"} up from ${where}${incl.length ? " too" : ""}, at a price shown when you book.` : ""].filter(Boolean).join(" ");
}
/* "Mystic Mountain picks up from RIU Ocho Rios too, at a price that depends on the hotel, so ask us on WhatsApp for it." */
const pricedSentence = (rows, where) => (rows.length ? `${andList(rows.map((x) => x.v.name))} ${rows.length === 1 ? "picks" : "pick"} up from ${where} too, at a price that depends on the hotel, so ask us on WhatsApp for it.` : "");
function closestAnswer(A, fromText) {
  if (!A) return "";
  const fp = fromPrice(A.v), closed = (A.v.facts || []).map((f) => f.match(/^Closed (\w+)$/)).filter(Boolean)[0];
  const price = fp && fp.usd != null ? (fp.same ? ` It's ${usd(fp.usd)} per person.` : ` Prices start at ${usd(fp.usd)}.`) : "";
  return `${A.v.name}, ${driveLabel(A.min)} ${fromText}. ${noDash(A.v.card)}${price}${closed ? ` It's closed on ${closed[1]}.` : ""}`;
}
function airportAnswer(rows) {
  if (!rows.length) return "";
  const dist = rows.map((r) => `${r.drive} from ${r.name} (${r.ap})`);
  const cheap = rows.slice(0, 2).map((r) => `${usd(r.price)} one way from ${r.name.split(",")[0]}`);
  return `${cap(andList(dist))}. A private car for up to ${rows[0].seats} starts at ${andList(cheap)}.`;
}
const clip = (parts, tail, max = 155) => {
  const p = [...parts], join = (t) => `${p.join(", ")}. ${t}`;
  while (join(tail).length > max && p.length > 1) p.pop();
  if (join(tail).length <= max) return join(tail);
  /* still too long with one part: the tail goes without its last clause before anything is cut, and a cut never ends on a joining word */
  const short = tail.replace(/, [^,.]*\.$/, ".");
  if (join(short).length <= max) return join(short);
  return `${join(tail).slice(0, max - 1).replace(/\s+\S*$/, "").replace(/[,\s]+(?:with|and|or|from|in|on|at|to|the|a)?$/i, "")}.`;
};

/* ---------- place pages in the new look: an area, a hotel, a cruise port ----------
   Hana, 4 Dec 2026, looking at the Montego Bay page: "this doesn't match the vibe, also day passes aren't clearly day passes".
   She picked the "Island" version of three: the hub's top in small (the area's name in the water letters, the map in white on the
   water with lime tags), then the hub's own tickets on the deep green, tours first and resort day passes in a lime band of
   their own, every one tagged "Day pass". What is two hours or more away, and at a port what does not fit a ship day, keeps its
   plain list on the pale sheet lower down, with the resorts, the airport rides and the questions. */
const PASS_TAG = `<span class="rf-card-pass">${icon("sun", 14, 2.4)}Day pass</span>`;
/* the map's labels are tags in DM Sans: the layout needs their sizes and paddings (the same numbers as ".rf-ptop .nm-l" in reef.css),
   and the width each set is laid out for. The map is 300px on a 360px phone (the page's width less 60), and 632px or more wherever the
   wide set shows: from 760px across it is the page's width less 104, and beside the words, from 1240px, the width less 588 (692px at
   most). Both leave 20px for a scrollbar. The sets carry names of their own (nm-w, nm-n): reef.css says which shows. */
const MAP_LOOK = { measure: (t, w, px) => textW(String(t).replace(/\u00b7/g, "."), w >= 700 ? 700 : 500, px) * 1.03, cls: { d: "nm-w", m: "nm-n" },
  d: { k: 632 / 720, name: 13.5, time: 12.5, me: 14, meSub: 12, badge: 12.5, pad: [11, 6], edge: [45, 15] },
  m: { k: 300 / 720, name: 12, time: 11, me: 12.5, meSub: 11, badge: 11, pad: [8, 5], edge: [39, 13] } };
/* an area's name in the water letters: the words that go big, one a line, each measured in Unbounded 900 like a tour's word
   (site-test/reef/measure_words.py), and the rest of the name in the small serif. "the South Coast" keeps its "the" with the small words. */
const AREA_WORD_EM = { Montego: 5.682, Bay: 2.482, Negril: 3.675, Ocho: 3.254, Rios: 2.695, Falmouth: 6.036, Lucea: 3.811, South: 3.77, Coast: 3.863 };
function areaWord(a) {
  const the = /^the /.test(a.name), [big, rest = ""] = a.name.replace(/^the /, "").split(/ and (.+)/), lines = big.split(" ");
  for (const w of lines) if (!AREA_WORD_EM[w]) throw new Error(`area page "${a.name}": measure "${w}" (site-test/reef/measure_words.py) and add it to AREA_WORD_EM`);
  return { kick: `Things to do ${a.prep}${the ? " the" : ""}`, lines, em: Math.max(...lines.map((w) => AREA_WORD_EM[w])), rest: rest ? `and ${rest}` : "" };
}
const countOf = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/* "6 tours and 12 resort day passes, nearest first." */
const countLine = (tours, passes) => { const parts = [tours ? countOf(tours, "tour") : "", passes ? countOf(passes, "resort day pass", "resort day passes") : ""].filter(Boolean); return parts.length ? `${parts.join(" and ")}, nearest first.` : ""; };

/* a ticket on a place page: the hub's ticket with what is known here filled in already. The drive from this place sits on the photo
   (and is read out beside the area, the photo link being hidden from screen readers), the pickup tag is this place's own, and a
   resort day pass says so on its photo. */
function placeTicket(r, h, who, held = "") {
  const v = r.v, href = `${BASE}/${v.slug}${h.port ? `?hotel=${h.slug}` : ""}`, fp = fromPrice(v), pass = isResortPass(v);
  const grp = HUB_GROUPS.find(([k]) => k === v.area), where = grp ? grp[1] : (AREAS[v.area] || v.area);
  const pk = pickKindAt(v, h);
  const price = fp ? `<span class="ecard-p"><small>${fp.same ? "Per person" : "From"}</small><b>${fp.usd != null ? dual(fp.usd) : jmd(fp.jmd)}</b></span>` : `<span class="ecard-p"><b>On request</b></span>`;
  return `<article class="ecard rf-card${held ? ` ${held}` : ""}">
      <a class="ecard-ph" href="${href}" tabindex="-1" aria-hidden="true">${pic(cardPhoto(v).file, cardPhoto(v).alt)}${pass ? PASS_TAG : ""}<span class="rf-card-drive">${esc(shortTime(r.min))}</span></a>
      <div class="rf-card-b">
        <div class="rf-card-t"><p class="rf-card-w">${icon("pin", 14, 2.2)}${esc(where)}<span class="sr">, ${esc(driveLabel(r.min))} away${pass ? ", a resort day pass" : ""}</span></p><h3><a href="${href}">${esc(v.name)}</a></h3></div>
        <ul class="ecard-sell">${cardChips(v).map(chipHtml).join("")}<li class="ecard-pick ${pk}"><span class="t">${PICK_WORDS[pk]}</span></li></ul>
        <div class="ecard-foot">${price}<a class="rf-card-go" href="${href}">${v.booking === "instant" ? "Book now" : "See the options"}</a></div>
      </div>
    </article>`;
}
/* a shelf of tickets under a heading. show: how many show before "Show all" (0 shows every one); link: a way out to the rest, for a
   shelf that only carries the nearest few. lime: the band the resort day passes sit in. A row is four tickets on a laptop and three on
   a small one, where the fourth of a row of four waits with the rest (rf-held3) so the row does not end on a lone ticket: a shelf of
   exactly four gets the button for that width alone (rf-shelf-more3). Under four tickets the heading sits in the row (rf-shelf-n). */
function shelf({ id, title, sub, rows, h, who, lime = false, show = 0, moreText = "", link = null }) {
  if (!rows.length) return "";
  const n = show && rows.length > show ? show : rows.length;
  const held = (i) => (i >= n ? "rf-held" : i === 3 && n === 4 ? "rf-held3" : "");
  const more = n < rows.length ? "rf-shelf-more" : n === 4 && !link ? "rf-shelf-more rf-shelf-more3" : "";
  return `<section class="rf-shelf${lime ? " rf-shelf-lime" : ""}${rows.length < 4 ? ` rf-shelf-n${rows.length}` : ""}" id="${id}" aria-labelledby="${id}-h">
  <div class="rf-shelf-h"><h2 class="rf-h2" id="${id}-h">${esc(title)}</h2><p>${esc(sub)}</p></div>
  <div class="rf-shelf-g">${rows.map((r, i) => placeTicket(r, h, who, held(i))).join("\n")}</div>${more ? `\n  <p class="${more}"><button type="button" class="rf-shelf-btn" data-shelf-more>${esc(moreText)}</button></p>` : ""}${link ? `\n  <p class="rf-shelf-more"><a class="rf-shelf-btn" href="${link.href}">${esc(link.text)}${icon("arrow", 17, 2.4)}</a></p>` : ""}
</section>`;
}
/* the lists of a place page. Tickets for what is within reach, nearest first: tours, then resort day passes in their band
   (passes: the rows to show there instead, with a link to the rest, on a hotel's page, where the hub carries the full list).
   The bands of plain rows (two hours or more away, or not for a ship day) come back apart: they go on the pale sheet. */
function placeLists({ h, who, bands, ask, text, passes = null }) {
  const near = bands.filter((b) => b.kind !== "rows").flatMap((b) => b.rows).sort((x, y) => x.min - y.min || x.v.name.localeCompare(y.v.name));
  const tours = near.filter((r) => !isResortPass(r.v)), pass = passes ? passes.rows : near.filter((r) => isResortPass(r.v));
  const noRide = tours.concat(pass).some((r) => pickKindAt(r.v, h) === "no");
  const shelves = shelf({ id: "tours", title: text.tours, sub: text.toursSub, rows: tours, h, who, show: 4, moreText: `Show all ${tours.length} tours` })
    + shelf({ id: "day-passes", title: text.passes, sub: text.passesSub, rows: pass, h, who, lime: true, show: passes ? 0 : 4, moreText: `Show all ${pass.length} day passes`, link: passes ? passes.link : null });
  const far = bands.filter((b) => b.kind === "rows");
  return {
    list: shelves ? `<div class="rf-w rf-plist">\n${shelves}${noRide ? `\n<p class="rf-shelf-ask">${esc(text.ask)} <a href="${ask}">Ask us for a ride</a></p>` : ""}\n<noscript><style>.rf-shelf .rf-held,.rf-shelf .rf-held3{display:flex!important}.rf-shelf-more button{display:none!important}</style></noscript>\n</div>` : "",
    far: far.length ? `<div class="wrap nr-list">\n${far.map((b) => bandHtml(b, h, who, ask)).join("\n")}\n</div>` : "",
  };
}
/* the top of a place page: the pale water panel, the words on the left and the map on the right (under them until there is room) */
function placeTop({ crumbs, pre = "", h1, lead, extra, map, note }) {
  return `<section class="rf-top rf-ptop" aria-labelledby="nr-h1">
  <div class="rf-w rf-pwrap">
    <nav class="rf-pcrumbs" aria-label="Breadcrumb">${crumbs}</nav>
    <div class="rf-pt">
      <div class="rf-pt-t">
        ${pre}${h1}
        ${lead ? `<p class="rf-plead">${esc(lead)}</p>` : ""}
        ${extra}
      </div>
      <div class="rf-pt-m">${map}<p class="rf-pnote">${esc(note)}</p></div>
    </div>
  </div>
</section>`;
}

function nearPage(h0) {
  const r = RES_BY_NAME[h0.name], h = { ...h0, name: disp(h0.name) };
  /* every near page that isn't a cruise port is an all-inclusive resort's: its guests get the tours first and the passes last */
  const everything = daysOut(h), passRows = h.port ? [] : everything.filter((x) => isResortPass(x.v));
  const rows = h.port ? everything : everything.filter((x) => !isResortPass(x.v));
  const area = AREA_BY_REGION[h.region];
  const who = h.name;
  const ask = wa(h.port ? `Hi Golden Vacation! We're in port at ${h.name} for the day and we need a ride. Ref GV-EXP-PORT` : `Hi Golden Vacation! We're staying at ${h.name} and we need a ride to a day out. Ref GV-EXP-NEAR`);
  const waPlan = wa(h.port ? `Hi Golden Vacation! We're in port at ${h.name} for the day and we'd like a day out. Ref GV-EXP-PORT` : `Hi Golden Vacation! We're staying at ${h.name} and we'd like to add a day out. Ref GV-EXP-NEAR`);
  const bands = bandsFor(h, rows, h.name);
  /* the passes within the hour, one row of four at most (the nearest three when fewer are that close), with a way through to the rest on the hub */
  const closePasses = passRows.filter((x) => x.min <= 60), shownPasses = (closePasses.length >= 3 ? closePasses : passRows.slice(0, 3)).slice(0, 4);
  const air = h.port ? [] : airportRows(h);
  const transfersHref = onTransfers(h) ? `/transfers/?hotel=${h.slug}` : "/transfers/";
  const [A] = rows;
  const fits = h.port ? (bands.filter((b) => !["long-day", "not-today"].includes(b.id)).flatMap((b) => b.rows)) : rows;
  const lead = h.port
    ? `${fits.length} ${fits.length === 1 ? "fits" : "fit"} a ship day. ${noDash(h.note || "")} We plan to have you back at the pier by ${SHIP.backBy}, or an hour before the all-aboard time you give us.`.replace(/\s+/g, " ")
    : `${leadFrom(mapGroups(rows), "away")} ${cap(countLine(rows.length, passRows.length))}`.trim();
  const groups = mapGroups(rows);
  const [stCls, stText] = h.port ? ["o", "Cruise port, ship days"] : statusLine(r);
  /* a hotel's map carries the passes in its lime band too, after the tours, so the tours get their labels first */
  const map = nearMap({ ring: JM.ring, anchor: { lat: h.lat, lng: h.lng, name: h.name, sub: h.port ? "Your ship" : "You're here" }, groups: h.port ? groups : groups.concat(mapGroups(shownPasses)), esc, arrow: arrowIcon, title: `Map of the coast around ${h.name} with the days out near it`, look: MAP_LOOK });
  /* neighbours: the six closest resorts, each with its own page */
  const nb = RESORT_HOTELS.filter((o) => o.slug !== h.slug).map((o) => ({ o, d: km(h, o) })).sort((a, b) => a.d - b.d).slice(0, 6);
  const nbHtml = nb.map(({ o, d }) => { const ro = RES_BY_NAME[o.name], note = cleanNote(ro && ro.note); return `<a href="${BASE}/near/${o.slug}"><span class="nr-nb-t"><b>${esc(disp(o.name))}</b><small>${esc(d < 1 ? (note ? `Next door. ${note}` : "Next door") : note || o.area)}</small></span>${pill(ro)}${icon("arrow", 18, 2.4)}</a>`; }).join("\n");
  const port = h.port ? null : (X.ports || []).find((p) => p.region === h.region);
  const areaCount = area ? RESORT_HOTELS.filter((o) => o.region === h.region).length : 0;
  const wide = `${area ? `<a class="dark" href="${BASE}/area/${area.slug}"><span><b>All ${areaCount} resorts ${area.prep} ${esc(area.name)}</b><small>What's open, and what's near each one</small></span>${icon("arrow", 20, 2.4)}</a>` : ""}${port ? `<a href="${BASE}/shore-excursions?port=${port.slug}"><span><b>In port at ${esc(port.name.replace(/ cruise port$/, ""))} for the day?</b><small>Days out that get you back before all-aboard</small></span>${icon("arrow", 20, 2.4)}</a>` : ""}`;
  /* questions about this place */
  const withPick = rows.filter((x) => pickupOf(x.v, h)), pricedRows = rows.filter((x) => pricedPickup(x.v, h));
  const qs = h.port ? [
    [`What fits a ship day from ${h.name}?`, fits.length ? `${fits.length === 1 ? "One does" : `${fits.length} do`}: ${andList(fits.map((x) => x.v.short))}. We plan to have you back at the pier by ${SHIP.backBy}, or an hour before the all-aboard time you give us.` : `Nothing here fits the hours in port. Ask us on WhatsApp and we'll suggest something closer.`],
    [`Is there pickup from the pier?`, withPick.length ? `Yes. ${pickupSentence(withPick, h)} For the others, ask us on WhatsApp if you need a ride.` : `Not on these. ${groups.length ? `${leadFrom(groups, "from the pier")} ` : ""}Ask us on WhatsApp if you need a ride.`],
    [`What's closest to ${h.name}?`, closestAnswer(A, "from the pier")],
  ] : [
    [`Is there hotel pickup from ${h.name}?`, withPick.length || pricedRows.length ? `Yes. ${[pickupSentence(withPick, h), pricedSentence(pricedRows, h.name)].filter(Boolean).join(" ")} For the others, ask us on WhatsApp if you need a ride.` : `Not on these. ${groups.length ? `${leadFrom(groups, "by road")} ` : ""}Ask us on WhatsApp if you need a ride.`],
    [`What's the closest thing to do near ${h.name}?`, closestAnswer(A, "away")],
    ...(air.length ? [[`How far is ${h.name} from the airport?`, airportAnswer(air)]] : []),
    [`Is ${h.name} open?`, !r || r.status === "Open" || r.status === "New" ? `Yes, it's open. Our resort status page tracks ${RESORTS.length} resorts, with reopening dates for the ones that are closed.` : r.status === "Reopening" ? `Not yet. ${h.name} is ${/\d/.test(r.when || "") ? `reopening ${r.when}` : "reopening, with the date still to be confirmed"}. Our resort status page shows what's open around it now.` : r.status === "Closing soon" ? `It's open now and closing for renovation${/\d/.test(r.when || "") ? ` (${r.when})` : ""}. Our resort status page has the dates.` : `It's closed for now. Our resort status page shows what's open around it.`],
  ].filter(([, a]) => a);
  const title = (() => { const w = h.port ? "from" : "near", t = `Things to do ${w} ${h.name}, Jamaica`; return t.length <= 60 ? t : `Things to do ${w} ${h.name}`.length <= 60 ? `Things to do ${w} ${h.name}` : `Things to do ${w} ${h.name.split(" / ")[0]}`; })();
  const desc = h.port
    ? clip(descFrom(mapGroups(fits)), `Days out that fit a ship day from ${h.name}, back before all-aboard.`)
    : clip(descFrom(groups), `Published prices in US$ and J$, and whether there's pickup from ${h.name}.`);
  const crumbsArea = area ? [{ "@type": "ListItem", position: 3, name: cap(area.name), item: `${S.origin}${BASE}/area/${area.slug}` }] : [];
  const jsonld = [
    { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "Golden Vacation & Travel", item: S.origin }, { "@type": "ListItem", position: 2, name: "Golden Experiences", item: `${S.origin}${BASE}/` }, ...crumbsArea, { "@type": "ListItem", position: 3 + crumbsArea.length, name: `${h.port ? "From" : "Near"} ${h.name}`, item: `${S.origin}${BASE}/near/${h.slug}` }] },
    { "@context": "https://schema.org", "@type": "ItemList", name: `Things to do ${h.port ? "from" : "near"} ${h.name}`, itemListElement: (h.port ? fits : rows.concat(passRows)).map(({ v }, i) => listItem(S, v, i, `${S.origin}${BASE}/${v.slug}`, `${S.origin}${img(v.photos[0].file)}`, fromPrice(v))) },
    faqLd(qs),
  ];
  const hero = (A || rows[0] || { v: X.venues[0] }).v.photos[0];
  const lists = placeLists({ h, who, bands, ask,
    passes: h.port ? null : { rows: shownPasses, link: passRows.length > shownPasses.length ? { href: `${BASE}/?hotel=${h.slug}&cat=passes`, text: `All ${passRows.length} day passes, nearest first` } : null },
    text: h.port
      ? { tours: "Tours that fit a ship day.", toursSub: "Nearest first, with the drive from the pier.", passes: "Resort day passes that fit.", passesSub: "A day at a resort between ship and shore: pool, beach, food and drinks included.", ask: "No pickup from the pier on the one you want?" }
      : { tours: "Tours and adventures.", toursSub: `Nearest first, with the drive from ${h.name}.`, passes: "Resort day passes.", passesSub: "A day or an evening at another resort: pool, beach, food and drinks included. For a change of scene, or to join friends who are staying there.", ask: `No pickup from ${h.name} on the one you want?` } });
  const top = placeTop({
    crumbs: `<a href="${BASE}/">Golden Experiences</a><span>/</span>${area ? `<a href="${BASE}/area/${area.slug}">${esc(cap(area.name))}</a><span>/</span>` : ""}<span>${h.port ? "From" : "Near"} ${esc(h.name)}</span>`,
    pre: h.port ? `<span class="rf-pst ${stCls}"><i></i>${esc(stText)}</span>` : `<a class="rf-pst ${stCls}" href="/resorts/${h.slug}/">${thumbOf(h) ? pic(thumbOf(h), "", ' loading="eager" width="28" height="28"') : ""}<i></i>${esc(stText)}${icon("arrow", 15, 2.6)}</a>`,
    h1: `<h1 class="rf-ph1" id="nr-h1"><span class="rf-pk">${h.port ? "In port for the day? Things to do from" : "Things to do near"}</span> <span class="rf-pname">${esc(h.name)}</span></h1>`,
    lead,
    extra: `<div class="rf-pbtns"><a class="rf-pbtn" href="${waPlan}">${h.port ? "Plan my ship day" : "Plan my day out"}${icon("chat", 18)}</a><a class="rf-pbtn line" href="${BASE}/?hotel=${h.slug}">${h.port ? "Browse from this port" : "Change hotel"}</a></div>`,
    map, note: `${X.driveNote.split(".")[0]}. Traffic and the road decide the rest.`,
  });
  return `${head({ title, description: desc, pathname: `${BASE}/near/${h.slug}`, image: hero.file, jsonld, bodyClass: "exp exp-near", near: true })}
<div class="rf-page">
${nav()}
<main class="nr rf-pmain" data-hotel="${h.slug}">
${top}
${h.port ? `<section class="wrap nr-also nr-shore"><div class="nr-wide"><a href="${BASE}/shore-excursions?port=${h.slug}"><span><b>Plan your ship day by all-aboard time</b><small>Pick your all-aboard time and see only what gets you back to the pier</small></span>${icon("arrow", 20, 2.4)}</a></div></section>` : ""}
${lists.list}
<div class="rf-paper rf-prest">
${lists.far}
${airportHtml(h, who, air, transfersHref)}
<section class="wrap nr-also" aria-labelledby="nr-also-h">
  <div class="nr-sec-h"><h2 class="hh" id="nr-also-h">${h.port ? `Resorts near ${esc(h.name)}.` : `Also near ${esc(h.name)}.`}</h2><p>Every resort around here has its own page, with drive times from its own door.</p></div>
  <div class="nr-nb">${nbHtml}</div>
  ${wide ? `<div class="nr-wide">${wide}</div>` : ""}
</section>
${questionsHtml(`Questions about ${h.name}.`, qs)}
</div>
</main>
${footer()}
</div>
${scripts({ page: "near", whatsapp: S.whatsapp, hotel: h.slug })}
</body></html>`;
}

function areaPage(a) {
  const c = X.regions[a.region];
  const P = { name: `the middle of ${a.name}`, region: a.region, lat: c.lat, lng: c.lng, slug: `area-${a.slug}`, isArea: true, areaName: a.name };
  const rows = daysOut(P);
  const bands = bandsFor(P, rows, `the middle of ${a.name}`);
  const resorts = RESORT_HOTELS.filter((h) => h.region === a.region).sort((x, y) => (x.status === "Open" ? 0 : 1) - (y.status === "Open" ? 0 : 1) || x.name.localeCompare(y.name));
  const smallOnes = SMALL_HOTELS.filter((h) => h.region === a.region).sort((x, y) => x.name.localeCompare(y.name));
  const port = (X.ports || []).find((p) => p.region === a.region);
  const air = airportRows(P);
  const [A] = rows;
  const where = cap(a.name);
  const ask = wa(`Hi Golden Vacation! We're staying ${a.prep} ${a.name} and we need a ride to a day out. Ref GV-EXP-NEAR`);
  const groups = mapGroups(rows);
  const lead = cap(countLine(rows.filter((x) => !isResortPass(x.v)).length, rows.filter((x) => isResortPass(x.v)).length));
  const map = nearMap({ ring: JM.ring, anchor: { lat: c.lat, lng: c.lng, name: null }, groups, dots: resorts, esc, arrow: arrowIcon, lngSpan: 0.56, title: `Map of ${a.name} with its resorts and the days out near it`, look: MAP_LOOK });
  const nbHtml = resorts.map((o) => { const ro = RES_BY_NAME[o.name], note = cleanNote(ro && ro.note); return `<a href="${BASE}/near/${o.slug}"><span class="nr-nb-t"><b>${esc(disp(o.name))}</b><small>${esc(note || o.area)}</small></span>${pill(ro)}${icon("arrow", 18, 2.4)}</a>`; }).join("\n");
  const withPick = rows.filter((x) => pickupOf(x.v, P)), pricedRows = rows.filter((x) => pricedPickup(x.v, P));
  const qs = [
    [`What's closest to ${a.name}?`, closestAnswer(A, `from the middle of ${a.name}`)],
    [`Is there hotel pickup ${a.prep} ${a.name}?`, withPick.length || pricedRows.length ? `Yes. ${[pickupSentence(withPick, P), pricedSentence(pricedRows, `${a.name} hotels`)].filter(Boolean).join(" ")} For the others, ask us on WhatsApp if you need a ride.` : `Not on these. Ask us on WhatsApp if you need a ride.`],
    ...(air.length ? [[`How far is ${a.name} from the airport?`, airportAnswer(air)]] : []),
  ].filter(([, x]) => x);
  const title = `Things to do ${a.prep} ${a.name}, Jamaica`;
  const desc = clip(descFrom(groups), `Drive times from ${resorts.length === 1 ? "the resort" : `${resorts.length} resorts`} ${a.prep} ${a.name}, with published prices.`);
  const jsonld = [
    { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "Golden Vacation & Travel", item: S.origin }, { "@type": "ListItem", position: 2, name: "Golden Experiences", item: `${S.origin}${BASE}/` }, { "@type": "ListItem", position: 3, name: where, item: `${S.origin}${BASE}/area/${a.slug}` }] },
    { "@context": "https://schema.org", "@type": "ItemList", name: `Resorts ${a.prep} ${a.name}`, itemListElement: resorts.map((o, i) => ({ "@type": "ListItem", position: i + 1, name: `Things to do near ${disp(o.name)}`, url: `${S.origin}${BASE}/near/${o.slug}` })) },
    faqLd(qs),
  ];
  const hero = (A || { v: X.venues[0] }).v.photos[0];
  const lists = placeLists({ h: P, who: `${cap(a.name).replace(/^The /, "")} hotels`, bands, ask,
    text: { tours: "Tours and adventures.", toursSub: `Nearest first, with the drive from the middle of ${a.name}.`, passes: "Resort day passes.", passesSub: "A day or an evening at a resort: pool, beach, food and drinks included. No overnight stay.", ask: "No pickup on the one you want?" } });
  const w = areaWord(a);
  /* the hotel box: type a hotel and go to its own page (a resort or a port), or to the hub sorted from a smaller hotel. The link under it works without the script. */
  const box = `<div class="rf-box rf-pbox" data-place-box>
          <label class="rf-box-f" for="place-in">${icon("pin", 20)}<span class="rf-box-t"><span class="rf-box-l">Where are you staying?</span><input type="search" id="place-in" placeholder="Type your hotel" autocomplete="off" aria-autocomplete="list" aria-controls="place-list"></span></label>
          <button type="button" class="rf-box-go" data-place-go>Show drive times</button>
          <ul class="hotel-list" id="place-list" role="listbox" hidden></ul>
        </div>
        <p class="rf-pfind"><a href="#resorts">${resorts.length === 1 ? "Or see the resort here" : `Or see all ${resorts.length} resorts here`}</a></p>`;
  const top = placeTop({
    crumbs: `<a href="${BASE}/">Golden Experiences</a><span>/</span><span>${esc(where)}</span>`,
    h1: `<h1 class="rf-ph1" id="nr-h1" style="--em:${w.em}"><span class="rf-pk">${esc(w.kick)}</span> <span class="rf-word rf-pword">${w.lines.map(esc).join(" <br>")}</span>${w.rest ? ` <span class="rf-pand">${esc(w.rest)}</span>` : ""}</h1>`,
    lead, extra: box, map, note: `${X.driveNote.split(".")[0]}, from the middle of the area. Traffic and the road decide the rest.`,
  });
  return `${head({ title, description: desc, pathname: `${BASE}/area/${a.slug}`, image: hero.file, jsonld, bodyClass: "exp exp-near exp-area", near: true, word: true })}
<div class="rf-page">
${nav()}
<main class="nr rf-pmain" data-area="${a.slug}">
${top}
${lists.list}
<div class="rf-paper rf-prest">
${lists.far}
<section class="wrap nr-also" id="resorts" aria-labelledby="nr-also-h">
  <div class="nr-sec-h"><h2 class="hh" id="nr-also-h">Resorts ${a.prep} ${esc(a.name)}.</h2><p>Every one has its own page, with drive times from its own door.</p></div>
  <div class="nr-nb">${nbHtml}</div>
  ${smallOnes.length ? `<div class="nr-smallh"><h3>Villas, guesthouses and smaller hotels</h3><p>Staying at one of these? The drive times on this page are from the middle of ${esc(a.name)}.</p><ul>${smallOnes.map((o) => `<li>${esc(o.name)}</li>`).join("")}</ul></div>` : ""}
  ${port ? `<div class="nr-wide"><a href="${BASE}/shore-excursions?port=${port.slug}"><span><b>In port at ${esc(port.name.replace(/ cruise port$/, ""))} for the day?</b><small>Days out that get you back before all-aboard</small></span>${icon("arrow", 20, 2.4)}</a></div>` : ""}
</section>
${airportHtml(P, a.name, air, "/transfers/")}
${questionsHtml(`Questions about ${a.name}.`, qs)}
</div>
</main>
${footer()}
</div>
${scripts({ page: "near", whatsapp: S.whatsapp, base: BASE, regions: X.regions, hotels: HOTELS.map((o) => [disp(o.name), o.slug, o.region, o.lat, o.lng, o.port ? 1 : 0, o.small ? 0 : 1]) })}
</body></html>`;
}

/* ---------- links in: the hub's list of every resort, and "Staying nearby?" on each tour ---------- */
function hubDirectory() {
  const fold = (title, count, links, foot = "") => `<details class="rf-fold"><summary><span><b>${esc(title)}</b>${count ? `<small>${count}</small>` : ""}</span>${icon("chev", 18, 2.6)}</summary><ul>${links}</ul>${foot}</details>`;
  const blocks = AREA_PAGES.map((a) => {
    const hs = RESORT_HOTELS.filter((h) => h.region === a.region).sort((x, y) => x.name.localeCompare(y.name));
    return hs.length ? fold(cap(a.name), `${hs.length} ${hs.length === 1 ? "resort" : "resorts"}`, hs.map((h) => `<li><a href="${BASE}/near/${h.slug}">${esc(disp(h.name))}</a></li>`).join(""), `<a class="rf-fold-a" href="${BASE}/area/${a.slug}">Everything ${a.prep} ${esc(a.name)}${icon("arrow", 16, 2.4)}</a>`) : "";
  }).join("");
  const ports = fold("Cruise ports", `${(X.ports || []).length} ports`, `<li><a href="${BASE}/shore-excursions"><b>Shore excursions, by all-aboard time</b></a></li>` + (X.ports || []).map((p) => `<li><a href="${BASE}/shore-excursions?port=${p.slug}">Shore excursions from ${esc(p.name.replace(/ cruise port$/, ""))}</a></li><li><a href="${BASE}/near/${p.slug}">${esc(p.name)}</a></li>`).join(""));
  const smalls = fold("Villas and smaller hotels", "by area", AREA_PAGES.filter((a) => SMALL_HOTELS.some((h) => h.region === a.region)).map((a) => `<li><a href="${BASE}/area/${a.slug}">${esc(cap(a.name))}</a></li>`).join(""));
  return `<section class="rf-w rf-dir" id="by-hotel" aria-labelledby="eh-dir-h">
  <div class="rf-dir-head"><h2 class="rf-h2" id="eh-dir-h">Things to do near your hotel.</h2><p class="rf-sub">Every resort has its own page, with drive times from its door and pickup for that hotel.</p></div>
  <div class="rf-dir-list">${blocks}${ports}${smalls}</div>
</section>`;
}
/* a resort day pass points at the three kinds of guest who book one, never at the all-inclusive resorts around it */
function passAudience(v) {
  const region = { trelawny: "falmouth" }[v.area] || v.area, area = AREA_BY_REGION[region];
  const port = portsThatWork(v).filter((r) => r.min <= 60)[0];
  const tile = (href, ic, title, sub) => `<a class="rf-wt" href="${href}"><span class="rf-wi">${icon(ic, 22, 2)}</span><span class="rf-wx"><b>${esc(title)}</b><small>${esc(sub)}</small></span>${icon("arrow", 18, 2.2)}</a>`;
  const tiles = [
    tile(`${BASE}/?cat=passes#locals`, "home", "Living in Jamaica", "Day passes in J$"),
    port ? tile(`${BASE}/shore-excursions?port=${port.pt.slug}`, "ship", `Off a ship at ${port.pt.name.replace(/ cruise port$/, "")}`, `${cap(driveLabel(port.min))} from the pier`) : "",
    area ? tile(`${BASE}/area/${area.slug}`, "bed", "Staying room-only or at a B&B", "Everything near you") : "",
  ].filter(Boolean);
  return `<div class="rf-who"><div class="rf-who-t"><h2 class="rf-h3">Who it's for</h2><p>A day at ${esc(v.short)} without staying the night: the food, the drinks, the pools and the beach.</p></div><div class="rf-wg">${tiles.join("")}</div></div>`;
}
/* Day pass pages only (Hana, 4 Dec 2026): under "Who it's for", two ways to ask for the overnight rate at the same resort, one night or two.
   No price is shown: the request goes to the team by email through the same form as a pass request, the guest gets a copy, and the team
   replies with the rate. The script for it is the "stay" part of experiences.js. */
function stayBlock(v) {
  if (LANG !== "en" || !isResortPass(v)) return "";
  const kids = !v.adultsOnly, at = esc(v.short || v.name);
  const tile = (n, ic, title) => `<button type="button" class="rf-stay-b" data-nights="${n}" aria-pressed="false"><span class="rf-wi">${icon(ic, 22, 2)}</span><span class="rf-wx"><b>${title}</b><small>Ask for the rate</small></span>${icon("arrow", 18, 2.2)}</button>`;
  const field = (id, label, attrs) => `<label class="rf-stay-fl"><span>${label}</span><input id="${id}" ${attrs}></label>`;
  return `<div class="rf-stay" id="rf-stay">
      <div class="rf-stay-t"><h2 class="rf-h3">Rather stay the night?</h2><p>Ask for the overnight rate at ${at}. One of our travel professionals replies within working hours.</p></div>
      <div class="rf-wg rf-stay-o" role="group" aria-label="How many nights">${tile(1, "moon", "One night")}${tile(2, "bed", "Two nights")}</div>
      <form class="rf-stay-f" id="rf-stay-f" hidden novalidate>
        <div class="rf-stay-h"><b id="st-what">One night</b> at ${at}</div>
        ${field("st-date", "Check-in date", 'type="date"')}
        <div class="rf-stay-row">${field("st-adults", "Adults", 'type="number" min="1" max="12" value="2" inputmode="numeric"')}${kids ? field("st-children", "Children", 'type="number" min="0" max="8" value="0" inputmode="numeric"') : ""}</div>
        ${field("st-name", "Your name", 'type="text" autocomplete="name"')}
        ${field("st-email", "Email", 'type="email" autocomplete="email" inputmode="email"')}
        ${field("st-phone", "WhatsApp or phone", 'type="tel" autocomplete="tel"')}
        <div class="rf-stay-al" id="st-alert" role="alert" hidden></div>
        <button type="submit" class="rf-btn-lime" id="st-send">Ask for the rate</button>
        <div class="rf-stay-n">${kids ? "" : "Adults only, 18 years and older. "}We reply by email with the rate. Nothing is charged. <a href="#" id="st-wa">Prefer WhatsApp? Send it there instead.</a></div>
      </form>
    </div>`;
}
function stayingNearby(v) {
  if (isLounge(v)) return "";
  if (isResortPass(v)) return passAudience(v) + stayBlock(v);
  const openish = (h) => /^(Open|New|Closing soon)$/.test(h.status);
  const all = RESORT_HOTELS.filter((h) => !samePlace(h, v)).map((h) => ({ h, min: driveMin(h, v) })).filter((r) => r.min != null).sort((a, b) => a.min - b.min || a.h.name.localeCompare(b.h.name));
  const pick = [...all.filter((r) => openish(r.h)), ...all.filter((r) => !openish(r.h))].slice(0, 6).sort((a, b) => a.min - b.min || a.h.name.localeCompare(b.h.name));
  if (!pick.length) return "";
  const region = { trelawny: "falmouth" }[v.area] || v.area, area = AREA_BY_REGION[region];
  return `<div class="rf-near"><h2 class="rf-h3">Staying nearby?</h2><p>Drive times to ${esc(v.short)} from the resorts closest to it.</p>
      <div class="rf-fcs">${pick.map(({ h, min }) => `<a class="rf-fc" href="${BASE}/near/${h.slug}">${esc(disp(h.name))}<small>${esc(driveLabel(min))}</small></a>`).join("")}</div>
      ${area ? `<a class="rf-near-a" href="${BASE}/area/${area.slug}">All of ${esc(cap(area.name))}</a>` : ""}</div>`;
}

/* ---------- booked page ---------- */
function bookedPage(previewState = "") {
  if (LANG === "es") return bookedPageEs();
  return `${head({ title: "Your booking | Golden Experiences", description: "Booking confirmation for your Golden Experiences day out in Jamaica.", pathname: `${BASE}/booked`, noindex: true, bodyClass: "exp exp-booked" })}
<div class="rf-page">
${nav()}
<div class="rf-top rf-strip" aria-hidden="true"></div>
<main class="rf-paper booked wrap" id="booked" data-state="loading">
  <div class="booked-card">
    <div class="state" data-for="loading">${kicker("One moment")}<h1 class="hh">Confirming your booking.</h1><p>Your card has been charged and we're confirming the booking now. This takes a few seconds.</p></div>
    <div class="state" data-for="confirmed" hidden>${kicker("Booked")}<h1 class="hh">You're in.</h1><p>Your booking is confirmed. The confirmation and your voucher are on their way to <b id="bk-email"></b>. Show it on your phone when you arrive.</p><dl class="bk-dl" id="bk-details"></dl><p class="bk-order">Booking reference <b id="bk-ref"></b><span id="bk-order-wrap"> · Park order <b id="bk-order"></b></span></p></div>
    <div class="state" data-for="team" hidden>${kicker("Booked")}<h1 class="hh">You're booked. Details on the way.</h1><p>Your card went through and your place is confirmed. One of our travel professionals is sending your booking details (tickets, meeting point, timings) to <b id="bk-email-t"></b> and your WhatsApp shortly, during working hours. Nothing more to do.</p><dl class="bk-dl" id="bk-details-t"></dl><p class="bk-order">Booking reference <b id="bk-ref-t"></b></p></div>
    <div class="state" data-for="pending" hidden>${kicker("Paid, being confirmed")}<h1 class="hh">Your card went through. We're confirming your places by hand.</h1><p>The park's system didn't answer straight away, so one of our travel professionals is confirming this booking now. You'll have the confirmation by WhatsApp or email within the hour, during working hours. Nothing more to do.</p><dl class="bk-dl" id="bk-details-p"></dl><p class="bk-order">Booking reference <b id="bk-ref-p"></b></p></div>
    <div class="state" data-for="hold" hidden>${kicker("Request received")}<h1 class="hh">Your card isn't charged yet.</h1><p>We're checking with <b data-hold-venue></b> and will email <b data-hold-email></b> shortly, usually within a few hours during working hours.</p></div>
    <div class="state" data-for="hold-booked" hidden>${kicker("Booked")}<h1 class="hh">You're booked.</h1><p><b data-hold-venue></b> has confirmed your pass and your card has been charged. The details are in your email at <b data-hold-email></b>.</p></div>
    <div class="state" data-for="hold-full" hidden>${kicker("Not this time")}<h1 class="hh">That date is full.</h1><p><b data-hold-venue></b> couldn't take you that day, so we released the hold and nothing was charged. We've emailed <b data-hold-email></b> with what we can offer instead.</p></div>
    <div class="state" data-for="hold-closed" hidden>${kicker("Closed")}<h1 class="hh">This request is closed.</h1><p>Nothing was charged. Message us on WhatsApp if you'd like to ask for another date.</p></div>
    <ol class="bk-hold-steps" id="bk-hold-steps-wrap" data-at="2" hidden><li><b>Request sent</b><span>Card held, nothing charged</span></li><li><b>The resort checks the date</b><span>Usually within a few hours</span></li><li><b>You're booked</b><span>Only then is your card charged</span></li></ol>
    <div class="bk-hold-details" id="bk-hold-details" hidden><dl class="bk-dl" id="bk-details-h"></dl><p class="bk-hold-note">Your banking app may show a pending amount. That's the hold, not a charge.</p></div>
    <div class="state" data-for="unknown" hidden>${kicker("Hmm")}<h1 class="hh">We can't find that booking.</h1><p>If you've just paid, give it a minute and refresh. If you closed the payment page before paying, nothing was charged and you can start again.</p></div>
    <div class="bk-btns">${btn("Message us on WhatsApp", wa("Hi Golden Vacation! I've just booked an experience on your website and I have a question. Ref "), "outline", "", "chat", ' id="bk-wa"')}${btn("Back to experiences", `${BASE}/`, "black")}</div>
  </div>
  <form name="exp-bookings" data-netlify="true" netlify-honeypot="bot-field" hidden><input type="text" name="bot-field"><input type="text" name="ref"><input type="text" name="venue"><input type="text" name="product"><input type="text" name="when"><input type="text" name="guests"><input type="text" name="pickup"><input type="text" name="customer"><input type="email" name="email"><input type="text" name="phone"><input type="text" name="total"><input type="text" name="status"><input type="text" name="order"><input type="text" name="note"></form>
  <form name="exp-enquiries" data-netlify="true" netlify-honeypot="bot-field" hidden><input type="text" name="bot-field"><input type="text" name="ref"><input type="text" name="venue"><input type="text" name="product"><input type="text" name="hours"><input type="text" name="rate"><input type="text" name="when"><input type="text" name="guests"><input type="text" name="pickup"><input type="text" name="total"><input type="text" name="hotel"><input type="text" name="page"><input type="text" name="name"><input type="email" name="email"><input type="text" name="phone"><input type="text" name="ship"><input type="text" name="choice"><input type="text" name="cruise"><input type="text" name="type"><input type="text" name="why"><input type="text" name="via"><input type="text" name="lang"><textarea name="note"></textarea><textarea name="message"></textarea></form>
  <form name="exp-alerts" data-netlify="true" hidden><input type="text" name="ref"><input type="text" name="venue"><input type="text" name="product"><input type="text" name="when"><input type="text" name="customer"><input type="text" name="total"><input type="text" name="error"></form>
</main>
${footer()}
</div>
${scripts({ page: "booked", whatsapp: S.whatsapp, ...(previewState ? { previewState } : {}) })}
</body></html>`;
}

/* the Spanish booked page: the same states and ids as the English one (experiences.js fills them in Spanish), without the
   hidden Netlify form definitions, which live on the English page */
function bookedPageEs() {
  return `${head({ title: "Tu reserva | Golden Experiences", description: "Confirmación de tu reserva de excursión en Jamaica con Golden Vacation & Travel.", pathname: `${ES_BASE}/booked`, noindex: true, bodyClass: "exp exp-booked" })}
<div class="rf-page">
${nav()}
<div class="rf-top rf-strip" aria-hidden="true"></div>
<main class="rf-paper booked wrap" id="booked" data-state="loading">
  <div class="booked-card">
    <div class="state" data-for="loading">${kicker("Un momento")}<h1 class="hh">Estamos confirmando tu reserva.</h1><p>El cobro a tu tarjeta ya se hizo y estamos confirmando la reserva. Tarda unos segundos.</p></div>
    <div class="state" data-for="confirmed" hidden>${kicker("Reservado")}<h1 class="hh">¡Listo, ya tienes tu lugar!</h1><p>Tu reserva está confirmada. La confirmación y tu voucher van en camino a <b id="bk-email"></b>. Muéstralos en tu teléfono al llegar.</p><dl class="bk-dl" id="bk-details"></dl><p class="bk-order">Número de reserva <b id="bk-ref"></b><span id="bk-order-wrap"> · Pedido del parque <b id="bk-order"></b></span></p></div>
    <div class="state" data-for="team" hidden>${kicker("Reservado")}<h1 class="hh">Reserva hecha. Los detalles van en camino.</h1><p>El pago pasó y tu lugar está confirmado. Uno de nuestros asesores de viaje te envía los detalles (boletos, punto de encuentro, horarios) a <b id="bk-email-t"></b> y a tu WhatsApp en breve, en horario de oficina. No tienes que hacer nada más.</p><dl class="bk-dl" id="bk-details-t"></dl><p class="bk-order">Número de reserva <b id="bk-ref-t"></b></p></div>
    <div class="state" data-for="pending" hidden>${kicker("Pagado, en confirmación")}<h1 class="hh">El pago pasó. Estamos confirmando tus lugares a mano.</h1><p>El sistema del parque no respondió en el momento, así que uno de nuestros asesores de viaje está confirmando esta reserva ahora. Recibes la confirmación por WhatsApp o correo dentro de una hora, en horario de oficina. No tienes que hacer nada más.</p><dl class="bk-dl" id="bk-details-p"></dl><p class="bk-order">Número de reserva <b id="bk-ref-p"></b></p></div>
    <div class="state" data-for="unknown" hidden>${kicker("Mmm")}<h1 class="hh">No encontramos esa reserva.</h1><p>Si acabas de pagar, espera un minuto y vuelve a cargar la página. Si cerraste la página de pago antes de pagar, no se cobró nada y puedes empezar de nuevo.</p></div>
    <div class="bk-btns">${btn("Escríbenos por WhatsApp", wa("¡Hola Golden Vacation! Acabo de reservar una excursión en su sitio web y tengo una pregunta. Ref "), "outline", "", "chat", ' id="bk-wa"')}${btn("Ver más excursiones", "/jamaica/es/#do", "black")}</div>
  </div>
</main>
${footer()}
</div>
${scripts({ page: "booked", whatsapp: S.whatsapp, lang: "es", t: ES.client || {} })}
</body></html>`;
}

/* ---------- tour partners: operators and people who run excursions send their details to be listed ---------- */
const PT_CSS = `<style>
.partners { padding: 0 var(--pad) 80px; }
.partners .crumbs { padding: 22px 0 0; }
.partners .lead { padding: 0; }
.pt-grid { display: grid; grid-template-columns: minmax(0, 780px) minmax(240px, 340px); gap: 40px; align-items: start; }
.pt-aside { position: sticky; top: 104px; display: flex; flex-direction: column; gap: 14px; padding: 24px; border: 2px solid var(--ink); border-radius: 22px; }
.pt-aside ol { margin: 0; padding: 0; list-style: none; counter-reset: s; display: flex; flex-direction: column; gap: 14px; }
.pt-aside li { counter-increment: s; display: grid; grid-template-columns: 30px 1fr; gap: 10px; font-size: 15px; line-height: 1.45; color: var(--ink-2); }
.pt-aside li::before { content: counter(s); width: 28px; height: 28px; border-radius: 50%; background: var(--gold); color: var(--ink); font-weight: 800; font-size: 14px; display: grid; place-items: center; }
.pt-aside b { color: var(--ink); }
@media (max-width: 980px) { .pt-grid { grid-template-columns: minmax(0, 1fr); } .pt-aside { position: static; } }
.pt-hero { max-width: 780px; margin: 22px 0 30px; display: flex; flex-direction: column; gap: 12px; }
.pt-form { max-width: 780px; display: flex; flex-direction: column; gap: 22px; }
.pt-form fieldset { border: 0; margin: 0; padding: 24px; background: var(--alt); border-radius: 22px; display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.pt-form legend { float: left; width: 100%; padding: 0; font-weight: 800; font-size: 20px; letter-spacing: -.01em; }
.pt-f { display: flex; flex-direction: column; gap: 7px; font-weight: 700; font-size: 14px; }
.pt-f small { font-weight: 500; color: var(--ink-3); }
.pt-f input, .pt-f textarea { font: inherit; font-weight: 500; font-size: 16px; line-height: 1.45; padding: 12px 14px; border: 2px solid var(--line); border-radius: 14px; background: #fff; color: var(--ink); width: 100%; box-sizing: border-box; }
.pt-f input:focus, .pt-f textarea:focus { outline: none; border-color: var(--ink); }
.pt-two { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 16px; }
.pt-q { display: flex; flex-direction: column; gap: 9px; }
.pt-l { font-weight: 700; font-size: 14px; }
.pt-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.pt-chip { position: relative; display: inline-flex; }
.pt-chip input { position: absolute; inset: 0; opacity: 0; margin: 0; cursor: pointer; }
.pt-chip span { display: inline-flex; align-items: center; min-height: 38px; padding: 0 15px; border: 2px solid var(--ink); border-radius: 999px; font-weight: 700; font-size: 14px; background: #fff; }
.pt-chip input:checked + span { background: var(--ink); color: #fff; }
.pt-chip input:focus-visible + span { outline: 3px solid var(--gold); outline-offset: 2px; }
.pt-send { display: flex; flex-direction: column; gap: 10px; align-items: flex-start; }
.pt-send .btn[disabled] { opacity: .6; }
.pt-done { max-width: 780px; margin: 22px 0 8px; display: flex; flex-direction: column; gap: 12px; align-items: flex-start; }
@media (max-width: 640px) { .pt-form fieldset { padding: 18px; border-radius: 18px; } }
</style>`;
function partnersPage() {
  const chipSet = (name, items, type = "checkbox") => `<div class="pt-chips">${items.map((t) => `<label class="pt-chip"><input type="${type}" name="${name}" value="${esc(t)}"><span>${esc(t)}</span></label>`).join("")}</div>`;
  const q = (label, name, items, type) => `<div class="pt-q" role="group" aria-label="${esc(label)}"><span class="pt-l">${esc(label)}</span>${chipSet(name, items, type)}</div>`;
  const field = (label, name, attrs = "", hint = "") => `<label class="pt-f"><span>${esc(label)}${hint ? ` <small>${esc(hint)}</small>` : ""}</span><input name="${name}" ${attrs}></label>`;
  const ptDesc = "Run tours, boat trips or an attraction in Jamaica? Send us your details to be listed on Golden Experiences and sold to visitors, cruise passengers and locals.", ptUrl = `${S.origin}${BASE}/partners`;
  const ptLd = [
    { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "Home", item: `${S.origin}/` }, { "@type": "ListItem", position: 2, name: "Golden Experiences", item: `${S.origin}${BASE}/` }, { "@type": "ListItem", position: 3, name: "List your tours", item: ptUrl }] },
    { "@context": "https://schema.org", "@type": "WebPage", "@id": `${ptUrl}#webpage`, url: ptUrl, name: "List your tours with Golden Experiences", description: ptDesc, inLanguage: "en", isPartOf: { "@id": `${S.origin}/#website` }, publisher: { "@id": `${S.origin}/#organization` } },
  ];
  return `${head({ title: "List your tours with Golden Experiences | Jamaica tour operators", description: ptDesc, pathname: `${BASE}/partners`, image: X.venues[0].photos[0].file, jsonld: ptLd, bodyClass: "exp exp-partners" })}
${PT_CSS}
<div class="rf-page">
${nav()}
<div class="rf-top rf-strip" aria-hidden="true"></div>
<main class="rf-paper partners wrap">
<nav class="crumbs" aria-label="Breadcrumb"><a href="${BASE}/">Golden Experiences</a><span>/</span><span>List your tours</span></nav>
<section class="pt-hero" id="pt-top">
  ${kicker("For tour operators")}
  <h1 class="hh">List your tours with Golden Experiences.</h1>
  <p class="lead">We sell days out across Jamaica to visitors, cruise passengers and locals, at published prices and with hotel pickup where it runs. Send us what you run and our team will get back to you on WhatsApp or by email.</p>
</section>
<div class="pt-grid">
<form class="pt-form" id="pt-form" name="tour-partners" method="POST" data-netlify="true" netlify-honeypot="bot-field" action="${BASE}/partners?sent=1">
  <input type="hidden" name="form-name" value="tour-partners"><input type="hidden" name="ref" id="pt-ref" value="">
  <p hidden><label>Leave this empty <input name="bot-field"></label></p>
  <fieldset><legend>Your business</legend>
    <div class="pt-two">${field("Business name", "business", 'required autocomplete="organization"')}${field("Your name", "name", 'required autocomplete="name"')}</div>
    <div class="pt-two">${field("WhatsApp or phone", "phone", 'type="tel" required autocomplete="tel" placeholder="876 555 0123"')}${field("Email", "email", 'type="email" required autocomplete="email" placeholder="you@yourbusiness.com"')}</div>
    ${field("Website or Instagram", "website", 'placeholder="instagram.com/yourtours"', "optional")}
  </fieldset>
  <fieldset><legend>What you run</legend>
    ${q("What you offer", "offers", ["Tours", "Excursions", "Attraction or park", "Boat trips", "Day passes", "Transport", "Something else"])}
    ${q("Where", "areas", ["Negril", "Hanover", "Montego Bay", "Trelawny", "Ocho Rios and Runaway Bay", "South Coast", "Kingston", "Portland", "Island-wide"])}
    <label class="pt-f"><span>Your tours</span><textarea name="tours" rows="6" required placeholder="Each tour's name, how long it runs, what's included, and your adult and child prices"></textarea></label>
    ${q("Hotel pickup", "pickup", ["Yes", "Some areas", "No"], "radio")}
  </fieldset>
  <fieldset><legend>Working together</legend>
    ${q("TPDCo licence", "tpdco", ["Yes", "In progress", "No"], "radio")}
    ${q("Public liability insurance", "insurance", ["Yes", "No"], "radio")}
    ${q("How you work with agents", "rates", ["Net rates", "Commission", "Not sure yet"], "radio")}
    ${q("Booking system", "system", ["Rezdy", "FareHarbor", "Bokun", "Another one", "None"], "radio")}
  </fieldset>
  <div class="pt-send"><button class="btn btn-black btn-lg" type="submit">Send my details${icon("arrow", 18, 2.4)}</button><p class="pf-hint" id="pt-msg">We only use these details to talk to you about listing your tours.</p></div>
</form>
<aside class="pt-aside" aria-label="What happens next">${kicker("What happens next")}<ol>
  <li><span><b>We read what you run</b> and check it fits what our guests ask us for.</span></li>
  <li><span><b>We call or WhatsApp you</b> to agree rates, pickup and how bookings reach you.</span></li>
  <li><span><b>Your tours go on Golden Experiences</b> with your photos and published prices.</span></li>
</ol></aside>
</div>
<section class="pt-done" id="pt-done" hidden>${kicker("Sent")}<h2 class="hh">Thanks. We have your details.</h2><p class="lead">Your reference is <b id="pt-ref-out">on its way to your email</b>. Our team will be in touch on WhatsApp or by email.</p>${btn("Back to Golden Experiences", `${BASE}/`, "outline", "", "arrow")}</section>
</main>
${footer()}
</div>
${scripts({ page: "partners", whatsapp: S.whatsapp })}
<script>(function () {
  var f = document.getElementById("pt-form"), done = document.getElementById("pt-done"), out = document.getElementById("pt-ref-out");
  if (!f) return;
  var ref = "GV-PTN-" + Math.random().toString(36).slice(2, 6).toUpperCase();
  document.getElementById("pt-ref").value = ref;
  function shown(r) { f.hidden = true; var a = document.querySelector(".pt-aside"); if (a) a.hidden = true; done.hidden = false; if (r) out.textContent = r; }
  if (/[?&]sent=1/.test(location.search)) shown("");
  f.addEventListener("submit", function (e) {
    if (!f.checkValidity()) return;
    e.preventDefault();
    var body = new URLSearchParams(), multi = {};
    new FormData(f).forEach(function (v, k) { if (k === "offers" || k === "areas") (multi[k] = multi[k] || []).push(v); else body.append(k, v); });
    Object.keys(multi).forEach(function (k) { body.append(k, multi[k].join(", ")); });
    var b = f.querySelector("button[type=submit]"), m = document.getElementById("pt-msg");
    b.disabled = true;
    fetch("/", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: body.toString() })
      .then(function (r) { if (!r.ok) throw new Error(r.status); shown(ref); window.scrollTo({ top: 0, behavior: "smooth" }); })
      .catch(function () { b.disabled = false; m.textContent = "That didn't send. Check your connection and try again, or message us on WhatsApp."; m.classList.add("bad"); });
  });
})();</script>
</body></html>`;
}

/* ---------- the shore excursions page ----------
   /experiences/shore-excursions: one page for guests in port for the day, and the landing page for cruise searches and ads.
   The guest taps their port and, if they know it, their all-aboard time; the page shows only the days out that get them back
   to the pier in time (an hour before all-aboard, or SHIP.backBy when they haven't said), worked out with the same ship-day
   facts as the tour pages and the checkout (shipDayOf, shipTier, the drive from each port). Hana's pick of 22 Dec 2026: the
   tabs layout (Top picks, Tours, Resort day passes), questions always on show below. The page script is /assets/shore.js. */
const SHORE_STAMP = crypto.createHash("md5").update(["public/assets/shore.css", "public/assets/shore.js"].map((f) => fs.readFileSync(path.join(ROOT, f), "utf8")).join("\n")).digest("hex").slice(0, 8);
const SHORE_ARRIVE = [[0, "Not sure"], [7 * 60, "7am"], [8 * 60, "8am"], [9 * 60, "9am"], [10 * 60, "10am"], [11 * 60, "11am"], [12 * 60, "Noon or later"]];
const SHORE_HERO = { "montego-bay-cruise-port": "iberostar-waves-rose-hall", "falmouth-cruise-port": "jamwest-braco", "ocho-rios-cruise-port": "mystic-mountain" };
const SHORE_ABOARD = [[0, "Not sure yet"], [16 * 60, "4:00pm"], [17 * 60, "5:00pm"], [18 * 60, "6:00pm"], [19 * 60, "7:00pm or later"]];
function shoreData() {
  const ports = X.ports || [];
  const venues = X.venues.filter(isDayOut).map((v) => {
    const ph = cardPhoto(v);
    const drive = Object.fromEntries(ports.map((pt) => [pt.slug, driveMin(pt, v)]));
    const products = v.products.filter(live).filter((p) => p.visitor && p.visitor.usd != null).map((p) => {
      const s = shipDayOf(p, v);
      const range = String(p.hours || "").match(/(\d{1,2}(?::\d{2})?\s*(?:am|pm))\s*to\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm))/i);
      const close = range ? clockMins(range[2]) : null;
      return { id: p.id, name: p.name, usd: p.visitor.usd, hours: noDash(p.hours || ""), starts: s.starts, mins: s.mins, flex: s.flex ? 1 : 0, no: s.no ? 1 : 0, ...(s.open != null ? { open: s.open } : {}), ...(close != null && s.starts.length && close > s.starts[0] ? { close } : {}) };
    }).filter((p) => !p.no);
    return { slug: v.slug, name: v.name, pass: v.panel === "pass" ? 1 : 0, booking: v.booking, sd: v.shipDay === false ? 0 : 1, img: img(ph.file), alt: ph.alt,
      chips: (v.chips || []).slice(0, 2), adults: v.adultsOnly ? 1 : 0, closed: (v.facts || []).find((f) => /^closed /i.test(f)) || "", drive, products,
      ...(v.closedWeekdays && v.closedWeekdays.length ? { cw: v.closedWeekdays } : {}), ...(v.blackout && v.blackout.length ? { bo: v.blackout } : {}), ...(v.shoreLead ? { lead: v.shoreLead } : {}) };
  }).filter((v) => v.products.length && v.sd === 1); /* a day out that is never offered on a ship day stays off the page altogether (Hana, 22 Dec 2026) */
  const heroes = Object.fromEntries(ports.map((pt) => { const hv = venueBySlug[SHORE_HERO[pt.slug]] || venueBySlug["mystic-mountain"]; const ph = hv.photos[0]; return [pt.slug, { img: img(ph.file), alt: ph.alt }]; }));
  return { sd: SHIP_CFG, rate: S.jmdRate, wa: S.whatsapp, base: BASE, aboard: SHORE_ABOARD, arrive: SHORE_ARRIVE, heroes, ports: ports.map((pt) => ({ slug: pt.slug, name: pt.name.replace(/ cruise port$/i, ""), region: pt.region })), venues };
}
function shorePage() {
  const D = shoreData();
  const vb = (s) => venueBySlug[s];
  const firstPort = D.ports[0].slug;
  const hero = D.heroes[firstPort];
  const backBy = SHIP.backBy;
  /* the same list the page script draws, written into the page for search engines, AI readers and guests without scripts:
     for each port, every day out that fits the usual ship day (leave the pier at SHIP.arrive, back by SHIP.backBy), cheapest option first */
  const glance = D.ports.map((pt) => {
    const P = (X.ports || []).find((x) => x.slug === pt.slug);
    const rows = X.venues.filter((v) => D.venues.some((d) => d.slug === v.slug)).map((v) => {
      const d = driveMin(P, v); if (d == null || shipTier(v, d) !== "ok") return null;
      const fit = v.products.filter(live).filter((p) => p.visitor && p.visitor.usd != null && productFits(p, v, d));
      if (!fit.length) return null;
      return { v, d, from: Math.min(...fit.map((p) => p.visitor.usd)), pass: v.panel === "pass" };
    }).filter(Boolean).sort((a, b) => a.d - b.d);
    return { pt, rows };
  });
  const glanceHtml = glance.map(({ pt, rows }) => `<details class="sh-gl-port"><summary><h3>From the ${esc(pt.name)} cruise port</h3><span>${rows.length} days out</span>${icon("chev", 18, 2.6)}</summary><ul>${rows.map((r) => `<li><a href="${BASE}/${r.v.slug}?hotel=${pt.slug}">${esc(r.v.name)}</a><span>${r.pass ? "Resort day pass" : "Tour"}, ${esc(driveLabel(r.d))} from the pier, from ${usd(r.from)}</span></li>`).join("")}</ul></details>`).join("");
  const listLd = { "@context": "https://schema.org", "@type": "ItemList", name: "Shore excursions from Jamaica's cruise ports", itemListElement: [...new Map(glance.flatMap(({ rows }) => rows).map((r) => [r.v.slug, r])).values()].map((r, i) => ({ "@type": "ListItem", position: i + 1, item: { "@type": "TouristTrip", name: r.v.name, url: `${S.origin}${BASE}/${r.v.slug}`, description: noDash(r.v.card || r.v.blurb || ""), offers: { "@type": "Offer", price: r.from, priceCurrency: "USD", url: `${S.origin}${BASE}/${r.v.slug}` } } })) };
  const qs = [
    ["How much time do I need?", `Every day out on this page has you back at the pier an hour before all-aboard, with the drive both ways counted and ${SHIP_CFG.buf} minutes extra on the way back for traffic. If you don't tell us your all-aboard time, we plan to have you back by ${backBy}. If you don't tell us when your ship docks, we plan for leaving the pier at ${SHIP.arrive}, and otherwise ${SHIP_CFG.offShip} minutes after it docks.`],
    ["Can I cancel?", "Yes. Cancel 72 hours or more before and you get a full refund. If the weather stops a boat trip, we rebook or refund."],
    ["What if my ship's times change?", "Message us on WhatsApp with the new times and we'll see what we can move before the day."],
    ["Why are resort passes a request?", "Resorts only let in so many day guests, so we check your date first and you hear back before your ship day."],
    ["Can children come?", "Many days out take children. Each one's own page shows who can come and the children's price. Poko Loko and the adults-only resorts take guests 18 and over."],
    ["Which cruise ports do you cover?", `${andList(D.ports.map((p) => p.name))}. Pick yours at the top of the page and only the days out that fit your ship day show.`],
  ];
  const ask = wa("Hi Golden Vacation! I'm in port in Jamaica for the day and I'd like help choosing a day out. Ref GV-EXP-SHORE");
  const jsonld = [
    { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "Golden Vacation & Travel", item: S.origin }, { "@type": "ListItem", position: 2, name: "Golden Experiences", item: `${S.origin}${BASE}/` }, { "@type": "ListItem", position: 3, name: "Shore excursions", item: `${S.origin}${BASE}/shore-excursions` }] },
    orgNode(S),
    faqLd(qs),
    listLd,
  ];
  const portChips = D.ports.map((p, i) => `<button type="button" class="sh-chip" data-port="${p.slug}" aria-pressed="${i === 0}">${esc(p.name)} <small class="sh-cnt"></small></button>`).join("");
  const aboardChips = SHORE_ABOARD.map(([m, l], i) => `<button type="button" class="sh-chip" data-aboard="${m}" aria-pressed="${i === 0}">${esc(l)}</button>`).join("");
  const arriveChips = SHORE_ARRIVE.map(([m, l], i) => `<button type="button" class="sh-chip" data-arrive="${m}" aria-pressed="${i === 0}">${esc(l)}</button>`).join("");
  const faqs = qs.map(([q, a], i) => `<details${i === 0 ? " open" : ""}><summary>${esc(q)}${icon("chev", 20, 2.6)}</summary><p>${esc(a)}</p></details>`).join("\n");
  return `${head({ title: "Jamaica shore excursions | Back at the pier before all-aboard | Golden Experiences", description: `Shore excursions from the Ocho Rios, Falmouth and Montego Bay cruise ports. Pick your port and all-aboard time and see only the tours and resort day passes that get you back to the pier in time.`, pathname: `${BASE}/shore-excursions`, image: (venueBySlug[SHORE_HERO[firstPort]] || venueBySlug["mystic-mountain"]).photos[0].file, jsonld, bodyClass: "exp exp-shore", word: true })}
<link rel="stylesheet" href="${ASSETS}/shore.css?v=${SHORE_STAMP}">
<div class="rf-page">
${nav()}
<main class="sh">
<section class="rf-top sh-top" aria-labelledby="sh-h1">
  <div class="rf-w sh-in">
    <nav class="sh-crumbs" aria-label="Breadcrumb"><a href="${BASE}/">Golden Experiences</a><span>/</span><span>Shore excursions</span></nav>
    <div class="sh-hero">
      <div>
        <h1 class="sh-h1" id="sh-h1"><span class="sh-kick">In port for the day?</span> <span class="rf-word sh-word" style="--em:5">SHORE</span> <span class="sh-name">All ashore. Back before the horn.</span></h1>
        <p class="sh-lead">Only days out that get you back to the pier an hour before all-aboard.</p>
      </div>
      <div class="sh-pic">
        <span class="rf-ring sh-ring" aria-hidden="true"></span>
        <div class="sh-frame"><img id="sh-hero" src="${hero.img}" alt="${esc(hero.alt)}" loading="eager" decoding="async"></div>
        <p class="sh-sticker" id="sh-sticker" aria-live="polite"><b></b><small></small></p>
      </div>
    </div>
    <div class="sh-box">
      <div class="sh-grp"><span class="sh-lab" id="sh-port-l">Your port</span><div class="sh-chips" role="group" aria-labelledby="sh-port-l">${portChips}</div></div>
      <div class="sh-grp sh-grp-date"><label class="sh-lab" for="sh-date">Ship day</label><input type="date" id="sh-date" class="sh-date" min="${TODAY}" aria-describedby="sh-date-h"><small class="sh-hint" id="sh-date-h">Optional. We hide anything closed that day.</small></div>
      <div class="sh-grp"><span class="sh-lab" id="sh-arrive-l">Ship docks at</span><div class="sh-chips" role="group" aria-labelledby="sh-arrive-l">${arriveChips}</div></div>
      <div class="sh-grp"><span class="sh-lab" id="sh-aboard-l">All-aboard time</span><div class="sh-chips" role="group" aria-labelledby="sh-aboard-l">${aboardChips}</div></div>
      <a class="sh-find" href="#sh-tabs" data-find>Find my day out${icon("arrow", 18, 2.4)}</a>
    </div>
    <ul class="sh-trust" aria-label="Our promise">
      <li>${icon("check", 15, 2.8)}Back at the pier an hour before all-aboard</li>
      <li>${icon("check", 15, 2.8)}Full refund if you cancel 72 hours ahead</li>
      <li>${icon("check", 15, 2.8)}IATA-accredited travel agency in Jamaica</li>
      <li><a href="${ask}" data-where="shore-trust">${icon("check", 15, 2.8)}Real people on WhatsApp<span aria-hidden="true">${icon("arrow", 15, 2.4)}</span></a></li>
    </ul>
  </div>
</section>

<div class="rf-w sh-body">
  <div class="sh-tabs" id="sh-tabs" role="tablist" aria-label="What to show">
    <button type="button" role="tab" class="sh-tab" data-tab="top" aria-selected="true">Top picks <span></span></button>
    <button type="button" role="tab" class="sh-tab" data-tab="tours" aria-selected="false">Tours <span></span></button>
    <button type="button" role="tab" class="sh-tab" data-tab="passes" aria-selected="false">Resort day passes <span></span></button>
  </div>
  <section class="sh-panel" aria-live="polite">
    <h2 class="sh-h2" id="sh-h2">Top days out.</h2>
    <p class="sh-sub" id="sh-sub"></p>
    <div class="sh-grid" id="sh-grid"></div>
    <div class="sh-empty" id="sh-empty" hidden><b>Nothing fits this time.</b><span>Try a later all-aboard time above, or <a href="${ask}">ask us on WhatsApp</a>.</span></div>
    <noscript><p class="sh-sub">Turn on JavaScript to see the days out that fit your ship day, or <a href="${BASE}/">see every day out</a>.</p></noscript>
  </section>
  <section class="sh-sheet" aria-labelledby="sh-q-h">
    <div class="sh-not" id="sh-not" hidden><h2 class="sh-h3">Not on this ship day</h2><ul id="sh-not-list"></ul><p>A later all-aboard time can open more up. Try one of the times above.</p></div>
    <h2 class="sh-h3" id="sh-q-h">Before your ship day</h2>
    <div class="sh-qa">${faqs}</div>
  </section>
  <section class="sh-glance" aria-labelledby="sh-gl-h">
    <h2 class="sh-h3" id="sh-gl-h">Every day out, by cruise port</h2>
    <p class="sh-sub">With the usual ship day: off the ship by ${esc(SHIP.arrive)} and back at the pier by ${esc(backBy)}. Pick your times above for your own day.</p>
    <div class="sh-gl">${glanceHtml}</div>
  </section>
</div>
</main>
${footer()}
</div>
<div class="sh-mbar" id="sh-mbar"><span></span><a href="#sh-tabs" data-find>Find my day out</a></div>
<script>window.GV_SHORE=${JSON.stringify(D)};</script>
${scripts({ page: "shore", whatsapp: S.whatsapp })}
<script src="${ASSETS}/shore.js?v=${SHORE_STAMP}" defer></script>
</body></html>`;
}

/* ---------- write ---------- */
const pages = [
  ["public/experiences/index.html", hubPage(), "hub"],
  ...X.venues.map((v) => [`public/experiences/${v.slug}.html`, venuePage(v), v.slug]),
  ["public/experiences/booked.html", bookedPage(), "booked"],
  ["public/experiences/partners.html", partnersPage(), "partners"],
  ["public/experiences/shore-excursions.html", shorePage(), "shore"],
  ...(BUNDLE ? [["public/experiences/booked-team.html", bookedPage("team"), "booked-team"]] : []),
  ...NEAR_HOTELS.map((h) => [`public/experiences/near/${h.slug}.html`, nearPage(h), `near-${h.slug}`]),
  ...AREA_PAGES.map((a) => [`public/experiences/area/${a.slug}.html`, areaPage(a), `area-${a.slug}`]),
];
/* the Spanish copies, written with LANG set to "es" (not in the single-file preview) */
if (ES && !BUNDLE) {
  LANG = "es";
  try {
    for (const v of X.venues.filter((x) => hasEs(x.slug))) pages.push([`public/experiences/es/${v.slug}.html`, venuePage(esVenue(v)), `es-${v.slug}`]);
    pages.push(["public/experiences/es/booked.html", bookedPage(), "es-booked"]);
  } finally { LANG = "en"; }
}

if (!BUNDLE) {
  for (const [rel, html] of pages) {
    const f = path.join(ROOT, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, html);
    console.log("wrote", rel, `${(html.length / 1024).toFixed(0)}K`);
  }
  /* the functions get the catalogue as a plain module: Netlify's bundler turns the .mjs functions into CommonJS, where
     import.meta.url is empty and JSON imports are not guaranteed, so a generated module is the one shape that works everywhere */
  const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));
  const dataModule = `/* Generated by scripts/build-experiences.mjs from data/experiences.json, data/rezdy-map.json and data/tripadvisor-map.json.
   Do not edit by hand: change the JSON and rerun the build. */
export const DATA = ${JSON.stringify(X)};
export const REZDY_MAP = ${JSON.stringify(readJson("data/rezdy-map.json"))};
export const TA_MAP = ${JSON.stringify(readJson("data/tripadvisor-map.json"))};
/* ship days: the settings in minutes, each port's region, and the start/duration facts the build reads from every product's times and hours */
/* the Spanish names the functions show a guest who booked on a Spanish page (the team's copies stay English) */
export const ES_NAMES = ${JSON.stringify(Object.fromEntries([...ES_SLUGS].map((slug) => { const v = venueBySlug[slug], e = ES.venues[slug] || {}, ep = e.products || {}; return [slug, { products: Object.fromEntries(v.products.map((p) => [p.id, (ep[p.id] || {}).name || p.name])), choices: Object.assign({}, ...v.products.map((p) => ((ep[p.id] || {}).choose || {}).labels || {})), fixed: Object.fromEntries(v.products.filter((p) => p.choose && p.choose.fixed).map((p) => [p.id, ((ep[p.id] || {}).choose || {}).fixed || p.choose.fixed])), pickups: Object.fromEntries((v.pickups || []).map((pk) => [pk.key, (e.pickups || {})[pk.key] || pk.label])) }]; })))};
export const SHIP = ${JSON.stringify({ settings: SHIP_CFG, ports: Object.fromEntries((X.ports || []).map((pt) => [pt.slug, { name: pt.name, region: pt.region }])), products: Object.fromEntries(X.venues.flatMap((v) => v.products.filter(live).map((p) => [`${v.slug}:${p.id}`, shipDayOf(p, v)]))), venues: Object.fromEntries(X.venues.map((v) => [v.slug, v.shipDay === false ? 0 : 1])) })};
`;
  fs.writeFileSync(path.join(ROOT, "netlify/functions/_exp-data.mjs"), dataModule);
  console.log("wrote netlify/functions/_exp-data.mjs", `${(dataModule.length / 1024).toFixed(0)}K`);
  /* sitemap: the section's indexable pages. Every earlier experiences entry is found by its address and replaced in
     place, so a missing marker can never double the list. The smaller hotels' near pages are not listed: they redirect. */
  const smPath = path.join(ROOT, "public/sitemap.xml");
  if (fs.existsSync(smPath)) {
    const urls = [[`${BASE}/`, "0.8"], [`${BASE}/shore-excursions`, "0.8"], [`${BASE}/partners`, "0.4"], ...X.venues.map((v) => [`${BASE}/${v.slug}`, "0.7"]), ...X.venues.filter((v) => hasEs(v.slug)).map((v) => [`${ES_BASE}/${v.slug}`, "0.6"]), ...AREA_PAGES.map((a) => [`${BASE}/area/${a.slug}`, "0.7"]), ...NEAR_HOTELS.map((h) => [`${BASE}/near/${h.slug}`, "0.6"])];
    const entries = urls.map(([u, pr]) => `<url>\n  <loc>${S.origin}${u}</loc>\n  <lastmod>${TODAY}T00:00:00+00:00</lastmod>\n  <priority>${pr}</priority>\n</url>`).join("\n\n");
    const block = `<!-- experiences -->\n${entries}\n<!-- /experiences -->\n`;
    const urlRe = new RegExp(`<url>\\s*<loc>${S.origin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}${BASE}[/?][^<]*</loc>[\\s\\S]*?</url>\\s*`, "g");
    let placed = false;
    let sm = fs.readFileSync(smPath, "utf8").replace(/<!-- \/?experiences -->\s*/g, "").replace(urlRe, () => (placed ? "" : ((placed = true), "@@EXPERIENCES@@\n")));
    sm = placed ? sm.replace("@@EXPERIENCES@@\n", `${block}\n`) : sm.replace(/\s*<\/urlset>\s*$/, `\n\n${block}\n</urlset>\n`);
    fs.writeFileSync(smPath, sm);
    console.log("sitemap:", urls.length, "experiences urls");
  }
  const rdPath = path.join(ROOT, "public/_redirects");
  if (fs.existsSync(rdPath)) {
    const lines = SMALL_HOTELS.filter((h) => AREA_BY_REGION[h.region]).map((h) => `${BASE}/near/${h.slug}  ${BASE}/area/${AREA_BY_REGION[h.region].slug}  301!`);
    const block = `# Smaller hotels, villas and guesthouses: their near pages fold into their area page (written by scripts/build-experiences.mjs)\n${lines.join("\n")}\n# /smaller hotels\n`;
    const rd = fs.readFileSync(rdPath, "utf8").replace(/\n*# Smaller hotels, villas and guesthouses[\s\S]*?# \/smaller hotels\n?/, "\n").replace(/\s*$/, "\n");
    fs.writeFileSync(rdPath, `${rd}\n${block}`);
    console.log("redirects:", lines.length, "smaller hotels to their area pages");
  }
  if (ES_MISSING.size) console.warn(`SPANISH TEXT MISSING (shown in English on the Spanish pages): ${[...ES_MISSING].join(" | ")}`);
  const missing = [...usedImages].filter((f) => !fs.existsSync(path.join(IMG_DIR, f)));
  if (missing.length) console.warn("MISSING IMAGES:", missing.join(", "));
  const expired = X.venues.flatMap((v) => v.products.filter((p) => !live(p)).map((p) => `${v.slug}/${p.id}`));
  if (expired.length) console.log("expired, left out:", expired.join(", "));
} else {
  /* one file, every page inside, a hash router switches between them; images inline (card size where one exists) */
  const css = ["public/getaways/assets/getaways.css", "public/assets/home.css", "public/assets/experiences.css", "public/assets/near.css"].map((f) => fs.readFileSync(path.join(ROOT, f), "utf8")).join("\n");
  const js = ["public/getaways/assets/getaways.js", "public/assets/home.js", "public/assets/experiences.js"].map((f) => fs.readFileSync(path.join(ROOT, f), "utf8")).join("\n");
  const stripHead = (html) => html.replace(/^[\s\S]*?<body[^>]*>/, "").replace(/<\/body><\/html>\s*$/, "");
  const cfgOf = (html) => { const m = html.match(/<script>window\.GV_EXP=(\{[\s\S]*?\});<\/script>/); return m ? m[1] : "{}"; };
  const bodyClassOf = (html) => { const m = html.match(/<body class="([^"]*)"/); return m ? m[1] : ""; };
  pages.sort((a, b) => (/^(near|area)-/.test(b[2]) ? 1 : 0) - (/^(near|area)-/.test(a[2]) ? 1 : 0));
  /* the preview's page menu: every hotel A to Z, then the cruise ports, the areas, and the tours and other pages */
  const pvLabel = (key) => key === "hub" ? "Experiences hub" : key === "booked" ? "After paying (JamWest)" : key === "booked-team" ? "After paying (other tours)" : key === "partners" ? "Tour partners" : key.startsWith("near-") ? HOTELS.find((h) => h.slug === key.slice(5)).name : key.startsWith("area-") ? cap(AREA_PAGES.find((a) => a.slug === key.slice(5)).name) : venueBySlug[key] ? venueBySlug[key].name : key;
  const pvMenu = () => {
    const keys = pages.map((x) => x[2]);
    const group = (label, list) => (list.length ? `<optgroup label="${esc(label)}">${list.map((k) => `<option value="${k}">${esc(pvLabel(k))}</option>`).join("")}</optgroup>` : "");
    const near = keys.filter((k) => k.startsWith("near-") && !HOTELS.find((h) => h.slug === k.slice(5)).port).sort((a, b) => pvLabel(a).localeCompare(pvLabel(b)));
    const ports = keys.filter((k) => k.startsWith("near-") && HOTELS.find((h) => h.slug === k.slice(5)).port);
    return group("Things to do near a hotel (A to Z)", near) + group("From a cruise port", ports) + group("Areas", keys.filter((k) => k.startsWith("area-"))) + group("Tours and other pages", keys.filter((k) => !/^(near|area)-/.test(k)));
  };
  const lead = pages.findIndex((x) => x[2] === "hub"); // the preview opens on the Experiences page itself
  if (lead > 0) pages.unshift(...pages.splice(lead, 1));
  const firstKey = pages[0][2];
  const sections = pages.map(([rel, html, key]) => {
    let inner = stripHead(html).replace(/<script>window\.GV_EXP=[\s\S]*?<\/script>\s*/, "").replace(/<script src="[^"]*" defer><\/script>\s*/g, "");
    return `<section class="pv-page" id="pv-${key}" data-body="${bodyClassOf(html)}" data-cfg='${cfgOf(html).replace(/'/g, "&#39;")}' hidden>${inner}</section>`;
  }).join("\n");
  let html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Golden Experiences preview</title>
<meta name="robots" content="noindex,nofollow">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@100,400;100,500;100,600;100,700;110,800;110,900&display=swap">
<style>${css}
:root{box-sizing:border-box;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}
html{scroll-padding-top:env(safe-area-inset-top,0px)}
.nr-jump{top:env(safe-area-inset-top,0px)}
.pv-bar{position:relative;z-index:50;display:flex;gap:10px;align-items:center;padding:8px 14px;background:#F2B93B;color:#0E0F0E;font:800 13px/1.2 Archivo,system-ui,sans-serif}
.pv-bar select{font:inherit;padding:6px 8px;border-radius:8px;border:2px solid #0E0F0E;background:#fff;max-width:60vw}
.pv-bar span{opacity:.75;font-weight:600}</style>
<script>window.GV_CONFIG=${JSON.stringify({ base: BASE, whatsapp: S.whatsapp, jmdRate: S.jmdRate, preview: true })};</script>
</head>
<body class="exp">
<div class="pv-bar"><b>PREVIEW</b><select id="pv-pick" aria-label="Page">${pvMenu()}</select><span>Nothing here is live. Site links open goldenvacays.com in a new tab.</span></div>
<div id="pv-root">${sections}</div>
<script>${js}</script>
<script>
(function(){
  var pages=Array.prototype.slice.call(document.querySelectorAll('.pv-page'));
  var pick=document.getElementById('pv-pick');
  function show(key){
    var el=document.getElementById('pv-'+key)||document.getElementById('pv-hub'); key=el.id.slice(3);
    pages.forEach(function(p){p.hidden=(p!==el);});
    el.className='pv-page '+(el.getAttribute('data-body')||'exp');
    try{window.GV_EXP=JSON.parse(el.getAttribute('data-cfg')||'{}');}catch(e){window.GV_EXP={};}
    pick.value=key; window.scrollTo(0,0);
    if(window.GV_EXP_INIT) window.GV_EXP_INIT(el);
  }
  pick.addEventListener('change',function(){location.hash='#'+pick.value;});
  window.addEventListener('hashchange',function(){show((location.hash||'#hub').slice(1));});
  document.addEventListener('click',function(e){var a=e.target.closest('a');if(!a)return;var h=a.getAttribute('href')||'';
    var m=h.match(/^\\/experiences\\/(near\\/|area\\/)?([a-z0-9-]+)\\/?(\\?[^#]*)?(#.*)?$/); if(h.indexOf('/experiences/')===0&&!m){e.preventDefault();location.hash='#hub';return;}
    if(m){var key=(m[1]==='near/'?'near-':m[1]==='area/'?'area-':'')+m[2]; if(document.getElementById('pv-'+key)){e.preventDefault();location.hash='#'+key;return;} if(m[1]){a.setAttribute('target','_blank');a.href='${S.origin}'+h;return;} e.preventDefault();location.hash='#hub';return;}
    if(h.charAt(0)==='/'){a.setAttribute('target','_blank');a.href='${S.origin}'+h;}
  });
  show((location.hash||'#${firstKey}').slice(1));
})();
</script>
</body></html>`;
  html = html.replace(/ srcset="[^"]*"/g, "").replace(/ sizes="[^"]*"/g, "");
  /* images once each: a map of data URIs, wired to the img tags on load (the same photo appears on many pages) */
  const imgMap = {};
  for (const f of usedImages) {
    const p = path.join(IMG_DIR, f);
    const sp = path.join(IMG_DIR, small(f));
    const use = fs.existsSync(sp) ? sp : p;
    if (!fs.existsSync(use)) continue;
    const key = path.basename(use);
    imgMap[key] = `data:image/jpeg;base64,${fs.readFileSync(use).toString("base64")}`;
    html = html.split(`src="${IMG}/${f}"`).join(`data-gvimg="${key}"`);
  }
  html = html.replace("</body></html>", `<script>(function(){var M=${JSON.stringify(imgMap)};document.querySelectorAll('[data-gvimg]').forEach(function(i){i.src=M[i.getAttribute('data-gvimg')]||'';i.removeAttribute('loading');});})();</script></body></html>`);
  let out = html;
  if (ARTIFACT) out = html.replace(/^<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1(, viewport-fit=cover)?">\n/, "").replace(/<\/head>\n<body class="exp">/, '<div class="exp">').replace(/<\/body><\/html>$/, "</div>");
  fs.writeFileSync(BUNDLE, out);
  console.log("wrote", BUNDLE, `${(out.length / 1024).toFixed(0)}K`);
}
