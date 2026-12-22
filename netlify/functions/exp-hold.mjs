/* POST /.netlify/functions/exp-hold
   A resort day pass request on a card hold (see _exp-hold.mjs). Body: {slug, product, date, adults, children, ride, note, ref, lang,
   customer:{first,last,email,phone}}. The price is worked out here from the catalogue, never taken from the page.
   Opens Stripe Checkout with the card held (manual capture) and saved to a customer for this request, and returns {url}.
   Nothing is charged here or on Stripe's page. exp-webhook records the request once the guest has given the card. */
import { json, SITE, findVenue, findProduct, dateProblem, visitorTotal, longDate, stripe } from "./_exp-shared.mjs";
import { holdProduct, newRef, requestMeta, holdCheckoutText } from "./_exp-hold.mjs";

const clean = (s, n = 120) => String(s || "").replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

export const handler = async (event) => {
  if (event.httpMethod !== "POST") return json(405, { error: "POST only" });
  let b; try { b = JSON.parse(event.body || "{}"); } catch { return json(400, { error: "Bad JSON" }); }
  const venue = findVenue(b.slug), product = findProduct(venue, b.product);
  if (!venue || !product) return json(404, { error: "Unknown pass" });
  if (!holdProduct(venue, product)) return json(400, { error: "This one comes to us as a request, not on a card hold." });
  const prob = dateProblem(venue, product, b.date, undefined, b.children);
  if (prob) return json(400, { error: prob });
  const c = b.customer || {};
  const guest = { first: clean(c.first, 60), last: clean(c.last, 60), email: clean(c.email, 120), phone: clean(c.phone, 40) };
  if (!guest.first || !guest.last) return json(400, { error: "We need a first and last name for the request." });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(guest.email)) return json(400, { error: "That email doesn't look right." });
  if (!guest.phone) return json(400, { error: "We need a phone or WhatsApp number." });
  const priced = visitorTotal(venue, product, b.adults, b.children, "", b.date);
  if (!priced || priced.error) return json(400, { error: (priced && priced.error) || "Couldn't price that." });
  const ref = /^GV-DP-[A-Z0-9]{4}$/.test(b.ref || "") ? b.ref : newRef();
  const metadata = requestMeta({ ref, venue, product, date: b.date, priced, guest, note: clean(b.note, 480), ride: clean(b.ride, 120), lang: b.lang === "es" ? "es" : "en" });
  const desc = `${product.name}, ${longDate(b.date)}, ${priced.adults} adult${priced.adults === 1 ? "" : "s"}${priced.children ? `, ${priced.children} child${priced.children === 1 ? "" : "ren"}` : ""}`;
  try {
    const session = await stripe("/checkout/sessions", {
      mode: "payment",
      submit_type: "book",
      customer_creation: "always",
      customer_email: guest.email,
      client_reference_id: ref,
      line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: Math.round(priced.total * 100), product_data: { name: `${venue.name}: ${product.name}`, description: desc } } }],
      metadata,
      payment_intent_data: { capture_method: "manual", setup_future_usage: "off_session", metadata, description: `${ref} ${venue.name}: ${desc} (on hold until the resort confirms)` },
      custom_text: holdCheckoutText(venue.name),
      success_url: `${SITE}/experiences/booked?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${SITE}/experiences/${venue.slug}?cancelled=1`,
      expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
      allow_promotion_codes: false,
      billing_address_collection: "auto",
    });
    return json(200, { url: session.url, ref });
  } catch (e) {
    console.error("hold session", e.message);
    return json(502, { error: "The card page didn't open." });
  }
};
