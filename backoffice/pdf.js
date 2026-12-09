/* Tally package: per-trader "<BROKER> Trader Sheet" PDFs, named like the Google Sheet
 * ("2026-1000 - Manthan Rathod - GRD Trader Sheet.pdf"), the three month reports, the ZIP package and the archive set. */
(function () {
  "use strict";
  var LIBS = [
    "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js",
    "https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js",
    "https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js",
  ];
  var ready = null;
  function loadLibs() {
    if (ready) return ready;
    ready = LIBS.reduce(function (p, src) {
      return p.then(function () {
        return new Promise(function (res, rej) {
          var s = document.createElement("script"); s.src = src; s.onload = res;
          s.onerror = function () { ready = null; rej(new Error("Could not load the PDF tools. Check your internet connection.")); };
          document.head.appendChild(s);
        });
      });
    }, Promise.resolve());
    return ready;
  }

  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  function N(v) { return v === null || v === undefined || v === "" || isNaN(+v) ? 0 : +v; }
  function has(v) { return v !== null && v !== undefined && v !== "" && !isNaN(+v); }
  function f(v) {
    if (!has(v)) return "";
    var n = +v, s = Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
    return (n < 0 ? "-" : "") + s;
  }
  /* Google Sheets TEXT(date, "YYYY-MM00") -> "2026-1000" (kept exactly as the sheet names files) */
  function sheetDate(month) { return month.slice(0, 4) + "-" + month.slice(5, 7) + "00"; }
  function safe(s) { return String(s).replace(/[\\/:*?"<>|]+/g, "-").trim(); }
  function fileName(month, name) { return sheetDate(month) + " - " + safe(name) + " - Trader Sheet.pdf"; }

  /* the open broker; names and partner labels on every sheet come from it */
  var GRD = { code: "GRD", name: "GRD", p1_code: "JM", p1_label: "Jayesh Mehta", p2_code: "MG", p2_label: "MG" };
  function BK() { return window.BOPdf && window.BOPdf.broker ? window.BOPdf.broker : GRD; }

  var NAVY = [9, 23, 37], GOLD = [197, 164, 109], INK = [29, 41, 52], GREY = [110, 122, 132], RED = [176, 0, 32];
  function dmy(d) { if (!d) return ""; var x = new Date(d + "T00:00:00"); return x.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }); }
  function perDay(fund, dep, rate) { return Math.round((N(fund) - N(dep)) * N(rate) / 100 / 365); }
  function spanDays(a, b) { if (!a || !b) return 0; var d = (Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000; return isNaN(d) || d < 0 ? 0 : Math.round(d) + 1; }
  function incOf(e) { return e.linked_to ? "" : N(e.salary) > 0 ? e.incentive : has(e.prof_fees) ? e.prof_fees : e.payable; }

  function header(doc, title, sub, monthRow, W, M) {
    var p = monthRow.month.split("-");
    doc.setFillColor.apply(doc, NAVY); doc.rect(0, 0, W, 64, "F");
    doc.setTextColor(255, 255, 255); doc.setFont("helvetica", "bold"); doc.setFontSize(15);
    doc.text(title, M, 30);
    doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor.apply(doc, GOLD);
    doc.text(sub, M, 48);
    doc.text(MONTHS[+p[1] - 1].toUpperCase() + " " + p[0], W - M, 48, { align: "right" });
  }
  function footer(doc, W, H, M, extra) {
    doc.setDrawColor.apply(doc, GOLD); doc.setLineWidth(0.8); doc.line(M, H - 34, W - M, H - 34);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor.apply(doc, GREY);
    doc.text("Generated " + new Date().toLocaleString("en-IN") + ". Amounts in INR." + (extra || ""), M, H - 20);
  }

  /* ---------------------------------------------------------------- one trader's sheet (the receipt) */
  function traderSheet(e, monthRow) {
    var bk = BK(), month = monthRow.month, p = month.split("-");
    var doc = new window.jspdf.jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
    var W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 40;
    header(doc, sheetDate(month) + " - " + e.name + " - Trader Sheet", "TRADER SHEET", monthRow, W, M);

    doc.setTextColor.apply(doc, INK); doc.setFontSize(10);
    doc.setFont("helvetica", "normal"); doc.setTextColor.apply(doc, GREY);
    doc.text("Trader: " + e.name + "   ·   Trader share " + f(e.trader_pct) + "%   ·   Salary " + (f(e.salary) || "0"), M, 108);
    if (monthRow.status !== "final") { doc.setTextColor.apply(doc, RED); doc.setFont("helvetica", "bold"); doc.text("DRAFT - not finalised", W - M, 108, { align: "right" }); }

    var bse = N(e.bse_net) !== 0;
    var head = ["Month", "Gross Sheet", "Loss Carry Forward", "Gross (C.F.)", "Interest", "Greek Costs", "Facility + Technical"].concat(bse ? ["BSE NET"] : [])
      .concat(["NET Total Payable", "Trader %", "Salary Carry Forward", "Total Payable", "Salary", N(e.salary) > 0 || e.linked_to ? "Incentive" : "Professional Fees"]);
    var other = N(e.facility) + N(e.technical);
    var row = [MONTHS[+p[1] - 1].slice(0, 3) + " " + p[0], f(e.gross), f(e.loss_cf), f(N(e.gross) + N(e.loss_cf)), f(e.interest), f(e.greek), other ? f(other) : ""]
      .concat(bse ? [f(e.bse_net)] : []).concat([f(e.net_total), has(e.trader_pct) ? f(e.trader_pct) + "%" : "", f(e.salary_cf), f(e.payable), f(e.salary), f(incOf(e))]);
    doc.autoTable({
      startY: 122, margin: { left: M, right: M }, theme: "grid",
      styles: { font: "helvetica", fontSize: 8.6, cellPadding: 5, halign: "right", textColor: INK, lineColor: [200, 205, 210], lineWidth: 0.5 },
      headStyles: { fillColor: [20, 40, 58], textColor: 255, halign: "center", valign: "middle", fontStyle: "bold", fontSize: 7.8 },
      columnStyles: { 0: { halign: "left" } },
      head: [head], body: [row],
      didParseCell: function (d) { if (d.section === "body" && /^-\d/.test(d.cell.raw || "")) d.cell.styles.textColor = RED; },
    });

    // working, line by line
    var y = doc.lastAutoTable.finalY + 24, colW = (W - 2 * M - 30) / 2;
    doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor.apply(doc, INK);
    doc.text("How this is worked out", M, y);
    var lines = [];
    if (e.legacy) lines.push(["NET (as recorded on the sheet)", e.nse_net]);
    else {
      lines.push(["Gross (broker sheet)", e.gross]);
      if (N(e.loss_cf)) lines.push(["+ Loss carried forward", e.loss_cf]);
      lines.push(["- Interest" + (e.mixed ? " (mixed, see right)" : has(e.min_interest) && N(e.min_interest) > N(e.grd_interest) ? " (minimum; sheet " + f(e.grd_interest || 0) + ")" : " (sheet)"), e.interest]);
      lines.push(["- Greek costs", e.greek]);
      if (other) lines.push(["- Facility + technical", other]);
    }
    if (bse) lines.push(["+ BSE NET", e.bse_net]);
    lines.push(["= NET Total Payable (before sharing)", e.net_total, true]);
    if (N(e.net_total) > 0) lines.push(["x Trader share " + f(e.trader_pct) + "%", Math.round(N(e.net_total) * N(e.trader_pct)) / 100]);
    if (N(e.salary_cf)) lines.push(["+ Salary carried forward", e.salary_cf]);
    if (N(e.adjustment)) lines.push(["+ Adjustment", e.adjustment]);
    lines.push(["= Total Payable", e.payable, true]);
    if (!e.linked_to) {
      if (N(e.salary) > 0) { lines.push(["- Salary", e.salary]); lines.push(["= Incentive", e.incentive, true]); }
      else lines.push(["= Professional fees", e.prof_fees, true]);
    }
    doc.autoTable({
      startY: y + 8, margin: { left: M }, tableWidth: colW, theme: "plain",
      styles: { font: "helvetica", fontSize: 9, cellPadding: 3, textColor: INK },
      columnStyles: { 1: { halign: "right" } },
      body: lines.map(function (l) { return [l[0], f(l[1])]; }),
      didParseCell: function (d) { if (lines[d.row.index] && lines[d.row.index][2]) { d.cell.styles.fontStyle = "bold"; d.cell.styles.lineWidth = { top: 0.6 }; d.cell.styles.lineColor = [150, 150, 150]; } },
    });
    var leftEnd = doc.lastAutoTable.finalY;

    // interest working (right column)
    var x2 = M + colW + 30, y2 = y;
    if (!e.legacy && (e.mixed || has(e.fund))) {
      doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor.apply(doc, INK);
      if (e.mixed && e.mixed_rows && e.mixed_rows.length) {
        doc.text(e.name + " Mixed Interest Calculation for the month of " + MONTHS[+p[1] - 1] + " " + p[0], x2, y2, { maxWidth: colW });
        var tot = 0, dsum = 0;
        var mrows = e.mixed_rows.map(function (r) {
          var days = r.start_date && r.end_date ? spanDays(r.start_date, r.end_date) : N(r.days), pd = perDay(r.fund, r.deposit, r.interest_rate);
          tot += pd * days; dsum += days;
          return [String(days), (r.start_date ? dmy(r.start_date) + " - " + dmy(r.end_date) : ""), f(r.fund), f(r.deposit), "Rs " + f(pd), "Rs " + f(pd * days)];
        });
        doc.autoTable({
          startY: y2 + 14, margin: { left: x2 }, tableWidth: colW, theme: "grid",
          styles: { font: "helvetica", fontSize: 7.6, cellPadding: 3, halign: "right", textColor: INK, lineColor: [200, 205, 210], lineWidth: 0.4 },
          headStyles: { fillColor: [20, 40, 58], textColor: 255, halign: "center", fontStyle: "bold" },
          footStyles: { fillColor: [238, 232, 220], textColor: INK, fontStyle: "bold", halign: "right" },
          columnStyles: { 0: { halign: "center" }, 1: { halign: "left" } },
          head: [["Days", "Dates", "Fund", "Deposit", "Interest / day", "Total interest"]], body: mrows,
          foot: [[String(dsum), "Total", "", "", "", "Rs " + f(tot)]],
        });
      } else {
        doc.text("Interest", x2, y2);
        var days = has(e.days) ? +e.days : null;
        var pd1 = perDay(e.fund, e.deposit, e.interest_rate);
        var il = [["Fund - deposit", f(N(e.fund) - N(e.deposit))], ["Rate", f(e.interest_rate) + "% a year"], ["Interest per day", f(pd1)]];
        if (has(e.min_interest)) il.push(["Minimum (" + (days != null ? days : Math.round(N(e.min_interest) / (pd1 || 1))) + " days)", f(e.min_interest)]);
        il.push(["Interest on the broker sheet", has(e.grd_interest) ? f(e.grd_interest) : "-"]);
        il.push(["Charged (the higher)", f(e.interest), true]);
        doc.autoTable({
          startY: y2 + 8, margin: { left: x2 }, tableWidth: colW, theme: "plain",
          styles: { font: "helvetica", fontSize: 9, cellPadding: 3, textColor: INK }, columnStyles: { 1: { halign: "right" } },
          body: il.map(function (l) { return [l[0], l[1]]; }),
          didParseCell: function (d) { if (il[d.row.index] && il[d.row.index][2]) { d.cell.styles.fontStyle = "bold"; d.cell.styles.lineWidth = { top: 0.6 }; d.cell.styles.lineColor = [150, 150, 150]; } },
        });
      }
    }
    if (e.note) {
      var ny = Math.max(leftEnd, doc.lastAutoTable.finalY) + 16;
      doc.setFont("helvetica", "italic"); doc.setFontSize(9); doc.setTextColor.apply(doc, GREY);
      doc.text("Note: " + e.note, M, ny, { maxWidth: W - 2 * M });
    }
    footer(doc, W, H, M);
    return { name: fileName(month, e.name), blob: doc.output("blob") };
  }

  /* ---------------------------------------------------------------- month reports
   * The three exports from the GRD_coordination sheet buttons, for one month:
   *   "YYYY-MM00 - GRD Tally - JM"   every column
   *   "YYYY-MM00 - GRD Tally - MG"   without trader %, prof. fees, cash and Jayesh Mehta columns
   *   "YYYY-MM00 - GRD Trader Pay"   up to Incentive, without trader %, leaving out negative incentives */
  function cols() {
    var bk = BK();
    return {
      month:   { h: "Year", w: 64, l: true },
      dname:   { h: "Trader", l: true },
      account: { h: "Account", w: 78, l: true },
      gross:   { h: "Gross", sum: true },
      loss_cf: { h: "Loss Carry Forward", sum: true },
      gross_cf:{ h: "Gross (C.F.)", sum: true },
      nse_net: { h: "NSE NET", sum: true },
      bse_net: { h: "BSE NET", sum: true },
      net:     { h: "NET Total Payable", sum: true },
      tpct:    { h: "Trader Pay (%)", pct: true },
      sal_cf:  { h: "Salary Carry Forward", sum: true },
      payable: { h: "Total Payable", sum: true },
      salary:  { h: "Salary (INR)", sum: true },
      incent:  { h: "Incentive (INR)", sum: true },
      fees:    { h: "Professional Fees (INR)", sum: true },
      cash:    { h: "Cash Received", c: true },
      jm80:    { h: "80% less payable", sum: true },
      jm:      { h: bk.p1_code + " (INR)", sum: true },
      jmpct:   { h: bk.p1_code + " (%)", pct: true },
      jmrun:   { h: bk.p1_code + " Running Total (INR)" },
      mg:      { h: bk.p2_label + " (INR)", sum: true },
      mgpct:   { h: bk.p2_label + " (%)", pct: true },
      mgrun:   { h: bk.p2_code + " Running Total (INR)" },
      note:    { h: "Note", l: true, w: 90 },
    };
  }
  var BASE = ["month", "account", "gross", "loss_cf", "gross_cf", "net"];
  function reports() {
    var bk = BK();
    return {
      p1: { title: "Tally - " + bk.p1_code, cols: BASE.concat(["tpct", "sal_cf", "payable", "salary", "incent", "fees", "cash", "jm80", "jm", "jmpct", "jmrun", "mg", "mgpct", "mgrun"]) },
      p2: { title: "Tally - " + bk.p2_code, cols: BASE.concat(["sal_cf", "payable", "salary", "incent", "mg", "mgpct", "mgrun"]) },
      pay: { title: "Trader Pay", cols: BASE.concat(["sal_cf", "payable", "salary", "incent"]), skipNegative: true },
      disp: { title: "Incentive Dispatch", file: " ", head: "INCENTIVE DISPATCH", cols: ["dname", "incent"], onlyPositive: true },
    };
  }
  var ALIAS = { jm: "p1", mg: "p2" };

  /** one GRD_coordination row per entry, as the sheet shows it */
  function coordRows(entries, monthRow, running) {
    var p = monthRow.month.split("-"), label = p[0] + " - " + MONTHS[+p[1] - 1];
    var rows = entries.map(function (e) {
      var net = N(e.net_total), salary = N(e.salary), incent, fees = "";
      if (e.linked_to) incent = 0;
      else if (salary > 0) incent = e.incentive;
      else if (N(e.prof_fees) > 0) { incent = 0; fees = e.prof_fees; }
      else incent = has(e.prof_fees) ? e.prof_fees : e.payable;
      return {
        month: label, account: e.name, dname: e.name,
        gross: e.gross, loss_cf: e.loss_cf, gross_cf: N(e.gross) + N(e.loss_cf),
        nse_net: e.nse_net, bse_net: e.bse_net, net: e.net_total, tpct: e.trader_pct,
        sal_cf: e.salary_cf, payable: e.payable, salary: e.salary, incent: incent, fees: fees,
        cash: e.cash_received ? "Yes" : "No",
        jm80: Math.round((net * N(e.jm_pct) / 100 - N(e.payable)) * 100) / 100,
        jm: net > 0 ? e.jm_share : "", jmpct: e.jm_pct, mg: net > 0 ? e.mg_share : "", mgpct: e.mg_pct, note: e.note || "",
      };
    });
    // running totals, newest at the top as on the sheet: each row = everything up to and including it
    var jm = N(running && running.jm), mg = N(running && running.mg);
    for (var i = rows.length - 1; i >= 0; i--) {
      jm += N(rows[i].jm); mg += N(rows[i].mg);
      rows[i].jmrun = Math.round(jm * 100) / 100; rows[i].mgrun = Math.round(mg * 100) / 100;
    }
    return rows;
  }

  function reportPdf(kind, entries, monthRow, running) {
    kind = ALIAS[kind] || kind;
    var R = reports()[kind], COLS = cols(), month = monthRow.month;
    var rows = coordRows(entries, monthRow, running), skipped = 0;
    if (R.onlyPositive) rows = rows.filter(function (r) { return has(r.incent) && +r.incent > 0; });
    if (R.skipNegative) rows = rows.filter(function (r) { var neg = has(r.incent) && +r.incent < 0; if (neg) skipped++; return !neg; });
    var keys = R.cols.slice();
    if (!R.onlyPositive && entries.some(function (e) { return N(e.bse_net) !== 0; })) keys.splice(keys.indexOf("net"), 0, "nse_net", "bse_net");
    if (kind === "p1" && entries.some(function (e) { return e.note; })) keys.push("note");
    var title = sheetDate(month) + (R.file || " - ") + R.title;
    var doc = new window.jspdf.jsPDF({ orientation: R.onlyPositive ? "portrait" : "landscape", unit: "pt", format: "a4" });
    var W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 28;
    header(doc, title, R.head || "TRADE TALLY", monthRow, W, M);
    if (monthRow.status !== "final") { doc.setTextColor.apply(doc, RED); doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.text("DRAFT - not finalised", W - M, 80, { align: "right" }); }

    var cl = keys.map(function (k) { return COLS[k]; });
    function cellText(c, v) { return c.l || c.c ? (v == null ? "" : String(v)) : c.pct ? (has(v) ? f(v) + "%" : "") : f(v); }
    var body = rows.map(function (r) { return keys.map(function (k) { return cellText(COLS[k], r[k]); }); });
    var foot = [keys.map(function (k, i) {
      if (i === 0) return "Total";
      if (!COLS[k].sum) return "";
      return f(Math.round(rows.reduce(function (a, r) { return a + N(r[k]); }, 0) * 100) / 100);
    })];
    var colStyles = {};
    cl.forEach(function (c, i) { colStyles[i] = { halign: c.l ? "left" : c.c ? "center" : "right" }; if (c.w) colStyles[i].cellWidth = c.w; });
    doc.autoTable({
      startY: 88, margin: { left: M, right: M }, theme: "grid",
      styles: { font: "helvetica", fontSize: cl.length > 16 ? 6.3 : cl.length < 4 ? 10 : 7.5, cellPadding: 3, textColor: INK, lineColor: [200, 205, 210], lineWidth: 0.4, overflow: "linebreak" },
      headStyles: { fillColor: [20, 40, 58], textColor: 255, halign: "center", valign: "middle", fontStyle: "bold" },
      footStyles: { fillColor: [238, 232, 220], textColor: INK, fontStyle: "bold", halign: "right" },
      columnStyles: colStyles,
      head: [cl.map(function (c) { return c.h; })], body: body, foot: foot,
      didParseCell: function (d) {
        if (d.section === "body" && typeof d.cell.raw === "string" && d.cell.raw.charAt(0) === "-" && d.cell.raw.length > 1) d.cell.styles.textColor = RED;
      },
    });
    doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor.apply(doc, GREY);
    if (R.onlyPositive && !rows.length) doc.text("No trader has a positive incentive this month.", M, doc.lastAutoTable.finalY + 14);
    if (skipped) doc.text(skipped + " trader" + (skipped > 1 ? "s" : "") + " with a negative incentive not shown.", M, doc.lastAutoTable.finalY + 14);
    doc.text("Generated " + new Date().toLocaleString("en-IN") + ". Amounts in INR.", M, H - 16);
    return { name: title + ".pdf", blob: doc.output("blob") };
  }

  function download(blob, name) {
    var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }
  /** the figures a sheet was made from, stored next to the archived PDF */
  function snapshot(e) {
    var keep = ["name", "gross", "loss_cf", "grd_interest", "min_interest", "interest", "mixed", "mixed_interest", "greek", "facility", "technical", "bse_net", "net_total", "trader_pct",
      "salary_cf", "adjustment", "payable", "salary", "incentive", "prof_fees", "incentive_ovr", "jm_pct", "jm_share", "mg_pct", "mg_share", "fund", "deposit", "interest_rate", "days", "note"];
    var o = {}; keep.forEach(function (k) { if (e[k] !== undefined && e[k] !== null && e[k] !== "") o[k] = e[k]; });
    if (e.mixed && e.mixed_rows) o.mixed_rows = e.mixed_rows;
    return o;
  }

  window.BOPdf = {
    broker: null,
    fileName: fileName,
    zip: function () { return loadLibs().then(function () { return window.JSZip; }); },
    /** one trader's sheet */
    trader: function (entry, monthRow) {
      return loadLibs().then(function () { var r = traderSheet(entry, monthRow); download(r.blob, r.name); return r.name; });
    },
    /** every trader in the month, in one ZIP */
    month: function (entries, monthRow) {
      return loadLibs().then(function () {
        var zip = new window.JSZip();
        entries.forEach(function (e) { var r = traderSheet(e, monthRow); zip.file(r.name, r.blob); });
        return zip.generateAsync({ type: "blob" }).then(function (blob) {
          var name = sheetDate(monthRow.month) + " - Trader Sheets.zip";
          download(blob, name); return { name: name, count: entries.length };
        });
      });
    },
    /** kind: "p1" | "p2" | "pay" (also "jm" | "mg") */
    report: function (kind, entries, monthRow, running) {
      return loadLibs().then(function () { var r = reportPdf(kind, entries, monthRow, running); download(r.blob, r.name); return r.name; });
    },
    /** the whole monthly package: the 3 reports + every trader sheet */
    pack: function (entries, monthRow, running) {
      return loadLibs().then(function () {
        var zip = new window.JSZip(), n = 0;
        ["p1", "p2", "pay", "disp"].forEach(function (k) { var r = reportPdf(k, entries, monthRow, running); zip.file(r.name, r.blob); n++; });
        entries.forEach(function (e) { var r = traderSheet(e, monthRow); zip.file(r.name, r.blob); n++; });
        return zip.generateAsync({ type: "blob" }).then(function (blob) {
          var name = sheetDate(monthRow.month) + " - Monthly Package.zip";
          download(blob, name); return { name: name, count: n };
        });
      });
    },
    /** every sheet of the month as files to archive: [{kind, trader_id, name, blob, snapshot}] */
    build: function (entries, monthRow, running) {
      return loadLibs().then(function () {
        var out = [];
        ["p1", "p2", "pay", "disp"].forEach(function (k) {
          var r = reportPdf(k, entries, monthRow, running);
          out.push({ kind: k, trader_id: null, name: r.name, blob: r.blob, snapshot: { report: k, rows: coordRows(entries, monthRow, running).length, running: running } });
        });
        entries.forEach(function (e) { var r = traderSheet(e, monthRow); out.push({ kind: "trader", trader_id: e.trader_id, name: r.name, blob: r.blob, snapshot: snapshot(e) }); });
        return out;
      });
    },
    /** a ledger table: { title, head:[], body:[[]], foot:[], textCols } — numbers are formatted here */
    table: function (o) {
      return loadLibs().then(function () {
        var doc = new window.jspdf.jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
        var W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 28, tc = o.textCols || 1;
        var cell = function (v, i) { return i < tc || typeof v === "string" ? (v == null ? "" : String(v)) : f(v); };
        doc.autoTable({
          startY: 74, margin: { left: M, right: M, top: 74, bottom: 34 }, theme: "grid",
          styles: { font: "helvetica", fontSize: o.head.length > 13 ? 6.8 : 7.6, cellPadding: 3, textColor: INK, lineColor: [200, 205, 210], lineWidth: 0.4, halign: "right" },
          headStyles: { fillColor: [20, 40, 58], textColor: 255, halign: "center", valign: "middle", fontStyle: "bold" },
          footStyles: { fillColor: [238, 232, 220], textColor: INK, fontStyle: "bold", halign: "right" },
          columnStyles: (function () { var c = {}; for (var i = 0; i < tc; i++) c[i] = { halign: "left" }; return c; })(),
          head: [o.head],
          body: o.body.map(function (r) { return r.map(cell); }),
          foot: o.foot ? [o.foot.map(cell)] : undefined, showFoot: "lastPage",
          didParseCell: function (d) { if (d.section === "body" && d.column.index >= tc && /^-\d/.test(d.cell.text[0] || "")) d.cell.styles.textColor = [176, 0, 32]; },
          didDrawPage: function () {
            doc.setFillColor.apply(doc, NAVY); doc.rect(0, 0, W, 56, "F");
            doc.setTextColor(255, 255, 255); doc.setFont("helvetica", "bold"); doc.setFontSize(14); doc.text(o.title, M, 27);
            doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor.apply(doc, GOLD);
            doc.text("MASK CAPITAL MANAGEMENT  ·  BACK OFFICE  ·  TRADE TALLY LEDGER", M, 43);
            doc.setFontSize(7.5); doc.setTextColor.apply(doc, GREY);
            doc.text("Generated " + new Date().toLocaleString("en-IN") + ". Amounts in INR.  Page " + doc.internal.getNumberOfPages(), M, H - 16);
          },
        });
        var name = safe("MASK " + o.title) + ".pdf";
        download(doc.output("blob"), name);
        return name;
      });
    },
    _rows: coordRows,
  };
})();
