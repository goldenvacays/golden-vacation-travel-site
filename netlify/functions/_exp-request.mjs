/* A request sent from a tour or day pass page (the exp-enquiries form, sent by email): the guest's own copy.
   It repeats what they asked for in their page's language, with their reference and what happens next.
   submission-created.mjs sends it. The team's card for the same request is the exp-enquiries case in _notify.mjs.

   The rows come from the request text the page builds once (message() in public/assets/experiences.js):
     line 1  the heading with the reference
     line 2  the tour or resort
     line 3  the option, with its hours
     then    "Label: value" lines (rate, date, guests, pickup, choice, total, name, note, cruise)
     last    the page it was sent from
   so a price, a date or a pickup reads here exactly as it did on the page, in English or Spanish. */

import { esc } from "./_notify.mjs";

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const WHATSAPP = "+1 876 360 1567", PHONE = "876 817 3467";
const clip = (s, n) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1).trim()}…` : t; };

/* only a request sent by email, with an address we can write to, gets a copy (a WhatsApp request is answered in WhatsApp) */
export const wantsRequestCopy = (f = {}) => f.via === "email" && EMAIL_RE.test(String(f.email || "").trim());

/* the option, then the rows the guest saw. Anything that isn't a plain "Label: value" line is left out, so are their own
   name (the email already greets them) and the notes the page adds for the team at the end of a cruise line. */
export function requestRows(f = {}) {
  const es = f.lang === "es";
  const lines = String(f.message || "").split(/\n+/).map((s) => s.trim()).filter(Boolean);
  const whole = lines.length >= 4;
  const option = clip(whole ? lines[2] : [f.product, f.hours ? `(${f.hours})` : ""].filter(Boolean).join(" "), 160);
  const label = { pass: es ? "Pase" : "Pass", flight: es ? "Sala" : "Lounge", stay: es ? "Estancia" : "Stay" }[f.type] || "Tour";
  const rows = option ? [[label, option]] : [];
  for (const l of whole ? lines.slice(3) : []) {
    if (/goldenvacays\.com\//i.test(l)) continue;
    const m = l.match(/^([^:]{2,24}):\s*(.+)$/);
    if (!m) continue;
    const k = m[1].trim();
    if (/^(name|nombre)$/i.test(k)) continue;
    rows.push([k, clip(/^(cruise|crucero)$/i.test(k) ? m[2].replace(/\s*\([^)]*\)\s*$/, "") : m[2], 300)]);
  }
  return rows.slice(0, 11);
}

export function expRequestEmail(f = {}) {
  const es = f.lang === "es";
  const ref = clip(f.ref, 24), venue = clip(f.venue, 90) || "Golden Experiences";
  const first = clip(String(f.name || "").trim().split(/\s+/)[0], 40);
  const rows = requestRows(f);
  const when = (rows.find(([k]) => /^(date|fecha|arrives|departs)$/i.test(k)) || [])[1] || "";
  const T = es
    ? { hi: first ? `Hola, ${first}:` : "Hola:", got: `Recibimos tu solicitud para ${venue}.`, free: "No se ha cobrado nada.",
        ref: "Tu número de referencia es ", next: "Uno de nuestros asesores de viaje la revisa y te responde en horario de oficina, por correo o por WhatsApp. Pagas solo cuando esté confirmada, con un enlace seguro de pago.",
        fix: "¿Ves un error? Responde a este correo y lo corregimos antes de confirmar.", ask: `¿Preguntas? WhatsApp ${WHATSAPP} o llama al ${PHONE}. Te atendemos en español.`,
        subject: `Solicitud recibida: ${venue}${when ? `, ${when}` : ""} (${ref})` }
    : { hi: first ? `Hi ${first},` : "Hi there,", got: `We have your request for ${venue}.`, free: "Nothing has been charged.",
        ref: "Your reference is ", next: "One of our travel professionals checks it and replies within working hours, by email or WhatsApp. You pay only once it is confirmed, by secure card link.",
        fix: "Spotted a mistake? Reply to this email and we fix it before we confirm.", ask: `Questions? WhatsApp ${WHATSAPP} or call ${PHONE}.`,
        subject: `Request received: ${venue}${when ? `, ${when}` : ""} (${ref})` };
  const text = [T.hi, "", `${T.got} ${T.free}`, "", ...rows.map(([k, v]) => `${k}: ${v}`), "", `${T.ref}${ref}. ${T.next}`, "", T.fix, T.ask, "", "Golden Vacation & Travel"].join("\n");
  const html = `<div style="font-family:Archivo,Helvetica,Arial,sans-serif;color:#0E0F0E;max-width:560px;line-height:1.5;font-size:16px"><p>${esc(T.hi)}</p><p><b>${esc(T.got)}</b> ${esc(T.free)}</p><table style="border-collapse:collapse;font-size:15px;margin:10px 0">${rows.map(([k, v]) => `<tr><td style="padding:6px 14px 6px 0;color:#5A5F57;vertical-align:top;white-space:nowrap">${esc(k)}</td><td style="padding:6px 0;vertical-align:top">${esc(v)}</td></tr>`).join("")}</table><p>${esc(T.ref)}<b style="background:#F2B93B;padding:2px 8px;border-radius:999px">${esc(ref)}</b>. ${esc(T.next)}</p><p style="font-size:14px;color:#5A5F57">${esc(T.fix)}</p><p style="font-size:14px;margin-top:22px">${esc(T.ask)}<br><b>Golden Vacation &amp; Travel</b></p></div>`;
  return { subject: T.subject, text, html };
}
