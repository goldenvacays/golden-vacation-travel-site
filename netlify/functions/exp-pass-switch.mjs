/* GET (the question) and POST (the answer) /.netlify/functions/exp-pass-switch?pi=...&v=<slug>&p=<product>&d=<date>&t=<signature>
   The "Ask this one" button in a "that date is full" email (see _exp-hold.mjs). The link is signed, so only the passes the team
   offered can be asked for, for that guest. It opens a new request for the same guests on the card the guest saved:
   a new hold on that card (nothing charged), the guest's "request received" email and the team's copy, then the request page.
   If the bank wants the guest to approve a new hold, it sends them to Stripe's page for that pass instead (same request, same hold rules).
   Tapping twice never makes two requests: the first request's dp_next remembers the one it became. */
import { SITE, stripe, findVenue, findProduct, visitorTotal, dateProblem, longDate } from "./_exp-shared.mjs";
import { signedOk, requestOf, holdProduct, newRef, requestMeta, receivedEmail, sendEmail, teamCopy, requestPageUrl, holdCheckoutText } from "./_exp-hold.mjs";

const go = (url) => ({ statusCode: 303, headers: { Location: url, "Cache-Control": "no-store" }, body: "" });
const page = (title, text) => ({ statusCode: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  body: `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="font-family:'DM Sans',Helvetica,Arial,sans-serif;background:#E4F2EF;color:#0B2F35;padding:40px 20px"><div style="max-width:520px;margin:0 auto;background:#fff;border-radius:22px;padding:26px"><h1 style="font-family:Georgia,serif;font-weight:600">${title}</h1><p style="font-size:16px;line-height:1.55">${text}</p><p><a href="${SITE}/experiences/?cat=passes" style="color:#1C6A72;font-weight:700">See all day passes</a></p></div></body>` });

