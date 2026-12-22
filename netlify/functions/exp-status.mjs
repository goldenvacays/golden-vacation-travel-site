/* GET /.netlify/functions/exp-status?session_id=cs_...
   What the confirmation page polls. Reads the Checkout Session and its PaymentIntent metadata; returns only what the guest needs. */
import { json, stripe, guestSummary } from "./_exp-shared.mjs";
import { requestOf, signedOk } from "./_exp-hold.mjs";

/* a day pass on a card hold: what the guest's page shows, and nothing about the card */
const holdView = (pi) => { const r = requestOf(pi); return { ok: true, status: "HOLD", hold: r.state, ref: r.ref, venue: r.venue, product: r.product, when: r.when, guests: r.guests, total: r.total_text, email: r.guest.email, confirmation: r.confirmation, next: r.next }; };

export const handler = async (event) => {
  const q = event.queryStringParameters || {}, sid = q.session_id || "";
  /* the link in a day pass email: ?pi=...&t=... (signed, so a guessed id shows nothing) */
  if (q.pi) {
    if (!/^pi_[A-Za-z0-9_]+$/.test(q.pi) || !signedOk(`page:${q.pi}`, q.t)) return json(200, { ok: false, error: "Not found" });
    try { return json(200, holdView(await stripe(`/payment_intents/${q.pi}`, null, "GET"))); } catch (e) { return json(200, { ok: false, error: "Not found" }); }
  }
  if (!/^cs_[A-Za-z0-9_]+$/.test(sid)) return json(400, { ok: false, error: "Bad session" });
  try {
    const s = await stripe(`/checkout/sessions/${sid}?expand[]=payment_intent`, null, "GET");
    if ((s.metadata || {}).kind === "daypass") return json(200, s.status === "complete" && s.payment_intent ? holdView(s.payment_intent) : { ok: true, status: "UNPAID" });
    if (s.payment_status !== "paid") return json(200, { ok: true, status: "UNPAID" });
    const m = s.metadata || {};
    const pim = (s.payment_intent && s.payment_intent.metadata) || {};
    const status = pim.rezdy_status || "PROCESSING";
    const summary = guestSummary(m); // Spanish when the booking was made on a Spanish page
    return json(200, { ok: true, status, order: pim.rezdy_order || "", ...summary, confirm: pim.confirm || m.confirm || "live" });
  } catch (e) {
    console.warn("status", e.message);
    return json(200, { ok: false, error: "Not found" });
  }
};
