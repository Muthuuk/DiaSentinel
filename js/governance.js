/* governance.js - the shared "Trust and governance" and "AI analytics" tools for the Sentinel apps.
 *
 * Trust and governance makes the app's own safety and fairness visible:
 *   1. model cards (data, size, AUROC, calibration, known limits)
 *   2. fairness by group (performance for women and men, age groups, and so on)
 *   3. the session audit log (download or clear)
 *   4. consent and data controls (what is kept, clear everything, human-only route)
 *   5. the 15 minimum-architecture items from the "AI Agent Apps for Medical Areas" requirements
 *   6. a safety-concern (incident) report link
 * AI analytics lets users explore the open datasets behind each model: outcome rates by group,
 * model performance charts and fairness, so they can see where a model is more or less reliable.
 * Built on the ideas in Trust-Sentinel and the V-EGRCSbyD framework.
 */
(function (global) {
  "use strict";
  const C = global.Core, h = C.h, esc = C.esc;

  const CHECKLIST = [
    ["Defined intended use and user", "Met", "Stated on the home page, user guide and each model card"],
    ["Separate clinician and patient interfaces", "Met", "Clinician view and patient view switch at the top of the app"],
    ["Evidence-linked responses from approved guidelines", "Met", "Every result names its source (NICE, ESC, RCOG or international guidance)"],
    ["Retrieval-augmented generation, not free-form answers", "Met in spirit", "There is no free-text AI chat at all: every answer comes from coded, cited rules or a checked model"],
    ["Confidence, uncertainty and missing-data indicators", "Met", "Each model result shows its confidence and lists missing inputs"],
    ["Human approval for diagnosis, treatment, triage and surgery", "Met", "No autonomous decisions; plan points need Accept, Change or Reject; reports carry a sign-off line"],
    ["Emergency escalation and fail-safe behaviour", "Met", "Red flags are checked first and always override; unclear input gives the safer answer"],
    ["Audit trails and version control", "Met", "Session audit log (below); GitHub history; each release has a Zenodo DOI"],
    ["Role-based access and encryption", "Partly", "HTTPS and security headers on Render; no log-ins in a research prototype"],
    ["Consent and data deletion", "Met", "Nothing is stored or sent by default; one button clears everything"],
    ["Bias and subgroup monitoring", "Partly", "Performance by group on the training data (model cards); no live monitoring yet"],
    ["External, prospective, multicentre validation", "Planned", "Needs clinical partners and ethics approval"],
    ["Integration with EHR, PACS, devices and portals", "Planned", "Report export now; FHIR-style export proposed for version 2"],
    ["Clinician training and digital-literacy support", "Met", "Guided tour, tour video, user guide and plain wording"],
    ["Post-deployment surveillance and incident reporting", "Partly", "Feedback form asks about unsafe results; safety-concern link below"],
  ];

  function modelCard(key) {
    const m = C.model(key);
    const card = h("div", { class: "card" }, h("h3", {}, m.title),
      h("table", { class: "data", html: `<tr><th>Learned from</th><td>${esc(m.source)}</td></tr>
        <tr><th>Outcome predicted</th><td>${esc(m.outcome)}</td></tr>
        <tr><th>People</th><td>${m.n.toLocaleString("en-GB")} (outcome in ${Math.round(m.outcome_rate * 100)}%)</td></tr>
        <tr><th>Accuracy on people it had not seen</th><td>AUROC ${m.auroc.toFixed(2)} (a more complex "black box" model: ${m.auroc_boosted_trees.toFixed(2)}). Brier score ${m.brier.toFixed(3)} (lower is better).</td></tr>
        <tr><th>Known limits</th><td>${esc(m.note)}</td></tr>` }));
    const charts = h("div", { class: "charts" });
    charts.append(h("div", { class: "chartbox", html: global.Charts.roc("How well it ranks people (ROC curve)", m.roc, m.auroc) }));
    if (m.calibration.length) charts.append(h("div", { class: "chartbox", html: global.Charts.calibration("Predicted versus what happened (calibration)", m.calibration) }));
    card.append(charts);
    if (m.subgroups && m.subgroups.length) {
      card.append(h("h3", {}, "Fairness by group"), h("table", { class: "data", html: "<tr><th>Group</th><th>People</th><th>Outcome rate</th><th>AUROC</th></tr>" +
        m.subgroups.map((s) => `<tr><td>${esc(s.group)}: ${esc(s.value)}</td><td>${s.n.toLocaleString("en-GB")}</td><td>${Math.round(s.outcome_rate * 100)}%</td><td>${s.auroc === null ? esc(s.note) : s.auroc.toFixed(2)}</td></tr>`).join("") }));
      const aucs = m.subgroups.filter((s) => s.auroc !== null).map((s) => s.auroc);
      if (aucs.length > 1 && Math.max(...aucs) - Math.min(...aucs) >= 0.05) card.append(h("p", { class: "result amber", html: `<b>Fairness warning:</b> performance differs by ${(Math.max(...aucs) - Math.min(...aucs)).toFixed(2)} AUROC between groups. Take extra care with the weaker group.` }));
    } else card.append(h("p", { class: "hint" }, "Age and sex are not recorded in this dataset, so fairness by group cannot be checked."));
    return card;
  }

  C.governance = function (panel) {
    const cfg = global.APP_CONFIG || {};
    const keys = Object.keys((global.APP_WEIGHTS || {}).models || {});
    panel.append(h("div", { class: "card" }, h("h2", {}, "Trust and governance"),
      h("p", { class: "hint" }, `How ${cfg.appName} keeps its AI safe, fair and accountable, built on the V-EGRCSbyD framework (Validation, Ethics, Governance, Risk, Compliance and Security by Design). Open each section below.`)));

    const sec = (title, open, fill) => { const d = h("details", { class: "card gov", open }, h("summary", {}, title)); fill(d); panel.append(d); };
    sec("1. Model cards and fairness by group", true, (d) => keys.forEach((k) => d.append(modelCard(k))));
    sec("2. Audit log for this session", false, (d) => {
      const out = h("div");
      const draw = () => {
        out.innerHTML = C.audit.length ? `<table class="data"><tr><th>Time</th><th>Tool</th><th>Result</th><th>Decision</th></tr>${C.audit.slice(-40).reverse().map((a) =>
          `<tr><td>${esc(a.time.slice(11, 19))}</td><td>${esc(a.tool)}</td><td>${esc(typeof a.output === "string" ? a.output : JSON.stringify(a.output)).slice(0, 160)}</td><td>${esc(a.decision || "")}</td></tr>`).join("")}</table>`
          : `<p class="hint">Nothing recorded yet. Run a tool and its inputs, result and model version appear here.</p>`;
      };
      draw();
      d.append(h("p", { class: "hint" }, "Every input, result, model version and clinician decision from this session. It is kept in memory only and disappears when you close the tab, unless you download it."),
        out, h("div", { class: "row" },
          h("button", { class: "btn3d small", type: "button", onclick: () => {
            const blob = new Blob([JSON.stringify({ app: cfg.appName, version: cfg.version, exported: new Date().toISOString(), entries: C.audit }, null, 2)], { type: "application/json" });
            const a = h("a", { href: URL.createObjectURL(blob), download: `${cfg.appName}_audit_log.json` }); document.body.append(a); a.click(); a.remove();
            C.trace("Act", "Audit log downloaded.", "check");
          } }, "Download audit log"),
          h("button", { class: "btn3d small light", type: "button", onclick: draw }, "Refresh")));
    });
    sec("3. Consent and data controls", false, (d) => {
      d.append(h("ul", { html: (cfg.privacy || [
        "Nothing you type is sent anywhere: the app runs entirely in your browser.",
        "Nothing is stored after you close the tab, except your choice of view and any diary you choose to save on this device.",
        "Only anonymous visit counts are collected (no cookies, no personal data).",
        "You can always choose care without this app: it supports clinicians and never replaces them.",
      ]).map((t) => `<li>${esc(t)}</li>`).join("") }),
      h("div", { class: "row" }, h("button", { class: "btn3d small danger", type: "button", onclick: () => {
        C.store.clearAll(); C.audit = []; C.reportItems = []; C.clearTrace();
        C.trace("Check", "All data for this app was cleared from this browser (diaries, settings, audit log, report).", "check");
        C.alertBox("Everything this app kept in this browser has been cleared.");
      } }, "Clear everything this app keeps")));
    });
    sec("4. The 15 minimum architecture items", false, (d) => {
      d.append(h("p", { class: "hint" }, "From Section 7 of the requirements document 'AI Agent Apps for Medical Areas'. An honest view of what a free, browser-only research prototype delivers now."),
        h("table", { class: "data", html: "<tr><th>#</th><th>Requirement</th><th>Status</th><th>How</th></tr>" + CHECKLIST.map((c, i) =>
          `<tr><td>${i + 1}</td><td>${esc(c[0])}</td><td><span class="pill ${c[1] === "Met" ? "green" : c[1] === "Planned" ? "" : "amber"}">${esc(c[1])}</span></td><td>${esc(c[2])}</td></tr>`).join("") }));
    });
    sec("5. Report a safety concern", false, (d) => {
      d.append(h("p", {}, "If any result looked unsafe or wrong, please tell the research team. Do not include any patient details."),
        h("a", { class: "btn3d small danger", href: `mailto:${cfg.feedbackEmail}?subject=${encodeURIComponent(cfg.appName + " safety concern")}&body=${encodeURIComponent("Tool used:\nWhat I entered (no patient details):\nWhat the app said:\nWhy it looked unsafe:\n")}` }, "Email a safety concern"));
    });
    C.trace("Check", `Governance view opened: ${keys.length} model cards, ${C.audit.length} audit entries.`, "check");
  };

  /* ---------------- AI analytics: explore the open datasets ---------------- */
  function bands(values) {
    const v = values.filter((x) => x !== null).sort((a, b) => a - b);
    const uniq = [...new Set(v)];
    if (uniq.length <= 2) return { kind: "binary" };
    const q = (p) => v[Math.floor(p * (v.length - 1))];
    return { kind: "num", cuts: [q(1 / 3), q(2 / 3)] };
  }
  const fmt = (x) => Math.abs(x) >= 100 ? Math.round(x) : Math.round(x * 10) / 10;

  C.analytics = function (panel, opts) {
    opts = opts || {};
    const keys = Object.keys(global.APP_WEIGHTS.models).filter((k) => global.APP_WEIGHTS.models[k].cases);
    const card = h("div", { class: "card" }, h("h2", {}, "AI analytics: explore the open data"),
      h("p", { class: "hint" }, "Choose a dataset and a factor. The chart shows how often the outcome happened in each group, so you can see the patterns the models learned and where they are less reliable."));
    panel.append(card);
    if (opts.before) opts.before(card);
    if (!keys.length) return;
    const selM = h("select", { id: "anModel" }, ...keys.map((k) => h("option", { value: k }, C.model(k).title)));
    const selF = h("select", { id: "anFactor" });
    const out = h("div");
    card.append(h("div", { class: "grid2" }, h("div", {}, h("label", { for: "anModel" }, "Dataset and model"), selM), h("div", {}, h("label", { for: "anFactor" }, "Compare by"), selF)), out);
    const fillFactors = () => {
      const m = C.model(selM.value);
      selF.innerHTML = "";
      m.features.forEach((f) => selF.append(h("option", { value: f.id }, f.label.replace(/ \(per .*\)| \(each .*\)/, ""))));
      draw();
    };
    const draw = () => {
      const m = C.model(selM.value), cols = m.cases.columns, j = cols.indexOf(selF.value), yj = cols.length - 1;
      const vals = m.cases.rows.map((r) => r[j]);
      const b = bands(vals);
      const groups = b.kind === "binary" ? [["No", (v) => v === 0], ["Yes", (v) => v === 1]]
        : [[`Under ${fmt(b.cuts[0])}`, (v) => v < b.cuts[0]], [`${fmt(b.cuts[0])} to ${fmt(b.cuts[1])}`, (v) => v >= b.cuts[0] && v < b.cuts[1]], [`${fmt(b.cuts[1])} and over`, (v) => v >= b.cuts[1]]];
      const labels = [], rates = [], ns = [];
      groups.forEach(([lab, test]) => {
        const rows = m.cases.rows.filter((r) => r[j] !== null && test(r[j]));
        labels.push(`${lab} (n=${rows.length})`); ns.push(rows.length);
        rates.push(rows.length ? Math.round((rows.reduce((s, r) => s + r[yj], 0) / rows.length) * 100) : null);
      });
      const fname = selF.options[selF.selectedIndex].text;
      out.innerHTML = "";
      out.append(h("div", { class: "charts" },
        h("div", { class: "chartbox", html: global.Charts.bars(`${m.outcome} by ${fname.toLowerCase()}`, labels, { "% with outcome": rates }, "% with outcome") }),
        h("div", { class: "chartbox", html: global.Charts.roc("Model performance on unseen people", m.roc, m.auroc) })),
        h("p", { class: "hint", html: `Data: ${esc(m.source)}. ${m.cases.rows.length.toLocaleString("en-GB")} records shown. ${esc(m.note)}` }));
      C.trace("Act", `Analytics: ${m.title} outcome rate by ${fname} (${rates.map((r) => r + "%").join(", ")}).`);
    };
    selM.addEventListener("change", fillFactors);
    selF.addEventListener("change", draw);
    fillFactors();
    if (opts.after) opts.after(panel);
  };
})(typeof window !== "undefined" ? window : globalThis);
