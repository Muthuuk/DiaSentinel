/* app.js - DiaSentinel screens. Each tool is a module with a render(panel) function.
 * Clinical logic lives in rules.js (tested in Node); models and checks come from weights.js.
 * Shared state passes results on to the Treatment plan tool. No tool ever suggests a dose. */
(function () {
  "use strict";
  const C = window.Core, R = window.DiaRules, h = C.h, esc = C.esc;
  const State = (window.State = {});
  const F = {};

  const card = (panel, title, intro) => { const c = h("div", { class: "card" }, h("h2", {}, title), intro ? h("p", { class: "hint" }, intro) : null); panel.append(c); return c; };
  const runBtn = (c, id, label, fn, extra) => { c.append(h("div", { class: "row" }, h("button", { class: "btn3d", type: "button", id, onclick: fn }, label), extra || null)); if (c._out) { c.append(c._out); c._out = null; } };
  const out = (c, id) => { const o = h("div", { id }); c._out = o; return o; }; // placed under the button by runBtn
  const isClin = () => C.view === "clinician";

  /* ---------- example CGM data (made up, repeatable): 14 days, every 15 minutes ---------- */
  function exampleCGM(profile) {
    let seed = profile === "good" ? 7 : 3;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const lines = [], start = new Date("2026-11-30T00:00:00");
    for (let d = 0; d < 14; d++) {
      const lowNight = profile !== "good" && (d % 3 === 0);
      for (let q = 0; q < 96; q++) {
        const hr = q / 4;
        let g = profile === "good" ? 7 : 8.6;
        g += 2.8 * Math.exp(-Math.pow(hr - 8.5, 2) / 2) + 3.2 * Math.exp(-Math.pow(hr - 13.5, 2) / 2) + (profile === "good" ? 2.5 : 4.6) * Math.exp(-Math.pow(hr - 19.5, 2) / 2.5);
        if (lowNight && hr > 1.5 && hr < 4.5) g -= 5.6 * Math.sin(((hr - 1.5) / 3) * Math.PI);
        if (profile !== "good" && hr >= 6 && hr < 9) g += 1.2;
        g += (rnd() - 0.5) * (profile === "good" ? 1.6 : 2.6);
        const t = new Date(start.getTime() + (d * 96 + q) * 15 * 60000);
        lines.push(`${t.toISOString().slice(0, 10)} ${t.toISOString().slice(11, 16)}, ${Math.max(2.2, Math.round(g * 10) / 10)}`);
      }
    }
    return lines.join("\n");
  }

  /* ---------- 1. Diabetes check ---------- */
  function check(panel) {
    const c = card(panel, "Diabetes check", isClin()
      ? "NICE and WHO bands for HbA1c and glucose, with a same-day alert for possible type 1 diabetes or ketoacidosis. The clinician view adds the AI risk model (Pima data, with its limits shown)."
      : "Type in your blood test results. The app explains what they mean and when to get help.");
    F.check = C.fields(c, [
      { id: "hba1c", label: "HbA1c", value: "" }, { id: "unit", label: "HbA1c unit", type: "select", value: "mmol", options: [["mmol", "mmol/mol"], ["pct", "%"]] },
      { id: "fpg", label: "Fasting glucose", unit: "mmol/L", value: "" }, { id: "random", label: "Random glucose", unit: "mmol/L", value: "" },
      { id: "ketones", label: "Blood ketones (if measured)", unit: "mmol/L", value: "" },
      { id: "symptoms", label: "Thirst, passing a lot of urine, or tiredness", type: "check" }, { id: "weightLoss", label: "Weight loss without trying", type: "check" }]);
    if (isClin()) {
      c.append(h("h3", {}, "AI risk model: chance of developing type 2 diabetes (clinician)"));
      F.pima = C.fields(c, [{ id: "age", label: "Age", unit: "years", value: "" }, { id: "bmi", label: "BMI", unit: "kg/m2", value: "" },
        { id: "glucose", label: "2-hour glucose after a 75 g glucose drink", unit: "mmol/L", value: "" }, { id: "diastolic_bp", label: "Diastolic BP", unit: "mmHg", value: "" },
        { id: "pregnancies", label: "Number of pregnancies", value: "" }, { id: "pedigree", label: "Family history score (0.1 none to 1.0+ strong)", value: "", hint: "Leave blank if unknown" }]);
    }
    const o = out(c, "checkOut");
    runBtn(c, "checkRun", "Check results", () => {
      o.innerHTML = "";
      const x = F.check.read();
      if (x.hba1c !== null && x.unit === "pct") x.hba1c = R.pctToMmol(x.hba1c);
      C.plausible(x, { hba1c: [15, 200, "HbA1c"], fpg: [1, 40, "Fasting glucose"], random: [1, 60, "Random glucose"], ketones: [0, 10, "Ketones"] });
      C.trace("Perceive", "Read HbA1c, glucose, ketones and symptoms.");
      C.trace("Plan", "Check for possible type 1 diabetes or ketoacidosis first, then apply the NICE bands.");
      const r = R.diabetesCheck(x);
      if (r.urgent) { o.append(h("div", { class: "emergency", role: "alert" }, "⚠️ " + r.urgent)); C.trace("Check", "Same-day alert: possible type 1 diabetes or DKA.", "alert"); }
      C.result(o, r.colour, "<ul>" + r.results.map((t) => `<li>${esc(t)}</li>`).join("") + "</ul>");
      State.hba1c = x.hba1c;
      C.trace("Act", r.results.join(" "));
      C.record("Diabetes check", x, r.results.join(" "));
      C.addReport("Diabetes check", "<ul>" + r.results.map((t) => `<li>${esc(t)}</li>`).join("") + "</ul>");
      if (isClin() && F.pima) {
        const m = F.pima.read();
        if (Object.values(m).some((v) => v !== null)) {
          C.plausible(m, { age: [18, 100, "Age"], bmi: [12, 80, "BMI"], glucose: [2, 35, "2-hour glucose"], diastolic_bp: [30, 140, "Diastolic BP"] });
          C.showModel(o, "diabetes_risk", m);
          C.result(o, "amber", "<b>Use with care:</b> this model learned only from women of Pima heritage aged 21 or over. It is a teaching example of how narrow data limits a model; the HbA1c bands above are what guide care.");
        }
      }
    });
  }

  /* ---------- 2. Glucose and CGM report ---------- */
  function cgm(panel) {
    const c = card(panel, "Glucose and CGM report", "Paste readings from any meter or CGM export, one per line (date and time optional, for example 2026-12-01 07:30, 6.4). Values over 35 are read as mg/dL and converted. The report uses the 2019 international consensus targets.");
    F.cgm = C.fields(c, [{ id: "text", label: "Readings (mmol/L)", type: "textarea", value: "", placeholder: "2026-12-01 07:30, 6.4\n2026-12-01 09:45, 9.8" }]);
    const o = out(c, "cgmOut");
    runBtn(c, "cgmRun", "Make my report", () => {
      o.innerHTML = "";
      const rows = R.parseReadings(F.cgm.read().text);
      const bad = rows.filter((r) => r.value < 1 || r.value > 33);
      if (bad.length) C.trace("Perceive", `Data quality check: ${bad.length} reading(s) outside 1-33 mmol/L were left out.`, "alert");
      const good = rows.filter((r) => r.value >= 1 && r.value <= 33);
      const m = R.cgmMetrics(good);
      if (!m) { C.result(o, "amber", "No readings found."); return; }
      State.readings = good; State.cgm = m;
      C.trace("Perceive", `Read ${m.n} readings over ${m.days || "unknown"} day(s).`);
      const prev = C.store.get("lastCgm", null);
      C.result(o, m.colour, `<b>${m.n} readings${m.days ? ` over ${m.days} days` : ""}.</b> Average ${m.mean} mmol/L; glucose management indicator (GMI, an estimate of HbA1c) ${m.gmi}% (${m.gmiMmol} mmol/mol); variability (CV) ${m.cv}%.
        <table class="data"><tr><th>Measure</th><th>Result</th><th>Target</th><th></th></tr>${m.targets.map(([l, v, t, ok]) => `<tr><td>${l}</td><td>${v}%</td><td>${t}</td><td>${ok ? "✅" : "⚠️"}</td></tr>`).join("")}</table>
        ${m.enough ? "" : `<p class="hint"><b>Uncertain:</b> the consensus asks for 14 days with at least 70% of CGM data; this report has less, so treat it as a snapshot.</p>`}
        ${m.tbr >= 4 || m.tbr2 >= 1 ? "<p><b>Too much time low:</b> reducing hypos comes first. Speak to your diabetes team.</p>" : ""}`);
      o.append(h("div", { class: "chartbox", html: window.Charts.bars("Time in ranges (%)", ["Under 3.0", "3.0-3.8", "3.9-10.0", "10.1-13.9", "Over 13.9"], { "% of readings": [m.tbr2, Math.round((m.tbr - m.tbr2) * 10) / 10, m.tir, Math.round((m.tar - m.tar2) * 10) / 10, m.tar2] }, "% of time") }));
      const timed = good.filter((r) => r.hour !== null);
      if (timed.length >= 24) {
        const hours = [...Array(24).keys()], avg = hours.map((hr) => { const v = timed.filter((r) => Math.floor(r.hour) === hr).map((r) => r.value); return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null; });
        o.append(h("div", { class: "chartbox", html: window.Charts.lines("Average glucose by time of day", hours.map((x) => (x % 3 === 0 ? x + ":00" : "")), { "Average mmol/L": avg }, [{ value: 10, label: "10.0", colour: "#B9770E" }, { value: 3.9, label: "3.9", colour: "#C0392B" }], "mmol/L") }));
      }
      if (prev) {
        const d = Math.round((m.tir - prev.tir) * 10) / 10, dl = Math.round((m.tbr - prev.tbr) * 10) / 10;
        C.result(o, d < -5 || dl > 2 ? "amber" : "green", `<b>Compared with your last report (${esc(prev.date)}):</b> time in range ${d >= 0 ? "up" : "down"} ${Math.abs(d)} points; time low ${dl >= 0 ? "up" : "down"} ${Math.abs(dl)} points.${d < -5 || dl > 2 ? " Things have worsened: discuss with your team." : ""}`);
        C.trace("Check", `Change detection: time in range ${d >= 0 ? "+" : ""}${d}, time low ${dl >= 0 ? "+" : ""}${dl} since ${prev.date}.`, "check");
      }
      C.store.set("lastCgm", { tir: m.tir, tbr: m.tbr, date: new Date().toLocaleDateString("en-GB") });
      C.trace("Act", `Time in range ${m.tir}%, below ${m.tbr}%, above ${m.tar}%; GMI ${m.gmi}%.`);
      C.trace("Explain", `${m.met} of 6 consensus targets met (Battelino et al., 2019).`);
      C.record("CGM report", { n: m.n, days: m.days }, `TIR ${m.tir}%, TBR ${m.tbr}%, GMI ${m.gmi}%`);
      C.addReport("Glucose and CGM report", `<p>${m.n} readings. Time in range ${m.tir}%, below 3.9 ${m.tbr}%, below 3.0 ${m.tbr2}%, above 10 ${m.tar}%, above 13.9 ${m.tar2}%. GMI ${m.gmi}%. CV ${m.cv}%.</p>`);
    }, h("button", { class: "btn3d light", type: "button", id: "cgmExample", onclick: () => F.cgm.set({ text: exampleCGM("emma") }) }, "Load a 14-day example"));
  }

  /* ---------- 3. Hypo and ketone safety ---------- */
  function hypo(panel) {
    const c = card(panel, "Hypo and ketone safety", "What to do now for a low glucose or raised ketones. Emergency signs always come first.");
    F.hypo = C.fields(c, [{ id: "glucose", label: "Glucose now", unit: "mmol/L", value: "" }, { id: "ketones", label: "Blood ketones", unit: "mmol/L", value: "" },
      { id: "cannotSwallow", label: "Cannot swallow safely, or unconscious", type: "check" }, { id: "drowsy", label: "Very drowsy or confused", type: "check" },
      { id: "vomiting", label: "Vomiting or unable to keep fluids down", type: "check" }, { id: "breathing", label: "Fast, deep breathing or tummy pain", type: "check" },
      { id: "sglt2", label: "Takes an SGLT2 inhibitor (dapagliflozin, empagliflozin, canagliflozin, ertugliflozin)", type: "check" }]);
    const o = out(c, "hypoOut");
    runBtn(c, "hypoRun", "What should I do?", () => {
      o.innerHTML = "";
      const x = F.hypo.read();
      C.plausible(x, { glucose: [0.5, 40, "Glucose"], ketones: [0, 10, "Ketones"] });
      C.trace("Plan", "Check emergency signs first, then glucose, then ketones.");
      const r = R.hypoKetone(x);
      if (r.emergency) o.append(h("div", { class: "emergency", role: "alert" }, "📞 " + r.emergency));
      C.result(o, r.colour, "<ol>" + r.steps.map((s) => `<li>${esc(s)}</li>`).join("") + "</ol>");
      C.trace("Check", r.emergency ? "Emergency advice given." : `Safety result: ${r.colour}.`, r.colour === "red" ? "alert" : "check");
      C.record("Hypo and ketone safety", x, r.emergency || r.steps[0]);
      C.addReport("Hypo and ketone safety", (r.emergency ? `<p><b>${esc(r.emergency)}</b></p>` : "") + "<ol>" + r.steps.map((s) => `<li>${esc(s)}</li>`).join("") + "</ol>");
    });
  }

  /* ---------- 4. Sick day guidance ---------- */
  function sickday(panel) {
    const c = card(panel, "Sick day guidance", "When you are unwell (a fever, sickness or diarrhoea), diabetes needs extra care. Your own diabetes team's sick-day plan always comes first.");
    c.append(h("div", { html: `<h3>General sick-day rules</h3><ul>
      <li>Keep drinking: aim for about a cup of sugar-free fluid every hour while awake.</li>
      <li>Keep eating if you can; if not, sip sugary drinks or eat small snacks instead of meals.</li>
      <li>Check your glucose more often (every 2-4 hours), and check ketones if you have type 1 diabetes or take an SGLT2 inhibitor.</li>
      <li><b>Do not stop insulin</b> without advice from your diabetes team, even if you are not eating.</li>
      <li>Get urgent help if you are vomiting and cannot keep fluids down, have ketones of 1.6 or more, or feel very drowsy.</li></ul>
      <h3>Medicines that are often paused when you are dehydrated (the SADMANS list)</h3>
      <p class="hint">Only pause these if your doctor, nurse or pharmacist has told you to. Restart them 24-48 hours after you are eating and drinking normally.</p>
      <table class="data"><tr><th></th><th>Medicine group</th><th>Why</th></tr>${R.SICK_DAY.map(([l, m, w]) => `<tr><td><b>${l}</b></td><td>${esc(m)}</td><td>${esc(w)}</td></tr>`).join("")}</table>` }));
    C.trace("Explain", "Sick-day rules shown: general advice plus the SADMANS medicine list, with a reminder that the person's own team decides.");
  }

  /* ---------- 5. Pattern review (clinician) ---------- */
  function pattern(panel) {
    const c = card(panel, "Pattern review", "Finds repeating patterns in the readings from the Glucose and CGM report (night-time lows, morning highs, evening highs, daytime lows) and turns them into clinic discussion points. It never suggests a dose.");
    const o = out(c, "patOut");
    runBtn(c, "patRun", "Find patterns", () => {
      o.innerHTML = "";
      if (!State.readings) { C.result(o, "amber", "Run the Glucose and CGM report first (or load its 14-day example), then come back here."); return; }
      const p = R.patterns(State.readings);
      C.trace("Act", `Pattern finder checked ${State.readings.length} readings.`);
      if (!p.timed) { C.result(o, "amber", esc(p.list[0])); return; }
      C.planList(o, "Glucose patterns to discuss", p.list.map((x) => Object.assign({ source: "DiaSentinel pattern finder; NICE NG17/NG28" }, x)));
      State.patterns = p.list.length;
    });
  }

  /* ---------- 6. Foot risk ---------- */
  function foot(panel) {
    const c = card(panel, "Foot risk", "NICE NG19 diabetic foot risk levels with review intervals. An active foot problem always gives a same-day or next-working-day message.");
    c.append(h("h3", {}, "Is there a problem now?"));
    F.footA = C.fields(c, [{ id: "ulcer", label: "An open wound or ulcer on the foot", type: "check" }, { id: "spreadingInfection", label: "Spreading redness, swelling or pus", type: "check" },
      { id: "criticalIschaemia", label: "Foot cold, pale or painful at rest (poor blood supply)", type: "check" }, { id: "gangrene", label: "Black or dead-looking skin", type: "check" },
      { id: "charcot", label: "Hot, red, swollen foot without a wound (possible Charcot foot)", type: "check" }], "stack");
    c.append(h("h3", {}, "Risk factors"));
    F.footB = C.fields(c, [{ id: "prevUlcer", label: "Previous foot ulcer", type: "check" }, { id: "amputation", label: "Previous amputation", type: "check" },
      { id: "dialysis", label: "On kidney dialysis (renal replacement therapy)", type: "check" }, { id: "neuropathy", label: "Loss of feeling (neuropathy)", type: "check" },
      { id: "pad", label: "Reduced blood supply (non-critical limb ischaemia)", type: "check" }, { id: "callus", label: "Callus (hard skin)", type: "check" }, { id: "deformity", label: "Foot deformity", type: "check" }], "stack");
    const o = out(c, "footOut");
    runBtn(c, "footRun", "Check foot risk", () => {
      o.innerHTML = "";
      const x = Object.assign(F.footA.read(), F.footB.read());
      const r = R.footRisk(x);
      if (r.colour === "red") o.append(h("div", { class: "emergency", role: "alert" }, "⚠️ " + r.text)); else C.result(o, r.colour, `<b>${esc(r.level[0].toUpperCase() + r.level.slice(1))} risk.</b> ${esc(r.text)}`);
      C.result(o, "", "<b>Daily self-check:</b> look at both feet every day (use a mirror), never walk barefoot, check shoes for stones, and keep skin moisturised but not between the toes.");
      State.footLevel = r.level;
      C.trace("Act", `Foot risk: ${r.level}; review ${r.review}.`); C.trace("Explain", "Levels from NICE NG19.");
      C.record("Foot risk", x, r.level); C.addReport("Foot risk", `<p><b>${esc(r.level)}</b>: ${esc(r.text)}</p>`);
    });
  }

  /* ---------- 7. Annual checks tracker ---------- */
  function checks(panel) {
    const c = card(panel, "Annual checks tracker", "The yearly diabetes care checks. Enter the date each was last done (it can be saved on this device only).");
    const saved = C.store.get("checks", {});
    F.checks = C.fields(c, R.CHECKS.map(([id, label]) => ({ id, label, type: "date", value: saved[id] || "" })));
    const o = out(c, "checksOut");
    runBtn(c, "checksRun", "Show what is due", () => {
      o.innerHTML = "";
      const x = F.checks.read();
      C.store.set("checks", x);
      const r = R.annualChecks(x, new Date());
      const due = r.filter((i) => i.colour !== "green").length;
      C.result(o, due ? "amber" : "green", `<b>${9 - due} of 9 checks up to date.</b><table class="data">${r.map((i) => `<tr><td>${esc(i.label)}</td><td><span class="pill ${i.colour}">${esc(i.status)}</span></td></tr>`).join("")}</table><p class="hint">Eye screening is every 1 or 2 years depending on your last result.</p>`);
      C.trace("Act", `${due} care check(s) due or not recorded.`); C.record("Annual checks", {}, `${9 - due}/9 up to date`);
    });
  }

  /* ---------- 8. Hospital stay predictions (clinician) ---------- */
  function hospital(panel) {
    const c = card(panel, "Hospital stay predictions (AI)", "Two models from 69,990 first hospital stays in 130 US hospitals: the chance diabetes medicines need changing during the stay (AUROC 0.66) and the chance of readmission within 30 days (AUROC 0.60, a weak model). Used only to plan review and follow-up intensity.");
    F.hosp = C.fields(c, [{ id: "age", label: "Age", unit: "years", value: "" }, { id: "days_in_hospital", label: "Days in hospital so far", value: "" },
      { id: "lab_tests", label: "Number of lab tests", value: "" }, { id: "medicines_count", label: "Number of medicines given", value: "" },
      { id: "inpatient_last_year", label: "Hospital stays in the past year", value: "" }, { id: "emergency_last_year", label: "Emergency visits in the past year", value: "" },
      { id: "outpatient_last_year", label: "Outpatient visits in the past year", value: "" }, { id: "diagnoses_count", label: "Number of diagnoses recorded", value: "" },
      { id: "hba1c_tested", label: "HbA1c measured this stay", type: "check" }, { id: "hba1c_high", label: "HbA1c above 53 mmol/mol (7%)", type: "check" },
      { id: "emergency_admission", label: "Emergency admission", type: "check" }, { id: "medicines_changed", label: "Diabetes medicines changed this stay (for the readmission model)", type: "check" },
      { id: "on_insulin", label: "On insulin at discharge", type: "check" }]);
    const o = out(c, "hospOut");
    runBtn(c, "hospRun", "Estimate", () => {
      o.innerHTML = "";
      const x = F.hosp.read();
      C.plausible(x, { age: [18, 105, "Age"], days_in_hospital: [0, 60, "Days in hospital"], lab_tests: [0, 150, "Lab tests"], medicines_count: [0, 90, "Medicines"] });
      const a = C.showModel(o, "medicine_change", x, { colour: (p) => (p >= 0.5 ? "amber" : "green") });
      const b = C.showModel(o, "readmission", x, { colour: (p) => (p >= 0.15 ? "amber" : "green") });
      State.changeProb = a.r.probability; State.readmitProb = b.r.probability;
      C.result(o, "amber", "<b>Weak model warning:</b> the readmission model ranks people only a little better than chance (0.60). It can guide how closely to follow someone up; it must never be used to refuse or limit care.");
      C.addReport("Hospital stay predictions", `<p>Medicine change ${C.pct(a.r.probability)}; readmission within 30 days ${C.pct(b.r.probability)} (research estimates).</p>`);
    });
  }

  /* ---------- 9. Treatment plan (clinician) ---------- */
  function plan(panel) {
    const c = card(panel, "Treatment plan (AI-matched guideline pathway)", "Brings together results from the other tools and matches them to NICE NG28 (type 2) or NG17 (type 1). Discussion points only: no doses, no insulin changes. The clinician accepts, changes or rejects each one.");
    F.plan = C.fields(c, [{ id: "type", label: "Diabetes type", type: "select", value: "2", options: [["2", "Type 2"], ["1", "Type 1"]] },
      { id: "hba1c", label: "Latest HbA1c", unit: "mmol/mol", value: State.hba1c ?? "" }, { id: "egfr", label: "eGFR", unit: "mL/min/1.73m2", value: "" },
      { id: "bmi", label: "BMI", value: "" }, { id: "qrisk10", label: "10-year cardiovascular risk (QRISK)", unit: "%", value: "" },
      { id: "onMetformin", label: "Already taking metformin", type: "check" }, { id: "cvd", label: "Established cardiovascular disease", type: "check" },
      { id: "hf", label: "Heart failure", type: "check" }, { id: "ckd", label: "Chronic kidney disease (raised urine ACR)", type: "check" },
      { id: "hypos", label: "Frequent or severe hypos", type: "check", value: !!(State.cgm && State.cgm.tbr >= 4) }, { id: "cgm", label: "Already uses CGM (type 1)", type: "check" }]);
    const o = out(c, "planOut");
    runBtn(c, "planRun", "Match the treatment plan", () => {
      o.innerHTML = "";
      const x = Object.assign(F.plan.read(), { changeProb: State.changeProb ?? null, readmitProb: State.readmitProb ?? null, footLevel: State.footLevel || null });
      C.trace("Perceive", "Read the diabetes type, results and any model estimates passed on from other tools.");
      C.planList(o, "Suggested plan points", R.planPoints(x));
      C.record("Treatment plan", x, "plan points listed");
    });
  }

  /* ---------- 10. Lifestyle coach (patient) ---------- */
  function coach(panel) {
    const c = card(panel, "Lifestyle coach", "Small changes that help glucose, weight and heart health. This is education only: your diabetes team decides your treatment.");
    c.append(h("div", { html: `<h3>Food</h3><ul><li>Fill half your plate with vegetables or salad, a quarter with protein (fish, beans, eggs, chicken) and a quarter with wholegrain starch.</li><li>Swap sugary drinks for water or sugar-free drinks.</li><li>Watch portion sizes of rice, bread, pasta and potatoes.</li></ul>
      <h3>Move more</h3><ul><li>Aim for 150 minutes of brisk activity a week, plus two days of muscle-strengthening.</li><li>A 10-15 minute walk after meals helps lower the rise in glucose.</li></ul>
      <h3>Sleep and stress</h3><ul><li>7-9 hours of sleep helps glucose control.</li><li>Stress raises glucose: try breathing exercises, talking to someone, or the free NHS Every Mind Matters advice.</li></ul>
      <h3>Free NHS support</h3><ul><li>The NHS Diabetes Prevention Programme (if your HbA1c is 42-47).</li><li>Structured education such as DESMOND (type 2) or DAFNE (type 1): ask your GP or diabetes team.</li></ul>` }));
    F.goal = C.fields(c, [{ id: "goal", label: "My goal for this week", type: "text", value: C.store.get("goal", ""), placeholder: "Walk for 15 minutes after dinner on 5 days" }]);
    runBtn(c, "goalRun", "Save my goal", () => { C.store.set("goal", F.goal.read().goal); C.alertBox("Goal saved on this device."); C.trace("Act", "Weekly goal saved on this device only."); });
  }

  const analytics = (panel) => C.analytics(panel, { after: (p) => {
    const hc = window.APP_WEIGHTS.hospital_charts;
    const k = h("div", { class: "card" }, h("h2", {}, "Hospital data: 69,990 first stays (Diabetes 130-US hospitals)"),
      h("p", { class: "hint" }, "Too large to send to your browser, so these summaries were made by the training script."),
      h("div", { class: "charts" },
        h("div", { class: "chartbox", html: window.Charts.bars("Readmission within 30 days by age (%)", Object.keys(hc.readmit_by_age), { "% readmitted": Object.values(hc.readmit_by_age) }, "%") }),
        h("div", { class: "chartbox", html: window.Charts.bars("Medicines changed by HbA1c result (%)", Object.keys(hc.change_by_a1c), { "% changed": Object.values(hc.change_by_a1c) }, "%") })),
      h("p", { class: "hint" }, "Only 1 in 6 stays had an HbA1c measured; when it was high, medicines were changed far more often. This is the kind of pattern the models learn."));
    p.append(k);
  } });
  const governance = (panel) => C.governance(panel);
  const roi = (panel) => C.roi(panel, {
    intro: "Estimate the value of DiaSentinel in a diabetes service. Change any figure to match your service.",
    fields: [{ id: "setup", label: "Set-up and training cost (£)", value: 15000 }, { id: "running", label: "Running cost per year (£)", value: 6000 },
      { id: "reviews", label: "Diabetes reviews per year", value: 5000 }, { id: "mins", label: "Minutes saved per review (CGM report, checks)", value: 5 },
      { id: "rate", label: "Staff cost per hour (£)", value: 60 }, { id: "hypos", label: "Severe hypo ambulance call-outs avoided per year", value: 12 },
      { id: "hypoCost", label: "Cost of one call-out and A&E visit (£)", value: 1000 }, { id: "feet", label: "Foot ulcers prevented or caught early per year", value: 3 },
      { id: "footCost", label: "Cost of treating one foot ulcer (£)", value: 8000 }],
    compute: (v) => C.roiModel(v.setup, v.running, (v.reviews * v.mins / 60) * v.rate + v.hypos * v.hypoCost + v.feet * v.footCost),
    note: "Benefits are staff time saved plus avoided severe hypo call-outs and foot ulcers. Year 1 assumes 60% adoption. Illustrative figures: replace with local data.",
  });

  const CLIN = ["clinician"], PAT = ["patient"], BOTH = ["clinician", "patient"];
  const modules = [
    { id: "check", icon: "🩸", label: "Diabetes check", desc: "HbA1c bands and AI risk", render: check, views: BOTH, color: "#1F618D" },
    { id: "cgm", icon: "📈", label: "Glucose and CGM report", desc: "Time in range and trends", render: cgm, views: BOTH, color: "#117A65" },
    { id: "hypo", icon: "🍬", label: "Hypo and ketone safety", desc: "What to do now", render: hypo, views: BOTH, color: "#B03A2E" },
    { id: "sickday", icon: "🤒", label: "Sick day guidance", desc: "Rules and SADMANS list", render: sickday, views: BOTH, color: "#AF601A" },
    { id: "pattern", icon: "🔍", label: "Pattern review", desc: "Discussion points from data", render: pattern, views: CLIN, color: "#2E4053" },
    { id: "foot", icon: "🦶", label: "Foot risk", desc: "NICE NG19 levels", render: foot, views: BOTH, color: "#6C3483" },
    { id: "checks", icon: "🗓️", label: "Annual checks", desc: "The 9 yearly checks", render: checks, views: BOTH, color: "#1B6F7A" },
    { id: "hospital", icon: "🏥", label: "Hospital stay AI", desc: "Medicine change, readmission", render: hospital, views: CLIN, color: "#283747" },
    { id: "plan", icon: "📋", label: "Treatment plan", desc: "AI-matched NICE pathway", render: plan, views: CLIN, color: "#0E6655" },
    { id: "coach", icon: "🥗", label: "Lifestyle coach", desc: "Food, activity, sleep", render: coach, views: PAT, color: "#1E8449" },
    { id: "analytics", icon: "📊", label: "AI analytics", desc: "Explore the open datasets", render: analytics, views: CLIN, color: "#5B2C6F" },
    { id: "governance", icon: "🛡️", label: "Trust and governance", desc: "Model cards, audit, privacy", render: governance, views: BOTH, color: "#34495E" },
    { id: "roi", icon: "💷", label: "ROI calculator", desc: "Costs and benefits", render: roi, views: CLIN, color: "#7D6608" },
  ];

  const click = (id) => setTimeout(() => { const b = document.getElementById(id); if (b) b.click(); }, 150);
  const tour = [
    { view: "clinician", module: "check", title: "Welcome to DiaSentinel", text: "An AI agent for diabetes care. It never suggests doses: it explains results, keeps people safe, and gives clinicians guideline-linked discussion points." },
    { module: "check", title: "Joseph, 52: HbA1c 46", text: "46 mmol/mol is the higher-risk range (42-47): offer the Diabetes Prevention Programme. The clinician view adds the AI risk model, with its narrow training data clearly flagged.",
      action: () => { F.check.set({ hba1c: 46, fpg: 6.1 }); F.pima.set({ age: 52, bmi: 32, glucose: 8.4, diastolic_bp: 84, pregnancies: 0 }); click("checkRun"); } },
    { module: "cgm", title: "Emma, 19: two weeks of CGM", text: "The report uses the international consensus targets: time in range is below 70% and there are lows, so reducing hypos comes first.",
      action: () => { F.cgm.set({ text: exampleCGM("emma") }); click("cgmRun"); } },
    { module: "pattern", title: "Pattern review", text: "The agent finds night-time lows and morning highs and turns them into clinic discussion points, never doses.", action: () => click("patRun") },
    { module: "hypo", title: "Hypo and ketone safety", text: "A glucose of 3.2 gives the 15-20 g fast sugar steps; ketones of 3.4 give an emergency message.",
      action: () => { F.hypo.set({ glucose: 3.2, ketones: 3.4 }); click("hypoRun"); } },
    { module: "foot", title: "Hamid, 64: foot risk", text: "Loss of feeling plus a previous ulcer is high risk under NICE NG19: foot protection service, review every 1-2 months.",
      action: () => { F.footB.set({ prevUlcer: true, neuropathy: true }); click("footRun"); } },
    { module: "hospital", title: "Hospital stay AI", text: "Two models learned from 69,990 hospital stays predict medicine change and readmission. The readmission model is weak, and the app says so.",
      action: () => { F.hosp.set({ age: 68, days_in_hospital: 6, lab_tests: 55, medicines_count: 18, inpatient_last_year: 2, emergency_last_year: 1, diagnoses_count: 9, hba1c_tested: true, hba1c_high: true, emergency_admission: true }); click("hospRun"); } },
    { module: "plan", title: "Treatment plan", text: "Results flow into NICE NG28 or NG17. Each point has its source; the clinician accepts, changes or rejects it.",
      action: () => { F.plan.set({ hba1c: 64, egfr: 72, bmi: 33, cvd: true }); click("planRun"); } },
    { view: "patient", module: "check", title: "Patient view", text: "People with diabetes see only their tools, in everyday wording, with safety advice first." },
    { view: "clinician", module: "analytics", title: "AI analytics", text: "Explore the open datasets: patterns by group and model performance, including the 69,990 hospital stays." },
    { module: "governance", title: "Trust and governance", text: "Model cards, fairness by group (including ethnic group in the hospital data), the audit log and data controls. Then please give feedback." },
  ];

  C.init({ modules, tour, startView: "clinician" });
  window.DiaApp = { F, modules, tour, exampleCGM };
})();
