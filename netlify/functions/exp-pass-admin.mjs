/* /.netlify/functions/exp-pass-admin   Golden Office's Requests page talks to this, server to server, never from a browser.
   Needs EXP_ADMIN_TOKEN in Netlify on this site, sent as "Authorization: Bearer <token>" (the same value goes into the golden-office site).

   GET                         every day pass request of the last 60 days, newest first, each with its nearby suggestions when it's open
   GET  ?ref=GV-DP-XXXX        one request, with its suggestions
   POST {ref, action:"confirm", confirmation, by}
        the resort said yes: capture the hold, or charge the saved card if the 7-day hold has lapsed; email the guest "You're booked"
   POST {ref, action:"full", offers:[{slug, product, date}], note, by}
        the resort said no: release the hold; email the guest the passes the team ticked (another resort the same day, or the same
        resort another day), each with a one-tap "Ask this one" that reuses the card
   POST {ref, action:"cancel", by}
        the guest called it off before the resort answered: release the hold, no email
   Every answer is {ok, request} or {ok:false, error}. A card that can't be charged without the guest comes back as
   {ok:false, error, needs_guest:true}: send them a pay link from Golden Office for the same amount. */
import crypto from "node:crypto";
import { json, stripe, findVenue, findProduct, dateProblem } from "./_exp-shared.mjs";
import { requestOf, listRequests, suggestionsFor, confirmedEmail, fullEmail, sendEmail, holdProduct } from "./_exp-hold.mjs";

const clean = (s, n = 120) => String(s || "").replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
function authed(event) {
  const want = process.env.EXP_ADMIN_TOKEN || "";
  const h = event.headers || {}, got = String(h.authorization || h.Authorization || "").replace(/^Bearer\s+/i, "");
  if (!want || !got) return false;
  const a = Buffer.from(want), b = Buffer.from(got);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
async function findByRef(ref) {
  if (!/^GV-DP-[A-Z0-9]{4}$/.test(ref || "")) return null;
  const res = await stripe(`/payment_intents/search?query=${encodeURIComponent(`metadata['ref']:'${ref}'`)}&limit=5`, null, "GET");
  const hit = (res.data || []).filter((p) => (p.metadata || {}).kind === "daypass").sort((a, b) => b.created - a.created)[0];
  return hit || null;
}
const withSuggestions = (r) => (r.open ? { ...r, suggestions: suggestionsFor(r) } : r);
const by = (b) => clean(b.by, 60);

export const handler = async (event) => {
  if (!authed(event)) return json(401, { ok: false, error: "Not allowed" });
  try {
    if (event.httpMethod === "GET") {
      const q = event.queryStringParameters || {};
      if (q.ref) { const pi = await findByRef(q.ref); return pi ? json(200, { ok: true, request: withSuggestions(requestOf(pi)) }) : json(404, { ok: false, error: "No request with that reference" }); }
      const list = await listRequests();
      return json(200, { ok: true, requests: list.map(withSuggestions), note: "Stripe's search can trail a brand new request by about a minute." });
    }
    if (event.httpMethod !== "POST") return json(405, { ok: false, error: "GET or POST" });
    let b; try { b = JSON.parse(event.body || "{}"); } catch { return json(400, { ok: false, error: "Bad JSON" }); }
    let pi = await findByRef(b.ref);
    if (!pi) return json(404, { ok: false, error: "No request with that reference" });
    const r0 = requestOf(pi);

    if (b.action === "confirm") {
      if (r0.state === "confirmed") return json(200, { ok: true, request: r0, already: true });
      if (!r0.open) return json(409, { ok: false, error: `This request is ${r0.state}, so there is nothing to confirm.` });
      const meta = { dp_status: "CONFIRMED", dp_conf: clean(b.confirmation, 60), dp_by: by(b) };
      if (pi.status === "requires_capture") {
        pi = await stripe(`/payment_intents/${pi.id}/capture`, { metadata: meta });
      } else {
        /* the hold lapsed (a pass booked more than a week ahead): charge the card the guest saved for this request */
        if (!pi.customer || !pi.payment_method) return json(409, { ok: false, error: "The hold has lapsed and no card was saved. Send the guest a pay link.", needs_guest: true });
        try {
          const charged = await stripe("/payment_intents", { amount: pi.amount, currency: pi.currency, customer: pi.customer, payment_method: pi.payment_method, off_session: "true", confirm: "true",
            description: `${r0.ref} ${r0.venue}: ${r0.product}, ${r0.when} (confirmed by the resort)`, metadata: { ...pi.metadata, ...meta, kind: "daypass-charge", dp_charge_of: pi.id } }); // its own kind, so the list shows the request once
          await stripe(`/payment_intents/${pi.id}`, { metadata: { dp_status: "CONFIRMED", dp_conf: meta.dp_conf, dp_by: meta.dp_by, dp_charged_by: charged.id } });
          pi = charged;
        } catch (e) {
          return json(402, { ok: false, error: `The saved card didn't go through (${e.message}). Send the guest a pay link for ${r0.total_text}.`, needs_guest: true });
        }
      }
      const r = requestOf(pi);
      const sent = await sendEmail(r.guest.email, confirmedEmail(r, findVenue(r.slug)));
      return json(200, { ok: true, request: r, emailed: sent });
    }

    if (b.action === "full") {
      if (!r0.open) return json(409, { ok: false, error: `This request is ${r0.state}, so it can't be marked full.` });
      /* only passes from the catalogue that can really be asked for that date, at most three */
      const offers = (Array.isArray(b.offers) ? b.offers : []).slice(0, 3).map((o) => ({ slug: clean(o.slug, 60), product: clean(o.product, 60), date: /^\d{4}-\d{2}-\d{2}$/.test(o.date || "") ? o.date : r0.date }))
        .filter((o) => { const v = findVenue(o.slug), p = findProduct(v, o.product); return v && p && holdProduct(v, p) && !dateProblem(v, p, o.date, undefined, r0.children) && !(o.slug === r0.slug && o.date === r0.date); });
      if (pi.status === "requires_capture") pi = await stripe(`/payment_intents/${pi.id}/cancel`, { cancellation_reason: "requested_by_customer" });
      const mail = fullEmail(r0, offers, clean(b.note, 400));
      pi = await stripe(`/payment_intents/${pi.id}`, { metadata: { dp_status: "FULL", dp_by: by(b), dp_offers: mail.offered.join(",").slice(0, 480) } });
      const r = requestOf(pi);
      const sent = await sendEmail(r.guest.email, mail);
      return json(200, { ok: true, request: r, offered: mail.offered, emailed: sent });
    }

    if (b.action === "cancel") {
      if (!r0.open) return json(409, { ok: false, error: `This request is ${r0.state}.` });
      if (pi.status === "requires_capture") pi = await stripe(`/payment_intents/${pi.id}/cancel`, { cancellation_reason: "requested_by_customer" });
      pi = await stripe(`/payment_intents/${pi.id}`, { metadata: { dp_status: "CANCELLED", dp_by: by(b) } });
      return json(200, { ok: true, request: requestOf(pi) });
    }
    return json(400, { ok: false, error: "action is confirm, full or cancel" });
  } catch (e) {
    console.error("pass admin", e.message);
    return json(502, { ok: false, error: `Stripe said: ${e.message}` });
  }
};