const escH = (x) => String(x ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const handler = async (event) => {
  /* a GET only shows the question: mail scanners open every link in an email, so the request is made by the button (a POST) */
  const post = event.httpMethod === "POST";
  const q = post ? Object.fromEntries(new URLSearchParams(event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : (event.body || ""))) : (event.queryStringParameters || {});
  const { pi: piId, v: slug, p: pid, d: date, t } = q;
  if (!/^pi_[A-Za-z0-9_]+$/.test(piId || "") || !signedOk(`switch:${piId}:${slug}:${pid}:${date}`, t)) return page("That link doesn't work", "Please reply to the email we sent and we'll sort it out.");
  let old;
  try { old = await stripe(`/payment_intents/${piId}`, null, "GET"); } catch { return page("That link doesn't work", "Please reply to the email we sent and we'll sort it out."); }
  const r0 = requestOf(old);
  if (old.metadata.dp_next) {
    /* already asked: show the request it became */
    try {
      const res = await stripe(`/payment_intents/search?query=${encodeURIComponent(`metadata['ref']:'${old.metadata.dp_next}'`)}&limit=1`, null, "GET");
      if (res.data && res.data[0]) return go(requestPageUrl(res.data[0].id));
    } catch {}
    return page("We're already asking", `We're already asking about your new date. We'll email you at ${r0.guest.email} as soon as they answer.`);
  }
  if (r0.state !== "full") return page("This request has moved on", "This request has already been answered. Please reply to the email we sent and we'll help.");
  const venue = findVenue(slug), product = findProduct(venue, pid);
  if (!holdProduct(venue, product)) return page("That pass isn't available to book", "Please reply to the email we sent and we'll suggest another.");
  if (dateProblem(venue, product, date, undefined, r0.children)) return page("That date has gone", "That date can't be asked for any more. Please reply to the email we sent and we'll suggest another.");
  const priced = visitorTotal(venue, product, r0.adults, r0.children, "", date);
  if (!priced || priced.error) return page("That pass isn't available to book", "Please reply to the email we sent and we'll suggest another.");

  if (!post) {
    const same = venue.slug === r0.slug;
    const fields = ["pi", "v", "p", "d", "t"].map((k) => `<input type="hidden" name="${k}" value="${escH(q[k])}">`).join("");
    return { statusCode: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
      body: `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ask ${escH(venue.name)}</title><body style="font-family:'DM Sans',Helvetica,Arial,sans-serif;background:#E4F2EF;color:#0B2F35;padding:40px 20px"><div style="max-width:520px;margin:0 auto;background:#fff;border-radius:22px;padding:26px">`
        + `<p style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#47666B;margin:0">Golden Experiences</p><h1 style="font-family:Georgia,serif;font-weight:600;margin:8px 0 14px">${same ? `Book ${escH(longDate(date))}?` : `Ask ${escH(venue.name)}?`}</h1>`
        + `<p style="font-size:16px;line-height:1.55">${escH(product.name)}, ${escH(longDate(date))}, ${escH(r0.guests)}: <b>US$${escH(priced.total)}</b>.</p>`
        + `<p style="font-size:15px;line-height:1.55;color:#47666B">We hold the card you gave us for this, and only charge it once ${escH(venue.name)} confirms. If they can't take you, you pay nothing.</p>`
        + `<form method="post">${fields}<button style="height:52px;padding:0 24px;border:0;border-radius:999px;background:#0E3B43;color:#fff;font:inherit;font-size:16px;font-weight:700;cursor:pointer">${same ? "Request this date" : "Ask this one"}</button></form></div></body>` };
  }

  const ref = newRef();
  const metadata = requestMeta({ ref, venue, product, date, priced, guest: r0.guest, note: r0.note, ride: r0.ride, lang: r0.lang, from: r0.ref });
  const desc = `${product.name}, ${longDate(date)}, ${r0.guests}`;
  /* mark the old request first, so a second tap can't make a second hold */
  await stripe(`/payment_intents/${old.id}`, { metadata: { dp_status: "SWITCHED", dp_next: ref } });
  try {
    if (!old.customer || !old.payment_method) throw Object.assign(new Error("no saved card"), { code: "no_card" });
    let pi = await stripe("/payment_intents", { amount: Math.round(priced.total * 100), currency: "usd", customer: old.customer, payment_method: old.payment_method, capture_method: "manual", off_session: "true", confirm: "true",
      description: `${ref} ${venue.name}: ${desc} (on hold until the resort confirms)`, metadata });
    if (pi.status !== "requires_capture") throw Object.assign(new Error(`hold in ${pi.status}`), { code: "not_held" });
    pi = await stripe(`/payment_intents/${pi.id}`, { metadata: { dp_status: "REQUESTED" } });
    const r = requestOf(pi);
    await sendEmail(r.guest.email, receivedEmail(r));
    await teamCopy(r, `DAY PASS REQUEST · the guest picked this after ${r0.venue} was full · card held, nothing charged · ask the resort, then answer in Golden Office (Requests)`);
    return go(requestPageUrl(pi.id));
  } catch (e) {
    /* the bank wants the guest on the page (or the card wasn't saved): the same request on Stripe's page */
    console.warn("switch off-session", e.code || "", e.message);
    try {
      const session = await stripe("/checkout/sessions", {
        mode: "payment", submit_type: "book", ...(old.customer ? { customer: old.customer } : { customer_creation: "always", customer_email: r0.guest.email }), client_reference_id: ref,
        line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: Math.round(priced.total * 100), product_data: { name: `${venue.name}: ${product.name}`, description: desc } } }],
        metadata, payment_intent_data: { capture_method: "manual", setup_future_usage: "off_session", metadata, description: `${ref} ${venue.name}: ${desc} (on hold until the resort confirms)` },
        custom_text: holdCheckoutText(venue.name),
        success_url: `${SITE}/experiences/booked?session_id={CHECKOUT_SESSION_ID}`, cancel_url: `${SITE}/experiences/${venue.slug}?cancelled=1`,
        expires_at: Math.floor(Date.now() / 1000) + 60 * 60,
      });
      return go(session.url);
    } catch (e2) {
      console.error("switch checkout", e2.message);
      await stripe(`/payment_intents/${old.id}`, { metadata: { dp_status: "FULL", dp_next: "" } }).catch(() => {});
      return page("That didn't go through", "Nothing was charged. Please reply to the email we sent and we'll ask for you.");
    }
  }
};
