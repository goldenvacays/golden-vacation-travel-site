/* Resort day passes on a card hold (Version A, picked by Hana on 22 Dec 2026).
   The guest asks for a pass on the page and gives a card on Stripe's page. Nothing is charged: the card is held (a manual-capture
   PaymentIntent) and saved to a Stripe customer. The team asks the resort, then in Golden Office either confirms (we capture the hold,
   or charge the saved card if the 7-day hold has lapsed) or says the date is full (we release the hold and email the guest one or two
   nearby passes at about the same price; one tap asks that resort with the same card).

   Stripe is the record: every request is a PaymentIntent with metadata kind=daypass, so nothing else needs a database.
     dp_status  REQUESTED | CONFIRMED | FULL | SWITCHED | CANCELLED
     dp_conf    the resort's confirmation number, typed by the team
     dp_by      who in the team confirmed or declined (as Golden Office sends it)
     dp_next    the ref of the request a guest switched to from a "full" email
     dp_from    the ref of the request this one came from
   Used by exp-hold (start), exp-webhook (card given), exp-status (guest's page), exp-pass-admin (Golden Office) and exp-pass-switch
   (the guest's "Ask this one" link). */
import crypto from "node:crypto";
import { DATA } from "./_exp-data.mjs";
import { SITE, stripe, usd, longDate, todayJamaica, findVenue, findProduct, visitorTotal, dateProblem, isLive, netlifyForm } from "./_exp-shared.mjs";

export const HOLD_DAYS = 7; // Stripe keeps an online card hold about 7 days, then releases it by itself
const WHATSAPP = "+1 876 360 1567";
const REPLY_TO = () => process.env.GROUPS_REPLY_TO || "goldentravellers@outlook.com";
const FROM = () => process.env.EXP_FROM || "Golden Experiences <experiences@goldenvacays.com>";

/* which passes go on a hold: a resort pass that today goes to the team first (request or enquiry), on the visitor rate, with a printed price */
export const holdVenue = (v) => !!v && v.panel === "pass" && (v.booking === "request" || v.booking === "enquiry") && v.hold !== false;
export const holdProduct = (v, p) => holdVenue(v) && !!p && !!p.visitor && !p.request && isLive(p);

export const newRef = () => `GV-DP-${crypto.randomBytes(3).toString("hex").toUpperCase().slice(0, 4).replace(/[01]/g, (c) => (c === "0" ? "Q" : "K"))}`;

/* ---------- signed links (the guest's "Ask this one" and their request page) ---------- */
const secret = () => process.env.EXP_HOLD_SECRET || process.env.STRIPE_WEBHOOK_SECRET || "";
export function sign(s) { const k = secret(); if (!k) return ""; return crypto.createHmac("sha256", k).update(String(s)).digest("base64url").slice(0, 22); }
export function signedOk(s, sig) { const a = Buffer.from(sign(s)), b = Buffer.from(String(sig || "")); return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b); }
export const requestPageUrl = (pi) => `${SITE}/experiences/booked?pi=${encodeURIComponent(pi)}&t=${sign(`page:${pi}`)}`;
export const switchUrl = (pi, slug, product, date) => `${SITE}/.netlify/functions/exp-pass-switch?pi=${encodeURIComponent(pi)}&v=${encodeURIComponent(slug)}&p=${encodeURIComponent(product)}&d=${encodeURIComponent(date)}&t=${sign(`switch:${pi}:${slug}:${product}:${date}`)}`;

