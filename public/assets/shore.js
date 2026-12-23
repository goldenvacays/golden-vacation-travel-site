/* Golden Experiences: the shore excursions page (/experiences/shore-excursions). ?port= (a port slug or region) and ?aboard= (minutes after midnight, one of the chips) open it on a given ship day.
   Reads window.GV_SHORE (written by scripts/build-experiences.mjs) and shows, for the guest's port and all-aboard time, the days
   out that get them back to the pier in time: an hour before all-aboard, or sd.backBy when they haven't said. The fit uses the
   same ship-day facts as the tour pages and the checkout (each option's start times and length, the drive from the port), and
   the card shows the earliest start the guest can reach from the pier. Tabs: Top picks, Tours, Resort day passes. */
(function () {
  "use strict";
  var D = window.GV_SHORE;
  if (!D) return;
  var SD = D.sd, $ = function (s, r) { return (r || document).querySelector(s); }, $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); };
  var clock = function (m) { m = Math.round(m / 5) * 5; var h = Math.floor(m / 60) % 24, mi = m % 60; return (h % 12 || 12) + ":" + (mi < 10 ? "0" : "") + mi + (h >= 12 ? "pm" : "am"); };
  var dur = function (m) { m = Math.round(m / 5) * 5; var h = Math.floor(m / 60), mi = m % 60; if (!h) return mi + " min"; if (!mi) return h === 1 ? "1 hour" : h + " hours"; return h + " h " + (mi < 10 ? "0" : "") + mi; };
  var money = function (n) { var j = Math.round((n * D.rate) / 100) * 100; return '<span class="usd-v">US$' + String(n).replace(/\.0+$/, "") + '</span><span class="jmd-v">≈ J$' + String(j).replace(/\B(?=(\d{3})+(?!\d))/g, ",") + "</span>"; };
  var wa = function (t) { return "https://wa.me/" + D.wa + "?text=" + encodeURIComponent(t); };

  var q = new URLSearchParams(location.search);
  var portQ = q.get("port") || "";
  var startPort = (D.ports.filter(function (p) { return p.slug === portQ || p.region === portQ; })[0] || D.ports[0]).slug;
  var aboardQ = +q.get("aboard") || 0, aboardOk = D.aboard.some(function (a) { return a[0] === aboardQ; });
  var arriveQ = +q.get("arrive") || 0, arriveOk = D.arrive.some(function (a) { return a[0] === arriveQ; });
  var dateQ = /^\d{4}-\d{2}-\d{2}$/.test(q.get("date") || "") ? q.get("date") : "";
  var state = { port: startPort, aboard: aboardOk ? aboardQ : 0, arrive: arriveOk ? arriveQ : 0, date: dateQ, tab: "top" };
  /* the address keeps the guest's port, times and date, so a link from an ad or a message opens on the same day out */
  function remember() { try { var u = new URL(location.href); u.searchParams.set("port", state.port); [["aboard", state.aboard], ["arrive", state.arrive], ["date", state.date]].forEach(function (kv) { if (kv[1]) u.searchParams.set(kv[0], kv[1]); else u.searchParams.delete(kv[0]); }); history.replaceState(null, "", u.pathname + u.search + u.hash); } catch (e) {} }
  /* leaving the pier: SD.arrive when the guest hasn't said when the ship docks, otherwise SD.offShip minutes after it docks */
  function leavePier() { return state.arrive ? state.arrive + (SD.offShip || 30) : SD.arrive; }
  var DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function closedOn(v, date) {
    if (!date) return "";
    var t = new Date(date + "T12:00:00"); if (isNaN(t)) return "";
    var md = date.slice(5), wd = t.getDay(), label = DAYS[wd] + " " + t.getDate() + " " + MONTHS[t.getMonth()];
    if ((v.cw || []).indexOf(wd) >= 0 || (v.bo || []).indexOf(md) >= 0) return "Closed on " + label + ".";
    return "";
  }

  /* one day out, for one port and back-by time: does it fit, and which option the card leads with */
  function plan(v, port, backBy) {
    var d = v.drive[port];
    if (d == null) return null;
    if (!v.sd) return d <= SD.okDrive ? { v: v, fit: "no", why: "Not on ship days." } : null;
    if (d > SD.askDrive) return null;
    var shut = closedOn(v, state.date);
    if (shut) return { v: v, fit: "no", why: shut };
    var back = d + (SD.buf || 0); /* the drive back, with time for traffic */
    var tier = d > SD.okDrive ? "ask" : "ok", arrive = leavePier() + d, best = null, lead = null;
    v.products.forEach(function (p) {
      var o = null;
      if (p.flex) {
        var open = p.starts.length ? p.starts[0] : SD.arrive, start = Math.max(arrive, open), end = Math.min(p.close || 1440, backBy - back);
        if (start + Math.min(p.mins, 120) + back <= backBy && end > start) o = { p: p, start: start, end: end, pier: end + back, timed: 1 };
      } else if (p.starts.length) {
        var ok = p.starts.filter(function (s) { return s >= arrive && s + p.mins + back <= backBy; });
        if (ok.length) o = { p: p, start: ok[0], end: ok[0] + p.mins, pier: ok[0] + p.mins + back, timed: 1 };
      } else {
        var st = Math.max(arrive, p.open || 0);
        if (st + p.mins + back <= backBy) o = { p: p, start: st, end: st + p.mins, pier: st + p.mins + back, timed: p.open ? 1 : 0 };
      }
      if (o && v.lead === p.id) lead = o;
      if (o && (!best || p.usd < best.p.usd || (p.usd === best.p.usd && o.pier < best.pier))) best = o;
    });
    if (lead) best = lead; /* a day out can name the option it is known for (JamWest Braco: the ATV), and the card leads with it when it fits */
    if (!best) return { v: v, fit: "no", why: d > 60 ? "About " + dur(d) + " each way, too far for the hours in port." : "No start gets you back to the pier in time." };
    var from = Math.min.apply(null, v.products.map(function (p) { return p.usd; }));
    return { v: v, fit: tier, d: d, o: best, from: from, there: best.end - best.start, leave: best.start - d, many: v.products.length > 1 };
  }
  function plans(port, backBy) { return D.venues.map(function (v) { return plan(v, port, backBy); }).filter(Boolean); }
  function backByOf(aboard) { return aboard ? aboard - 60 : SD.backBy; }

  function card(x, port, aboard) {
    var v = x.v, o = x.o, P = D.ports.filter(function (p) { return p.slug === port; })[0];
    var href = D.base + "/" + v.slug + "?hotel=" + encodeURIComponent(port) + (o.p.id ? "&option=" + encodeURIComponent(o.p.id) : "");
    var ask = x.fit === "ask";
    var cta = ask ? '<a class="sh-go alt" href="' + esc(wa("Hi Golden Vacation! I'm in port at " + P.name + (aboard ? ", all-aboard " + clock(aboard) : "") + ". Can I do " + v.name + " and be back in time? Ref GV-EXP-SHORE")) + '">Ask us first</a>'
      : '<a class="sh-go" href="' + esc(href) + '">' + (v.booking === "instant" ? "Book now" : "Check my date") + "</a>";
    var pay = ask ? "We check your times first" : v.booking === "instant" ? "Pay now, confirmed straight away" : "We confirm your date, then you pay";
    var pier = v.pass
      ? '<p class="sh-pier"><small>Time at the resort</small><b>' + dur(x.there) + "</b><span>Leave the resort by " + clock(o.end) + "</span></p>"
      : '<p class="sh-pier"><small>Back at the pier by</small><b>' + clock(o.pier) + "</b><span>" + (aboard ? dur(aboard - o.pier) + " before all-aboard" : "With the usual " + clock(SD.backBy + 60) + " all-aboard") + "</span></p>";
    var facts = [(v.pass && /^\d/.test(o.p.hours) ? "Resort open " : "") + o.p.hours, v.closed, "Full refund 72 hours ahead"].filter(Boolean).join(" · ");
    return '<article class="sh-tk">' +
      (ask ? '<span class="sh-badge">Long day, we check first</span>' : "") +
      '<a class="sh-ph" href="' + esc(href) + '" tabindex="-1" aria-hidden="true"><img src="' + esc(v.img) + '" alt="' + esc(v.alt) + '" loading="lazy" decoding="async">' + (v.pass ? '<span class="sh-pass">Day pass</span>' : "") + '<span class="sh-drive">' + dur(x.d) + " from the pier</span></a>" +
      '<div class="sh-tt"><small>' + esc(v.pass ? "Resort day pass" : o.p.name) + '</small><h3><a href="' + esc(href) + '">' + esc(v.name) + "</a></h3></div>" +
      '<div class="sh-tb">' + pier +
      (v.chips.length ? '<ul class="sh-sell">' + v.chips.map(function (c) { return "<li>" + esc(c) + "</li>"; }).join("") + "</ul>" : "") +
      '<p class="sh-facts">' + esc(facts) + "</p>" +
      '<p class="sh-when"><b>' + esc(o.p.name) + ", " + (o.timed ? clock(o.start) + " to " + clock(o.end) : esc(o.p.hours.charAt(0).toLowerCase() + o.p.hours.slice(1))) + "</b><small>Leave the pier " + clock(x.leave) + ", " + dur(x.d) + " each way</small></p>" +
      '<div class="sh-foot"><div class="sh-price"><small>' + (x.many ? "From" : "Per person") + "</small><b>" + money(x.many ? x.from : o.p.usd) + "</b><span class=\"sh-pay\">" + esc(pay) + "</span></div>" + cta + "</div>" +
      "</div></article>";
  }

  function render() {
    var port = state.port, aboard = state.aboard, backBy = backByOf(aboard), P = D.ports.filter(function (p) { return p.slug === port; })[0];
    var all = plans(port, backBy), fits = all.filter(function (x) { return x.fit !== "no"; }), no = all.filter(function (x) { return x.fit === "no"; });
    fits.sort(function (a, b) { return a.d - b.d; });
    var ranked = fits.filter(function (x) { return x.fit === "ok"; }).sort(function (a, b) { return b.there - a.there; });
    var top = ranked.filter(function (x) { return !x.v.pass; }).slice(0, 2).concat(ranked.filter(function (x) { return x.v.pass; }).slice(0, 3)).sort(function (a, b) { return ranked.indexOf(a) - ranked.indexOf(b); });
    var tours = fits.filter(function (x) { return !x.v.pass; }), passes = fits.filter(function (x) { return x.v.pass; });
    var lists = { top: top, tours: tours, passes: passes };
    var list = lists[state.tab] || top;

    $$("[data-port]").forEach(function (b) { var k = b.getAttribute("data-port"); b.setAttribute("aria-pressed", k === port ? "true" : "false"); var n = plans(k, backBy).filter(function (x) { return x.fit !== "no"; }).length, c = $(".sh-cnt", b); if (c) c.textContent = n; });
    $$("[data-aboard]").forEach(function (b) { b.setAttribute("aria-pressed", +b.getAttribute("data-aboard") === aboard ? "true" : "false"); });
    $$("[data-arrive]").forEach(function (b) { b.setAttribute("aria-pressed", +b.getAttribute("data-arrive") === state.arrive ? "true" : "false"); });
    var hero = $("#sh-hero"), H = D.heroes && D.heroes[port]; if (hero && H && hero.getAttribute("src") !== H.img) { hero.setAttribute("src", H.img); hero.setAttribute("alt", H.alt); }
    $$("[data-tab]").forEach(function (b) { var k = b.getAttribute("data-tab"); b.setAttribute("aria-selected", k === state.tab ? "true" : "false"); $("span", b).textContent = lists[k].length; });

    var st = $("#sh-sticker"); if (st) { $("b", st).textContent = fits.length + " days out fit a ship day from " + P.name; $("small", st).textContent = "Back at the pier by " + clock(backBy); }
    var mb = $("#sh-mbar span"); if (mb) mb.textContent = P.name + " · " + fits.length + " days out fit";

    var h2 = $("#sh-h2"), sub = $("#sh-sub");
    if (state.tab === "top") { h2.textContent = "Top days out from " + P.name + "."; sub.textContent = "Our picks for this ship day, the most time there first."; }
    else if (state.tab === "tours") { h2.textContent = "Tours that fit your ship day."; sub.textContent = "Nearest first, with the drive from the pier and the time you're back."; }
    else { h2.textContent = "Resort day passes that fit."; sub.innerHTML = passes.length ? "Pool, beach, food and drinks included. Every resort day here has you back at the pier by <b>" + clock(backBy) + "</b>." : "Pool, beach, food and drinks included."; }

    $("#sh-grid").innerHTML = list.map(function (x) { return card(x, port, aboard); }).join("");
    $("#sh-empty").hidden = list.length > 0;

    var nl = $("#sh-not-list"), nb = $("#sh-not");
    nb.hidden = !no.length || state.tab === "passes";
    nl.innerHTML = no.map(function (x) { return "<li><b>" + esc(x.v.name) + "</b><span>" + esc(x.why) + "</span></li>"; }).join("");
  }

  $$("[data-port]").forEach(function (b) { b.addEventListener("click", function () { state.port = b.getAttribute("data-port"); render(); remember(); track("shore_port", { port: state.port }); }); });
  $$("[data-aboard]").forEach(function (b) { b.addEventListener("click", function () { state.aboard = +b.getAttribute("data-aboard") || 0; render(); remember(); track("shore_aboard", { aboard: state.aboard }); }); });
  $$("[data-arrive]").forEach(function (b) { b.addEventListener("click", function () { state.arrive = +b.getAttribute("data-arrive") || 0; render(); remember(); track("shore_arrive", { arrive: state.arrive }); }); });
  var dateIn = $("#sh-date");
  if (dateIn) { if (state.date) dateIn.value = state.date; dateIn.addEventListener("change", function () { state.date = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(dateIn.value) ? dateIn.value : ""; render(); remember(); track("shore_date", { date: state.date ? 1 : 0 }); }); }
  $$("[data-tab]").forEach(function (b) { b.addEventListener("click", function () { state.tab = b.getAttribute("data-tab"); render(); }); });
  /* the phone bar steps aside while the results are on screen, so it never covers a price or a button */
  var bar = $("#sh-mbar"), panel = $(".sh-panel");
  if (bar && panel && "IntersectionObserver" in window) new IntersectionObserver(function (es) { es.forEach(function (e) { bar.classList.toggle("off", e.isIntersecting); }); }, { rootMargin: "0px 0px -20% 0px" }).observe(panel);
  $$("[data-find]").forEach(function (a) { a.addEventListener("click", function (e) { e.preventDefault(); state.tab = "top"; render(); var t = $("#sh-tabs"); if (t) t.scrollIntoView({ behavior: "smooth", block: "start" }); track("shore_find", { port: state.port, aboard: state.aboard }); }); });
  function track(name, params) { try { if (window.gtag) window.gtag("event", name, params || {}); } catch (e) {} }
  render();
})();
