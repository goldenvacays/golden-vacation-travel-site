/* Test of the day pass card hold (exp-hold, exp-webhook, exp-status, exp-pass-admin, exp-pass-switch) with stand-ins for Stripe, Resend and Netlify Forms. Nothing leaves the machine. Run: node scripts/test-day-pass-hold.mjs (KEEP_MAIL=1 writes the three emails to /tmp) */
import crypto from "node:crypto";
import fs from "node:fs";
const F = new URL("../netlify/functions/", import.meta.url).href;
process.env.STRIPE_SECRET_KEY = "sk_test_x"; process.env.STRIPE_WEBHOOK_SECRET = "whsec_test"; process.env.RESEND_API_KEY = "re_x"; process.env.EXP_ADMIN_TOKEN = "tok123"; process.env.URL = "https://example.test";

const db = { pi: {}, cs: {}, n: 0 }, mails = [], forms = [], calls = [];
const id = (p) => `${p}_${(++db.n).toString().padStart(6, "0")}`;
const parse = (body) => { const o = {}; for (const [k, v] of new URLSearchParams(body || "")) { const keys = k.replace(/\]/g, "").split("["); let t = o; keys.forEach((kk, i) => { if (i === keys.length - 1) t[kk] = v; else t = t[kk] = t[kk] || {}; }); } return o; };
let failOffSession = false;
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(url), m = opts.method || "GET";
  const ok = (j, s = 200) => ({ ok: s < 300, status: s, json: async () => j, text: async () => JSON.stringify(j) });
  if (u.host === "api.resend.com") { mails.push(JSON.parse(opts.body)); return ok({ id: "m" }); }
  if (u.host === "example.test") { forms.push(Object.fromEntries(new URLSearchParams(opts.body))); return ok({}); }
  if (u.host !== "api.stripe.com") throw new Error("unexpected " + url);
  const p = u.pathname.replace("/v1", ""), b = parse(opts.body); calls.push(`${m} ${p}`);
  if (p === "/checkout/sessions" && m === "POST") { const s = { id: id("cs"), url: "https://checkout.stripe.test/" + db.n, ...b, status: "open" }; db.cs[s.id] = s; return ok(s); }
  let mm;
  if ((mm = p.match(/^\/checkout\/sessions\/(cs_\w+)$/))) { const s = db.cs[mm[1]]; return ok({ ...s, payment_intent: db.pi[s.payment_intent] }); }
  if (p === "/payment_intents/search") {
    const q = u.searchParams.get("query"), ref = (q.match(/metadata\['ref'\]:'([^']+)'/) || [])[1];
    const data = Object.values(db.pi).filter((x) => (ref ? x.metadata.ref === ref : x.metadata.kind === "daypass"));
    return ok({ data, has_more: false });
  }
  if (p === "/payment_intents" && m === "POST") {
    if (failOffSession) return ok({ error: { message: "Your card was declined." } }, 402);
    const pi = { id: id("pi"), object: "payment_intent", created: Math.floor(Date.now() / 1000), amount: Number(b.amount), currency: b.currency, customer: b.customer, payment_method: b.payment_method,
      status: b.capture_method === "manual" ? "requires_capture" : "succeeded", metadata: b.metadata || {} };
    db.pi[pi.id] = pi; return ok(pi);
  }
  if ((mm = p.match(/^\/payment_intents\/(pi_\w+)(\/capture|\/cancel)?$/))) {
    const pi = db.pi[mm[1]]; if (!pi) return ok({ error: { message: "No such PI" } }, 404);
    if (b.metadata) pi.metadata = { ...pi.metadata, ...b.metadata };
    if (mm[2] === "/capture") { if (pi.status !== "requires_capture") return ok({ error: { message: "not capturable" } }, 400); pi.status = "succeeded"; }
    if (mm[2] === "/cancel") { pi.status = "canceled"; pi.cancellation_reason = b.cancellation_reason; }
    return ok(pi);
  }
  throw new Error("unhandled stripe " + m + " " + p);
};

const load = async (n) => (await import(F + n + ".mjs")).handler;
const hold = await load("exp-hold"), hook = await load("exp-webhook"), status = await load("exp-status"), admin = await load("exp-pass-admin"), sw = await load("exp-pass-switch");
const A = { authorization: "Bearer tok123" };
const check = (c, msg) => { if (!c) { console.log("FAIL", msg); process.exitCode = 1; } else console.log("ok  ", msg); };