/* ---------- the request, as one plain object, from a PaymentIntent ---------- */
export function requestOf(pi) {
  const m = pi.metadata || {};
  const created = Number(pi.created) || 0;
  const held = pi.status === "requires_capture";
  const lapsed = pi.status === "canceled" && pi.cancellation_reason === "automatic";
  const st = m.dp_status || "REQUESTED";
  /* what the team sees in one word, and whether it still needs them */
  const state = st === "CONFIRMED" ? "confirmed" : st === "FULL" ? "full" : st === "SWITCHED" ? "switched" : st === "CANCELLED" ? "cancelled"
    : m.date && m.date < todayJamaica() ? "date passed" : held ? "held" : lapsed ? "card saved" : pi.status === "succeeded" ? "confirmed" : pi.status === "canceled" ? "cancelled" : "waiting for card";
  const holdEnds = held ? new Date((created + HOLD_DAYS * 86400) * 1000).toISOString() : "";
  return {
    ref: m.ref, pi: pi.id, state, open: state === "held" || state === "card saved", stripe_status: pi.status,
    venue: m.venue_name, slug: m.slug, product: m.product_name, product_id: m.product, hours: m.hours || "",
    date: m.date, when: longDate(m.date), adults: Number(m.adults) || 0, children: Number(m.children) || 0,
    guests: guestsText(m.adults, m.children), total: Number(m.total_usd) || 0, total_text: usd(Number(m.total_usd) || 0),
    guest: { first: m.first, last: m.last, email: m.email, phone: m.phone }, note: m.note || "", ride: m.ride || "",
    created_at: created ? new Date(created * 1000).toISOString() : "", hold_ends_at: holdEnds, hold_days_left: held ? Math.max(0, Math.ceil((created + HOLD_DAYS * 86400 - Date.now() / 1000) / 86400)) : 0,
    confirmation: m.dp_conf || "", by: m.dp_by || "", from: m.dp_from || "", next: m.dp_next || "", lang: m.lang || "en",
  };
}
export const guestsText = (a, c) => `${a} adult${String(a) === "1" ? "" : "s"}${Number(c) ? `, ${c} child${String(c) === "1" ? "" : "ren"}` : ""}`;

