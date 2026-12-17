/* rules.js - DiaSentinel clinical rules and scores.
 *
 * Pure functions (no screen code) so they can be tested in Node: node tests/test_rules.js
 * Sources (summarised in plain English; check the originals before any clinical use):
 *  - HbA1c and fasting glucose bands: NICE PH38 and NG28, WHO 2011 (48 mmol/mol or above is the
 *    diabetes range; 42-47 is non-diabetic hyperglycaemia, a higher-risk range).
 *  - CGM targets: International Consensus on Time in Range (Battelino et al., Diabetes Care 2019).
 *    GMI formula: Bergenstal et al., Diabetes Care 2018.
 *  - Hypoglycaemia: under 4.0 mmol/L ("4 is the floor"); 15-20 g fast-acting carbohydrate, recheck in
 *    10-15 minutes (Diabetes UK, NHS). Blood ketone bands as used in UK sick-day guidance
 *    (under 0.6 normal; 0.6-1.5 raised; 1.6-2.9 high, risk of DKA; 3.0 or above very high, emergency).
 *  - Diabetic foot risk: NICE NG19 (2015, updated 2019).
 *  - Annual care processes: NICE NG28/NG17 and the National Diabetes Audit.
 *  - Plan pathways: NICE NG28 (type 2), NG17 (type 1), Diabetes 130-US hospitals models (research).
 * Local protocols always take priority. Nothing here gives a medicine dose or an insulin change.
 */
