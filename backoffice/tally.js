/* Trade Tally shell: broker cards, one broker's months, and routing.
 * Routes (after #tally/):  ""  -> broker cards
 *   <CODE>/months | <CODE>/YYYY-MM[/step] | <CODE>/traders | <CODE>/trader:<id> | <CODE>/new-trader | <CODE>/close:<id> | <CODE>/ledger | <CODE>/setup[:tool]
 * Without a broker code the open broker (or GRD) is used. */
(function () {
  "use strict";
  function $(id) { return document.getElementById(id); }
  function BO() { return window.BO; }
  function esc(s) { return BO().esc(s); }
  function isAdmin() { var m = BO().me(); return m && m.role === "admin"; }

  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  function mLabel(m, long) { var p = m.split("-"); return (long ? MONTHS_LONG : MONTHS)[+p[1] - 1] + " " + p[0]; }
  function nextMonth(m) { var p = m.split("-").map(Number); p[1]++; if (p[1] > 12) { p[1] = 1; p[0]++; } return p[0] + "-" + String(p[1]).padStart(2, "0"); }
  function isNum(v) { return v !== null && v !== undefined && v !== "" && !isNaN(+v); }
  function fmt(v) { if (!isNum(v)) return "–"; var n = +v; return n.toLocaleString("en-IN", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }); }
  function money(v) { return isNum(v) ? '<span class="' + (+v < 0 ? "tt-neg" : "") + '">' + fmt(v) + "</span>" : '<span class="tt-dim">–</span>'; }
  function short(v) {
    if (!isNum(v)) return "–";
    var n = +v, a = Math.abs(n), s = n < 0 ? "−" : "";
    if (a >= 1e7) return s + (a / 1e7).toFixed(2).replace(/\.?0+$/, "") + " Cr";
    if (a >= 1e5) return s + (a / 1e5).toFixed(2).replace(/\.?0+$/, "") + " L";
    return s + Math.round(a).toLocaleString("en-IN");
  }
  function msg(el, text, kind) { BO().status(el, text, kind); }
  function lbl(s) { return BO().lbl(s); }

  /* ------------------------------------------------------------ state */
  var state = { brokers: null, pane: "brokers" };
  function broker() { return BO().broker(); }
  function dirty() { return window.BOMonth && window.BOMonth.isDirty(); }
  function confirmLeave() { return !dirty() || confirm("You have unsaved changes in this month. Leave without saving?"); }

  function setHash(h) {
    var b = broker();
    try { history.replaceState(null, "", "#tally" + (b && state.pane !== "brokers" ? "/" + b.code : "") + (h ? "/" + h : "")); } catch (e) {}
  }
  function pane(name) {
    document.querySelectorAll(".tt-pane").forEach(function (p) { p.hidden = p.getAttribute("data-pane") !== name; });
    var tab = name === "month" ? "months" : /^(trader|newtrader|close)$/.test(name) ? "traders" : name;
    document.querySelectorAll(".tt-tabs button").forEach(function (b) { b.classList.toggle("is-active", b.getAttribute("data-tt") === tab); });
    $("ttTabs").hidden = name === "brokers";
    $("ttBrokerBar").hidden = name === "brokers";
    state.pane = name;
    window.scrollTo(0, 0);
  }

  document.querySelectorAll(".tt-tabs button").forEach(function (b) {
    b.addEventListener("click", function () {
      if (!confirmLeave()) return;
      if (window.BOMonth) window.BOMonth.discard();
      if (window.BOLedger) window.BOLedger.invalidate();
      route(b.getAttribute("data-tt"));
    });
  });
  document.querySelectorAll("[data-back]").forEach(function (b) {
    b.addEventListener("click", function () {
      var to = window.BOTally.returnTo && /^(newtrader|close)$/.test(state.pane) ? window.BOTally.returnTo : b.getAttribute("data-back");
      window.BOTally.returnTo = null;
      go(to);
    });
  });
  window.addEventListener("beforeunload", function (e) { if (dirty()) { e.preventDefault(); e.returnValue = ""; } });

  /* ------------------------------------------------------------ brokers */
  function loadBrokers(force) {
    if (state.brokers && !force) return Promise.resolve(state.brokers);
    return BO().api("GET", "/api/tally/brokers").then(function (j) { state.brokers = j.brokers; return j.brokers; });
  }
  function useBroker(b) {
    var prev = broker();
    BO().setBroker(b);
    if (window.BOPdf) window.BOPdf.broker = b;
    if (!prev || prev.id !== b.id) {
      if (window.BOLedger) window.BOLedger.invalidate();
      relabel();
    }
    $("ttBrokerName").textContent = b.name;
    $("ttBrokerCode").textContent = b.code;
    $("ttBrokerCode").hidden = b.code === String(b.name || "").trim().toUpperCase();
  }
  /** static headings in the tally screens follow the broker's partner names */
  function relabel() {
    document.querySelectorAll('[data-view="tally"] th, [data-view="tally"] .tt-legend, [data-view="tally"] option, [data-view="tally"] .tt-f > span, [data-view="tally"] .bo-sub').forEach(function (el) {
      if (el.children.length && !/^(TH|SPAN)$/.test(el.tagName)) return;
      if (el.getAttribute("data-orig") === null) el.setAttribute("data-orig", el.innerHTML);
      el.innerHTML = lbl(el.getAttribute("data-orig"));
    });
  }

  function showBrokers() {
    pane("brokers"); setHash("");
    var box = $("bkCards");
    box.innerHTML = '<p class="tt-dim">Loading…</p>';
    loadBrokers(true).then(renderBrokers).catch(function (err) { box.innerHTML = '<p class="tt-neg">' + esc(err.message) + "</p>"; });
  }
  function renderBrokers(list) {
    var admin = isAdmin();
    $("bkCards").innerHTML = list.map(function (b) {
      var l = b.latest, lf = b.last_final, draft = b.drafts[0];
      var next = draft ? { k: "In progress", t: mLabel(draft, true) + " is a draft", b: "Continue " + mLabel(draft), go: draft }
        : lf ? { k: "Next", t: "Start " + mLabel(nextMonth(lf.month), true), b: "Start " + mLabel(nextMonth(lf.month)), go: "months" }
        : { k: "Next", t: "Start the first month", b: "Open", go: "months" };
      return '<article class="bk-card' + (b.active ? "" : " is-off") + '">' +
        '<button type="button" class="bk-card__main" data-broker="' + esc(b.code) + '" data-to="months">' +
          '<span class="bk-card__code">' + esc(b.code) + "</span>" +
          '<span class="bk-card__name">' + esc(b.name) + "</span>" +
          '<span class="bk-card__meta">' + b.traders_active + " active trader" + (b.traders_active === 1 ? "" : "s") + " · " + b.months + " month" + (b.months === 1 ? "" : "s") + " on record</span>" +
          (lf ? '<span class="bk-card__stats"><span><small>Last final</small><strong>' + mLabel(lf.month) + "</strong></span><span><small>NET</small><strong>" + short(lf.net_total) + "</strong></span>" +
            "<span><small>Sheets</small><strong>" + (b.last_final_archived >= lf.traders ? '<span class="bk-ok">Archived</span>' : '<span class="bk-warn">Not archived</span>') + "</strong></span></span>" : "") +
          '<span class="bk-card__partners">Partners: ' + esc(b.p1_label) + " (" + esc(b.p1_code) + ") · " + esc(b.p2_label) + " (" + esc(b.p2_code) + ")<br>Months: " + (b.cal_rule === "month" ? "1st to last day" : "last Tuesday to last Tuesday") + "</span>" +
        "</button>" +
        '<div class="bk-card__next"><span><small>' + esc(next.k) + "</small>" + esc(next.t) + "</span>" +
          '<button type="button" class="btn btn--gold btn--sm" data-broker="' + esc(b.code) + '" data-to="' + next.go + '">' + esc(next.b) + " →</button></div>" +
        '<div class="bk-card__foot">' +
          '<button type="button" class="bo-link" data-broker="' + esc(b.code) + '" data-to="traders">Traders</button>' +
          '<button type="button" class="bo-link" data-broker="' + esc(b.code) + '" data-to="ledger">Ledger</button>' +
          '<button type="button" class="bo-link" data-broker="' + esc(b.code) + '" data-to="setup">Setup</button>' +
          '<button type="button" class="bo-link bk-export" data-export="' + b.id + '">Export all data</button>' +
        "</div></article>";
    }).join("") +
      (admin ? '<button type="button" class="bk-card bk-card--new" id="bkNewBtn"><span class="bk-plus">+</span><span class="bk-card__name">New broker</span><span class="bk-card__meta">Set up another broker&rsquo;s hisaab with its own traders, months and reports</span></button>' : "");
  }
  $("bkCards").addEventListener("click", function (e) {
    var b = e.target.closest("[data-broker]");
    if (b) { var code = b.getAttribute("data-broker"), to = b.getAttribute("data-to"); return go(code + "/" + to); }
    var x = e.target.closest("[data-export]");
    if (x) return exportBroker(+x.getAttribute("data-export"), x);
    if (e.target.closest("#bkNewBtn")) { $("bkForm").hidden = false; $("bkCode").focus(); $("bkForm").scrollIntoView({ behavior: "smooth", block: "center" }); }
  });
  $("bkCancel").addEventListener("click", function () { $("bkForm").hidden = true; $("bkForm").reset(); msg($("bkStatus"), ""); });
  $("bkForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var st = $("bkStatus");
    var data = { code: $("bkCode").value.trim(), name: $("bkName").value.trim(), p1_code: $("bkP1c").value.trim(), p1_label: $("bkP1").value.trim(), p2_code: $("bkP2c").value.trim(), p2_label: $("bkP2").value.trim(), note: $("bkNote").value.trim(), cal_rule: $("bkRule").value };
    if (!data.code) return msg(st, "Enter a short name, e.g. GRD.", "err");
    var comment = $("bkComment").value.trim();
    if (comment.length < 3) return msg(st, "Add a short comment, e.g. why this broker is being added.", "err");
    msg(st, "Creating…");
    BO().api("POST", "/api/tally/brokers", { broker: data, comment: comment }).then(function () {
      $("bkForm").reset(); $("bkForm").hidden = true; msg(st, "");
      return loadBrokers(true);
    }).then(function () { go(data.code.toUpperCase() + "/traders"); }).catch(function (err) { msg(st, err.message, "err"); });
  });

  /* export: one ZIP with every table as CSV (opens in Excel), a full JSON backup and the archived PDFs */
  function exportBroker(id, btn) {
    var b = (state.brokers || []).filter(function (x) { return x.id === id; })[0];
    var label = btn.textContent; btn.disabled = true; btn.textContent = "Preparing…";
    var stamp = new Date().toISOString().slice(0, 10);
    BO().api("GET", "/api/tally/brokers/" + id + "/export").then(function (j) {
      return window.BOPdf.zip().then(function (JSZip) {
        var zip = new JSZip(), base = b.code + " export " + stamp;
        zip.file(base + "/backup.json", JSON.stringify(j, null, 1));
        ["traders", "accounts", "licences", "months", "entries", "mixed_interest", "exits", "running_totals", "calendar", "receipts"].forEach(function (k) {
          zip.file(base + "/" + (k === "entries" ? "ledger" : k) + ".csv", toCsv(j[k] || []));
        });
        zip.file(base + "/README.txt", "Export of the " + b.name + " hisaab from the MASK Capital back office, " + stamp + ".\r\n\r\n" +
          "ledger.csv      every trader, every month (the GRD_coordination equivalent)\r\ntraders.csv     trader terms, contact and bank details\r\nmonths.csv      months and their status\r\n" +
          "mixed_interest.csv  fund / deposit / date ranges for mixed-interest months\r\nexits.csv       close-out records of traders who left\r\ncalendar.csv    trading days per month\r\n" +
          "receipts/       archived trader sheets and reports exactly as issued (SHA-256 in receipts.csv)\r\nbackup.json     everything above in one file\r\n");
        var recs = j.receipts || [], i = 0;
        function next() {
          if (i >= recs.length) return Promise.resolve();
          var r = recs[i++];
          btn.textContent = "PDF " + i + " of " + recs.length + "…";
          return BO().fetchBlob("/api/tally/receipts/" + r.id + "/pdf?b=" + id).then(function (blob) {
            zip.file(base + "/receipts/" + r.month + "/" + (r.version > 1 ? "v" + r.version + " " : "") + r.filename, blob);
          }).then(next);
        }
        return next().then(function () { return zip.generateAsync({ type: "blob" }); }).then(function (blob) {
          var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = base + ".zip";
          document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
        });
      });
    }).then(function () { btn.textContent = "Downloaded ✓"; setTimeout(function () { btn.textContent = label; btn.disabled = false; }, 2500); })
      .catch(function (err) { btn.textContent = label; btn.disabled = false; alert(err.message); });
  }
  function toCsv(rows) {
    if (!rows.length) return "";
    var cols = Object.keys(rows[0]).filter(function (k) { return k !== "pdf"; });
    var q = function (v) { v = v === null || v === undefined ? "" : String(v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    return "﻿" + [cols.join(",")].concat(rows.map(function (r) { return cols.map(function (c) { return q(r[c]); }).join(","); })).join("\r\n");
  }

  /* ------------------------------------------------------------ one broker's months */
  function loadMonths() {
    pane("months"); setHash("months");
    var body = $("ttMonthsBody");
    BO().api("GET", "/api/tally").then(function (j) {
      var ms = j.months;
      var draft = ms.filter(function (m) { return m.status === "draft"; })[0];
      var latest = ms[0], lastFinal = ms.filter(function (m) { return m.status === "final"; })[0];
      var nm = latest ? nextMonth(latest.month) : new Date().toISOString().slice(0, 7);
      $("ttNewMonth").value = nm;
      $("ttNext").innerHTML = draft
        ? '<div><span class="hm-next__k">In progress</span><h2 class="hm-next__t">' + mLabel(draft.month, true) + ' is a draft</h2><p class="hm-next__s">Pick up where you left off. The steps show what is done and what still needs attention.</p></div>' +
          '<button type="button" class="btn btn--gold btn--sm" data-month="' + draft.month + '">Continue ' + mLabel(draft.month) + " →</button>"
        : '<div><span class="hm-next__k">Next</span><h2 class="hm-next__t">Start the ' + mLabel(nm, true) + ' tally</h2><p class="hm-next__s">' +
          (lastFinal ? mLabel(lastFinal.month, true) + " is final" + (lastFinal.archived >= lastFinal.traders ? " and its trader sheets are archived." : ". Its trader sheets are not archived yet; the steps cover that too.") : "No months yet.") +
          " Step 1 is reviewing every trader’s terms for the month; the steps then take you through who traded, days, interest and the tally.</p></div>" +
          '<button type="button" class="btn btn--gold btn--sm" data-start="' + nm + '">Start ' + mLabel(nm) + " →</button>";
      var jm = 0, mg = 0;
      ms.forEach(function (m) { jm += +m.jm_share || 0; mg += +m.mg_share || 0; });
      var b = broker();
      $("ttStats").innerHTML =
        stat("Latest month", latest ? mLabel(latest.month, true) : "–", latest ? "NET " + fmt(latest.net_total) : "") +
        stat("Payable to traders", latest ? fmt(latest.payable) : "–", latest ? mLabel(latest.month) : "") +
        stat(b.p1_label + " share", fmt(Math.round(jm * 100) / 100), "all months on record") +
        stat(b.p2_label + " share", fmt(Math.round(mg * 100) / 100), "all months on record");
      body.innerHTML = ms.map(function (m) {
        var arch = m.status === "final" ? (m.archived >= m.traders && m.traders ? '<span class="bk-ok" title="Trader sheets archived and locked">🔒 Archived</span>' : '<span class="tt-dim">not archived</span>') : "";
        return '<tr class="tt-click" data-month="' + m.month + '">' +
          "<td><strong>" + mLabel(m.month, true) + "</strong>" + (m.source === "import" ? ' <span class="tt-dim">· from sheet</span>' : "") + "</td>" +
          "<td>" + pill(m.status) + " " + arch + "</td>" +
          '<td class="num">' + m.traders + "</td>" +
          '<td class="num">' + money(m.net_total) + "</td>" +
          '<td class="num">' + money(m.payable) + "</td>" +
          '<td class="num">' + money(m.jm_share) + "</td>" +
          '<td class="num">' + money(m.mg_share) + "</td>" +
          "<td>" + m.cash_done + " / " + m.traders + "</td></tr>";
      }).join("") || '<tr><td colspan="8">No months yet. Start one above.</td></tr>';
    }).catch(function (err) { body.innerHTML = '<tr><td colspan="8">' + esc(err.message) + "</td></tr>"; });
  }
  function stat(k, v, sub) { return '<div class="tt-stat"><span class="tt-stat__k">' + esc(k) + '</span><span class="tt-stat__v">' + esc(v) + '</span><span class="tt-stat__s">' + esc(sub) + "</span></div>"; }
  function pill(s) { return s === "final" ? '<span class="bo-pill">Final</span>' : '<span class="bo-pill bo-pill--warn">Draft</span>'; }

  $("ttNext").addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (!b) return;
    if (b.hasAttribute("data-month")) go(b.getAttribute("data-month"));
    else if (b.hasAttribute("data-start")) startMonth(b.getAttribute("data-start"), $("ttNewStatus"));
  });
  $("ttMonthsBody").addEventListener("click", function (e) {
    var tr = e.target.closest("tr[data-month]"); if (tr) go(tr.getAttribute("data-month"));
  });
  $("ttNewForm").addEventListener("submit", function (e) {
    e.preventDefault();
    startMonth($("ttNewMonth").value, $("ttNewStatus"));
  });
  function startMonth(month, st) {
    if (!/^\d{4}-\d{2}$/.test(month)) return msg(st, "Choose a month.", "err");
    if (!confirm("Start the " + mLabel(month, true) + " tally for " + broker().name + "?\n\nStep 1 is reviewing every trader’s terms for the month (pay %, salary, fund, costs). Nothing needs to be changed anywhere else first.")) return;
    msg(st, "Creating…");
    BO().api("POST", "/api/tally/months", { month: month })
      .then(function () { msg(st, ""); if (window.BOLedger) window.BOLedger.invalidate(); go(month + "/terms"); })
      .catch(function (err) { msg(st, err.message, "err"); });
  }

  /* ------------------------------------------------------------ setup */
  function openSetup(tool) {
    pane("setup"); setHash("setup" + (tool ? ":" + tool : ""));
    if (window.BOSetup) window.BOSetup.open(tool, function (t) { setHash("setup" + (t ? ":" + t : "")); });
  }

  /* ------------------------------------------------------------ routing */
  var CODE_RE = /^[A-Z][A-Z0-9&.-]*$/;
  function route(sub) {
    sub = sub || ""; loaded = true;
    var parts = sub.split("/");
    if (sub === "" || sub === "brokers") return showBrokers();
    if (CODE_RE.test(parts[0])) {
      var code = parts[0], rest = parts.slice(1).join("/") || "months";
      return loadBrokers().then(function (list) {
        var b = list.filter(function (x) { return x.code.toUpperCase() === code.toUpperCase(); })[0];
        if (!b) return showBrokers();
        useBroker(b); inBroker(rest);
      }).catch(function (err) { $("bkCards").innerHTML = '<p class="tt-neg">' + esc(err.message) + "</p>"; pane("brokers"); });
    }
    if (broker()) return inBroker(sub);
    return loadBrokers().then(function (list) { useBroker(list[0]); inBroker(sub); });
  }
  function inBroker(sub) {
    var m;
    if ((m = sub.match(/^(\d{4}-\d{2})(?:\/(\w+))?$/))) { pane("month"); setHash(sub); return window.BOMonth.open(m[1], m[2], function (step) { setHash(m[1] + (step ? "/" + step : "")); }); }
    if (/^setup/.test(sub)) return openSetup(sub.split(":")[1] || "");
    if (sub === "traders") { pane("traders"); setHash("traders"); return window.BOLedger.traders(true); }
    if (/^trader:\d+$/.test(sub)) { pane("trader"); setHash(sub); return window.BOLedger.trader(+sub.split(":")[1]); }
    if (sub === "new-trader") { pane("newtrader"); setHash(sub); return window.BOPeople.openNew(); }
    if (/^close:\d+$/.test(sub)) { pane("close"); setHash(sub); return window.BOPeople.openClose(+sub.split(":")[1]); }
    if (sub === "ledger") { pane("ledger"); setHash("ledger"); return window.BOLedger.ledger(true); }
    loadMonths();
  }
  function go(sub) {
    if (!confirmLeave()) return;
    if (window.BOMonth) window.BOMonth.discard();
    route(sub);
  }
  $("ttAllBrokers").addEventListener("click", function () { go(""); });

  var loaded = false;
  window.BOTally = {
    statement: function (id) { go("trader:" + id); },
    go: go,
    open: function (sub) { if (sub || !loaded) route(sub); },
    returnTo: null,          // set by the month steps before opening add-trader / close-out
    brokers: function (force) { return loadBrokers(force); },
    mLabel: mLabel,
  };
})();