/* ---------- nearby passes at about the same price, for the "full" email ---------- */
const km = (a, b) => { if (a.lat == null || b.lat == null) return 999; const R = 6371, r = Math.PI / 180, dLa = (b.lat - a.lat) * r, dLo = (b.lng - a.lng) * r; const h = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
const kindOf = (p) => (/evening|night/.test(p.id) ? "evening" : /full-day/.test(p.id) ? "full" : /room/.test(p.id) ? "room" : "day");
/* same kind of pass (day, evening, full day), the same date open, children allowed if the party has them, close by (about 45 km,
   so Trelawny and Montego Bay count, Negril and Ocho Rios don't), and within about US$30 a person of what they asked for. Nearest first. */
export function suggestionsFor(r, { maxKm = 45, maxDiffEach = 30, limit = 4 } = {}) {
  const from = findVenue(r.slug), fromP = findProduct(from, r.product_id); if (!from || !fromP) return [];
  const each = fromP.visitor.usd, out = [];
  for (const v of DATA.venues) {
    if (v.slug === from.slug || !holdVenue(v)) continue;
    const dist = km(from, v); if (dist > maxKm) continue;
    for (const p of v.products) {
      if (!holdProduct(v, p) || kindOf(p) !== kindOf(fromP)) continue;
      if (dateProblem(v, p, r.date, undefined, r.children)) continue;
      if (Math.abs(p.visitor.usd - each) > maxDiffEach) continue;
      const priced = visitorTotal(v, p, r.adults, r.children, "", r.date); if (!priced || priced.error) continue;
      out.push({ slug: v.slug, venue: v.name, product: p.id, product_name: p.name, hours: p.hours || "", date: r.date, total: priced.total, total_text: usd(priced.total),
        diff: Math.round((priced.total - r.total) * 100) / 100, km: Math.round(dist), adults_only: !!v.adultsOnly, area: v.parish || v.area });
    }
  }
  return out.sort((a, b) => a.km - b.km || Math.abs(a.diff) - Math.abs(b.diff)).slice(0, limit);
}

/* ---------- emails, in the Reef colours ---------- */
const C = { deep: "#0E3B43", ink: "#0B2F35", lime: "#D7F068", pale: "#E4F2EF", card: "#F4FAF8", line: "#C5DDD9", muted: "#47666B", mid: "#1C6A72" };
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function shell(title, inner) {
  return `<div style="background:${C.pale};padding:24px 12px;font-family:'DM Sans',Helvetica,Arial,sans-serif;color:${C.ink}"><div style="max-width:560px;margin:0 auto;background:#fff;border-radius:22px;overflow:hidden;border:1px solid ${C.line}">`
    + `<div style="background:${C.deep};padding:22px 26px"><div style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#CFE5E1">Golden Experiences</div><div style="font-family:Georgia,'Times New Roman',serif;font-size:28px;line-height:1.15;color:#fff;margin-top:6px">${esc(title)}</div><div style="height:5px;width:64px;background:${C.lime};border-radius:3px;margin-top:14px"></div></div>`
    + `<div style="padding:22px 26px 26px;font-size:16px;line-height:1.55">${inner}</div></div>`
    + `<div style="max-width:560px;margin:14px auto 0;font-size:12px;color:${C.muted};text-align:center">Golden Vacation &amp; Travel · IATA 85500310 · Brown's Town, St Ann, Jamaica</div></div>`;
}
const rowsTable = (rows) => `<table style="border-collapse:collapse;width:100%;font-size:15px;margin:14px 0;background:${C.card};border-radius:14px">${rows.map(([k, v], i) => `<tr><td style="padding:10px 14px;color:${C.muted};vertical-align:top;white-space:nowrap;${i ? `border-top:1px solid ${C.line};` : ""}">${esc(k)}</td><td style="padding:10px 14px;vertical-align:top;font-weight:600;${i ? `border-top:1px solid ${C.line};` : ""}">${esc(v)}</td></tr>`).join("")}</table>`;
const button = (label, href, filled = true) => `<a href="${esc(href)}" style="display:inline-block;padding:12px 20px;border-radius:999px;font-weight:700;font-size:15px;text-decoration:none;${filled ? `background:${C.deep};color:#fff` : `background:#fff;color:${C.ink};border:2px solid ${C.ink}`}">${esc(label)}</a>`;
const signoff = `<p style="font-size:14px;color:${C.muted};margin-top:22px">Questions? Reply to this email and Dino or Neomi will help, or WhatsApp ${WHATSAPP}.<br><b style="color:${C.ink}">Golden Vacation &amp; Travel</b></p>`;
const shortDate = (iso) => { const [y, m, d] = String(iso).split("-").map(Number); const dt = new Date(Date.UTC(y, m - 1, d)); return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][dt.getUTCDay()]} ${d} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]}`; };

export function receivedEmail(r) {
  const rows = [["Pass", `${r.venue}, ${r.product}`], ...(r.hours ? [["Hours", r.hours]] : []), ["Date", r.when], ["Guests", r.guests], ...(r.ride ? [["Ride", `${r.ride} (we price it in our reply)`]] : []), ["On hold", r.total_text], ["Reference", r.ref]];
  const inner = `<p>Hi ${esc(r.guest.first)},</p><p><b>We have your request, and your card isn't charged yet.</b> We're checking with ${esc(r.venue)} and will email you shortly, usually within a few hours during working hours.</p>${rowsTable(rows)}`
    + `<p style="font-size:14px;color:${C.muted}">Your banking app may show a pending amount of ${esc(r.total_text)}. That's the hold, not a charge. If ${esc(r.venue)} can't take you, we release it and you pay nothing.</p>`
    + `<p>${button("See your request", requestPageUrl(r.pi), false)}</p>${signoff}`;
  const text = [`Hi ${r.guest.first},`, "", `We have your request, and your card isn't charged yet. We're checking with ${r.venue} and will email you shortly, usually within a few hours during working hours.`, "", ...rows.map(([k, v]) => `${k}: ${v}`), "",
    `Your banking app may show a pending amount of ${r.total_text}. That's the hold, not a charge. If ${r.venue} can't take you, we release it and you pay nothing.`, "", `See your request: ${requestPageUrl(r.pi)}`, "", `Questions? Reply to this email and Dino or Neomi will help, or WhatsApp ${WHATSAPP}.`, "Golden Vacation & Travel"].join("\n");
  return { subject: `Request received: ${r.venue}, ${shortDate(r.date)} (${r.ref})`, text, html: shell("Request received", inner) };
}

export function confirmedEmail(r, venue) {
  const rows = [["Pass", r.product], ...(r.hours ? [["Time", r.hours]] : []), ["Date", r.when], ["Guests", r.guests], ["Reference", r.ref], ...(r.confirmation ? [["Resort confirmation", r.confirmation]] : []), ["Paid", r.total_text]];
  const before = venue && venue.adultsOnly ? "Everyone in your party needs photo ID at the gate, and everyone must be 18 or over. Give the front desk your name and reference." : "Bring photo ID for every adult in your party. Give the front desk your name and reference.";
  const ride = r.ride ? `<p><b>Your ride.</b> You asked about a ride from ${esc(r.ride)}. We'll send the price for that separately.</p>` : `<p><b>Need a ride there?</b> Reply to this email with your hotel and we'll price it.</p>`;
  const inner = `<p>Hi ${esc(r.guest.first)},</p><p><b>${esc(r.venue)} has confirmed your ${esc(r.product.toLowerCase())}.</b> We've now charged ${esc(r.total_text)} to your card.</p>${rowsTable(rows)}<p><b>Before you go.</b> ${esc(before)}</p>${ride}${signoff}`;
  const text = [`Hi ${r.guest.first},`, "", `${r.venue} has confirmed your ${r.product.toLowerCase()}. We've now charged ${r.total_text} to your card.`, "", ...rows.map(([k, v]) => `${k}: ${v}`), "", `Before you go: ${before}`, "",
    r.ride ? `Your ride: you asked about a ride from ${r.ride}. We'll send the price for that separately.` : "Need a ride there? Reply to this email with your hotel and we'll price it.", "", `Questions? Reply to this email and Dino or Neomi will help, or WhatsApp ${WHATSAPP}.`, "Golden Vacation & Travel"].join("\n");
  return { subject: `You're booked: ${r.venue} ${r.product.toLowerCase()}, ${shortDate(r.date)}`, text, html: shell("You're booked", inner) };
}