(function (global) {
  "use strict";
  const num = (v) => { if (v === "" || v === null || v === undefined) return null; const n = parseFloat(v); return isNaN(n) ? null : n; };
  const MMOL_TO_MGDL = 18.016;

  /** Convert an HbA1c given in % (DCCT) to mmol/mol (IFCC). */
  const pctToMmol = (p) => Math.round((num(p) - 2.15) * 10.929);
  const mmolToPct = (m) => Math.round((num(m) / 10.929 + 2.15) * 10) / 10;

  /** Diabetes check. o: {hba1c (mmol/mol), fpg (mmol/L), random (mmol/L), symptoms, weightLoss, ketones, age, bmi} */
  function diabetesCheck(o) {
    const a = num(o.hba1c), f = num(o.fpg), r = num(o.random), k = num(o.ketones);
    const out = { results: [], colour: "green", urgent: null };
    const set = (c) => { const order = { green: 0, amber: 1, red: 2 }; if (order[c] > order[out.colour]) out.colour = c; };
    if (a !== null) {
      if (a >= 48) { out.results.push(`HbA1c ${a} mmol/mol (${mmolToPct(a)}%): in the diabetes range (48 or above). Confirm with a repeat test unless there are clear symptoms.`); set("red"); }
      else if (a >= 42) { out.results.push(`HbA1c ${a} mmol/mol: higher-risk range (42-47, non-diabetic hyperglycaemia). Offer the NHS Diabetes Prevention Programme and retest every year.`); set("amber"); }
      else out.results.push(`HbA1c ${a} mmol/mol: below 42, in the normal range.`);
    }
    if (f !== null) {
      if (f >= 7.0) { out.results.push(`Fasting glucose ${f} mmol/L: in the diabetes range (7.0 or above).`); set("red"); }
      else if (f >= 5.5) { out.results.push(`Fasting glucose ${f} mmol/L: higher-risk range (5.5-6.9).`); set("amber"); }
      else out.results.push(`Fasting glucose ${f} mmol/L: normal.`);
    }
    if (r !== null && r >= 11.1) { out.results.push(`Random glucose ${r} mmol/L: 11.1 or above${o.symptoms ? " with symptoms, which meets the diagnostic threshold" : "; repeat or confirm with HbA1c"}.`); set("red"); }
    // possible type 1 diabetes or ketoacidosis: same-day assessment
    if ((k !== null && k >= 1.5) || (o.weightLoss && o.symptoms && ((r !== null && r >= 11.1) || (a !== null && a >= 48))))
      out.urgent = "Possible type 1 diabetes or ketoacidosis (high glucose with weight loss or raised ketones): needs same-day specialist assessment. If vomiting, breathing fast or drowsy, call 999.";
    if (!out.results.length) out.results.push("Enter an HbA1c or glucose result.");
    return out;
  }

  /* ---------------- glucose / CGM report ---------------- */
  /** Parse lines like "2026-12-01 07:30, 6.4" or "07:30 6.4" or just "6.4". Values over 35 are treated as mg/dL. */
  function parseReadings(text) {
    const rows = [];
    String(text || "").split(/\n/).forEach((line) => {
      const t = line.trim(); if (!t) return;
      const m = t.match(/(\d{1,2}):(\d{2})/);
      const nums = t.replace(/\d{4}-\d{2}-\d{2}/, "").replace(/\d{1,2}:\d{2}(:\d{2})?/, "").match(/-?\d+(\.\d+)?/g);
      if (!nums) return;
      let v = parseFloat(nums[nums.length - 1]);
      if (v > 35) v = v / MMOL_TO_MGDL;
      const d = t.match(/\d{4}-\d{2}-\d{2}/);
      rows.push({ day: d ? d[0] : null, hour: m ? parseInt(m[1], 10) + parseInt(m[2], 10) / 60 : null, value: Math.round(v * 10) / 10 });
    });
    return rows;
  }

  /** International consensus CGM metrics. readings: [{value, hour, day}] */
  function cgmMetrics(readings) {
    const v = readings.map((r) => r.value).filter((x) => x !== null && !isNaN(x));
    const n = v.length;
    if (!n) return null;
    const share = (f) => Math.round((v.filter(f).length / n) * 1000) / 10;
    const mean = v.reduce((a, b) => a + b, 0) / n;
    const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) * (b - mean), 0) / Math.max(1, n - 1));
    const m = {
      n, mean: Math.round(mean * 10) / 10, sd: Math.round(sd * 10) / 10, cv: Math.round((sd / mean) * 1000) / 10,
      gmi: Math.round((3.31 + 0.02392 * mean * MMOL_TO_MGDL) * 10) / 10,
      tir: share((x) => x >= 3.9 && x <= 10.0), tbr: share((x) => x < 3.9), tbr2: share((x) => x < 3.0),
      tar: share((x) => x > 10.0), tar2: share((x) => x > 13.9),
      days: new Set(readings.map((r) => r.day).filter(Boolean)).size,
    };
    m.gmiMmol = Math.round((m.gmi - 2.15) * 10.929);
    m.targets = [
      ["Time in range 3.9-10.0", m.tir, "over 70%", m.tir > 70],
      ["Time below 3.9", m.tbr, "under 4%", m.tbr < 4],
      ["Time below 3.0", m.tbr2, "under 1%", m.tbr2 < 1],
      ["Time above 10.0", m.tar, "under 25%", m.tar < 25],
      ["Time above 13.9", m.tar2, "under 5%", m.tar2 < 5],
      ["Variability (CV)", m.cv, "36% or less", m.cv <= 36],
    ];
    m.met = m.targets.filter((t) => t[3]).length;
    m.enough = m.days >= 14 || n >= 14 * 96 * 0.7;   // 14 days of CGM with at least 70% data, or 14 days of finger-prick days
    m.colour = m.tbr2 >= 1 || m.tbr >= 4 ? "red" : m.met === 6 ? "green" : "amber";
    return m;
  }

  /** Find patterns for the clinic: night-time lows, morning highs, after-meal rises. Needs times. */
  function patterns(readings) {
    const timed = readings.filter((r) => r.hour !== null);
    const out = [];
    if (timed.length < 10) return { list: ["Add readings with times (for example 07:30, 6.4) to find daily patterns."], timed: false };
    const byDay = {};
    timed.forEach((r) => { const k = r.day || "all"; (byDay[k] = byDay[k] || []).push(r); });
    const days = Object.keys(byDay);
    const count = (test) => days.filter((d) => byDay[d].some(test)).length;
    const nightLows = count((r) => r.hour < 6 && r.value < 3.9);
    const morningHigh = count((r) => r.hour >= 6 && r.hour < 9 && r.value > 10);
    const eveningHigh = count((r) => r.hour >= 18 && r.hour < 22 && r.value > 12);
    const dayLows = count((r) => r.hour >= 6 && r.value < 3.9);
    if (nightLows >= 2) out.push({ priority: 1, text: `Night-time lows on ${nightLows} day(s): review overnight insulin or other medicines that can cause hypos, and bedtime snacks.` });
    if (morningHigh >= Math.max(2, Math.ceil(days.length / 2))) out.push({ priority: 2, text: `Morning highs (over 10 before 9am) on ${morningHigh} day(s): check for night-time lows first (rebound), then review overnight treatment.` });
    if (eveningHigh >= 2) out.push({ priority: 2, text: `Evening highs (over 12 between 6pm and 10pm) on ${eveningHigh} day(s): review the evening meal and its matching treatment.` });
    if (dayLows >= 2) out.push({ priority: 1, text: `Daytime lows on ${dayLows} day(s): look at activity, meal timing and doses with the diabetes team.` });
    if (!out.length) out.push({ priority: 3, text: "No repeating pattern found in these readings." });
    return { list: out, timed: true };
  }

  /* ---------------- hypo and ketone safety ---------------- */
  /** o: {glucose, ketones, cannotSwallow, drowsy, vomiting, breathing, sglt2, unwell} */
  function hypoKetone(o) {
    const g = num(o.glucose), k = num(o.ketones), steps = [];
    let colour = "green", emergency = null;
    if (o.cannotSwallow || o.drowsy) emergency = "Call 999: someone with diabetes who is drowsy, unconscious or cannot swallow needs emergency help. Do not give food or drink by mouth. Use glucagon only if you have been trained.";
    if (g !== null && g < 4.0) {
      colour = "red";
      steps.push("Low glucose (under 4.0 mmol/L, '4 is the floor'): take 15-20 g of fast-acting sugar now (for example a small glass of non-diet fizzy drink or fruit juice, or glucose tablets as your team advised).",
        "Recheck in 10-15 minutes. If still under 4.0, repeat (up to 3 times). If it stays low, call 999.",
        "When above 4.0, have a starchy snack or your next meal if it is due.");
    }
    if (k !== null) {
      if (k >= 3.0) { colour = "red"; emergency = emergency || "Blood ketones 3.0 mmol/L or above: very high risk of diabetic ketoacidosis (DKA). Go to A&E now or call 999."; }
      else if (k >= 1.6) { colour = "red"; steps.push("Ketones 1.6-2.9 mmol/L: high, risk of DKA. Contact your diabetes team or out-of-hours service now and follow your sick-day plan. Recheck in 2 hours."); }
      else if (k >= 0.6) { colour = colour === "red" ? "red" : "amber"; steps.push("Ketones 0.6-1.5 mmol/L: raised. Drink sugar-free fluids, follow your sick-day plan and recheck in 2 hours."); }
      else steps.push("Ketones under 0.6 mmol/L: normal.");
    }
    if ((o.vomiting || o.breathing) && (k === null || k >= 0.6)) { colour = "red"; emergency = emergency || "Vomiting or fast, deep breathing with raised or unknown ketones can mean DKA: get urgent help now (999 or A&E)."; }
    if (o.sglt2 && k !== null && k >= 1.6) steps.push("You take an SGLT2 inhibitor (a 'flozin'): ketoacidosis can happen even when glucose looks near normal. Treat this as urgent.");
    if (g !== null && g > 13.9 && (k === null)) { colour = colour === "red" ? "red" : "amber"; steps.push("Glucose over 13.9 mmol/L: check blood ketones if you can, especially if you have type 1 diabetes or feel unwell."); }
    if (!steps.length && !emergency) steps.push("Enter a glucose and, if you have one, a blood ketone reading.");
    return { colour: emergency ? "red" : colour, emergency, steps };
  }

  const SICK_DAY = [
    ["S", "Sulfonylureas (for example gliclazide)", "can cause low glucose if you are not eating"],
    ["A", "ACE inhibitors (names ending in -pril)", "can affect the kidneys when dehydrated"],
    ["D", "Diuretics (water tablets)", "can worsen dehydration"],
    ["M", "Metformin", "can build up if the kidneys are affected by dehydration"],
    ["A", "ARBs (names ending in -sartan)", "can affect the kidneys when dehydrated"],
    ["N", "NSAIDs (anti-inflammatory painkillers such as ibuprofen)", "can affect the kidneys"],
    ["S", "SGLT2 inhibitors (names ending in -flozin)", "raise the risk of ketoacidosis when unwell"],
  ];

  /* ---------------- diabetic foot (NICE NG19) ---------------- */
  /** o: {ulcer, spreadingInfection, criticalIschaemia, gangrene, charcot, prevUlcer, amputation, dialysis, neuropathy, pad, callus, deformity} */
  function footRisk(o) {
    if (o.spreadingInfection || o.criticalIschaemia || o.gangrene) return { level: "active (limb-threatening)", colour: "red", text: "Active, limb-threatening foot problem (spreading infection, critical ischaemia or gangrene): refer immediately to acute services and the multidisciplinary foot team, the same day.", review: "immediate" };
    if (o.ulcer || o.charcot) return { level: "active", colour: "red", text: "Active diabetic foot problem (ulcer or suspected Charcot foot): refer to the multidisciplinary foot care service within 1 working day.", review: "within 1 working day" };
    const n = !!o.neuropathy, p = !!o.pad, cd = !!(o.callus || o.deformity);
    if (o.prevUlcer || o.amputation || o.dialysis || (n && p) || (n && cd) || (p && cd))
      return { level: "high", colour: "amber", text: "High risk (NICE NG19): refer to the foot protection service. Review every 1-2 weeks if there is an immediate concern, otherwise every 1-2 months.", review: "1-2 months" };
    if (n || p || o.deformity) return { level: "moderate", colour: "amber", text: "Moderate risk (NICE NG19): refer to the foot protection service. Review every 3-6 months.", review: "3-6 months" };
    return { level: "low", colour: "green", text: "Low risk (NICE NG19)" + (o.callus ? ": callus alone counts as low risk." : ".") + " Check feet once a year and teach daily self-checks.", review: "yearly" };
  }

  /* ---------------- annual care processes ---------------- */
  const CHECKS = [["hba1c", "HbA1c (blood glucose control)", 12], ["bp", "Blood pressure", 12], ["chol", "Cholesterol", 12], ["egfr", "Kidney blood test (eGFR)", 12],
    ["acr", "Kidney urine test (ACR)", 12], ["foot", "Foot check", 12], ["eye", "Eye screening (retinal photographs)", 24], ["bmi", "Weight (BMI)", 12], ["smoke", "Smoking status", 12]];
  /** dates: {id: "YYYY-MM-DD"}; today: Date. Eye screening may be every 1 or 2 years depending on the last result. */
  function annualChecks(dates, today) {
    today = today || new Date();
    return CHECKS.map(([id, label, months]) => {
      const d = dates[id] ? new Date(dates[id]) : null;
      if (!d || isNaN(d)) return { id, label, status: "not recorded", colour: "amber" };
      const age = (today - d) / (1000 * 60 * 60 * 24 * 30.44);
      return { id, label, status: age > months ? `overdue (${Math.round(age)} months ago)` : `done ${Math.round(age)} month(s) ago`, colour: age > months ? "red" : "green" };
    });
  }

  /* ---------------- treatment plan discussion points ---------------- */
  /** o: {type: "1"|"2", hba1c, onMetformin, cvd, hf, ckd, egfr, qrisk10, hypos, bmi, cgm, changeProb, readmitProb, footLevel} */
  function planPoints(o) {
    const p = [], a = num(o.hba1c), egfr = num(o.egfr);
    if (o.type === "1") {
      p.push({ priority: 2, text: "Aim for an HbA1c of 48 mmol/mol or lower while avoiding problematic hypos; agree an individual target.", source: "NICE NG17" });
      if (!o.cgm) p.push({ priority: 1, text: "Offer continuous glucose monitoring (real-time or intermittently scanned CGM).", source: "NICE NG17 (2022 update)" });
      p.push({ priority: 2, text: "Offer structured education (for example DAFNE) if not done in the last few years.", source: "NICE NG17" });
      if (o.hypos) p.push({ priority: 1, text: "Frequent or severe hypos: review hypo awareness, insulin regimen and driving advice with the specialist team.", source: "NICE NG17; DVLA guidance" });
    } else {
      if (!o.onMetformin && (egfr === null || egfr >= 30)) p.push({ priority: 1, text: "First-line: discuss metformin (standard-release, building up gradually) alongside lifestyle support.", source: "NICE NG28 (2022)", why: egfr === null ? "Check kidney function first." : `eGFR ${egfr}.` });
      if (o.hf || o.cvd) p.push({ priority: 1, text: "Heart failure or established atherosclerotic cardiovascular disease: offer an SGLT2 inhibitor in addition to metformin (or alongside first-line treatment).", source: "NICE NG28 (2022)" });
      else if (num(o.qrisk10) !== null && num(o.qrisk10) > 10) p.push({ priority: 2, text: "10-year cardiovascular risk over 10%: consider an SGLT2 inhibitor in addition to metformin.", source: "NICE NG28 (2022)" });
      if (o.ckd) p.push({ priority: 1, text: "Chronic kidney disease (raised urine ACR): offer an SGLT2 inhibitor where eligible and an ACE inhibitor or ARB; monitor kidney function.", source: "NICE NG28 and NG203" });
      if (a !== null && a >= 58) p.push({ priority: 1, text: `HbA1c ${a} mmol/mol (58 or above): support the person and discuss intensifying treatment; agree a target of 53 mmol/mol if on medicines that can cause hypos, 48 otherwise.`, source: "NICE NG28" });
      if (num(o.bmi) !== null && num(o.bmi) >= 30) p.push({ priority: 2, text: "BMI 30 or above: offer weight management support; discuss options that help weight (for example GLP-1 based treatments where criteria are met).", source: "NICE NG28; NICE obesity guidance" });
    }
    const c = num(o.changeProb), r = num(o.readmitProb);
    if (c !== null) p.push({ priority: c >= 0.5 ? 1 : 3, text: c >= 0.5 ? "In hospital: high predicted chance that diabetes medicines need adjusting this stay; ask the diabetes inpatient team to review early." : "In hospital: lower predicted chance of medicine change; routine diabetes review.", source: "DiaSentinel medicine-change model (Diabetes 130-US hospitals; AUROC 0.66, research estimate)", why: `Model estimate ${Math.round(c * 100)}%.` });
    if (r !== null) p.push({ priority: r >= 0.15 ? 1 : 3, text: r >= 0.15 ? "At discharge: higher readmission risk; arrange a follow-up call within a week, check understanding of medicines and hypo plan." : "At discharge: usual follow-up.", source: "DiaSentinel readmission model (weak, AUROC 0.60; used only to guide follow-up intensity)", why: `Model estimate ${Math.round(r * 100)}% (average 9%).` });
    if (o.footLevel && o.footLevel !== "low") p.push({ priority: o.footLevel.startsWith("active") ? 1 : 2, text: `Foot risk ${o.footLevel}: follow the NICE NG19 referral and review interval.`, source: "NICE NG19" });
    p.push({ priority: 3, text: "Complete the yearly care processes, including eye screening and kidney tests.", source: "NICE NG28/NG17; National Diabetes Audit" });
    return p;
  }

  const Rules = { pctToMmol, mmolToPct, diabetesCheck, parseReadings, cgmMetrics, patterns, hypoKetone, SICK_DAY, footRisk, CHECKS, annualChecks, planPoints };
  global.DiaRules = Rules;
  if (typeof module !== "undefined") module.exports = Rules;
})(typeof window !== "undefined" ? window : globalThis);
