/* Unit tests for the DiaSentinel rules, using worked examples. Run: node tests/test_rules.js */
const assert = require("assert");
const R = require("../js/rules.js");

// HbA1c conversion and NICE bands
assert.strictEqual(R.pctToMmol(7), 53); assert.strictEqual(R.pctToMmol(6.5), 48); assert.strictEqual(R.mmolToPct(48), 6.5);
assert.strictEqual(R.diabetesCheck({ hba1c: 46 }).colour, "amber");
assert.strictEqual(R.diabetesCheck({ hba1c: 50 }).colour, "red");
assert.strictEqual(R.diabetesCheck({ hba1c: 38 }).colour, "green");
assert.strictEqual(R.diabetesCheck({ fpg: 6.2 }).colour, "amber");
assert.ok(R.diabetesCheck({ random: 18, symptoms: true, weightLoss: true }).urgent, "possible type 1 diabetes gets a same-day alert");
assert.ok(R.diabetesCheck({ ketones: 2.0 }).urgent);

// CGM consensus metrics: a flat 7.0 is 100% in range, CV 0, GMI 6.3%
const flat = Array.from({ length: 100 }, () => ({ value: 7.0, hour: null, day: null }));
let m = R.cgmMetrics(flat);
assert.strictEqual(m.tir, 100); assert.strictEqual(m.cv, 0); assert.strictEqual(m.gmi, 6.3);
const mix = [3.5, 2.8, 6, 7, 8, 9, 11, 12, 15, 6].map((v) => ({ value: v, hour: null, day: null }));
m = R.cgmMetrics(mix);
assert.strictEqual(m.tbr, 20); assert.strictEqual(m.tbr2, 10); assert.strictEqual(m.tar, 30); assert.strictEqual(m.colour, "red");
// parsing: times, dates, mg/dL conversion
const rows = R.parseReadings("2026-12-01 02:00, 3.4\n07:30 11.2\n150");
assert.strictEqual(rows.length, 3); assert.strictEqual(rows[0].hour, 2); assert.strictEqual(rows[2].value, 8.3);

// Patterns need repeated night lows
const night = [];
for (let d = 1; d <= 4; d++) { night.push({ day: "d" + d, hour: 3, value: 3.2 }); for (let h = 7; h < 22; h += 2) night.push({ day: "d" + d, hour: h, value: 8 }); }
assert.ok(R.patterns(night).list.some((x) => /Night-time lows/.test(x.text)));

// Hypo and ketones
assert.ok(R.hypoKetone({ cannotSwallow: true }).emergency);
assert.ok(R.hypoKetone({ ketones: 3.2 }).emergency);
assert.strictEqual(R.hypoKetone({ glucose: 3.1 }).colour, "red");
assert.strictEqual(R.hypoKetone({ ketones: 1.0 }).colour, "amber");
assert.ok(R.hypoKetone({ glucose: 3.1 }).steps.some((s) => /15-20 g/.test(s)));

// Foot risk: NICE NG19
assert.strictEqual(R.footRisk({}).level, "low");
assert.strictEqual(R.footRisk({ callus: true }).level, "low");
assert.strictEqual(R.footRisk({ neuropathy: true }).level, "moderate");
assert.strictEqual(R.footRisk({ neuropathy: true, callus: true }).level, "high");
assert.strictEqual(R.footRisk({ prevUlcer: true }).level, "high");
assert.strictEqual(R.footRisk({ ulcer: true }).level, "active");
assert.strictEqual(R.footRisk({ gangrene: true }).colour, "red");

// Annual checks
const ch = R.annualChecks({ hba1c: "2026-11-01", eye: "2025-06-01" }, new Date("2026-12-17"));
assert.strictEqual(ch.find((c) => c.id === "hba1c").colour, "green");
assert.strictEqual(ch.find((c) => c.id === "eye").colour, "green");   // within 24 months
assert.strictEqual(ch.find((c) => c.id === "bp").colour, "amber");    // not recorded

// Plan points never contain doses
const p = R.planPoints({ type: "2", hba1c: 64, egfr: 72, bmi: 33, cvd: true, changeProb: 0.6, readmitProb: 0.2 });
assert.ok(p.some((x) => /SGLT2/.test(x.text)) && p.some((x) => /metformin/i.test(x.text)));
assert.ok(p.every((x) => !/\d+\s?(mg|units)\b/.test(x.text)), "no doses in plan points");
assert.ok(R.planPoints({ type: "1" }).some((x) => /continuous glucose monitoring/.test(x.text)));
console.log("DiaSentinel rule tests passed.");