/* offers: what the team ticked in Golden Office, each {slug, product, date}; the same resort on another date is an offer too */
export function fullEmail(r, offers, note = "") {
  const priced = offers.map((o) => {
    const v = findVenue(o.slug), p = findProduct(v, o.product); if (!v || !p) return null;
    const t = visitorTotal(v, p, r.adults, r.children, "", o.date); if (!t || t.error) return null;
    const diff = Math.round((t.total - r.total) * 100) / 100;
    const same = v.slug === r.slug;
    return { v, p, date: o.date, same, total: usd(t.total), href: switchUrl(r.pi, v.slug, p.id, o.date),
      line: same ? `${longDate(o.date)} · same pass, same resort` : `${p.name}${v.parish ? ` · ${v.parish}` : ""}${v.adultsOnly ? " · adults only" : ""}`,
      price: `${usd(t.total)} for ${r.adults + r.children}${!same && diff ? `, ${usd(Math.abs(diff))} ${diff < 0 ? "less" : "more"}` : ""}` };
  }).filter(Boolean).slice(0, 3);
  const others = priced.filter((x) => !x.same), dates = priced.filter((x) => x.same);
  const heading = others.length ? `Same ${shortDate(r.date).split(" ")[0] === "Sat" ? "Saturday" : "day"}, similar price, close by` : "";
  const card = (x) => `<tr><td style="padding:14px;border:1px solid ${C.line};border-radius:14px;background:${C.card}"><div style="font-weight:700;font-size:16px">${esc(x.same ? r.venue : x.v.name)}</div><div style="font-size:14px;color:${C.muted};margin:2px 0 10px">${esc(x.line)}</div><table style="width:100%"><tr><td style="font-weight:700">${esc(x.price)}</td><td style="text-align:right">${button(x.same ? `Book ${shortDate(x.date)}` : "Ask this one", x.href)}</td></tr></table></td></tr><tr><td style="height:10px"></td></tr>`;
  const inner = `<p>Hi ${esc(r.guest.first)},</p><p><b>${esc(r.venue)} can't take ${r.product.toLowerCase().includes("evening") ? "evening" : "day"} passes on ${esc(r.when)}.</b> We've released the hold on your card, so nothing was charged.</p>`
    + `<p style="font-size:14px;color:${C.muted}">If your bank still shows a pending amount, it drops off by itself, usually within a few days.</p>`
    + (note ? `<p>${esc(note)}</p>` : "")
    + (dates.length ? `<p style="font-weight:700;margin:18px 0 8px">${esc(r.venue)} can take you on another day</p><table style="width:100%;border-collapse:separate">${dates.map(card).join("")}</table>` : "")
    + (others.length ? `<p style="font-weight:700;margin:18px 0 8px">${esc(heading)}</p><table style="width:100%;border-collapse:separate">${others.map(card).join("")}</table>` : "")
    + (priced.length ? `<p style="font-size:14px">Tap one and we'll ask with the same card. You're still only charged if they say yes.</p>` : "")
    + `<p style="font-size:14px">Or <a href="${esc(`${SITE}/experiences/${r.slug}`)}" style="color:${C.mid};font-weight:700">try another date</a>, or <a href="${esc(`${SITE}/experiences/?cat=passes`)}" style="color:${C.mid};font-weight:700">see all day passes</a>.</p>${signoff}`;
  const text = [`Hi ${r.guest.first},`, "", `${r.venue} can't take passes on ${r.when}. We've released the hold on your card, so nothing was charged. If your bank still shows a pending amount, it drops off by itself, usually within a few days.`, "",
    ...(note ? [note, ""] : []),
    ...priced.flatMap((x) => [`${x.same ? `${r.venue}, ${longDate(x.date)}` : `${x.v.name}, ${x.p.name}`}: ${x.price}`, `${x.same ? "Book it" : "Ask this one"}: ${x.href}`, ""]),
    ...(priced.length ? ["Tap one and we'll ask with the same card. You're still only charged if they say yes.", ""] : []),
    `Try another date: ${SITE}/experiences/${r.slug}`, `See all day passes: ${SITE}/experiences/?cat=passes`, "", `Questions? Reply to this email and Dino or Neomi will help, or WhatsApp ${WHATSAPP}.`, "Golden Vacation & Travel"].join("\n");
  return { subject: `${shortDate(r.date)} isn't available at ${r.venue}`, text, html: shell("That date is full", inner), offered: priced.map((x) => `${x.v.slug}:${x.p.id}:${x.date}`) };
}

