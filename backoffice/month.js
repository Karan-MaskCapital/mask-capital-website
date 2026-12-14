/* One tally month as a guided flow:
 *   1 Review trader terms   2 Who traded   3 Secure last month   4 Trading days
 *   5 Mixed interest      6 Interest     7 Tally (gross → total payable)   8 Finalise & archive */
(function () {
  "use strict";
  var C = window.TallyCalc;
  function $(id) { return document.getElementById(id); }
  function BO() { return window.BO; }
  function esc(s) { return BO().esc(s); }
  function isAdmin() { var m = BO().me(); return m && m.role === "admin"; }
  function lbl(s) { return BO().lbl(s); }

  var MS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var ML = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  function mLabel(m, long) { var p = String(m).split("-"); return (long ? ML : MS)[+p[1] - 1] + " " + p[0]; }
  function dLabel(d, year) { if (!d) return "–"; var x = new Date(d + "T00:00:00"); return x.toLocaleDateString("en-IN", year ? { weekday: "short", day: "numeric", month: "short", year: "numeric" } : { weekday: "short", day: "numeric", month: "short" }); }
  function isNum(v) { return v !== null && v !== undefined && v !== "" && !isNaN(+v); }
  function N(v) { return isNum(v) ? +v : 0; }
  function fmt(v) { if (!isNum(v)) return "–"; var n = +v; return n.toLocaleString("en-IN", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }); }
  function money(v) { return isNum(v) ? '<span class="' + (+v < 0 ? "tt-neg" : "") + '">' + fmt(v) + "</span>" : '<span class="tt-dim">–</span>'; }
  function rupees(v) { return isNum(v) ? "₹" + fmt(v) : "–"; }
  function short(v) {
    if (!isNum(v)) return "–";
    var n = +v, a = Math.abs(n), s = n < 0 ? "−" : "";
    if (a >= 1e7) return s + (a / 1e7).toFixed(2).replace(/\.?0+$/, "") + " Cr";
    if (a >= 1e5) return s + (a / 1e5).toFixed(2).replace(/\.?0+$/, "") + " L";
    return s + Math.round(a).toLocaleString("en-IN");
  }
  function parseNum(s) {
    s = String(s == null ? "" : s).trim();
    if (!s) return null;
    var t = s.replace(/[₹\s]/g, "").replace(/^Rs\.?/i, "");
    if (!/^\(?[-−]?[\d,]*\.?\d+\)?%?$/.test(t)) return null;
    var neg = /^\(.*\)$/.test(t) || /^[-−]/.test(t);
    var n = parseFloat(t.replace(/[^0-9.]/g, ""));
    if (isNaN(n)) return null;
    return neg ? -n : n;
  }
  function same(a, b) { return (isNum(a) ? +a : null) === (isNum(b) ? +b : null); }
  function store(k, v) { try { if (v === undefined) return JSON.parse(localStorage.getItem("mask_bo_" + k) || "null"); localStorage.setItem("mask_bo_" + k, JSON.stringify(v)); } catch (e) { return null; } }
  function msg(text, kind) { var el = $("mwMsg"); if (el) BO().status(el, text, kind); }

  var STEPS = [
    { id: "terms", t: "Review trader terms", d: "Check every trader’s terms for this month first: pay %, salary, fund and deposit, interest rate, greek and facility costs, MG share, account code" },
    { id: "traders", t: "Who traded", d: "Choose who traded this month, add new traders, close out those who left" },
    { id: "secure", t: "Secure last month", d: "Lock last month’s trader sheets so they stay exactly as issued" },
    { id: "days", t: "Trading days", d: "The month’s trading days from the calendar, and fewer days for a trader if needed" },
    { id: "mixed", t: "Mixed interest", d: "For traders whose fund or deposit changed during the month" },
    { id: "interest", t: "Interest", d: "Broker sheet interest against the minimum; the higher is charged" },
    { id: "tally", t: "Tally", d: "Gross → loss C/F → costs → NET → trader % → salary C/F → total payable" },
    { id: "finish", t: "Finalise", d: "Check, lock the month and archive every sheet" },
  ];
  var S = { linkRows: null, month: null, step: null, D: null, dirty: false, onStep: null, cal: null, calEdits: {}, open: {}, termsApply: true, termsComment: "" };

  function E() { return S.D.entries; }
  function draft() { return S.D && S.D.month.status === "draft"; }
  function editable(e) { return draft() && !(e && e.legacy); }
  function find(id) { return E().filter(function (x) { return x.trader_id === +id; })[0]; }
  function b() { return S.D.broker; }
  function rule() { return (S.D.calendar && S.D.calendar.rule) || b().cal_rule || "tuesday"; }
  var RULES = { tuesday: "Last Tuesday to last Tuesday", month: "Calendar month (1st to last day)" };
  function monthDays() { return S.D.month.days; }
  function tDays(e) { return isNum(e.days) ? +e.days : N(monthDays()); }
  function period() { var c = S.D.calendar || {}; return { start: c.start_date || (c.auto_period || {}).start_date, end: c.end_date || (c.auto_period || {}).end_date }; }

  /* ================================================================ load / compute */
  function open(month, step, onStep) {
    S.onStep = onStep; S.month = month; S.dirty = false; S.open = {}; S.cal = null; S.calEdits = {};
    $("mwHead").innerHTML = '<p class="tt-dim">Loading ' + esc(mLabel(month, true)) + "…</p>";
    $("mwSteps").innerHTML = ""; $("mwPanel").innerHTML = ""; $("mwBar").innerHTML = "";
    load().then(function () { show(STEPS.some(function (s) { return s.id === step; }) ? step : defaultStep()); })
      .catch(function (err) { $("mwHead").innerHTML = '<p class="tt-neg">' + esc(err.message) + "</p>"; });
  }
  function load() {
    return BO().api("GET", "/api/tally/months/" + S.month).then(function (j) {
      S.D = j;
      j.entries.forEach(function (e) {
        e.mixed_rows = (e.mixed_rows || []).map(function (r) { return { fund: r.fund, deposit: r.deposit, interest_rate: r.interest_rate, start_date: r.start_date, end_date: r.end_date, days: r.days }; });
        e.gcom_new = e.gcom || "";
      });
      if (draft()) recompute();
    });
  }
  function mixedTotal(e) { return e.mixed_rows.reduce(function (a, r) { return a + C.mixedRow(r).total; }, 0); }
  function recompute() {
    var tmap = {};
    E().forEach(function (e) { tmap[e.trader_id] = { linked_to: e.linked_to }; if (!e.legacy) e.mixed_interest = e.mixed_rows.length ? mixedTotal(e) : null; });
    var res = C.computeMonth(E(), tmap, monthDays());
    res.forEach(function (r, i) {
      var e = E()[i];
      if (!e.legacy) ["min_interest", "interest", "nse_net", "net_total", "payable", "incentive", "prof_fees", "jm_share", "mg_share"].forEach(function (k) { e[k] = r[k]; });
    });
  }
  function defaultStep() {
    if (!draft()) return "tally";
    var last = store("mw_last_" + b().id + "_" + S.month);
    return last || "terms";
  }
  function visited(id) { return (store("mw_seen_" + b().id + "_" + S.month) || []).indexOf(id) >= 0; }
  function markVisited(id) { var v = store("mw_seen_" + b().id + "_" + S.month) || []; if (v.indexOf(id) < 0) { v.push(id); store("mw_seen_" + b().id + "_" + S.month, v); } }

  /* ================================================================ step status (shown on the step bar) */
  function live(e) { return !e.legacy; }
  function missingGross() { return E().filter(function (e) { return live(e) && !isNum(e.gross) && !e.linked_to; }); }
  function missingSheetInt() { return E().filter(function (e) { return live(e) && !e.mixed && !isNum(e.grd_interest) && !e.linked_to && N(e.fund) > 0; }); }
  function mixedBad() { return E().filter(function (e) { return live(e) && e.mixed && (!e.mixed_rows.length || mixedDays(e) !== tDays(e)); }); }
  function mixedDays(e) { return e.mixed_rows.reduce(function (a, r) { return a + C.mixedRow(r).days; }, 0); }
  function termDiffs(e) {
    return [["trader_pct", "std_pct"], ["salary", "std_salary"], ["fund", "std_fund"], ["deposit", "std_deposit"], ["interest_rate", "std_rate"], ["greek", "std_greek"], ["facility", "std_facility"], ["technical", "std_technical"], ["mg_pct", "std_mg"]]
      .filter(function (p) { return !same(e[p[0]], e[p[1]]); }).map(function (p) { return p[0]; })
      .concat(!e.legacy && (e.min_on ? 1 : 0) !== (e.std_min_on ? 1 : 0) ? ["min_on"] : [])
      .concat((e.gcom_new || "") !== (e.gcom || "") ? ["gcom"] : []);
  }
  function archived(a, n) { return a && a.n >= n && n > 0; }
  function stepState(id) {
    var D = S.D, es = E();
    switch (id) {
      case "secure":
        if (!D.prev) return { cls: "done", note: "First month" };
        if (D.prev.status !== "final") return { cls: "warn", note: mLabel(D.prev.month) + " is a draft" };
        return archived(D.prev.archive, D.prev.entries) ? { cls: "done", note: mLabel(D.prev.month) + " archived" } : { cls: "warn", note: "Not archived yet" };
      case "traders": return { cls: visited(id) || !draft() ? "done" : "", note: es.length + " trader" + (es.length === 1 ? "" : "s") };
      case "terms": var k = es.filter(function (e) { return live(e) && termDiffs(e).length; }).length;
        return { cls: visited(id) || !draft() ? "done" : "", note: k ? k + " changed this month" : "As standing terms" };
      case "days": var o = es.filter(function (e) { return isNum(e.days); }).length;
        return { cls: visited(id) || !draft() ? "done" : "", note: (isNum(D.month.days) ? D.month.days + " days" : "Days not set") + (o ? " · " + o + " custom" : "") };
      case "mixed": var mx = es.filter(function (e) { return e.mixed; }).length, bad = mixedBad().length;
        return { cls: bad ? "warn" : visited(id) || !draft() ? "done" : "", note: bad ? bad + " to check" : mx ? mx + " mixed" : "None" };
      case "interest": var mi = missingSheetInt().length, tot = es.reduce(function (a, e) { return a + N(e.interest); }, 0);
        return { cls: mi && draft() ? "warn" : visited(id) || !draft() ? "done" : "", note: mi && draft() ? mi + " without sheet interest" : "₹" + short(tot) };
      case "tally": var mg = missingGross().length;
        return { cls: mg && draft() ? "warn" : visited(id) || !draft() ? "done" : "", note: mg && draft() ? mg + " without gross" : "NET ₹" + short(es.reduce(function (a, e) { return a + N(e.net_total); }, 0)) };
      case "finish":
        if (draft()) return { cls: "", note: "Draft" };
        return archived(D.archive, es.length) ? { cls: "done", note: "Final · archived" } : { cls: "warn", note: "Final · not archived" };
    }
    return { cls: "", note: "" };
  }

  /* ================================================================ frame */
  function show(step) {
    S.step = step;
    if (draft()) { markVisited(step); store("mw_last_" + b().id + "_" + S.month, step); }
    if (S.onStep) S.onStep(step);
    renderHead(); renderSteps(); renderPanel(); renderBar();
    window.scrollTo(0, 0);
  }
  function renderHead() {
    var D = S.D, m = D.month, p = period();
    var bits = [esc(b().name)];
    if (p.start) bits.push(dLabel(p.start) + " – " + dLabel(p.end, true));
    if (isNum(m.days)) bits.push(m.days + " trading days");
    bits.push(E().length + " traders");
    $("mwHead").innerHTML = '<div class="bo-head mw-head"><div>' +
      '<h2 class="bo-h1">' + esc(mLabel(S.month, true)) + " " + (m.status === "final" ? '<span class="bo-pill">Final</span>' : '<span class="bo-pill bo-pill--warn">Draft</span>') +
      (archived(D.archive, E().length) ? ' <span class="bo-pill mw-lock" title="Trader sheets archived and locked">🔒 Archived</span>' : "") + "</h2>" +
      '<p class="tt-meta">' + bits.join(" · ") + (m.source === "import" ? " · from the Google Sheet" : "") +
      (m.status === "final" && m.finalized_by ? " · finalised by " + esc(m.finalized_by) + (m.finalized_at ? " on " + esc(m.finalized_at.slice(0, 10)) : "") : "") + "</p></div>" +
      '<div class="bo-actions tt-noprint">' + packButtons() + "</div></div>";
  }
  function packButtons() {
    return '<details class="mw-pack"><summary class="btn btn--line btn--sm">Downloads ▾</summary><div class="mw-pack__menu">' +
      '<button type="button" data-dl="pack"><strong>Monthly package (ZIP)</strong><small>All reports and every trader sheet</small></button>' +
      '<button type="button" data-dl="zip"><strong>Trader sheets (ZIP)</strong><small>One PDF per trader</small></button>' +
      '<button type="button" data-dl="p1"><strong>' + esc("Tally - " + b().p1_code) + "</strong><small>Every column, with running totals</small></button>" +
      '<button type="button" data-dl="p2"><strong>' + esc("Tally - " + b().p2_code) + "</strong><small>Without trader %, fees, cash and " + esc(b().p1_label) + "</small></button>" +
      '<button type="button" data-dl="pay"><strong>' + "Trader Pay</strong><small>Leaves out negative incentives</small></button>" +
      '<button type="button" data-dl="disp"><strong>Incentive Dispatch</strong><small>Trader name and incentive, positive incentives only</small></button>' +
      '<button type="button" data-dl="print"><strong>Print this page</strong></button></div></details>';
  }
  function renderSteps() {
    $("mwSteps").innerHTML = STEPS.map(function (s, i) {
      var st = stepState(s.id);
      return '<li><button type="button" data-step="' + s.id + '" class="mw-step ' + (s.id === S.step ? "is-cur " : "") + (st.cls ? "is-" + st.cls : "") + '"' + (s.id === S.step ? ' aria-current="step"' : "") + ">" +
        '<span class="mw-step__n">' + (st.cls === "done" && s.id !== S.step ? "✓" : st.cls === "warn" && s.id !== S.step ? "!" : i + 1) + "</span>" +
        '<span class="mw-step__t">' + esc(s.t) + '</span><span class="mw-step__s">' + esc(st.note) + "</span></button></li>";
    }).join("");
  }
  function stepIndex() { for (var i = 0; i < STEPS.length; i++) if (STEPS[i].id === S.step) return i; return 0; }
  function renderBar() {
    var i = stepIndex(), prev = STEPS[i - 1], next = STEPS[i + 1], ed = draft();
    var saves = ed && ["terms", "days", "mixed", "interest", "tally"].indexOf(S.step) >= 0;
    $("mwBar").innerHTML = '<p class="form__status" id="mwMsg" role="status" aria-live="polite">' + (S.dirty ? "Unsaved changes" : "") + "</p>" +
      '<div class="mw-bar__btns">' +
      (prev ? '<button type="button" class="btn btn--line btn--sm" data-nav="' + prev.id + '">← ' + esc(prev.t) + "</button>" : "") +
      (saves ? '<button type="button" class="btn btn--line btn--sm" data-act="save"' + (S.dirty ? "" : " disabled") + ">Save</button>" : "") +
      (next ? '<button type="button" class="btn btn--gold btn--sm" data-nav="' + next.id + '" data-save="' + (saves ? 1 : 0) + '">' + (saves ? "Save & continue" : "Continue") + " → " + esc(next.t) + "</button>" : "") +
      "</div>";
  }
  function setDirty() { S.dirty = true; var s = $("mwBar").querySelector('[data-act="save"]'); if (s) s.disabled = false; msg("Unsaved changes"); }

  function renderPanel() {
    var s = STEPS[stepIndex()];
    var body = RENDER[s.id]();
    $("mwPanel").innerHTML = '<div class="mw-card__head"><span class="mw-num">' + (stepIndex() + 1) + '</span><div><h3 class="mw-title">' + esc(s.t) + '</h3><p class="mw-desc">' + esc(s.d) + "</p></div></div>" + body;
  }
  /** re-render the step after an edit, keeping focus and horizontal scroll */
  function rerender() {
    var act = document.activeElement, key = null, sel = null;
    if (act && $("mwPanel").contains(act)) {
      key = ["data-k", "data-mx", "data-cal", "data-flag"].map(function (a) { return act.getAttribute(a) ? "[" + a + '="' + act.getAttribute(a) + '"]' : ""; }).join("") +
        (act.getAttribute("data-id") ? '[data-id="' + act.getAttribute("data-id") + '"]' : "");
      try { sel = [act.selectionStart, act.selectionEnd]; } catch (e) {}
    }
    var scrolls = Array.prototype.map.call($("mwPanel").querySelectorAll(".bo-table-wrap"), function (w) { return w.scrollLeft; });
    renderPanel(); renderSteps();
    Array.prototype.forEach.call($("mwPanel").querySelectorAll(".bo-table-wrap"), function (w, i) { if (scrolls[i]) w.scrollLeft = scrolls[i]; });
    if (key) { var el = $("mwPanel").querySelector(key); if (el) { el.focus(); try { if (sel && el.select) el.setSelectionRange(sel[0], sel[1]); } catch (e) {} } }
  }

  /* ================================================================ shared bits */
  var LBL = {
    gross: "Gross", loss_cf: "Loss carried forward", grd_interest: "Sheet interest", greek: "Greek cost", facility: "Facility + GST", technical: "Technical cost",
    trader_pct: "Trader pay %", salary: "Salary", salary_cf: "Salary carried forward", fund: "Fund", deposit: "Deposit", interest_rate: "Interest rate % a year",
    days: "Trading days", mg_pct: "MG share %", incentive_ovr: "Incentive", adjustment: "Adjustment", note: "Note", gcom: "Account code",
  };
  function numIn(e, k, o) {
    o = o || {};
    var v = o.value !== undefined ? o.value : e[k];
    if (!editable(e)) return o.show ? o.show : money(v);
    return '<input class="tt-num' + (o.cls ? " " + o.cls : "") + '" data-id="' + e.trader_id + '" data-k="' + k + '" inputmode="decimal" value="' + (isNum(v) ? fmt(v) : "") + '"' +
      (o.ph ? ' placeholder="' + esc(o.ph) + '"' : "") + (o.title ? ' title="' + esc(o.title) + '"' : "") + ' aria-label="' + esc((LBL[k] || k) + " for " + e.name) + '">';
  }
  function td(html, cls, title) { return '<td class="num' + (cls ? " " + cls : "") + '"' + (title ? ' title="' + esc(title) + '"' : "") + ">" + html + "</td>"; }
  function nameCell(e, extra) {
    return '<td class="mw-name"><strong>' + esc(e.name) + "</strong>" + (e.legacy ? ' <span class="tt-dim" title="Imported from the Google Sheet">sheet</span>' : "") +
      (e.linked_to ? ' <span class="tt-dim" title="Salary deducted from the linked trader">linked</span>' : "") + (extra || "") + "</td>";
  }
  function panel(kind, title, text, actions) {
    return '<div class="mw-note mw-note--' + kind + '"><div><strong>' + title + "</strong>" + (text ? "<p>" + text + "</p>" : "") + "</div>" + (actions ? '<div class="mw-note__act">' + actions + "</div>" : "") + "</div>";
  }
  function empty() { return panel("info", "No traders in this month yet", "Go to <em>Who traded</em> and switch on the traders who traded.", '<button type="button" class="btn btn--gold btn--sm" data-nav="traders">Who traded →</button>'); }

  /* ================================================================ 3 secure last month */
  var RENDER = {};
  RENDER.secure = function () {
    var p = S.D.prev;
    if (!p) return panel("ok", "Nothing to secure", "This is the first month on record for " + esc(b().name) + ".");
    if (p.status !== "final")
      return panel("warn", mLabel(p.month, true) + " is still a draft", "Finish and finalise it first. Its figures become this month’s carry-forwards, and its trader sheets are the receipts you will rely on later.",
        '<button type="button" class="btn btn--gold btn--sm" data-goto="' + p.month + '/finish">Open ' + mLabel(p.month) + " →</button>");
    if (archived(p.archive, p.entries))
      return panel("lock", "🔒 " + mLabel(p.month, true) + " is locked and archived",
        p.archive.n + " trader sheet" + (p.archive.n === 1 ? "" : "s") + " stored on " + esc(String(p.archive.at || "").slice(0, 10)) + ". Archived sheets can never be edited or deleted, by anyone. If a trader questions a figure months later, download the sheet exactly as it was issued; the SHA-256 fingerprint proves it is unchanged.") +
        '<div id="mwReceipts" data-month="' + p.month + '"><p class="tt-dim">Loading the archive…</p></div>';
    return panel("warn", "Archive " + mLabel(p.month, true) + " before you start",
      mLabel(p.month) + " is final but its trader sheets are not archived yet. Archiving makes a PDF of every trader sheet and the four month reports, exactly as they stand now, and stores them permanently. They can never be changed or deleted afterwards, even by accident.",
      '<button type="button" class="btn btn--gold btn--sm" data-act="archive" data-month="' + p.month + '">🔒 Archive ' + mLabel(p.month) + " sheets</button>");
  };
  function receiptsTable(month, el) {
    BO().api("GET", "/api/tally/receipts?month=" + month).then(function (j) {
      var rs = j.receipts;
      var kinds = { trader: "Trader sheet", p1: "Tally - " + b().p1_code, p2: "Tally - " + b().p2_code, pay: "Trader Pay", disp: "Incentive Dispatch" };
      el.innerHTML = rs.length ? '<div class="bo-table-wrap"><table class="bo-table tt-table mw-rec"><thead><tr><th>Sheet</th><th>Version</th><th>Archived</th><th>SHA-256 fingerprint</th><th><span class="sr-only">Download</span></th></tr></thead><tbody>' +
        rs.map(function (r) {
          return "<tr><td><strong>" + esc(r.name || kinds[r.kind]) + '</strong><br><small class="tt-dim">' + esc(r.filename) + "</small></td><td>v" + r.version + "</td><td>" + esc(String(r.created_at).slice(0, 16)) + " UTC<br><small class=\"tt-dim\">" + esc(r.created_by || "") + "</small></td>" +
            '<td><code class="mw-sha" title="' + esc(r.sha256) + '">' + esc(r.sha256.slice(0, 16)) + "…</code></td>" +
            '<td><button type="button" class="ld-ic" data-rec="' + r.id + '" title="Download the archived PDF">PDF</button></td></tr>';
        }).join("") + "</tbody></table></div>" : '<p class="tt-dim">Nothing archived for ' + mLabel(month, true) + " yet.</p>";
    }).catch(function (err) { el.innerHTML = '<p class="tt-neg">' + esc(err.message) + "</p>"; });
  }

  /* ---------------------------------------------------------------- one-time links, one per trader */
  function dt(s) { return s ? new Date(String(s).replace(" ", "T") + "Z").toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""; }
  function linksTable(month, el) {
    BO().api("GET", "/api/tally/links?month=" + month).then(function (j) {
      var ls = j.links, open = ls.filter(function (l) { return l.url; }).length, mailOk = j.email_ready;
      S.linkRows = ls;
      function mailBtn(l) {
        return (mailOk && l.email && l.sheet_version ? ' <button type="button" class="btn btn--line btn--sm" data-lnk-mail="' + l.trader_id + '">' + (l.emailed_at && !l.used_at ? "Email again" : "Email") + "</button>" : "") +
          (mailOk && l.sheet_version ? ' <button type="button" class="bo-link" data-lnk-test="' + l.trader_id + '">Test to me</button>' : "");
      }
      var rows = ls.map(function (l) {
        var st, act = "";
        var stale = l.link_version && l.sheet_version && l.link_version < l.sheet_version;
        if (!l.sheet_version) st = '<span class="tt-dim">No archived sheet</span>';
        else if (l.used_at) { st = '<span class="bk-ok">✓ Downloaded ' + esc(dt(l.used_at)) + "</span>"; act = '<button type="button" class="bo-link" data-lnk-make="' + l.trader_id + '">New link</button>' + mailBtn(l); }
        else if (l.url) {
          st = (l.emailed_at ? "Emailed " + esc(dt(l.emailed_at)) + " · not downloaded yet" : "Link ready · not downloaded yet") + (stale ? ' <span class="tt-neg">(older sheet version)</span>' : "");
          act = '<button type="button" class="btn btn--line btn--sm" data-lnk-copy="' + esc(l.url) + '">Copy link</button>' + mailBtn(l) + ' <button type="button" class="bo-link" data-lnk-make="' + l.trader_id + '">New link</button> <button type="button" class="bo-link ld-danger" data-lnk-cancel="' + l.link_id + '">Cancel</button>';
        } else { st = l.revoked_at ? '<span class="tt-dim">Link cancelled</span>' : '<span class="tt-dim">No link yet</span>'; act = '<button type="button" class="btn btn--line btn--sm" data-lnk-make="' + l.trader_id + '">Make link</button>' + mailBtn(l); }
        return "<tr><td><strong>" + esc(l.name) + "</strong>" + (l.email ? '<br><small class="tt-dim">' + esc(l.email) + "</small>" : '<br><small class="tt-dim">No email on record</small>') + "</td>" +
          "<td>" + (l.sheet_version ? "v" + l.sheet_version : "–") + "</td><td>" + st + "</td><td class=\"mw-lnkact\">" + act + "</td></tr>";
      }).join("");
      var need = ls.filter(function (l) { return l.sheet_version && !l.url && !l.used_at; }).map(function (l) { return l.trader_id; });
      var toMail = ls.filter(function (l) { return l.email && l.sheet_version && !l.used_at && !l.emailed_at; }).map(function (l) { return l.trader_id; });
      el.innerHTML = (mailOk ? (toMail.length ? '<p><button type="button" class="btn btn--gold btn--sm" data-lnk-mail="' + toMail.join(",") + '">✉ Email ' + toMail.length + " trader" + (toMail.length === 1 ? "" : "s") + " their link</button></p>" : "") + '<p class="bo-hint mw-small">To try it first, use <em>Test to me</em> on any trader: you get exactly the email that trader would get, with a real one-time link to their sheet. Their own link is not affected.</p>'
          : '<p class="bo-hint">Email sending is not set up yet, so copy the links for now.</p>') +
        (need.length ? '<p><button type="button" class="btn btn--gold btn--sm" data-lnk-make="' + need.join(",") + '">Make links for ' + (need.length === ls.length ? "every trader" : need.length + " trader" + (need.length === 1 ? "" : "s")) + "</button></p>" : "") +
        '<div class="bo-table-wrap"><table class="bo-table tt-table mw-rec"><thead><tr><th>Trader</th><th>Sheet</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>' + rows + "</tbody></table></div>" +
        '<p class="bo-hint mw-small">' + open + " link" + (open === 1 ? "" : "s") + " waiting to be downloaded. Opening a link shows a Download button; the file is only handed over, once, when that button is pressed. Making a new link cancels the old one.</p>";
    }).catch(function (err) { el.innerHTML = '<p class="tt-neg">' + esc(err.message) + "</p>"; });
  }
  function reloadLinks() { var el = $("mwLinks"); if (el) linksTable(el.getAttribute("data-month"), el); }
  function copyText(t) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(t);
    var a = document.createElement("textarea"); a.value = t; document.body.appendChild(a); a.select(); document.execCommand("copy"); a.remove(); return Promise.resolve();
  }

  /** make the PDFs for a final month and store them in the archive */
  function archiveMonth(month) {
    msg("Preparing the sheets for " + mLabel(month, true) + "…");
    return BO().api("GET", "/api/tally/months/" + month).then(function (j) {
      return window.BOPdf.build(j.entries, j.month, j.running);
    }).then(function (files) {
      var i = 0, total = files.length;
      function chunk() {
        if (i >= total) return Promise.resolve(total);
        var part = files.slice(i, i + 6); i += part.length;
        msg("Archiving " + i + " of " + total + "…");
        return Promise.all(part.map(function (f) { return b64(f.blob).then(function (d) { return { kind: f.kind, trader_id: f.trader_id, filename: f.name, b64: d, snapshot: f.snapshot }; }); }))
          .then(function (payload) { return BO().api("POST", "/api/tally/receipts", { month: month, files: payload }); }).then(chunk);
      }
      return chunk();
    });
  }
  function b64(blob) {
    return new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { res(String(r.result).split(",")[1]); }; r.onerror = rej; r.readAsDataURL(blob); });
  }

  /* ================================================================ 2 who traded */
  RENDER.traders = function () {
    var D = S.D, ed = draft(), admin = isAdmin();
    var inMonth = {}; E().forEach(function (e) { inMonth[e.trader_id] = e; });
    var rows = D.roster.map(function (t) {
      var e = inMonth[t.id], on = !!e;
      var info = e ? (isNum(e.gross) ? "Gross " + fmt(e.gross) + " entered" : "No figures yet") : "Not trading this month";
      return '<li class="mw-who' + (on ? " is-on" : "") + '">' +
        '<label class="mw-switch"><input type="checkbox" data-roster="' + t.id + '"' + (on ? " checked" : "") + (ed && t.active ? "" : " disabled") + '><span aria-hidden="true"></span><span class="sr-only">' + esc(t.name) + " traded in " + mLabel(S.month) + "</span></label>" +
        '<div class="mw-who__n"><strong>' + esc(t.name) + "</strong>" + (t.active ? "" : ' <span class="bo-pill bo-pill--off">Closed</span>') +
        '<small>' + fmt(t.payout_pct) + "% · " + (N(t.salary) ? "salary " + fmt(t.salary) : "professional fees") + (t.linked_to ? " · linked account" : "") + "</small></div>" +
        '<span class="mw-who__s">' + esc(info) + "</span>" +
        (admin && t.active ? '<button type="button" class="bo-link ld-danger" data-closeout="' + t.id + '">Close out</button>' : "<span></span>") + "</li>";
    }).join("");
    var n = E().length;
    return (ed ? "" : panel("info", "This month is final", "The list of traders can only change while the month is a draft.")) +
      '<div class="mw-who-head"><p class="bo-hint">' + n + " of " + D.roster.filter(function (t) { return t.active; }).length + " active traders are in " + mLabel(S.month) + ". Switch off anyone who did not trade; they keep their carry-forwards for the month they come back." + "</p>" +
      (admin ? '<button type="button" class="btn btn--gold btn--sm" data-act="newtrader">+ Add a new trader</button>' : "") + "</div>" +
      '<ul class="mw-wholist">' + rows + "</ul>" +
      (admin ? '<p class="bo-hint mw-small">Closing out a trader who has quit records their residual loss, unrecovered salary, deposit and final settlement, and closes their account. You come back here afterwards.</p>' : "");
  };

  /* ================================================================ 1 review trader terms */
  RENDER.terms = function () {
    if (!E().length) return empty();
    var ed = draft(), admin = isAdmin();
    var changed = E().filter(function (e) { return live(e) && termDiffs(e).length; });
    var tech = E().some(function (e) { return N(e.technical) || N(e.std_technical); });
    var rows = E().map(function (e) {
      var d = termDiffs(e);
      function c(k, std, o) {
        o = o || {};
        var diff = d.indexOf(k) >= 0;
        return td(numIn(e, k, { cls: diff ? "is-diff" : "", title: diff ? "Standing: " + fmt(e[std]) : "" }) + (o.suf && !editable(e) ? o.suf : ""), diff ? "is-diff" : "", diff ? "Standing terms: " + fmt(e[std]) : "");
      }
      var pd = isNum(e.fund) ? C.perDay(e.fund, e.deposit, e.interest_rate) : null;
      return "<tr>" + nameCell(e) +
        '<td class="' + (d.indexOf("gcom") >= 0 ? "is-diff" : "") + '">' + (editable(e) && admin ? '<input class="mw-code" data-id="' + e.trader_id + '" data-k="gcom" value="' + esc(e.gcom_new || "") + '" placeholder="e.g. GCOM - 41" aria-label="Account code for ' + esc(e.name) + '">' : esc(e.gcom || "–")) + "</td>" +
        c("trader_pct", "std_pct") + c("salary", "std_salary") + c("fund", "std_fund") + c("deposit", "std_deposit") + c("interest_rate", "std_rate") +
        td(isNum(pd) ? "<strong>" + fmt(pd) + "</strong>" : '<span class="tt-dim">–</span>', "mw-calc") +
        c("greek", "std_greek") + c("facility", "std_facility") + (tech ? c("technical", "std_technical") : "") + c("mg_pct", "std_mg") +
        '<td class="ld-c' + (d.indexOf("min_on") >= 0 ? " is-diff" : "") + '">' + (editable(e) ? '<input type="checkbox" data-flag="min_on" data-id="' + e.trader_id + '"' + (e.min_on ? " checked" : "") + ' aria-label="Minimum interest applies for ' + esc(e.name) + '">' : e.legacy ? "–" : e.min_on ? "Yes" : "No") + "</td></tr>";
    }).join("");
    var foot = ed && admin ? '<div class="mw-sub">' +
      '<label class="pf pf--check"><input type="checkbox" id="mwTermsApply"' + (S.termsApply ? " checked" : "") + "> <span>Also make these each trader’s <strong>standing terms</strong>, used for future months" + (changed.length ? " (" + changed.length + " trader" + (changed.length === 1 ? "" : "s") + " changed)" : "") + "</span></label>" +
      '<label class="tt-f mw-comment"><span>Comment for the change log</span><input id="mwTermsComment" maxlength="500" value="' + esc(S.termsComment || "Reviewed in the " + mLabel(S.month, true) + " tally") + '"></label></div>' : "";
    return (ed ? panel("info", "Start here: review every trader’s terms for " + esc(mLabel(S.month, true)),
        "Each row is pre-filled from the trader’s standing terms. Fix anything that changes this month (a new fund, pay %, salary, costs or account code) right here; there is no need to edit traders anywhere else first. Someone joined or left? That is the next step, <em>Who traded</em>.") : "") +
      (ed && E().some(function (e) { return live(e) && N(e.mg_pct); }) ? '<p class="bo-hint"><button type="button" class="btn btn--line btn--sm" data-act="p2zero">Set ' + esc(b().p2_label) + ' share to 0% for everyone this month</button></p>' : "") +
      '<p class="bo-hint">Change anything that is different this month; <span class="mw-key is-diff">highlighted</span> cells differ from the standing terms. Interest per day = (fund − deposit) × rate ÷ 365.</p>' +
      '<p class="mw-scrollhint">Scroll sideways for more columns →</p><div class="bo-table-wrap"><table class="bo-table tt-table mw-table mw-terms"><thead><tr><th>Trader</th><th>Account code</th><th class="num">Trader pay %</th><th class="num">Salary</th><th class="num">Fund</th><th class="num">Deposit</th><th class="num">Rate % / year</th><th class="num">Interest / day</th><th class="num">Greek</th><th class="num">Facility + GST</th>' + (tech ? '<th class="num">Technical</th>' : "") + '<th class="num">' + esc(b().p2_code) + ' share %</th><th>Min. interest</th></tr></thead><tbody>' +
      rows + "</tbody></table></div>" + foot;
  };

  /* ================================================================ 4 trading days */
  RENDER.days = function () {
    var D = S.D, p = period(), ed = draft();
    var top = '<div class="mw-period"><div><small>This month runs</small><strong>' + dLabel(p.start, true) + " → " + dLabel(p.end, true) + "</strong></div>" +
      "<div><small>Trading days</small><strong>" + (isNum(D.month.days) ? D.month.days : "–") + "</strong></div>" +
      "<div><small>" + esc(b().code) + " months run</small><span>" + (rule() === "month" ? "Calendar month: the 1st to the last day of the month" : "From the Wednesday after last month’s last Tuesday, to this month’s last Tuesday") + "</span>" +
      (isAdmin() ? ' <button type="button" class="bo-link" data-act="rule">Change</button>' : "") + "</div></div>";
    var rows = E().filter(live).map(function (e) {
      var custom = isNum(e.days);
      var pd = C.perDay(e.fund, e.deposit, e.interest_rate);
      return '<tr class="' + (custom ? "is-ovr-row" : "") + '">' + nameCell(e) +
        td(numIn(e, "days", { ph: String(isNum(D.month.days) ? D.month.days : ""), cls: custom ? "is-ovr" : "" }) + (custom && ed ? ' <button type="button" class="mw-reset" data-reset="days" data-id="' + e.trader_id + '" title="Back to the month’s days">↺</button>' : ""), custom ? "is-ovr" : "") +
        td(fmt(pd)) + td(e.min_on ? "<strong>" + fmt(pd * tDays(e)) + "</strong>" : '<span class="tt-dim">off</span>') +
        '<td class="mw-dim">' + (custom ? "Fewer days this month" : "Month’s days") + "</td></tr>";
    }).join("");
    var trader = E().filter(live).length ? '<h4 class="mw-h4">Days per trader</h4><p class="bo-hint">Leave blank to use the month’s ' + (D.month.days || "") + " days. Type fewer days for a trader who did not trade the whole month; their minimum interest follows.</p>" +
      '<div class="bo-table-wrap"><table class="bo-table tt-table mw-table mw-narrow"><thead><tr><th>Trader</th><th class="num">Days this month</th><th class="num">Interest / day</th><th class="num">Minimum interest</th><th>Basis</th></tr></thead><tbody>' + rows + "</tbody></table></div>" : "";
    var cal = '<details class="mw-cal" open><summary><h4 class="mw-h4">Trading calendar ' + S.month.slice(0, 4) + " and " + (+S.month.slice(0, 4) + 1) + '</h4><span class="tt-dim">' + esc(b().code) + ' only · worked out automatically · editable</span></summary><div id="mwCal">' + calHtml() + "</div></details>";
    if (!S.cal) loadCal();
    return top + trader + cal;
  };
  function loadCal() {
    BO().api("GET", "/api/tally/calendar?year=" + S.month.slice(0, 4)).then(function (j) { S.cal = j; S.calEdits = {}; var el = $("mwCal"); if (el) el.innerHTML = calHtml(); })
      .catch(function (err) { var el = $("mwCal"); if (el) el.innerHTML = '<p class="tt-neg">' + esc(err.message) + "</p>"; });
  }
  function calRow(r) { return S.calEdits[r.month] ? Object.assign({}, r, S.calEdits[r.month]) : r; }
  function calHtml() {
    if (!S.cal) return '<p class="tt-dim">Loading the calendar…</p>';
    var admin = isAdmin(), edits = Object.keys(S.calEdits).length;
    var rows = S.cal.rows.map(function (r0) {
      var r = calRow(r0), a = r.auto_period, isAuto = r.start_date === a.start_date && r.end_date === a.end_date && +r.days === +a.days;
      var cur = r.month === S.month;
      function di(k) { return admin ? '<input type="date" data-cal="' + r.month + ':' + k + '" value="' + esc(r[k] || "") + '">' : esc(dLabel(r[k])); }
      return '<tr class="' + (cur ? "is-cur" : "") + (S.calEdits[r.month] ? " is-ovr-row" : "") + '"><td><strong>' + mLabel(r.month, true) + "</strong>" + (cur ? ' <span class="bo-pill">this month</span>' : "") + "</td>" +
        "<td>" + di("start_date") + "</td><td>" + di("end_date") + "</td>" +
        td(admin ? '<input class="tt-num" inputmode="numeric" data-cal="' + r.month + ':days" value="' + esc(r.days == null ? "" : r.days) + '">' : esc(r.days)) +
        '<td class="mw-dim">' + (isAuto ? "Auto" : '<span class="mw-key is-ovr">Changed</span> <small>auto ' + a.days + "</small>") + "</td></tr>";
    }).join("");
    return '<div class="bo-table-wrap"><table class="bo-table tt-table mw-table mw-narrow"><thead><tr><th>Month</th><th>Starts</th><th>Ends</th><th class="num">Days</th><th>Status</th></tr></thead><tbody>' + rows + "</tbody></table></div>" +
      (admin ? '<div class="mw-sub mw-calsave"' + (edits ? "" : " hidden") + '><label class="tt-f mw-comment"><span>Comment (required)</span><input id="mwCalComment" maxlength="500" placeholder="e.g. GRD closed the month on Monday 30 Nov"></label>' +
        '<button type="button" class="btn btn--gold btn--sm" data-act="savecal">Save calendar (' + edits + ")</button><button type=\"button\" class=\"bo-link\" data-act=\"undocal\">Undo</button></div>" : "");
  }

  /* ================================================================ 5 mixed interest */
  RENDER.mixed = function () {
    var list = E().filter(live);
    if (!list.length) return empty();
    var p = period();
    return '<p class="bo-hint">Tick <em>Mixed</em> for a trader whose fund or deposit changed during the month. Add one row per fund / deposit / date range; days are counted from the dates. Their interest for the month is the total of the rows.</p>' +
      list.map(function (e) {
        var ed = editable(e), on = !!e.mixed;
        var head = '<div class="mx-head"><label class="mw-switch mw-switch--sm"><input type="checkbox" data-flag="mixed" data-id="' + e.trader_id + '"' + (on ? " checked" : "") + (ed ? "" : " disabled") + '><span aria-hidden="true"></span></label>' +
          '<div><strong>' + esc(e.name) + "</strong><small>" + (on ? "Mixed interest" : "Fund " + fmt(e.fund) + " · deposit " + fmt(e.deposit) + " · " + fmt(e.interest_rate) + "% · " + tDays(e) + " days") + "</small></div>" +
          (on ? '<span class="mx-total">' + rupees(mixedTotal(e)) + "</span>" : "") + "</div>";
        if (!on) return '<div class="mx-card">' + head + "</div>";
        var days = mixedDays(e), want = tDays(e);
        var rows = e.mixed_rows.map(function (r0, i) {
          var r = C.mixedRow(r0), k = e.trader_id + ":" + i;
          function f(name, type) {
            if (!ed) return name.indexOf("date") >= 0 ? esc(dLabel(r[name])) : fmt(r[name]);
            return type === "date" ? '<input type="date" data-mx="' + k + ':' + name + '" value="' + esc(r[name] || "") + '"' + (p.start ? ' min="' + p.start + '" max="' + p.end + '"' : "") + ">"
              : '<input class="tt-num" inputmode="decimal" data-mx="' + k + ":" + name + '" value="' + (isNum(r[name]) ? fmt(r[name]) : "") + '">';
          }
          return "<tr>" + td("<strong>" + r.days + "</strong>") + "<td>" + f("start_date", "date") + "</td><td>" + f("end_date", "date") + "</td>" +
            td(f("fund")) + td(f("deposit")) + td(f("interest_rate")) + td(rupees(r.per_day)) + td("<strong>" + rupees(r.total) + "</strong>") +
            "<td>" + (ed ? '<button type="button" class="mw-x" data-mxdel="' + k + '" title="Remove this row" aria-label="Remove row">✕</button>' : "") + "</td></tr>";
        }).join("");
        return '<div class="mx-card is-on">' + head +
          '<div class="mx-title">' + esc(e.name) + " Mixed Interest Calculation for the month of " + esc(mLabel(S.month, true)) + "</div>" +
          '<div class="bo-table-wrap"><table class="bo-table tt-table mx-table"><thead><tr><th class="num">Days</th><th>From</th><th>To</th><th class="num">Fund</th><th class="num">Deposit</th><th class="num">Rate %</th><th class="num">Interest per day</th><th class="num">Total interest</th><th><span class="sr-only">Remove</span></th></tr></thead><tbody>' + rows +
          '</tbody><tfoot><tr><td class="num"><strong>' + days + "</strong></td><td colspan=\"6\">Total" + (days !== want ? ' <span class="mx-warn">· days add up to ' + days + ", the trader has " + want + "</span>" : ' <span class="bk-ok">· ' + days + " of " + want + " days ✓</span>") + '</td><td class="num"><strong>' + rupees(mixedTotal(e)) + "</strong></td><td></td></tr></tfoot></table></div>" +
          (ed ? '<button type="button" class="btn btn--line btn--sm" data-mxadd="' + e.trader_id + '">+ Add a change</button>' : "") + "</div>";
      }).join("");
  };
  function startMixed(e) {
    var p = period();
    if (!e.mixed_rows.length) e.mixed_rows = [{ fund: e.fund, deposit: e.deposit, interest_rate: e.interest_rate, start_date: p.start, end_date: isNum(e.days) && p.start ? addDays(p.start, +e.days - 1) : p.end }];
  }
  function addDays(d, n) { var x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }

  /* ================================================================ 6 interest */
  RENDER.interest = function () {
    if (!E().length) return empty();
    var ed = draft();
    var tot = { min: 0, sheet: 0, charged: 0 }, n = { sheet: 0, min: 0, mixed: 0 };
    var rows = E().map(function (e) {
      var basis, mixed = !!e.mixed;
      if (e.legacy) basis = "As on the sheet";
      else if (mixed) { basis = "Mixed"; n.mixed++; }
      else if (isNum(e.min_interest) && N(e.min_interest) > N(e.grd_interest)) { basis = "Minimum"; n.min++; }
      else { basis = "Sheet"; n.sheet++; }
      tot.min += N(e.min_interest); tot.sheet += N(e.grd_interest); tot.charged += N(e.interest);
      var pd = isNum(e.fund) ? C.perDay(e.fund, e.deposit, e.interest_rate) : null;
      return "<tr>" + nameCell(e) + td(e.legacy ? "–" : tDays(e)) + td(isNum(e.fund) ? fmt(N(e.fund) - N(e.deposit)) : "–") + td(isNum(e.interest_rate) ? fmt(e.interest_rate) + "%" : "–") + td(isNum(pd) ? fmt(pd) : "–") +
        td(mixed ? '<span class="tt-dim">mixed</span>' : money(e.min_interest)) +
        td(numIn(e, "grd_interest", { ph: mixed ? "" : "from sheet" }), !e.legacy && !mixed && !isNum(e.grd_interest) && !e.linked_to && N(e.fund) > 0 && ed ? "is-miss" : "") +
        td("<strong>" + money(e.interest) + "</strong>") + '<td><span class="mw-basis mw-basis--' + basis.split(" ")[0].toLowerCase() + '">' + basis + "</span></td></tr>";
    }).join("");
    return pasteBox("interest") +
      '<div class="tt-stats mw-stats">' + stat("Total interest levied", "₹" + fmt(Math.round(tot.charged * 100) / 100), E().length + " traders", true) +
        stat("Charged at the sheet figure", String(n.sheet), "sheet ≥ minimum") + stat("Charged the minimum", String(n.min), "sheet below minimum") + stat("Mixed interest", String(n.mixed), "from step 5") + "</div>" +
      '<p class="bo-hint">Type the interest from the broker sheet, or paste the rows above. Minimum = interest per day × the trader’s days. The higher of the two is charged; mixed-interest traders are charged their mixed total.</p>' +
      '<div class="bo-table-wrap"><table class="bo-table tt-table mw-table"><thead><tr><th>Trader</th><th class="num">Days</th><th class="num">Fund − deposit</th><th class="num">Rate</th><th class="num">Per day</th><th class="num">Minimum interest</th><th class="num">Sheet interest</th><th class="num">Charged</th><th>Basis</th></tr></thead><tbody>' + rows +
      '</tbody><tfoot><tr><td colspan="5">Total</td>' + td(money(Math.round(tot.min * 100) / 100)) + td(money(Math.round(tot.sheet * 100) / 100)) + td("<strong>" + money(Math.round(tot.charged * 100) / 100) + "</strong>") + "<td></td></tr></tfoot></table></div>";
  };
  function stat(k, v, sub, big) { return '<div class="tt-stat' + (big ? " tt-stat--big" : "") + '"><span class="tt-stat__k">' + esc(k) + '</span><span class="tt-stat__v">' + esc(v) + '</span><span class="tt-stat__s">' + esc(sub) + "</span></div>"; }

  /* ================================================================ 7 tally (the GRD_coordination row for each trader) */
  RENDER.tally = function () {
    if (!E().length) return empty();
    var D = S.D, ed = draft(), es = E();
    var s = { gross: 0, loss_cf: 0, gcf: 0, interest: 0, greek: 0, facility: 0, technical: 0, net: 0, sal_cf: 0, payable: 0, salary: 0, inc: 0, jm: 0, mg: 0 };
    var rows = es.map(function (e) {
      var gcf = N(e.gross) + N(e.loss_cf), inc = incOf(e);
      s.gross += N(e.gross); s.loss_cf += N(e.loss_cf); s.gcf += gcf; s.interest += N(e.interest); s.greek += N(e.greek); s.facility += N(e.facility); s.technical += N(e.technical);
      s.net += N(e.net_total); s.sal_cf += N(e.salary_cf); s.payable += N(e.payable); s.salary += N(e.salary); s.inc += N(inc); s.jm += N(e.jm_share); s.mg += N(e.mg_share);
      var lossOvr = !e.legacy && !same(e.loss_cf || 0, e.auto_loss_cf || 0), salOvr = !e.legacy && !same(e.salary_cf || 0, e.auto_salary_cf || 0);
      var salaryOvr = !e.legacy && !same(e.salary, e.std_salary), incOvr = isNum(e.incentive_ovr);
      var o = S.open[e.trader_id];
      var html = '<tr class="mw-tr' + (o ? " is-open" : "") + '">' +
        '<td class="mw-name mw-sticky"><button type="button" class="tt-name" data-open="' + e.trader_id + '" aria-expanded="' + !!o + '"><span class="tt-caret">▸</span>' + esc(e.name) + "</button>" +
          (e.legacy ? ' <span class="tt-dim">sheet</span>' : "") + (e.mixed ? ' <span class="mw-tag">mixed</span>' : "") + "</td>" +
        td(numIn(e, "gross", { ph: "from sheet" }), "pre" + (ed && !e.legacy && !isNum(e.gross) && !e.linked_to ? " is-miss" : "")) +
        td(numIn(e, "loss_cf", { cls: lossOvr ? "is-ovr" : "" }) + resetBtn(e, "loss_cf", lossOvr), "pre" + (lossOvr ? " is-ovr" : ""), lossOvr ? "Auto: " + fmt(e.auto_loss_cf || 0) + " (from " + (e.carry_from ? mLabel(e.carry_from) : "no earlier month") + ")" : carryTitle(e, "loss")) +
        td(money(gcf), "pre") + td(money(e.interest), "pre") + td(money(e.greek), "pre") + td(money(e.facility), "pre") + td(money(e.technical), "pre") +
        td("<strong>" + money(e.net_total) + "</strong>", "pre mw-netcol") +
        td(isNum(e.trader_pct) ? fmt(e.trader_pct) + "%" : "–", "post") +
        td(numIn(e, "salary_cf", { cls: salOvr ? "is-ovr" : "" }) + resetBtn(e, "salary_cf", salOvr), "post" + (salOvr ? " is-ovr" : ""), salOvr ? "Auto: " + fmt(e.auto_salary_cf || 0) : carryTitle(e, "salary")) +
        td("<strong>" + money(e.payable) + "</strong>", "post") +
        td(numIn(e, "salary", { cls: salaryOvr ? "is-ovr" : "" }) + resetBtn(e, "salary", salaryOvr), "post" + (salaryOvr ? " is-ovr" : ""), salaryOvr ? "Standing salary: " + fmt(e.std_salary) : "") +
        td(e.linked_to ? '<span class="tt-dim">see linked</span>' : numIn(e, "incentive_ovr", { value: inc, cls: incOvr ? "is-ovr" : "", show: money(inc) + (N(e.salary) > 0 ? "" : ' <small class="tt-dim">fees</small>') }) + resetBtn(e, "incentive_ovr", incOvr), "post" + (incOvr ? " is-ovr" : ""), incOvr ? "Typed over. Calculated: " + fmt(autoInc(e)) : N(e.salary) > 0 ? "Incentive" : "Professional fees") +
        td(money(e.jm_share), "ptn") + td(isNum(e.jm_pct) ? fmt(e.jm_pct) + "%" : "–", "ptn") + td(money(e.mg_share), "ptn") + td(numIn(e, "mg_pct", { show: isNum(e.mg_pct) ? fmt(e.mg_pct) + "%" : "–" }), "ptn") +
        '<td class="mw-notecell"><input class="mw-notein" data-id="' + e.trader_id + '" data-k="note" value="' + esc(e.note || "") + '" maxlength="300" placeholder="Add a note" aria-label="Note for ' + esc(e.name) + '"></td>' +
        '<td class="ld-c">' + (ed ? '<span class="tt-dim" title="Tick cash once the month is final">–</span>' : '<input type="checkbox" data-cash="' + e.trader_id + '"' + (e.cash_received ? " checked" : "") + ' aria-label="Cash received from ' + esc(e.name) + '">') + "</td></tr>";
      if (o) html += '<tr class="tt-detail"><td colspan="20">' + detail(e) + "</td></tr>";
      return html;
    }).join("");
    var r = D.running, run1 = N(r.jm) + s.jm, run2 = N(r.mg) + s.mg;
    function T(v, cls, strong) { return td(strong ? "<strong>" + money(Math.round(v * 100) / 100) + "</strong>" : money(Math.round(v * 100) / 100), cls); }
    return pasteBox("tally") +
      '<div class="tt-stats mw-stats">' + stat("NET before sharing", "₹" + short(s.net), "all traders") + stat("Total payable", "₹" + short(s.payable), "after trader share and salary C/F") +
        stat(b().p1_label, "₹" + short(s.jm), "running total ₹" + short(run1)) + stat(b().p2_label, "₹" + short(s.mg), "running total ₹" + short(run2)) + stat("Interest levied", "₹" + short(s.interest), "from step 6") + "</div>" +
      '<div class="mw-legend"><span class="mw-lg mw-lg--pre">Before sharing</span><span class="mw-lg mw-lg--post">After sharing</span><span class="mw-lg mw-lg--ptn">Partners</span>' +
        '<span class="mw-key is-ovr">Typed over the automatic figure</span>' + (ed ? '<span class="tt-dim">Click a name for the working · ↺ puts the automatic figure back</span>' : "") + "</div>" +
      '<p class="mw-scrollhint">Scroll sideways for more columns →</p><div class="bo-table-wrap mw-wide"><table class="bo-table tt-table mw-table mw-tally"><thead><tr>' +
        '<th class="mw-sticky">Trader</th><th class="num pre">Gross</th><th class="num pre">Loss C/F</th><th class="num pre">Gross (C.F.)</th><th class="num pre">Interest</th><th class="num pre">Greek</th><th class="num pre">Facility</th><th class="num pre">Technical</th><th class="num pre">NET Total Payable</th>' +
        '<th class="num post">Trader %</th><th class="num post">Salary C/F</th><th class="num post">Total Payable</th><th class="num post">Salary</th><th class="num post">Incentive / fees</th>' +
        '<th class="num ptn">' + esc(b().p1_label) + '</th><th class="num ptn">' + esc(b().p1_code) + ' %</th><th class="num ptn">' + esc(b().p2_label) + '</th><th class="num ptn">' + esc(b().p2_code) + " %</th><th>Note</th><th>Cash</th></tr></thead><tbody>" + rows +
      '</tbody><tfoot><tr><td class="mw-sticky">Total</td>' + T(s.gross) + T(s.loss_cf) + T(s.gcf) + T(s.interest) + T(s.greek) + T(s.facility) + T(s.technical) + T(s.net, "", true) +
        "<td></td>" + T(s.sal_cf) + T(s.payable, "", true) + T(s.salary) + T(s.inc) + T(s.jm) + "<td></td>" + T(s.mg) + "<td></td><td></td><td></td></tr></tfoot></table></div>";
  };
  function incOf(e) { return e.linked_to ? null : N(e.salary) > 0 ? e.incentive : isNum(e.prof_fees) ? e.prof_fees : e.payable; }
  function autoInc(e) {
    var tmap = {}, list = E().map(function (x) { tmap[x.trader_id] = { linked_to: x.linked_to }; return x === e ? Object.assign({}, x, { incentive_ovr: null }) : x; });
    var r = C.computeMonth(list, tmap, monthDays())[E().indexOf(e)];
    return N(e.salary) > 0 ? r.incentive : r.prof_fees;
  }
  function resetBtn(e, k, on) { return on && editable(e) ? ' <button type="button" class="mw-reset" data-reset="' + k + '" data-id="' + e.trader_id + '" title="Put the automatic figure back">↺</button>' : ""; }
  function carryTitle(e, kind) {
    if (e.legacy || !e.carry_from) return "";
    if (kind === "loss") return N(e.auto_loss_cf) ? "NET of " + mLabel(e.carry_from) + " was negative, so it carries forward before sharing" : "No loss to carry from " + mLabel(e.carry_from);
    if (e.carry_cash) return "Cash was received from the trader in " + mLabel(e.carry_from) + ", so nothing carries";
    return N(e.auto_salary_cf) ? "Salary paid above the trader’s share up to " + mLabel(e.carry_from) + ", recovered from this month" : "Nothing to recover from " + mLabel(e.carry_from);
  }
  function line(label, v, op, strong) { return '<div class="tt-calc__l' + (strong ? " is-total" : "") + '"><span>' + (op ? "<i>" + op + "</i> " : "") + esc(label) + "</span><span>" + money(v) + "</span></div>"; }
  function detail(e) {
    var profit = N(e.net_total) > 0, c = "";
    if (e.legacy) c += line("NET (typed in the sheet)", e.nse_net) + (isNum(e.bse_net) && N(e.bse_net) ? line("BSE NET", e.bse_net, "+") : "");
    else {
      c += line("Gross", e.gross);
      if (N(e.loss_cf)) c += line("Loss carried forward", e.loss_cf, "+");
      c += line(e.mixed ? "Interest: mixed (" + e.mixed_rows.length + " ranges)" : isNum(e.min_interest) && N(e.min_interest) > N(e.grd_interest) ? "Interest: minimum (sheet " + fmt(e.grd_interest || 0) + ")" : "Interest: sheet" + (isNum(e.min_interest) ? " (minimum " + fmt(e.min_interest) + ")" : ""), e.interest, "−");
      c += line("Greek", e.greek, "−") + line("Facility + GST", e.facility, "−");
      if (N(e.technical)) c += line("Technical", e.technical, "−");
    }
    c += line("NET Total Payable (before sharing)", e.net_total, "=", true);
    c += profit ? line("Trader share at " + fmt(e.trader_pct) + "%", Math.round(N(e.net_total) * N(e.trader_pct)) / 100, "×") : '<div class="tt-calc__l"><span><i>·</i> Loss month: the NET is the payable and carries forward as Loss C/F</span><span></span></div>';
    if (N(e.salary_cf)) c += line("Salary carried forward", e.salary_cf, "+");
    if (N(e.adjustment)) c += line("Adjustment", e.adjustment, "+");
    c += line("Total Payable", e.payable, "=", true);
    if (e.linked_to) c += '<div class="tt-calc__l"><span><i>·</i> Salary of ' + fmt(e.salary) + " is deducted from the linked trader’s incentive</span><span></span></div>";
    else if (N(e.salary) > 0) c += line("Salary", e.salary, "−") + line("Incentive" + (isNum(e.incentive_ovr) ? " (typed over)" : ""), e.incentive, "=", true);
    else c += line("Professional fees" + (isNum(e.incentive_ovr) ? " (typed over)" : ""), e.prof_fees, "=", true);
    if (profit) c += '<div class="tt-calc__sub">' + esc(b().p1_label) + ": NET × (" + fmt(e.jm_pct) + "% − " + fmt(e.trader_pct) + "%) = " + fmt(e.jm_share) + " · " + esc(b().p2_label) + ": NET × " + fmt(e.mg_pct) + "% = " + fmt(e.mg_share) + "</div>";
    var next = C.carryForward(e, { linked_to: e.linked_to });
    c += '<div class="tt-calc__sub">Into next month: Loss C/F ' + fmt(next.loss_cf) + " · Salary C/F " + fmt(next.salary_cf) + (N(next.salary_cf) ? " (clears if you tick Cash once the trader pays it back)" : "") + "</div>";
    var extra = editable(e) ? '<div class="tt-fields"><label class="tt-f"><span>Adjustment (+ / −)</span><input class="tt-num" data-id="' + e.trader_id + '" data-k="adjustment" inputmode="decimal" value="' + (isNum(e.adjustment) ? fmt(e.adjustment) : "") + '"></label></div>' : "";
    return '<div class="tt-detailbox"><div><div class="tt-calc">' + c + '</div><button type="button" class="bo-link tt-pdf" data-pdf="' + e.trader_id + '">Download trader sheet (PDF)</button></div>' + extra + "</div>";
  }

  /* ---------------------------------------------------------------- paste from the broker sheet */
  function pasteBox(where) {
    if (!draft()) return "";
    return '<details class="tt-paste mw-paste"><summary>Paste rows from the ' + esc(b().code) + " sheet</summary>" +
      '<p class="bo-hint">Copy the rows (name, gross, interest, greek) from the broker sheet and paste them here. Names are matched using each trader’s names and account codes.</p>' +
      '<textarea id="mwPaste" rows="5" placeholder="JS-MANTHAN RATHOD GCOM41	857689	-336575	-18916	502198"></textarea>' +
      '<div class="bo-actions"><button type="button" class="btn btn--line btn--sm" data-act="paste" data-where="' + where + '">Fill the table</button><span class="form__status" id="mwPasteSt"></span></div></details>';
  }
  function key(s) { return String(s || "").toUpperCase().replace(/^JS\s*-\s*/, "").replace(/[^A-Z0-9]/g, ""); }
  function gnum(s) { var m = String(s || "").toUpperCase().match(/(?:GCOM|GK)\s*-?\s*(\d+)/); return m ? m[1] : null; }
  /* best match wins: account code, then exact name, then the closest partial match */
  function matchTrader(name) {
    var g = gnum(name), k = key(name), best = null, top = 0;
    E().forEach(function (e) {
      var aliases = String(e.aliases || "").split(",").map(function (a) { return a.trim(); }).filter(Boolean).concat(e.gcom ? [e.gcom] : []);
      var score = 0;
      if (g && aliases.some(function (a) { return gnum(a) === g; })) score = 1000;
      else [e.name].concat(aliases).map(key).filter(function (x) { return x.length >= 4; }).forEach(function (x) {
        var sc = k === x ? 500 : k.indexOf(x) >= 0 || x.indexOf(k) >= 0 ? 100 - Math.abs(x.length - k.length) : 0;
        if (sc > score) score = sc;
      });
      if (score > top) { top = score; best = e; }
    });
    return best;
  }
  function paste() {
    var st = $("mwPasteSt"), filled = [], missed = [];
    $("mwPaste").value.split(/\r?\n/).forEach(function (ln) {
      if (!ln.trim()) return;
      var parts = ln.split(/\t|\s{2,}|\s*\|\s*/).map(function (x) { return x.trim(); }).filter(Boolean);
      if (parts.length < 2) parts = ln.trim().split(/\s+/);
      var nameParts = [], nums = [];
      parts.forEach(function (p) { if (nums.length === 0 && parseNum(p) === null) nameParts.push(p); else if (parseNum(p) !== null) nums.push(parseNum(p)); });
      var name = nameParts.join(" ");
      if (!name || /^(TOTAL|NAME)$/i.test(name.trim()) || nums.length < 2) return;
      var e = matchTrader(name);
      if (!e || e.legacy) { missed.push(name); return; }
      e.gross = nums[0];
      e.grd_interest = Math.abs(nums[1]);
      if (nums.length > 2) e.grd_greek = Math.abs(nums[2]);
      filled.push(e.name);
    });
    if (filled.length) { recompute(); setDirty(); rerender(); }
    var el = $("mwPasteSt");
    BO().status(el || st, (filled.length ? "Filled gross and interest for " + filled.length + ": " + filled.join(", ") + "." : "Nothing matched.") +
      (missed.length ? " Not matched: " + missed.join(", ") + ". Add these names to the trader under Setup → Trader data." : ""), missed.length ? "err" : "ok");
  }

  /* ================================================================ 8 finalise */
  RENDER.finish = function () {
    var D = S.D, es = E(), ed = draft();
    if (!es.length) return empty();
    var mg = missingGross(), mi = missingSheetInt(), mx = mixedBad();
    var ovr = es.filter(function (e) { return live(e) && (isNum(e.incentive_ovr) || !same(e.salary, e.std_salary) || !same(e.loss_cf || 0, e.auto_loss_cf || 0) || !same(e.salary_cf || 0, e.auto_salary_cf || 0)); });
    var tot = es.reduce(function (a, e) { a.net += N(e.net_total); a.pay += N(e.payable); a.int += N(e.interest); a.jm += N(e.jm_share); a.mg += N(e.mg_share); return a; }, { net: 0, pay: 0, int: 0, jm: 0, mg: 0 });
    var sum = '<div class="tt-stats mw-stats">' + stat("NET before sharing", "₹" + short(tot.net), es.length + " traders") + stat("Total payable", "₹" + short(tot.pay), "") + stat("Interest levied", "₹" + short(tot.int), "") +
      stat(b().p1_label, "₹" + short(tot.jm), "") + stat(b().p2_label, "₹" + short(tot.mg), "") + "</div>";
    if (!ed) {
      var arch = archived(D.archive, es.length);
      return sum + (arch ? panel("lock", "🔒 " + mLabel(S.month, true) + " is final and archived", "Every trader sheet and the four reports are stored exactly as issued and can never be changed or deleted. Tick cash in the Tally step as trader payments are settled.")
        : panel("warn", mLabel(S.month, true) + " is final but not archived", "Archive the sheets now so they are kept exactly as issued.", '<button type="button" class="btn btn--gold btn--sm" data-act="archive" data-month="' + S.month + '">🔒 Archive sheets</button>')) +
        (arch && isAdmin() ? '<h4 class="mw-h4">Send each trader their sheet</h4><p class="bo-hint">Each trader gets a private link to <strong>their own sheet only</strong>. The link downloads once and then stops working. Nothing else is shared. Copy a link and send it to that trader.</p><div id="mwLinks" data-month="' + S.month + '"><p class="tt-dim">Loading…</p></div>' : "") +
        '<h4 class="mw-h4">Archived sheets</h4><div id="mwReceipts" data-month="' + S.month + '"><p class="tt-dim">Loading…</p></div>' +
        (isAdmin() ? '<div class="mw-sub"><p class="bo-hint">Need to correct something? Reopening lets you change the month. The archived sheets stay exactly as they are; when you finalise again, a new version is archived next to them.</p><button type="button" class="btn btn--line btn--sm" data-act="reopen">Reopen for changes</button></div>' +
          '<div class="mw-sub mw-danger"><p class="bo-hint"><strong>Start this month again from scratch.</strong> Deletes ' + esc(mLabel(S.month, true)) + ' and everything entered for it, so you can start it afresh. The archived sheets are kept as a record; a redone month archives as the next version. Only the latest month can be deleted.</p><button type="button" class="btn btn--line btn--sm mw-delbtn" data-act="delete">Delete this month</button></div>' : "");
    }
    function item(ok, title, text) { return '<li class="mw-chk ' + (ok ? "is-ok" : "is-warn") + '"><span class="mw-chk__i">' + (ok ? "✓" : "!") + "</span><div><strong>" + title + "</strong>" + (text ? "<p>" + text + "</p>" : "") + "</div></li>"; }
    function names(list) { return list.map(function (e) { return esc(e.name); }).join(", "); }
    var prevOk = !D.prev || (D.prev.status === "final" && archived(D.prev.archive, D.prev.entries));
    return sum + '<ul class="mw-checks">' +
      item(prevOk, prevOk ? "Last month is secured" : "Last month is not archived", prevOk ? "" : "Go back to step 3 and archive " + (D.prev ? mLabel(D.prev.month) : "it") + ".") +
      item(!mg.length, mg.length ? "Gross missing for " + mg.length : "Gross entered for every trader", mg.length ? names(mg) : "") +
      item(!mi.length, mi.length ? "Sheet interest missing for " + mi.length : "Interest checked for every trader", mi.length ? names(mi) + ". They are charged the minimum unless you enter the sheet interest." : "") +
      item(!mx.length, mx.length ? "Mixed interest needs a look" : "Mixed interest days add up", mx.length ? names(mx) : "") +
      item(true, ovr.length ? ovr.length + " figure" + (ovr.length === 1 ? "" : "s") + " typed over" : "No figures typed over", ovr.length ? names(ovr) + " (highlighted in the Tally step)" : "") +
      "</ul>" +
      '<div class="mw-final"><div><strong>Finalise &amp; archive ' + esc(mLabel(S.month, true)) + "</strong><p>Locks the month, then stores a PDF of every trader sheet and the Tally - " + esc(b().p1_code) + ", Tally - " + esc(b().p2_code) + ", Trader Pay and Incentive Dispatch reports permanently. You can download the monthly package straight after.</p></div>" +
      '<button type="button" class="btn btn--gold" data-act="finalize">🔒 Finalise &amp; archive</button></div>' +
      '<p class="bo-hint mw-small"><button type="button" class="bo-link" data-act="delete">Delete this draft</button></p>';
  };

  /* ================================================================ events */
  var root = $("mwRoot");
  root.addEventListener("click", function (ev) {
    var t = ev.target;
    var st = t.closest("[data-step]"); if (st) return navTo(st.getAttribute("data-step"), false);
    var nv = t.closest("[data-nav]"); if (nv) return navTo(nv.getAttribute("data-nav"), nv.getAttribute("data-save") === "1");
    var gt = t.closest("[data-goto]"); if (gt) return window.BOTally.go(gt.getAttribute("data-goto"));
    var op = t.closest("[data-open]"); if (op) { var id = op.getAttribute("data-open"); S.open[id] = !S.open[id]; return rerender(); }
    var rs = t.closest("[data-reset]"); if (rs) return resetField(find(rs.getAttribute("data-id")), rs.getAttribute("data-reset"));
    var rc = t.closest("[data-rec]"); if (rc) return BO().download("/api/tally/receipts/" + rc.getAttribute("data-rec") + "/pdf").catch(function (err) { msg(err.message, "err"); });
    var pdf = t.closest("[data-pdf]"); if (pdf) {
      if (S.dirty) return msg("Save first, then download.", "err");
      return window.BOPdf.trader(find(pdf.getAttribute("data-pdf")), S.D.month).then(function (n) { msg("Downloaded " + n + ".", "ok"); }).catch(function (err) { msg(err.message, "err"); });
    }
    var dl = t.closest("[data-dl]"); if (dl) return download(dl.getAttribute("data-dl"), dl);
    var ma = t.closest("[data-mxadd]"); if (ma) {
      var e = find(ma.getAttribute("data-mxadd")), last = e.mixed_rows[e.mixed_rows.length - 1], p = period();
      var start = last && last.end_date ? addDays(last.end_date, 1) : p.start;
      e.mixed_rows.push({ fund: last ? last.fund : e.fund, deposit: last ? last.deposit : e.deposit, interest_rate: last ? last.interest_rate : e.interest_rate, start_date: start, end_date: p.end });
      recompute(); setDirty(); return rerender();
    }
    var md = t.closest("[data-mxdel]"); if (md) {
      var q = md.getAttribute("data-mxdel").split(":"), en = find(q[0]);
      en.mixed_rows.splice(+q[1], 1);
      recompute(); setDirty(); return rerender();
    }
    var lm = t.closest("[data-lnk-make]"); if (lm) {
      var ids = lm.getAttribute("data-lnk-make").split(",").map(Number);
      lm.disabled = true;
      return BO().api("POST", "/api/tally/links", { month: S.month, trader_ids: ids }).then(function (j) { msg(j.made + " link" + (j.made === 1 ? "" : "s") + " ready.", "ok"); reloadLinks(); }).catch(function (err) { lm.disabled = false; msg(err.message, "err"); });
    }
    var lmail = t.closest("[data-lnk-mail]"); if (lmail) {
      var mids = lmail.getAttribute("data-lnk-mail").split(",").map(Number);
      var who = (S.linkRows || []).filter(function (l) { return mids.indexOf(l.trader_id) >= 0; }).map(function (l) { return l.name + "  →  " + l.email; });
      if (!confirm("Email each trader a one-time link to their own sheet?\n\n" + who.join("\n") + "\n\nAny earlier unused link for them stops working.")) return;
      lmail.disabled = true; msg("Sending…");
      return BO().api("POST", "/api/tally/links/email", { month: S.month, trader_ids: mids }).then(function (j) {
        var ok = j.results.filter(function (x) { return x.ok; }), bad = j.results.filter(function (x) { return !x.ok; });
        msg("Emailed " + ok.length + "." + (bad.length ? " Not sent: " + bad.map(function (x) { return x.name + " (" + x.error + ")"; }).join(", ") + "." : ""), bad.length ? "err" : "ok");
        reloadLinks();
      }).catch(function (err) { lmail.disabled = false; msg(err.message, "err"); });
    }
    var ltest = t.closest("[data-lnk-test]"); if (ltest) {
      var tr = (S.linkRows || []).filter(function (l) { return l.trader_id === +ltest.getAttribute("data-lnk-test"); })[0] || {};
      var to = prompt("Send " + tr.name + "'s email to which address?\n\nYou get exactly what " + tr.name + " would get, with a real one-time link to their " + mLabel(S.month, true) + " sheet. Nothing is sent to the trader.", S.testTo || "");
      if (!to) return;
      S.testTo = to.trim(); msg("Sending a test…");
      return BO().api("POST", "/api/tally/links/test", { to: S.testTo, month: S.month, trader_id: tr.trader_id }).then(function () { msg("Test email sent to " + S.testTo + ". Check the inbox (and spam).", "ok"); }).catch(function (err) { msg(err.message, "err"); });
    }
    var lc = t.closest("[data-lnk-copy]"); if (lc) return copyText(lc.getAttribute("data-lnk-copy")).then(function () { lc.textContent = "Copied ✓"; setTimeout(function () { lc.textContent = "Copy link"; }, 2000); });
    var lx = t.closest("[data-lnk-cancel]"); if (lx) {
      if (!confirm("Cancel this link? It will stop working straight away.")) return;
      return BO().api("POST", "/api/tally/links/" + lx.getAttribute("data-lnk-cancel") + "/cancel", {}).then(function () { msg("Link cancelled.", "ok"); reloadLinks(); }).catch(function (err) { msg(err.message, "err"); });
    }
    var co = t.closest("[data-closeout]"); if (co) { window.BOTally.returnTo = S.month + "/traders"; return withSave(function () { window.BOTally.go("close:" + co.getAttribute("data-closeout")); }); }
    var a = t.closest("[data-act]"); if (!a) return;
    var act = a.getAttribute("data-act");
    if (act === "save") return save().catch(function () {});
    if (act === "paste") return paste();
    if (act === "archive") return doArchive(a.getAttribute("data-month"), a);
    if (act === "finalize") return finalize(a);
    if (act === "reopen") return reopen();
    if (act === "delete") return del();
    if (act === "newtrader") { window.BOTally.returnTo = S.month + "/traders"; return withSave(function () { window.BOTally.go("new-trader"); }); }
    if (act === "savecal") return saveCal(a);
    if (act === "rule") return changeRule();
    if (act === "p2zero") { E().forEach(function (e) { if (live(e)) e.mg_pct = 0; }); recompute(); setDirty(); return rerender(); }
    if (act === "undocal") { S.calEdits = {}; $("mwCal").innerHTML = calHtml(); }
  });
  root.addEventListener("change", function (ev) {
    var el = ev.target;
    if (el.hasAttribute("data-roster")) return roster(+el.getAttribute("data-roster"), el.checked, el);
    if (el.hasAttribute("data-cash")) return setCash(+el.getAttribute("data-cash"), el.checked, el);
    if (el.id === "mwTermsApply") { S.termsApply = el.checked; return; }
    if (el.id === "mwTermsComment") { S.termsComment = el.value; return; }
    if (el.hasAttribute("data-cal")) {
      var c = el.getAttribute("data-cal").split(":"), row = S.cal.rows.filter(function (r) { return r.month === c[0]; })[0];
      var ed = S.calEdits[c[0]] || (S.calEdits[c[0]] = { start_date: row.start_date, end_date: row.end_date, days: row.days });
      if (c[1] === "days") ed.days = parseNum(el.value);
      else { ed[c[1]] = el.value || null; ed.days = C.spanDays(ed.start_date, ed.end_date) || ed.days; }
      var box = $("mwCal"); setTimeout(function () { var a = document.activeElement, sel = a && a.getAttribute("data-cal"); box.innerHTML = calHtml(); if (sel) { var n = box.querySelector('[data-cal="' + sel + '"]'); if (n) n.focus(); } }, 0);
      return;
    }
    if (el.hasAttribute("data-flag")) {
      var e = find(el.getAttribute("data-id")), f = el.getAttribute("data-flag");
      e[f] = el.checked ? 1 : 0;
      if (f === "mixed" && el.checked) startMixed(e);
      recompute(); setDirty(); return setTimeout(rerender, 0);
    }
    if (el.hasAttribute("data-mx")) {
      var m = el.getAttribute("data-mx").split(":"), en = find(m[0]), r = en.mixed_rows[+m[1]];
      r[m[2]] = /date/.test(m[2]) ? el.value || null : parseNum(el.value);
      recompute(); setDirty(); return setTimeout(rerender, 0);
    }
    if (!el.hasAttribute("data-k")) return;
    var x = find(el.getAttribute("data-id")), k = el.getAttribute("data-k");
    if (k === "note") {
      x.note = el.value;
      if (!draft()) return saveNote(x);
      setDirty(); return;
    }
    if (k === "gcom") { x.gcom_new = el.value.trim(); setDirty(); return setTimeout(rerender, 0); }
    var v = parseNum(el.value);
    if (k === "incentive_ovr") { var auto = autoInc(x); x.incentive_ovr = v === null || Math.abs(v - auto) < 0.005 ? null : v; }
    else if (k === "days") x.days = v === null ? null : Math.round(v);
    else x[k] = v;
    recompute(); setDirty(); setTimeout(rerender, 0);
  });
  root.addEventListener("keydown", function (ev) {
    if (ev.key === "Enter" && ev.target.matches("input.tt-num, input.mw-notein, input.mw-code")) { ev.preventDefault(); ev.target.blur(); }
  });
  root.addEventListener("toggle", function (ev) { if (ev.target.classList && ev.target.classList.contains("mw-pack") && ev.target.open) { /* menu open */ } }, true);
  document.addEventListener("click", function (ev) { var d = document.querySelector(".mw-pack[open]"); if (d && !d.contains(ev.target)) d.open = false; });

  function resetField(e, k) {
    if (k === "loss_cf") e.loss_cf = N(e.auto_loss_cf) ? e.auto_loss_cf : null;
    else if (k === "salary_cf") e.salary_cf = N(e.auto_salary_cf) ? e.auto_salary_cf : null;
    else if (k === "salary") e.salary = e.std_salary;
    else e[k] = null;
    recompute(); setDirty(); rerender();
  }
  function navTo(step, saveFirst) {
    if (step === S.step) return;
    if (saveFirst && S.dirty) return save().then(function () { show(step); msg("Saved.", "ok"); }).catch(function () {});
    show(step);
    if (S.dirty) msg("Unsaved changes. Save before leaving this month.", "");
  }
  function withSave(fn) { if (S.dirty) save().then(fn).catch(function () {}); else fn(); }

  /* ================================================================ server calls */
  var INPUTS = ["gross", "loss_cf", "grd_interest", "grd_greek", "greek", "facility", "technical", "trader_pct", "salary", "salary_cf", "adjustment", "jm_pct", "mg_pct",
    "fund", "deposit", "interest_rate", "days", "min_on", "mixed", "incentive_ovr"];
  function save() {
    msg("Saving…");
    if (window.BOLedger) window.BOLedger.invalidate();
    var entries = E().filter(live).map(function (e) {
      var o = { trader_id: e.trader_id, note: e.note || "", mixed_rows: e.mixed ? e.mixed_rows : [] };
      INPUTS.forEach(function (k) { o[k] = k === "min_on" || k === "mixed" ? (e[k] ? 1 : 0) : isNum(e[k]) ? +e[k] : null; });
      return o;
    });
    var termRows = S.step === "terms" && isAdmin() && S.termsApply ? E().filter(function (e) { return live(e) && termDiffs(e).length; }).map(function (e) {
      return { id: e.trader_id, payout_pct: e.trader_pct, salary: e.salary, fund: e.fund, deposit: e.deposit, interest_rate: e.interest_rate, greek_cost: e.greek, facility_cost: e.facility, technical_cost: e.technical, min_interest: e.min_on ? 1 : 0, mg_pct: e.mg_pct, gcom: e.gcom_new };
    }) : [];
    var gcomOnly = isAdmin() && !S.termsApply ? E().filter(function (e) { return live(e) && (e.gcom_new || "") !== (e.gcom || ""); }).map(function (e) { return { id: e.trader_id, gcom: e.gcom_new }; }) : [];
    var comment = ($("mwTermsComment") && $("mwTermsComment").value) || S.termsComment || "Reviewed in the " + mLabel(S.month, true) + " tally";
    return BO().api("PUT", "/api/tally/months/" + S.month, { entries: entries })
      .then(function () {
        var rows = termRows.length ? termRows : gcomOnly;
        if (rows.length) return BO().api("POST", "/api/tally/terms", { traders: rows, comment: comment });
      })
      .then(function () { S.dirty = false; return load(); })
      .then(function () { renderHead(); renderSteps(); renderPanel(); renderBar(); msg(termRows.length ? "Saved. Standing terms updated for " + termRows.length + " trader" + (termRows.length === 1 ? "" : "s") + "." : "Saved.", "ok"); })
      .catch(function (err) { msg(err.message, "err"); throw err; });
  }
  function saveNote(e) {
    BO().api("POST", "/api/tally/months/" + S.month + "/note", { trader_id: e.trader_id, note: e.note })
      .then(function () { if (window.BOLedger) window.BOLedger.invalidate(); msg("Note saved for " + e.name + ".", "ok"); })
      .catch(function (err) { msg(err.message, "err"); });
  }
  function roster(id, on, el) {
    var e = find(id);
    if (!on && e && (isNum(e.gross) || e.mixed) && !confirm("Remove " + e.name + " from " + mLabel(S.month) + "? The figures entered for them this month will be lost.")) { el.checked = true; return; }
    var go = function () {
      msg(on ? "Adding…" : "Removing…");
      return BO().api("POST", "/api/tally/months/" + S.month + "/roster", on ? { add: [id] } : { remove: [id] })
        .then(function () { if (window.BOLedger) window.BOLedger.invalidate(); return load(); })
        .then(function () { renderHead(); renderSteps(); renderPanel(); msg("", ""); })
        .catch(function (err) { el.checked = !on; msg(err.message, "err"); });
    };
    if (S.dirty) save().then(go).catch(function () { el.checked = !on; }); else go();
  }
  function setCash(id, val, el) {
    BO().api("POST", "/api/tally/months/" + S.month + "/cash", { trader_id: id, cash_received: val })
      .then(function () { if (window.BOLedger) window.BOLedger.invalidate(); find(id).cash_received = val ? 1 : 0; msg("Cash " + (val ? "marked received" : "unmarked") + " for " + find(id).name + (val ? ". Any salary C/F from this month will not carry forward." : "."), "ok"); })
      .catch(function (err) { el.checked = !val; msg(err.message, "err"); });
  }
  function doArchive(month, btn) {
    btn.disabled = true;
    archiveMonth(month).then(function (n) { return load().then(function () { show(S.step); msg("Archived " + n + " PDFs for " + mLabel(month, true) + ". They are locked.", "ok"); }); })
      .catch(function (err) { btn.disabled = false; msg(err.message, "err"); });
  }
  function finalize(btn) {
    var mg = missingGross();
    if (!confirm("Finalise " + mLabel(S.month, true) + " for " + b().name + "?\n\nThe month is locked and every sheet is archived permanently." + (mg.length ? "\n\nNo gross entered for: " + mg.map(function (e) { return e.name; }).join(", ") : ""))) return;
    btn.disabled = true;
    (S.dirty ? save() : Promise.resolve())
      .then(function () { msg("Finalising…"); return BO().api("POST", "/api/tally/months/" + S.month + "/finalize"); })
      .then(function () { if (window.BOLedger) window.BOLedger.invalidate(); return archiveMonth(S.month); })
      .then(function (n) { return load().then(function () { show("finish"); msg(mLabel(S.month, true) + " is final. " + n + " PDFs archived and locked. Use Downloads for the monthly package.", "ok"); }); })
      .catch(function (err) { btn.disabled = false; load().then(function () { show("finish"); msg(err.message, "err"); }); });
  }
  function reopen() {
    var c = prompt("Reopen " + mLabel(S.month, true) + " for changes?\n\nThe archived sheets stay exactly as they are. Type the reason (kept in the change log):");
    if (c === null) return;
    BO().api("POST", "/api/tally/months/" + S.month + "/reopen", { comment: c })
      .then(function () { if (window.BOLedger) window.BOLedger.invalidate(); return load(); }).then(function () { show("tally"); msg("Reopened. Finalise again when done; a new version of each sheet will be archived.", "ok"); })
      .catch(function (err) { msg(err.message, "err"); });
  }
  function del() {
    var body;
    if (draft()) { if (!confirm("Delete the draft for " + mLabel(S.month, true) + "? Everything entered for it is lost.")) return; }
    else {
      if (!confirm("Delete the FINAL month " + mLabel(S.month, true) + "?\n\nEvery figure entered for it is removed and you can start the month again. The archived trader sheets are kept as a record.")) return;
      var c = prompt("Type the reason for deleting " + mLabel(S.month, true) + " (kept in the change log):");
      if (c === null) return;
      if (c.trim().length < 3) return msg("Add a short reason to delete the month.", "err");
      body = { comment: c };
    }
    BO().api("POST", "/api/tally/months/" + S.month + "/delete", body).then(function () { S.dirty = false; try { localStorage.removeItem("mask_bo_mw_seen_" + b().id + "_" + S.month); localStorage.removeItem("mask_bo_mw_last_" + b().id + "_" + S.month); } catch (e) {} if (window.BOLedger) window.BOLedger.invalidate(); window.BOTally.go("months"); })
      .catch(function (err) { msg(err.message, "err"); });
  }
  function changeRule() {
    var cur = rule(), next = cur === "month" ? "tuesday" : "month";
    if (!confirm("Change how " + b().code + " months run?\n\nNow: " + RULES[cur] + "\nNew: " + RULES[next] + "\n\nAutomatic calendar rows for " + b().code + " are worked out again, and draft months take the new days. Rows you edited by hand and final months are not changed. Other brokers are not affected.")) return;
    var c = prompt("Reason for the change (kept in the change log):", b().code + " runs " + RULES[next].toLowerCase());
    if (c === null) return;
    msg("Saving…");
    (S.dirty ? save() : Promise.resolve())
      .then(function () { return BO().api("PATCH", "/api/tally/brokers/" + b().id, { broker: { cal_rule: next }, comment: c }); })
      .then(function () { S.cal = null; if (window.BOTally && window.BOTally.brokers) window.BOTally.brokers(true); return load(); })
      .then(function () { renderHead(); renderSteps(); renderPanel(); msg(b().code + " months now run: " + RULES[next] + ".", "ok"); })
      .catch(function (err) { msg(err.message, "err"); });
  }
  function saveCal(btn) {
    var c = ($("mwCalComment") || {}).value || "";
    if (c.trim().length < 3) { msg("Add a comment for the calendar change.", "err"); return $("mwCalComment").focus(); }
    var rows = Object.keys(S.calEdits).map(function (m) { var e = S.calEdits[m]; return { month: m, start_date: e.start_date, end_date: e.end_date, days: e.days }; });
    btn.disabled = true;
    BO().api("PUT", "/api/tally/calendar", { rows: rows, comment: c })
      .then(function () { S.cal = null; return S.dirty ? save() : load(); })
      .then(function () { renderHead(); renderSteps(); renderPanel(); msg("Calendar saved. Draft months use the new days.", "ok"); })
      .catch(function (err) { btn.disabled = false; msg(err.message, "err"); });
  }
  function download(kind, el) {
    var d = el.closest("details"); if (d) d.open = false;
    if (kind === "print") return window.print();
    if (S.dirty) return msg("Save your changes first, then download.", "err");
    var D = S.D, P = window.BOPdf;
    msg("Preparing PDFs…");
    var job = kind === "pack" ? P.pack(D.entries, D.month, D.running) : kind === "zip" ? P.month(D.entries, D.month) : P.report(kind, D.entries, D.month, D.running);
    job.then(function (r) { msg("Downloaded " + (r.name ? r.name + " (" + r.count + " PDFs)" : r) + ".", "ok"); }).catch(function (err) { msg(err.message, "err"); });
  }

  /* receipts lists load after the panel renders */
  new MutationObserver(function () {
    var el = document.getElementById("mwReceipts");
    if (el && !el.getAttribute("data-loaded")) { el.setAttribute("data-loaded", "1"); receiptsTable(el.getAttribute("data-month"), el); }
    var lk = document.getElementById("mwLinks");
    if (lk && !lk.getAttribute("data-loaded")) { lk.setAttribute("data-loaded", "1"); linksTable(lk.getAttribute("data-month"), lk); }
  }).observe($("mwPanel"), { childList: true, subtree: true });

  window.BOMonth = {
    open: open,
    isDirty: function () { return S.dirty; },
    discard: function () { S.dirty = false; },
  };
})();