/* Stripe completes the session: the PaymentIntent is held and the card saved, and the webhook fires */
function completeSession(csId) {
  const s = db.cs[csId];
  const pi = { id: id("pi"), object: "payment_intent", created: Math.floor(Date.now() / 1000), amount: Number(s.line_items[0].price_data.unit_amount), currency: "usd", customer: id("cus"), payment_method: id("pm"), status: "requires_capture", metadata: { ...s.payment_intent_data.metadata } };
  db.pi[pi.id] = pi; s.status = "complete"; s.payment_status = "unpaid"; s.payment_intent = pi.id;
  const raw = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: s.id, metadata: s.metadata, payment_status: "unpaid", payment_intent: pi.id } } });
  const t = Math.floor(Date.now() / 1000), sig = crypto.createHmac("sha256", "whsec_test").update(`${t}.${raw}`).digest("hex");
  return { pi, event: { httpMethod: "POST", headers: { "stripe-signature": `t=${t},v1=${sig}` }, body: raw } };
}
const day = (n) => new Date(Date.now() - 5 * 3600e3 + n * 86400e3).toISOString().slice(0, 10);
const D = (() => { let n = 10; while (true) { const d = day(n); if (!["12-24", "12-25", "12-31", "01-01"].includes(d.slice(5))) return d; n++; } })();

// 1. the guest asks for Ocean Eden Bay, 2 adults
let r = await hold({ httpMethod: "POST", body: JSON.stringify({ slug: "ocean-eden-bay", product: "day-pass", date: D, adults: 2, children: 0, ride: "RIU Montego Bay", note: "Birthday", customer: { first: "Jada", last: "Brown", email: "jada@example.com", phone: "+1 555 0100" } }) });
let j = JSON.parse(r.body);
check(r.statusCode === 200 && j.url && /^GV-DP-/.test(j.ref), `hold opens Stripe (${j.ref})`);
const cs = Object.values(db.cs).at(-1);
check(cs.payment_intent_data.capture_method === "manual" && cs.payment_intent_data.setup_future_usage === "off_session" && cs.customer_creation === "always" && cs.submit_type === "book", "manual capture, card saved, Book button");
check(cs.line_items[0].price_data.unit_amount === "33400", "priced US$334 on the server");
check(/held, not charged/.test(cs.custom_text.submit.message), "note under Stripe's button");
r = await hold({ httpMethod: "POST", body: JSON.stringify({ slug: "jamwest", product: "atv", date: D, adults: 2, customer: { first: "a", last: "b", email: "a@b.co", phone: "1" } }) });
check(r.statusCode === 400, "a tour can't go on a hold");
r = await hold({ httpMethod: "POST", body: JSON.stringify({ slug: "ocean-eden-bay", product: "day-pass", date: D, adults: 1, children: 1, customer: { first: "a", last: "b", email: "a@b.co", phone: "1" } }) });
check(r.statusCode === 400, "children refused at an adults-only resort: " + JSON.parse(r.body).error);

// 2. the card is given
const { pi, event } = completeSession(cs.id);
r = await hook(event); j = JSON.parse(r.body);
check(j.status === "REQUESTED" && db.pi[pi.id].metadata.dp_status === "REQUESTED", "webhook records the request");
check(mails.length === 1 && /Request received/.test(mails[0].subject) && mails[0].to[0] === "jada@example.com", "guest gets request received: " + mails[0].subject);
check(forms.length === 1 && /DAY PASS REQUEST/.test(forms[0].status) && forms[0]["form-name"] === "exp-bookings", "team copy through exp-bookings");
r = await hook(event); check(mails.length === 1, "a retried webhook emails nothing twice");

// 3. the booked page
r = await status({ queryStringParameters: { session_id: cs.id } }); j = JSON.parse(r.body);
check(j.status === "HOLD" && j.hold === "held" && j.total === "US$334", "booked page shows the hold");
const link = mails[0].text.match(/See your request: (\S+)/)[1], lq = new URL(link).searchParams;
r = await status({ queryStringParameters: { pi: lq.get("pi"), t: lq.get("t") } }); check(JSON.parse(r.body).hold === "held", "the email's request link works");
r = await status({ queryStringParameters: { pi: lq.get("pi"), t: "wrong" } }); check(JSON.parse(r.body).ok === false, "a guessed link shows nothing");

// 4. Golden Office lists it
r = await admin({ httpMethod: "GET", headers: {} }); check(r.statusCode === 401, "the list needs the token");
r = await admin({ httpMethod: "GET", headers: A }); j = JSON.parse(r.body);
const req = j.requests[0];
check(req.ref && req.state === "held" && req.hold_days_left === 7 && req.ride === "RIU Montego Bay", `list: ${req.ref} held, ${req.hold_days_left} days left`);
console.log("     suggestions:", req.suggestions.map((s) => `${s.venue} ${s.total_text} (${s.km} km)`).join(" · "));
check(req.suggestions.some((s) => s.slug === "ocean-coral-spring") && req.suggestions.some((s) => s.slug === "royalton-blue-waters") && !req.suggestions.some((s) => /couples-tower/.test(s.slug)), "suggestions are close by, Ocho Rios left out");