export async function sendEmail(to, mail) {
  const key = process.env.RESEND_API_KEY;
  if (!key) { console.log("no RESEND_API_KEY, email not sent:", mail.subject); return false; }
  try {
    const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: FROM(), to: [to], reply_to: REPLY_TO(), subject: mail.subject, text: mail.text, html: mail.html }) });
    if (!r.ok) { console.error("hold email", r.status, await r.text()); return false; }
    return true;
  } catch (e) { console.error("hold email", e.message); return false; }
}

/* the team's copy of a new request, through the exp-bookings form the team already gets by email */
export async function teamCopy(r, status) {
  await netlifyForm("exp-bookings", { ref: r.ref, venue: r.venue, product: r.product, when: r.when, guests: r.guests, pickup: r.ride ? `${r.ride} (ride to be priced)` : "", customer: `${r.guest.first} ${r.guest.last}`, email: r.guest.email, phone: r.guest.phone, total: r.total_text,
    status, order: "", note: [r.from ? `Switched from ${r.from}` : "", r.note, `Stripe ${r.pi}`].filter(Boolean).join(" · ") });
}

/* the metadata a request carries, built once for a new request (exp-hold) and for a switch (exp-pass-switch) */
export function requestMeta({ ref, venue, product, date, priced, guest, note = "", ride = "", lang = "en", from = "" }) {
  return { kind: "daypass", ref, slug: venue.slug, product: product.id, venue_name: venue.name, product_name: product.name, hours: String(product.hours || "").slice(0, 120), date,
    adults: String(priced.adults), children: String(priced.children), total_usd: String(priced.total), first: guest.first, last: guest.last, email: guest.email, phone: guest.phone,
    note: String(note).slice(0, 480), ride: String(ride).slice(0, 120), lang, dp_status: "", ...(from ? { dp_from: from } : {}) };
}

export const holdCheckoutText = (venueName) => ({ submit: { message: `Your card is held, not charged. We only charge it once ${venueName} confirms your pass. If they can't, the hold is released. We keep the card on file for this request, so if you pick another resort we can ask them with the same card.` } });

/* all requests, newest first, from Stripe's search (it can trail a new request by about a minute) */
export async function listRequests({ days = 60 } = {}) {
  const since = Math.floor(Date.now() / 1000) - days * 86400, out = [];
  let page = "";
  for (let i = 0; i < 5; i++) {
    const q = encodeURIComponent(`metadata['kind']:'daypass' AND created>${since}`);
    const res = await stripe(`/payment_intents/search?query=${q}&limit=100${page ? `&page=${encodeURIComponent(page)}` : ""}`, null, "GET");
    out.push(...(res.data || []));
    if (!res.has_more || !res.next_page) break;
    page = res.next_page;
  }
  return out.map(requestOf).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}
