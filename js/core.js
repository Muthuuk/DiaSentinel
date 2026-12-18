/* core.js - shared engine for the specialty Sentinel agent apps
 * (CardioSentinel, DiaSentinel, GynaeSentinel, PlastOrthoSentinel).
 *
 * Built on the IBD-Sentinel engine and extended for the four new apps. It provides:
 *   - the 3D tool tiles and the panel each tile opens
 *   - the clinician view / patient view switch (patients see only patient tools, in plain wording)
 *   - the agent trace (Perceive, Plan, Act, Check, Explain) and a session audit log
 *   - form helpers, input range checks, explainable logistic models and "similar cases"
 *   - change detection for monitoring (is a reading drifting up or down over time?)
 *   - treatment-plan discussion points that a clinician accepts, changes or rejects
 *   - report export, guided tour and the shared ROI calculator
 *
 * Nothing here sends data anywhere: everything runs inside the browser. The only thing kept
 * between visits is the chosen view (and any diary the user chooses to save), in this browser only.
 */
(function (global) {
  "use strict";

  const $ = (sel, root) => (root || document).querySelector(sel);
  const h = (tag, attrs, ...kids) => {
    const el = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => {
      if (v === undefined || v === null || v === false) return;
      if (k === "class") el.className = v;
      else if (k === "html") el.innerHTML = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : v);
    });
    kids.flat().forEach((k) => { if (k !== null && k !== undefined && k !== false) el.append(k instanceof Node ? k : document.createTextNode(String(k))); });
    return el;
  };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (v) => { if (v === "" || v === null || v === undefined) return null; const n = parseFloat(v); return isNaN(n) ? null : n; };
  const pct = (p) => (p * 100 < 1 ? "under 1" : p * 100 > 99 ? "over 99" : Math.round(p * 100)) + "%";

  /* -------- small safe wrapper for browser storage (can be missing or blocked) -------- */
  const store = {
    key(k) { return ((global.APP_CONFIG || {}).appName || "app") + ":" + k; },
    get(k, d) { try { const v = global.localStorage.getItem(this.key(k)); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { global.localStorage.setItem(this.key(k), JSON.stringify(v)); } catch (e) { /* storage blocked: keep going */ } },
    clearAll() {
      try {
        const pre = this.key("");
        Object.keys(global.localStorage).filter((k) => k.startsWith(pre)).forEach((k) => global.localStorage.removeItem(k));
      } catch (e) { /* nothing stored */ }
    },
  };

  const Core = {
    modules: {}, order: [], current: null, reportItems: [], audit: [],
    view: "clinician",

    /** Build the tiles and wire them up. opts = {modules, tour, startView} */
    init(opts) {
      this.opts = opts;
      opts.modules.forEach((m) => { this.modules[m.id] = m; this.order.push(m.id); });
      this.view = store.get("view", opts.startView || "clinician");
      this.drawTiles();
      $("#btnTour") && $("#btnTour").addEventListener("click", () => this.startTour(opts.tour || []));
      $("#btnReport") && $("#btnReport").addEventListener("click", () => this.exportReport());
      $("#btnClear") && $("#btnClear").addEventListener("click", () => { this.clearTrace(); this.reportItems = []; });
      document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => this.setView(b.dataset.view)));
      const cfg = global.APP_CONFIG || {};
      $("#btnFeedback") && $("#btnFeedback").addEventListener("click", () => {
        if (cfg.msFormsUrl && !cfg.msFormsUrl.includes("PASTE")) window.open(cfg.msFormsUrl, "_blank", "noopener");
        else window.location.href = "feedback.html";
      });
      this.open(this.visible()[0]);
    },

    /** Tools shown in the current view. A module lists the views it belongs to (default: both). */
    visible() { return this.order.filter((id) => (this.modules[id].views || ["clinician", "patient"]).includes(this.view)); },

    drawTiles() {
      const tiles = $("#tiles");
      tiles.innerHTML = "";
      this.visible().forEach((id) => {
        const m = this.modules[id];
        tiles.append(h("button", { class: "tile", type: "button", "data-id": m.id, style: `--b:${m.color || "var(--brand)"}`,
          "aria-label": m.label, onclick: () => this.open(m.id) },
          h("span", { class: "ico", "aria-hidden": "true" }, m.icon), h("strong", {}, m.label), h("small", {}, m.desc)));
      });
      document.querySelectorAll("[data-view]").forEach((b) => { b.classList.toggle("on", b.dataset.view === this.view); b.setAttribute("aria-pressed", b.dataset.view === this.view); });
      document.body.dataset.view = this.view;
    },

    setView(v) {
      if (v === this.view) return;
      this.view = v; store.set("view", v);
      this.drawTiles();
      this.trace("Plan", v === "patient" ? "Switched to the patient view: patient tools only, everyday wording, emergency advice first." : "Switched to the clinician view: all tools, scores and model details.");
      const id = this.visible().includes(this.current) ? this.current : this.visible()[0];
      this.open(id);
    },

    open(id) {
      if (!this.visible().includes(id) && this.modules[id]) { this.view = (this.modules[id].views || ["clinician"])[0]; this.drawTiles(); }
      document.querySelectorAll(".tile").forEach((t) => t.classList.toggle("active", t.dataset.id === id));
      const panel = $("#panel");
      panel.innerHTML = "";
      this.current = id;
      this.modules[id].render(panel);
      this.trace("Plan", `Opened the "${this.modules[id].label}" tool.`);
      return panel;
    },

    /** Add a step to the agent trace. kind: "" | "check" | "alert" */
    trace(step, text, kind) {
      const list = $("#trace");
      if (list) list.prepend(h("li", { class: kind || "" }, h("b", {}, step), text));
    },
    clearTrace() { const l = $("#trace"); if (l) l.innerHTML = ""; },

    /** Session audit log: what went in, what came out, which model version. Kept in memory only. */
    record(tool, inputs, output, extra) {
      const cfg = global.APP_CONFIG || {};
      this.audit.push(Object.assign({ time: new Date().toISOString(), tool, view: this.view, appVersion: cfg.version, inputs, output }, extra || {}));
    },

    addReport(title, html) {
      this.reportItems = this.reportItems.filter((r) => r.title !== title);
      this.reportItems.push({ title, html, time: new Date().toLocaleString("en-GB") });
    },

    exportReport() {
      const cfg = global.APP_CONFIG || {};
      if (!this.reportItems.length) { alertBox("Run at least one tool first, then export the report."); return; }
      if (this.signoff && !this.signoff.ok) { alertBox("A plan is waiting for clinician sign-off. Complete the sign-off box in the tool before exporting."); return; }
      const body = this.reportItems.map((r) => `<h2>${esc(r.title)}</h2><p style="color:#666">${esc(r.time)}</p>${r.html}`).join("<hr>");
      const decisions = this.audit.filter((a) => a.decision).map((a) => `<li>${esc(a.output)} - <b>${esc(a.decision)}</b>${a.reason ? " (" + esc(a.reason) + ")" : ""}</li>`).join("");
      const doc = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(cfg.appName)} report</title>