// 5. full, offering Royalton Blue Waters and Ocean Coral Spring
r = await admin({ httpMethod: "POST", headers: A, body: JSON.stringify({ ref: req.ref, action: "full", by: "Dino", offers: [{ slug: "royalton-blue-waters", product: "day-pass" }, { slug: "ocean-coral-spring", product: "day-pass" }, { slug: "jamwest", product: "atv" }] }) });
j = JSON.parse(r.body);
check(j.ok && j.request.state === "full" && db.pi[pi.id].status === "canceled", "full: hold released");
check(j.offered.length === 2, "only real passes offered: " + j.offered.join(", "));
const full = mails.at(-1);
check(/isn't available/.test(full.subject) && /Royalton Blue Waters/.test(full.html) && /US\$288 for 2, US\$46 less/.test(full.text), "full email offers the passes: " + full.subject);
if (process.env.KEEP_MAIL) fs.writeFileSync(`/tmp/full-email.html`, full.html);
if (process.env.KEEP_MAIL) fs.writeFileSync(`/tmp/received-email.html`, mails[0].html);

// 6. the guest taps "Ask this one" for Royalton
const askUrl = new URL(full.text.match(/Ask this one: (\S+)/)[1]), qs = Object.fromEntries(askUrl.searchParams);
r = await sw({ httpMethod: "GET", queryStringParameters: qs });
check(r.statusCode === 200 && /Ask Royalton Blue Waters\?/.test(r.body), "a mail scanner opening the link changes nothing (it shows a question)");
check(Object.values(db.pi).length === 1, "still one request after the GET");
r = await sw({ httpMethod: "POST", body: new URLSearchParams(qs).toString() });
const pis = Object.values(db.pi), np = pis.at(-1);
check(r.statusCode === 303 && np.status === "requires_capture" && np.amount === 28800 && np.customer === pi.customer && np.metadata.dp_from === req.ref, "new hold on the same card for Royalton, US$288");
check(/Request received: Royalton Blue Waters/.test(mails.at(-1).subject), "guest gets request received for Royalton");
r = await sw({ httpMethod: "POST", body: new URLSearchParams(qs).toString() });
check(Object.values(db.pi).length === 2 && r.statusCode === 303, "a second tap makes no second hold");
qs.v = "couples-tower-isle"; r = await sw({ httpMethod: "POST", body: new URLSearchParams(qs).toString() });
check(Object.values(db.pi).length === 2 && /doesn't work/.test(r.body), "a pass that wasn't offered can't be asked for");

// 7. Royalton says yes
r = await admin({ httpMethod: "POST", headers: A, body: JSON.stringify({ ref: np.metadata.ref, action: "confirm", confirmation: "RBW-55821", by: "Neomi" }) });
j = JSON.parse(r.body);
check(j.ok && np.status === "succeeded" && np.metadata.dp_conf === "RBW-55821", "confirm captures the hold");
check(/You're booked: Royalton Blue Waters/.test(mails.at(-1).subject) && /RBW-55821/.test(mails.at(-1).text), "guest gets You're booked with the resort number");
if (process.env.KEEP_MAIL) fs.writeFileSync(`/tmp/booked-email.html`, mails.at(-1).html);
r = await admin({ httpMethod: "POST", headers: A, body: JSON.stringify({ ref: np.metadata.ref, action: "confirm" }) });
check(JSON.parse(r.body).already === true && Object.values(db.pi).filter((x) => x.status === "succeeded").length === 1, "confirming twice charges once");

// 8. a pass asked for 3 weeks ahead: the hold lapses, then the resort says yes
r = await hold({ httpMethod: "POST", body: JSON.stringify({ slug: "ocean-coral-spring", product: "day-pass", date: day(21), adults: 2, children: 2, customer: { first: "Kemar", last: "Lee", email: "k@example.com", phone: "1" } }) });
const c2 = completeSession(Object.values(db.cs).at(-1).id); await hook(c2.event);
const lp = db.pi[c2.pi.id]; lp.status = "canceled"; lp.cancellation_reason = "automatic";
r = await admin({ httpMethod: "GET", headers: A }); j = JSON.parse(r.body);
check(j.requests.find((x) => x.pi === lp.id).state === "card saved", "a lapsed hold shows as card saved");
failOffSession = true;
r = await admin({ httpMethod: "POST", headers: A, body: JSON.stringify({ ref: lp.metadata.ref, action: "confirm" }) }); j = JSON.parse(r.body);
check(r.statusCode === 402 && j.needs_guest, "a declined saved card says to send a pay link: " + j.error);
failOffSession = false;
r = await admin({ httpMethod: "POST", headers: A, body: JSON.stringify({ ref: lp.metadata.ref, action: "confirm" }) }); j = JSON.parse(r.body);
const charge = Object.values(db.pi).at(-1);
check(j.ok && charge.status === "succeeded" && charge.amount === 46600 && charge.metadata.kind === "daypass-charge", "lapsed hold: the saved card is charged US$466 (2 adults, 2 children)");
r = await admin({ httpMethod: "GET", headers: A }); j = JSON.parse(r.body);
check(j.requests.filter((x) => x.ref === lp.metadata.ref).length === 1 && j.requests.find((x) => x.ref === lp.metadata.ref).state === "confirmed", "the list shows that request once, confirmed");
console.log("stripe calls:", calls.length, "· emails:", mails.length, "· team copies:", forms.length);
