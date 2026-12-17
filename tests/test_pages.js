/* Page and packaging checks shared by the Sentinel apps. Run: node tests/test_pages.js
 * Checks that every script and media file the pages use exists, that both videos are stored in the app
 * (so they play where YouTube is blocked), that the YouTube fallback and family links are present,
 * and that the feedback questions file is valid. */
const assert = require("assert"), fs = require("fs"), path = require("path");
const root = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const html = read("index.html");
const cfgSrc = read("js/config.js"); global.window = {}; eval(cfgSrc); const cfg = window.APP_CONFIG;

// every local script, stylesheet, poster and video referenced by the page exists
const refs = [...html.matchAll(/(?:src|href|poster)="((?:js|css|media)\/[^"]+)"/g)].map((m) => m[1]);
refs.forEach((r) => assert.ok(fs.existsSync(path.join(root, r)), "missing file: " + r));
assert.ok(refs.some((r) => /-tour\.mp4$/.test(r)), "the app's own tour video is linked");
assert.ok(refs.includes("media/ai-healthcare-overview.mp4"), "the shared AI in healthcare video is linked");
assert.ok(!html.includes("youtube-nocookie.com/embed"), "no embedded YouTube players (blocked on NHS Wi-Fi)");
assert.ok(html.includes("https://youtu.be/k60rONKJUDI"), "YouTube fallback for the shared video");
assert.ok(html.includes("https://abh.scitevents.org/Home.aspx"), "ABH 2027 link present");
assert.ok(html.includes('data-view="clinician"') && html.includes('data-view="patient"'), "clinician and patient view switch present");

// configuration and citation agree on the version
const cff = read("CITATION.cff");
assert.ok(cff.includes(`version: "${cfg.version}"`), "CITATION.cff and js/config.js versions match");
assert.ok(cfg.msFormsUrl.includes(cfg.appName), "feedback form pre-selects this app");

// feedback questions are valid and include the SUS and Toothbrush Test
const q = JSON.parse(read("feedback_questions.json"));
assert.strictEqual(q.filter((x) => /^sus\d+$/.test(x.id)).length, 10, "10 SUS questions");
assert.strictEqual(q.filter((x) => /^tb\d$/.test(x.id)).length, 6, "6 Toothbrush Test questions");
assert.strictEqual(new Set(q.map((x) => x.id)).size, q.length, "question ids are unique");

// the release workflow and Render blueprint are in place
assert.ok(fs.existsSync(path.join(root, ".github/workflows/release-on-version.yml")), "automatic release workflow present");
assert.ok(read("render.yaml").includes("X-Frame-Options"), "Render blueprint sets security headers");
console.log(`${cfg.appName} page checks passed (${refs.length} local files referenced).`);
