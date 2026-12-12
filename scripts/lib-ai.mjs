/* Structured data that search engines and AI assistants (ChatGPT, Claude, Perplexity, Gemini, Copilot) read.
   One place for it, so the Experiences builder only calls these helpers and its own page code stays as it is.
   Rules kept: no Tripadvisor ratings or review text, only the published visitor prices, every offer sold by
   Golden Vacation and Travel (the same @id as the home page's TravelAgency node). */

/* Golden itself. The home page carries the full node; Experiences pages repeat the essentials under the same @id
   so an assistant that reads only a tour page still sees who sells it, where they are and how to reach them. */
export function orgNode(S) {
  return {
    "@context": "https://schema.org",
    "@type": "TravelAgency",
    "@id": `${S.origin}/#organization`,
    name: "Golden Vacation and Travel",
    alternateName: ["Golden Vacation & Travel", "Golden Vacays", "Golden Experiences"],
    url: S.origin,
    logo: `${S.origin}/android-chrome-512x512.png`,
    telephone: "+18768173467",
    email: S.email || undefined,
    address: { "@type": "PostalAddress", streetAddress: "Shop 3, Enfield Plaza, Lot 31 Enfield", addressLocality: "Brown's Town", addressRegion: "Saint Ann", addressCountry: "JM" },
    identifier: { "@type": "PropertyValue", propertyID: "IATA", value: "85500310" },
    areaServed: { "@type": "Country", name: "Jamaica" },
    sameAs: ["https://www.instagram.com/goldenvacays/", "https://www.facebook.com/goldenvacays/", "https://x.com/goldenvacays"],
    contactPoint: [{ "@type": "ContactPoint", telephone: "+18763601567", contactType: "reservations", description: "WhatsApp", availableLanguage: ["en", "es"] }],
  };
}

const orgRef = (S) => ({ "@id": `${S.origin}/#organization` });
const unit = (p) => (p.perParty ? `for up to ${p.perParty} guests` : "per person");

/* one Offer per printed visitor price: the adult price, then the child price where there is one */
function offers(S, url, p) {
  const base = { "@type": "Offer", priceCurrency: "USD", availability: "https://schema.org/InStock", url, seller: orgRef(S) };
  const list = [{ ...base, name: p.perParty ? "Per booking" : "Adult", price: p.visitor.usd, priceSpecification: { "@type": "UnitPriceSpecification", price: p.visitor.usd, priceCurrency: "USD", unitText: unit(p) } }];
  if (p.visitor.usdChild != null) list.push({ ...base, name: "Child", price: p.visitor.usdChild, priceSpecification: { "@type": "UnitPriceSpecification", price: p.visitor.usdChild, priceCurrency: "USD", unitText: "per child" } });
  return list.length === 1 ? list[0] : list;
}

/* The tour or day-pass place itself, with where it is, a photo set, its price range and the plain facts. */
export function venueNodes(S, v, { url, images, products, areaLabel }) {
  const usd = products.filter((p) => p.visitor).map((p) => p.visitor.usd);
  const isLounge = (v.categories || []).some((c) => /lounge/i.test(c));
  const place = {
    "@context": "https://schema.org",
    "@type": isLounge ? "LocalBusiness" : "TouristAttraction",
    "@id": `${url}#place`,
    name: v.name,
    description: v.blurb,
    url,
    image: images.slice(0, 6),
    address: { "@type": "PostalAddress", addressLocality: areaLabel || undefined, addressRegion: v.parish, addressCountry: "JM" },
    ...(v.lat != null && v.lng != null ? { geo: { "@type": "GeoCoordinates", latitude: v.lat, longitude: v.lng } } : {}),
    isAccessibleForFree: false,
    ...(v.facts && v.facts.length ? { additionalProperty: v.facts.map((f) => ({ "@type": "PropertyValue", name: "Good to know", value: f })) } : {}),
    ...(v.pickupShort ? { amenityFeature: { "@type": "LocationFeatureSpecification", name: v.pickupShort, value: true } } : {}),
    ...(usd.length ? { offers: { "@type": "AggregateOffer", priceCurrency: "USD", lowPrice: Math.min(...usd), highPrice: Math.max(...usd), offerCount: usd.length, seller: orgRef(S) } } : {}),
    ...(v.adultsOnly ? { typicalAgeRange: "18-" } : {}),
  };
  /* each bookable option: a Product (what Google reads for prices) that is also a TouristTrip (what it is).
     No brand or provider: the operator runs the day, Golden sells it, and the offers' seller says that. */
  const trips = products.filter((p) => p.visitor).map((p) => ({
    "@context": "https://schema.org",
    "@type": ["Product", "TouristTrip"],
    name: `${v.name}: ${p.name}`,
    description: [p.desc, p.hours ? `Length: ${p.hours}.` : ""].filter(Boolean).join(" "),
    image: images[0],
    url,
    ...(p.times && p.times.length ? { additionalProperty: { "@type": "PropertyValue", name: "Start times", value: p.times.join(", ") } } : {}),
    touristType: p.audience === "residents" ? "Jamaica residents" : undefined,
    offers: offers(S, url, p),
  }));
  return [place, ...trips];
}

/* the hub and area lists: each item names the place, its page, a photo and the lowest printed price */
export function listItem(S, v, i, url, image, from) {
  const isLounge = (v.categories || []).some((c) => /lounge/i.test(c));
  return {
    "@type": "ListItem",
    position: i + 1,
    url,
    item: {
      "@type": isLounge ? "LocalBusiness" : "TouristAttraction",
      name: v.name,
      url,
      description: v.blurb,
      image,
      address: { "@type": "PostalAddress", addressRegion: v.parish, addressCountry: "JM" },
      ...(from && from.usd != null ? { offers: { "@type": "AggregateOffer", priceCurrency: "USD", lowPrice: from.usd, seller: orgRef(S) } } : {}),
    },
  };
}
