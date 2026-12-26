const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { parseQueryHeader, loadHuntQueryIndex } = require("../lib/attack-queries");

const date = "2026-12-25";
const header = (ids, briefing = `hunting/${date}.md`) =>
  `// Hunt: Example hunt\n// Date: ${date}\n// ATT&CK: ${ids}\n// Briefing: ${briefing}\n\nFROM logs-*\n// ATT&CK: T1190\n`;

test("query associations require matching date, briefing and explicit complete header IDs", () => {
  const parsed = parseQueryHeader(header("T1059.001, T1059.001, T1059.1234, T1059/1234"), date, true);
  assert.deepEqual(parsed.techniques, [{ id: "T1059.001", citedId: "T1059.001" }]);
  assert.equal(parseQueryHeader(header("T1059.1234"), date, true), null);
  assert.deepEqual(parseQueryHeader(header("T1562.001"), date, true).techniques, [{ id: "T1685", citedId: "T1562.001" }]);
  assert.equal(parseQueryHeader(header("T1059.001"), "2026-12-24", true), null);
  assert.equal(parseQueryHeader(header("T1059.001", "hunting/2026-12-24.md"), date, true), null);
  assert.equal(parseQueryHeader(header("T1059.001"), date, false), null);
  assert.equal(parseQueryHeader(header(""), date, true), null);
});

test("query index keeps file links and counts unavailable metadata separately", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "thrunter-query-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.equal(loadHuntQueryIndex(root).available, false);
  fs.mkdirSync(path.join(root, "hunting"));
  fs.writeFileSync(path.join(root, "hunting", date + ".md"), "Example");
  const dir = path.join(root, "queries", date);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "example query.esql"), header("T1059.001"));
  fs.writeFileSync(path.join(dir, "no-mapping.kql"), header(""));
  fs.writeFileSync(path.join(dir, "unrelated.txt"), header("T1059.001"));
  const data = loadHuntQueryIndex(root);
  assert.equal(data.available, true);
  assert.equal(data.records.length, 1);
  assert.match(data.records[0].url, /example%20query\.esql$/);
  assert.equal(data.records[0].briefingUrl, `/hunting/${date}/`);
  assert.deepEqual(data.unavailable, [{ date, count: 1 }]);
});