<style>body{font-family:Segoe UI,Arial,sans-serif;max-width:860px;margin:30px auto;color:#22313F;line-height:1.5}
h1{color:${cfg.brand || "#1F3A5F"}}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:6px}
.note{background:#FFF4E5;padding:10px;border-left:5px solid #B9770E}</style></head><body>
<h1>${esc(cfg.appName)} - summary report</h1>
<p class="note">${esc(cfg.disclaimer)}</p>${body}
${decisions ? `<hr><h2>Clinician decisions on suggested plan items</h2><ul>${decisions}</ul>` : ""}
<p style="color:#666">Generated by ${esc(cfg.appName)} v${esc(cfg.version)} (research prototype). Model results are research estimates.</p>
<p style="margin-top:30px;color:#666">Clinician name and signature: ______________________ &nbsp; Date: __________</p></body></html>`;
      const blob = new Blob([doc], { type: "text/html" });
      const a = h("a", { href: URL.createObjectURL(blob), download: `${cfg.appName}_report.html` });
      document.body.append(a); a.click(); a.remove();
      this.trace("Act", "Report exported as an HTML file (open it and print to PDF if needed).", "check");
    },

    /* ---------------- form helpers ---------------- */
    /** defs: [{id, label, type: number|select|check|text|textarea, options: [[value, label]], value, min, max, step, unit, hint}]
     *  Returns {el, read(), set(values)}. Numbers come back as numbers (or null when empty). */
    fields(container, defs, cls) {
      const box = h("div", { class: cls || "grid2" });
      const prefix = "f_" + Math.random().toString(36).slice(2, 7) + "_";
      defs.forEach((d) => {
        const id = prefix + d.id;
        let input;
        if (d.type === "select") input = h("select", { id }, ...(d.options || []).map(([v, l]) => h("option", { value: v, selected: String(v) === String(d.value) }, l)));
        else if (d.type === "check") { box.append(h("label", { class: "check" }, h("input", { type: "checkbox", id, checked: !!d.value }), h("span", {}, d.label))); return; }
        else if (d.type === "textarea") input = h("textarea", { id, placeholder: d.placeholder || "" }, d.value || "");
        else input = h("input", { type: d.type || "number", id, value: d.value === undefined || d.value === null ? "" : d.value, step: d.step || "any", min: d.min, max: d.max, placeholder: d.placeholder || "", inputmode: (d.type || "number") === "number" ? "decimal" : undefined });
        box.append(h("div", {}, h("label", { for: id }, d.label + (d.unit ? ` (${d.unit})` : "")), input, d.hint ? h("div", { class: "hint" }, d.hint) : null));
      });
      container.append(box);
      return {
        el: box,
        read() {
          const o = {};
          defs.forEach((d) => {
            const el = document.getElementById(prefix + d.id);
            if (!el) return;
            if (d.type === "check") o[d.id] = el.checked;
            else if (d.type === "select") o[d.id] = d.numeric ? num(el.value) : el.value;
            else if (d.type === "text" || d.type === "textarea" || d.type === "date") o[d.id] = el.value.trim();
            else o[d.id] = num(el.value);
          });
          return o;
        },
        set(values) {
          Object.entries(values).forEach(([k, v]) => {
            const el = document.getElementById(prefix + k);
            if (!el) return;
            if (el.type === "checkbox") el.checked = !!v; else el.value = v === null ? "" : v;
          });
        },
      };
    },

    /** Check typed values against sensible ranges before anything is calculated. ranges: {id: [min, max, label]} */
    plausible(x, ranges) {
      const out = [];
      Object.entries(ranges).forEach(([k, [lo, hi, label]]) => {
        const v = x[k];
        if (v !== null && v !== undefined && typeof v === "number" && (v < lo || v > hi)) out.push(`${label} of ${v} looks unlikely (expected ${lo}-${hi}). Please check it.`);
      });
      if (out.length) this.trace("Perceive", "Data quality check: " + out.join(" "), "alert");
      return out;
    },

    result(container, colour, html) {
      const r = h("div", { class: "result " + (colour || ""), html });
      container.append(r);
      return r;
    },

    /* ---------------- explainable models ---------------- */
    model(key) { return ((global.APP_WEIGHTS || {}).models || {})[key]; },

    /** Logistic model in original units. Missing inputs use the dataset median and are listed. */
    logistic(key, x) {
      const m = this.model(key);
      let z = m.intercept;
      const contributions = [], missing = [];
      m.features.forEach((f) => {
        let v = x[f.id];
        if (v === null || v === undefined || (typeof v === "number" && isNaN(v))) { v = f.median; missing.push(f.label); }
        if (typeof v === "boolean") v = v ? 1 : 0;
        z += f.w * v;
        const c = f.w * (v - f.mean);
        // yes/no inputs: say which way they were answered, so "Male sex" is never shown for a woman
        const binary = f.mean > 0 && f.mean < 1 && (v === 0 || v === 1) && !/\(per|\(each/.test(f.label);
        const label = binary ? `${f.label}: ${v ? "yes" : "no"}` : f.label;
        if (Math.abs(c) > 0.01) contributions.push({ label, value: c });
      });
      contributions.sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
      const p = 1 / (1 + Math.exp(-z));
      const share = missing.length / m.features.length;
      const confidence = share === 0 ? "high" : share <= 0.25 ? "moderate" : "low";
      return { probability: p, contributions: contributions.slice(0, 8), missing, confidence, auroc: m.auroc, n: m.n };
    },

    /** The k most similar people in the open dataset (distance in standard units, using entered values only). */
    similar(key, x, k) {
      const m = this.model(key);
      if (!m || !m.cases) return null;
      k = k || 10;
      const cols = m.cases.columns, fi = {};
      m.features.forEach((f) => (fi[f.id] = f));
      const used = cols.slice(0, -1).filter((c) => x[c] !== null && x[c] !== undefined && fi[c]);
      if (!used.length) return null;
      const scored = m.cases.rows.map((r) => {
        let d = 0, cnt = 0;
        used.forEach((c) => {
          const j = cols.indexOf(c), v = r[j];
          if (v === null) return;
          const xv = typeof x[c] === "boolean" ? (x[c] ? 1 : 0) : x[c];
          d += Math.pow((v - xv) / (fi[c].sd || 1), 2); cnt++;
        });
        return { r, d: cnt ? Math.sqrt(d / cnt) : 99 };
      }).sort((a, b) => a.d - b.d).slice(0, k);
      const rate = scored.reduce((s, o) => s + o.r[cols.length - 1], 0) / scored.length;
      return { rows: scored.map((o) => o.r), rate, columns: cols, used, featureLabels: fi };
    },

    /** Show a model result with explanation bars, confidence, similar cases and the model card numbers. */
    showModel(container, key, x, opts) {
      opts = opts || {};
      const m = this.model(key), r = this.logistic(key, x);
      const p = r.probability, colour = opts.colour ? opts.colour(p) : (p >= 0.6 ? "red" : p >= 0.3 ? "amber" : "green");
      const box = this.result(container, colour, `<b>${esc(opts.title || m.title)}:</b> ${pct(p).startsWith("over") || pct(p).startsWith("under") ? "" : "about "}<b>${pct(p)}</b>
        <span class="pill">${r.confidence} confidence</span>
        <p class="hint">Research estimate from ${esc(m.source)} (${m.n.toLocaleString("en-GB")} people; tested on people it had not seen: AUROC ${m.auroc.toFixed(2)}, where 0.5 is a coin toss and 1.0 is perfect).
        ${r.missing.length ? "Missing inputs filled with the study's typical value: " + esc(r.missing.join(", ")) + "." : "All inputs given."}</p>`);
      box.append(h("h3", {}, "What pushed this estimate up (orange) or down (green)"), this.bars(r.contributions));
      const s = this.similar(key, x, 10);
      if (s) {
        const lab = s.used.slice(0, 5).map((c) => s.featureLabels[c].label.replace(/ \(per .*\)| \(each .*\)/, ""));
        box.append(h("p", { class: "hint", html: `<b>Similar people in the open data:</b> of the 10 people most like this (matched on ${esc(lab.join(", "))}${s.used.length > 5 ? " and more" : ""}), <b>${Math.round(s.rate * 10)}</b> had the outcome (${esc(m.outcome.toLowerCase())}).` }));
      }
      this.trace("Act", `${m.title}: ${pct(p)} (${r.confidence} confidence; ${r.missing.length} missing inputs).`);
      this.trace("Explain", r.contributions.slice(0, 3).map((c) => `${c.label} ${c.value >= 0 ? "raised" : "lowered"} the estimate`).join("; ") || "No single input stood out.");
      this.record(m.title, x, pct(p), { model: key, auroc: m.auroc, confidence: r.confidence });
      return { r, box, colour };
    },

    /* ---------------- monitoring: change detection ---------------- */
    /** Least-squares slope per step, total change and a simple flag when the trend is steady and large. */
    trend(values, threshold) {
      const v = values.map(num).filter((x) => x !== null);
      if (v.length < 3) return { n: v.length, slope: 0, change: v.length > 1 ? v[v.length - 1] - v[0] : 0, direction: "not enough readings", flagged: false };
      const n = v.length, xs = v.map((_, i) => i), mx = (n - 1) / 2, my = v.reduce((a, b) => a + b, 0) / n;
      const slope = xs.reduce((s, x, i) => s + (x - mx) * (v[i] - my), 0) / xs.reduce((s, x) => s + (x - mx) * (x - mx), 0);
      const change = slope * (n - 1);
      const ups = v.slice(1).filter((x, i) => x > v[i]).length, downs = v.slice(1).filter((x, i) => x < v[i]).length;
      const steady = Math.max(ups, downs) >= Math.ceil((n - 1) * 0.6);
      const flagged = steady && Math.abs(change) >= (threshold || 0);
      return { n, slope, change, direction: Math.abs(change) < (threshold || 0) * 0.5 ? "stable" : change > 0 ? "rising" : "falling", flagged };
    },

    /* ---------------- treatment plan discussion points ---------------- */
    /** items: [{text, source, priority: 1-3, why}] - ranked; the clinician accepts, changes or rejects each one. */
    planList(container, title, items) {
      const card = h("div", { class: "result plan-card" }, h("h3", {}, title),
        h("p", { class: "hint" }, "Discussion points ranked by priority, each with its guideline source. Nothing here is a prescription: the clinician decides, and each decision is written to the audit log."));
      const ul = h("ul", { class: "plan" });
      items.sort((a, b) => (a.priority || 2) - (b.priority || 2)).forEach((it, i) => {
        const status = h("span", { class: "pill", style: "background:#8395A7" }, "awaiting decision");
        const decide = (label, colour) => {
          let reason = "";
          if (label !== "Accepted") reason = (window.prompt(label === "Changed" ? "What did you change?" : "Why was this rejected? (optional)") || "").trim();
          status.textContent = label; status.className = "pill " + colour;
          this.record("Plan decision", { item: it.text }, it.text, { decision: label, reason });
          this.trace("Check", `Clinician ${label.toLowerCase()}: ${it.text.slice(0, 80)}${it.text.length > 80 ? "..." : ""}`, "check");
        };
        ul.append(h("li", { class: "plan-item" },
          h("div", {}, h("span", { class: "pill " + (it.priority === 1 ? "red" : it.priority === 3 ? "green" : "amber") }, ["", "High", "Medium", "Routine"][it.priority || 2]), " ",
            h("b", {}, it.text)),
          it.why ? h("div", { class: "hint" }, it.why) : null,
          h("div", { class: "hint" }, "Source: " + it.source),
          this.view === "clinician" ? h("div", { class: "row tight" },
            h("button", { class: "btn3d small", type: "button", onclick: () => decide("Accepted", "green") }, "Accept"),
            h("button", { class: "btn3d small light", type: "button", onclick: () => decide("Changed", "amber") }, "Change"),
            h("button", { class: "btn3d small danger", type: "button", onclick: () => decide("Rejected", "red") }, "Reject"), status) : null));
      });
      card.append(ul);
      container.append(card);
      this.trace("Plan", `Matched ${items.length} guideline-based plan points; waiting for the clinician's decisions.`);
      this.addReport(title, `<ul>${items.map((it) => `<li><b>${esc(it.text)}</b> <i>(${esc(it.source)})</i></li>`).join("")}</ul>`);
      return card;
    },

    /* ---------------- guided tour ---------------- */
    startTour(steps) {
      if (!steps.length) return;
      let i = 0;
      const box = $("#tour");
      const show = () => {
        const s = steps[i];
        if (s.view && s.view !== this.view) this.setView(s.view);
        if (s.module) this.open(s.module);
        if (s.action) setTimeout(() => s.action(), 60);
        box.innerHTML = "";
        box.append(
          h("div", { class: "count" }, `Guided tour - step ${i + 1} of ${steps.length}`),
          h("h4", {}, s.title), h("p", {}, s.text),
          h("div", { class: "row" },
            h("button", { class: "btn3d small light", type: "button", onclick: () => { if (i > 0) { i--; show(); } } }, "Back"),
            i < steps.length - 1
              ? h("button", { class: "btn3d small", type: "button", onclick: () => { i++; show(); } }, "Next")
              : h("button", { class: "btn3d small gold", type: "button", onclick: () => { box.classList.add("hidden"); window.location.href = "feedback.html"; } }, "Finish and give feedback"),
            h("button", { class: "btn3d small danger", type: "button", onclick: () => box.classList.add("hidden") }, "Close")));
        box.classList.remove("hidden");
      };
      this.tourGo = (n) => { i = n; show(); };
      this.trace("Plan", "Guided tour started: the agent will run example patients through every tool.");
      show();
    },

    /* ---------------- explanation bars ---------------- */
    bars(items) {
      const wrap = h("div", { class: "bars" });
      if (!items.length) { wrap.append(h("p", { class: "hint" }, "Every input was close to the study average, so nothing stood out.")); return wrap; }
      const max = Math.max(0.5, ...items.map((x) => Math.abs(x.value)));
      items.forEach((x) => {
        const w = Math.min(50, (Math.abs(x.value) / max) * 50);
        const fill = h("div", { class: "fill " + (x.value >= 0 ? "pos" : "neg"), style: `width:${w}%` });
        wrap.append(h("div", { class: "bar" }, h("span", {}, x.label), h("div", { class: "track" }, fill, h("div", { class: "mid" })),
          h("span", {}, (x.value >= 0 ? "+" : "") + x.value.toFixed(2))));
      });
      return wrap;
    },

    /* ---------------- ROI calculator ---------------- */
    roi(container, d) {
      container.append(h("div", { class: "card" },
        h("h2", {}, "Return on investment (ROI) calculator"),
        h("p", { class: "hint" }, d.intro),
        (() => {
          const g = h("div", { class: "grid2" });
          d.fields.forEach((f) => g.append(h("div", {}, h("label", { for: "roi_" + f.id }, f.label),
            h("input", { type: "number", id: "roi_" + f.id, value: f.value, step: "any", min: "0" }))));
          return g;
        })(),
        h("div", { class: "row" }, h("button", { class: "btn3d", type: "button", id: "roiRun" }, "Calculate ROI")),
        h("div", { id: "roiOut" })));
      $("#roiRun").addEventListener("click", () => {
        const v = {};
        d.fields.forEach((f) => (v[f.id] = parseFloat($("#roi_" + f.id).value) || 0));
        const r = d.compute(v);
        const fmt = (n) => (n < 0 ? "-£" : "£") + Math.abs(Math.round(n)).toLocaleString("en-GB");
        const rows = r.years.map((y) => `<tr><td>${y.label}</td><td>${fmt(y.cost)}</td><td>${fmt(y.benefit)}</td><td>${fmt(y.cumulative)}</td></tr>`).join("");
        const html = `<table class="data"><tr><th>Year</th><th>Cost</th><th>Benefit</th><th>Cumulative net</th></tr>${rows}</table>
          <p><b>Three-year ROI:</b> ${r.roi.toFixed(0)}% &nbsp; <b>Payback:</b> ${r.payback}</p><p class="hint">${d.note}</p>`;
        $("#roiOut").innerHTML = `<div class="result green">${html}</div>`;
        this.trace("Act", `ROI calculated: ${r.roi.toFixed(0)}% over three years; payback ${r.payback}.`, "check");
        this.addReport("Return on investment", html);
      });
    },
  };

  /** Shared ROI maths: set-up cost in year 0, then running cost and benefit with an adoption ramp. */
  Core.roiModel = function (setup, running, benefit, ramp) {
    ramp = ramp || [0.6, 1, 1];
    const years = [{ label: "Year 0 (set-up)", cost: setup, benefit: 0 }];
    ramp.forEach((r, i) => years.push({ label: `Year ${i + 1}`, cost: running, benefit: benefit * r }));
    let cum = 0, payback = "not within 3 years";
    years.forEach((y, i) => {
      const before = cum;
      cum += y.benefit - y.cost; y.cumulative = cum;
      if (payback.startsWith("not") && before < 0 && cum >= 0 && i > 0) {
        const months = 12 * (i - 1) + Math.ceil(12 * (-before) / (y.benefit - y.cost));
        payback = `about ${months} months after go-live`;
      }
    });
    const tc = years.reduce((a, y) => a + y.cost, 0), tb = years.reduce((a, y) => a + y.benefit, 0);
    return { years, roi: ((tb - tc) / tc) * 100, payback };
  };

  function alertBox(msg) {
    const p = $("#panel");
    const n = h("div", { class: "result amber", role: "status" }, msg);
    p.prepend(n); setTimeout(() => n.remove(), 5000);
  }

  Core.h = h; Core.$ = $; Core.esc = esc; Core.num = num; Core.pct = pct; Core.store = store; Core.alertBox = alertBox;
  global.Core = Core;
})(typeof window !== "undefined" ? window : globalThis);
