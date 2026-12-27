const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { loadQueryLibrary, highlightQuery, validDate } = require("../lib/query-library");
const { queryDetailUrl } = require("../lib/query-paths");
const { loadHuntQueryIndex } = require("../lib/attack-queries");
const { compare, matches, defaults } = require("../src/js/query-library");

const date = "2026-12-25", prior = "2026-12-24";
const header = (title, id, additional = "") => `// Hunt: ${title}\r\n// Date: ${date}\r\n// Briefing: hunting/${date}.md\r\n// ATT&CK: ${id}\r\n${additional}\r\nFROM logs-*\r\n| WHERE x == "<script>alert(1)</script>"\r\n`;
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "thrunter-library-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "hunting"));
  fs.writeFileSync(path.join(root, "hunting", `${date}.md`), "Briefing");
  fs.writeFileSync(path.join(root, "hunting", "2026-02-31.md"), "Invalid date");
  const files = [
    [date, "Example query.esql", header("Bravo", "T1059.001, T1562.001, T1059.1234, T1059.001", "// Platform: Windows, Linux\r\n// Source: https://source.example/a?a=1&b=2\r\n// Source: javascript:alert(1)\r\n// Source: https://source.example/b")],
    [date, "zeta.kql", header("Alpha", "T1059.001", "// Platform: linux")],
    [prior, "untagged.esql", "FROM logs-*\n// ATT&CK: T1190\n"],
    [date, "broken.esql", header("Broken", "T1059.001").replace(`// Date: ${date}`, `// Date: ${prior}`)],
    [date, "conflict.esql", header("Conflict", "T1190", `// Date: ${prior}`)],
    [date, "unrelated.txt", "not a query"],
    ["2026-02-31", "invalid.esql", header("Invalid date", "T1059.001").replaceAll(date,"2026-02-31")],
  ];
  for (const [day, file, raw] of files) {
    const dir = path.join(root, "queries", day);
    fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, file), raw);
  }
  return { root, files };
}

test("library indexes each dated query exactly once while preserving exact source text and explicit provenance", t => {
  const { root, files } = fixture(t);
  const data = loadQueryLibrary(root);
  assert.equal(data.records.length, 5);
  assert.equal(new Set(data.records.map(r => r.url)).size, 5);
  assert.deepEqual(loadQueryLibrary(root), data);
  const row = data.records.find(r => r.file === "Example query.esql");
  assert.equal(row.raw, files[0][2]);
  assert.deepEqual(row.techniqueIds, ["T1059.001", "T1562.001", "T1685"]);
  assert.deepEqual(row.techniques, [{ id: "T1059.001", citedId: "T1059.001" }, { id: "T1685", citedId: "T1562.001" }]);
  assert.deepEqual(row.sources, ["https://source.example/a?a=1&b=2", "https://source.example/b"]);
  assert.equal(row.briefingUrl, `/hunting/${date}/`);
  assert.equal(row.downloadUrl, `/queries/raw/${date}/Example%20query.esql`);
  assert.equal(loadHuntQueryIndex(root).records.find(r => r.file === row.file).libraryUrl, row.url);
  assert.ok(!loadHuntQueryIndex(root).records.some(r => r.file === "invalid.esql"));
  assert.deepEqual(row.platforms, [{ id: "linux", label: "Linux" }, { id: "windows", label: "Windows" }]);
  assert.deepEqual(data.platforms.map(p => p.id), ["linux", "windows"]);
  const untagged = data.records.find(r => r.file === "untagged.esql");
  assert.equal(untagged.title, "untagged.esql");
  assert.equal(untagged.briefingUrl, null);
  assert.deepEqual(untagged.techniques, []);
  assert.deepEqual(data.records.find(r => r.file === "broken.esql").techniques, []);
  assert.deepEqual(data.records.find(r => r.file === "conflict.esql").techniques, []);
  assert.equal(validDate("2026-02-31"), false);
  assert.equal(validDate("2024-02-29"), true);
  assert.notEqual(queryDetailUrl(date, "a b.esql"), queryDetailUrl(date, "a-b.esql"));
});

test("filters combine exact technique, explicit platform, search, language and inclusive dates; sort is deterministic", t => {
  const { root } = fixture(t);
  const rows = loadQueryLibrary(root).records.map(row => ({ ...row, search: row.searchText, techniques: row.techniqueIds, platforms: row.platforms.map(p => p.id) }));
  const matching = filters => rows.filter(row => matches(row, { ...defaults, ...filters }));
  assert.equal(matching({}).length, 5);
  assert.deepEqual(matching({ language: "esql", technique: "T1685", q: "<script>", platform: "linux", from: date, to: date }).map(r => r.file), ["Example query.esql"]);
  assert.equal(matching({ technique: "T1059" }).length, 0);
  assert.equal(matching({ language: "kql", technique: "T1059.001" }).length, 1);
  assert.equal(matching({ technique: "unknown", platform: "unknown" }).length, 3);
  assert.equal(matching({ from: date, to: prior }).length, 0);
  assert.equal(matching({ from: "10000-01-01" }).length, 0);
  assert.equal(matching({ to: "2026-02-31" }).length, 0);
  assert.equal(matching({ from: prior, to: prior }).length, 1);
  assert.equal(rows.slice().sort((a, b) => compare(a, b, "oldest"))[0].file, "untagged.esql");
  assert.equal(rows.slice().sort((a, b) => compare(a, b, "title"))[0].file, "zeta.kql");
});

test("syntax highlighting escapes HTML-like source and preserves literal text and line endings", () => {
  const raw = '<img src=x onerror="alert(1)">\r\n// <script>hello</script>\r\nFROM logs | WHERE a == "</script>"\n';
  const result = highlightQuery(raw);
  assert.ok(result.includes("&lt;img"));
  assert.ok(result.includes("&lt;script&gt;hello&lt;/script&gt;"));
  assert.ok(result.includes('class="query-token-keyword">FROM</span>'));
  assert.ok(!/<(?:img|script)\b/.test(result));
  const entities = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&amp;": "&" };
  const reconstructed = result.replace(/<\/?span[^>]*>/g, "").replace(/&(?:lt|gt|quot|amp|#39);/g, e => entities[e]);
  assert.equal(reconstructed, raw);
});


test("raw pages are generated only from valid indexed files, preserve BOM/CRLF, and reject invalid UTF-8", t => {
  const { root } = fixture(t);
  const dir = path.join(root, "queries", date);
  const basename = "a & [x].esql";
  const raw = "\uFEFF" + header("BOM test", "T1059.001");
  fs.writeFileSync(path.join(dir, basename), raw);
  fs.mkdirSync(path.join(dir, "directory.esql"));
  try { fs.symlinkSync(path.join(dir, basename), path.join(dir, "symlink.esql")); }
  catch (err) { if (!["EPERM", "EACCES", "ENOSYS"].includes(err.code)) throw err; }
  const records = loadQueryLibrary(root).records;
  assert.ok(!records.some(row => ["symlink.esql", "directory.esql", "unrelated.txt"].includes(row.file)));
  const row = records.find(row => row.file === basename);
  const RawPage = require("../src/queries/raw.11ty.js");
  const page = new RawPage();
  assert.equal(page.data().permalink({ query: row }), `queries/raw/${date}/${basename}`);
  assert.deepEqual(Buffer.from(page.render({ query: row }), "utf8"), fs.readFileSync(path.join(dir, basename)));
  fs.writeFileSync(path.join(dir, "invalid-encoding.esql"), Buffer.from([0xff]));
  assert.throws(() => loadQueryLibrary(root), /Invalid UTF-8 query/);
});
