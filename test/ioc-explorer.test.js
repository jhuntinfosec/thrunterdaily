const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  parseCsv, readDailyCsv, normalizeIoc, safeSourceUrl, groupIocs, listDailyCsvFiles, loadIocArchive,
} = require("../lib/ioc-archive");
const {
  selectGroups, sortGroups, editionCount, exportCsv, validPayload,
} = require("../src/js/ioc-explorer");

const HEADER = "type,value,context,briefing,source_url\r\n";
const dates = ["2026-12-01", "2026-12-02"];
const briefings = new Set(["hunting/2026-12-01.md", "intel/2026-12-01.md", "hunting/2026-12-02.md"]);
const rows = [
  ...readDailyCsv(HEADER + 'domain,Example[.]TEST,"first, ""quoted""\r\nsecond line",hunting/2026-12-01.md,https://example.org/first\r\n' +
    "domain,example[.]test,duplicate,hunting/2026-12-01.md,\r\n" +
    "domain,example[.]test,intel context,intel/2026-12-01.md,https://example.org/intel\r\n" +
    "other,example[.]test,distinct type,hunting/2026-12-01.md,\r\n", dates[0]),
  ...readDailyCsv(HEADER + "DOMAIN,example[.]test,second day,hunting/2026-12-02.md,https://example.org/second\r\n" +
    "url,hxxps://example[.]test/Path,one,hunting/2026-12-02.md,\r\n" +
    "url,hxxps://example[.]test/path,two,hunting/2026-12-02.md,\r\n" +
    'other,"<script>alert(1)</script>",=1+1,missing, javascript:alert(1)\r\n' +
    'other,"@SUM(1,2)",invalid,missing,https://example.org/\r\n', dates[1]),
];
const groups = groupIocs(rows, briefings);

test("CSV round-trip parsing preserves quoted commas, escaped quotes, multiline and empty cells", () => {
  assert.deepEqual(parseCsv('\uFEFFa,b\r\n"first, ""quoted""\r\nsecond",\r\n\r\n'), [
    ["a", "b"], ['first, "quoted"\r\nsecond', ""],
  ]);
  assert.equal(rows[0].context, 'first, "quoted"\r\nsecond line');
  assert.equal(rows[1].source_url, "");
  assert.deepEqual(parseCsv('""\n'), [[""]]);
});

test("malformed CSV and invalid dates fail rather than silently losing provenance", () => {
  assert.throws(() => parseCsv('"unterminated'), /Unterminated/);
  assert.throws(() => parseCsv('"a"x,b'), /after closing/);
  assert.throws(() => parseCsv('a"b,c'), /unquoted/);
  assert.throws(() => readDailyCsv(HEADER + "domain,only-two", dates[0]), /column count/);
  assert.throws(() => readDailyCsv(HEADER + 'domain,,context,,', dates[0]), /Missing IOC/);
  assert.throws(() => readDailyCsv(HEADER, "2026-02-30"), /Invalid archive date/);
});

test("conservative grouping preserves rows, type distinctions, URL path case, dates and edition count", () => {
  const domain = groups.find((g) => g.type === "domain");
  assert.equal(domain.rows.length, 4);
  assert.equal(domain.first, dates[0]);
  assert.equal(domain.last, dates[1]);
  assert.equal(editionCount(domain.rows), 3);
  assert.equal(domain.rows[0].value, "Example[.]TEST");
  assert.equal(domain.rows[3].type, "DOMAIN");
  assert.equal(groups.filter((g) => g.type === "url").length, 2);
  assert.equal(groups.filter((g) => g.value.toLowerCase() === "example[.]test").length, 2);
  assert.deepEqual(normalizeIoc(" SHA256 ", "ABC123"), ["sha256", "abc123"]);
  assert.deepEqual(normalizeIoc("email", "User[@]example[.]test"), ["email", "User[@]example[.]test"]);
});

test("filtering searches matching source rows, dates are inclusive, archive bounds unchanged, reset recovers all", () => {
  const matched = selectGroups(groups, { type: "domain", start: dates[1], end: dates[1], search: "SECOND DAY" });
  assert.equal(matched.length, 1);
  assert.equal(matched[0].rows.length, 1);
  assert.equal(matched[0].editions, 1);
  assert.equal(matched[0].first, dates[0]);
  assert.equal(matched[0].last, dates[1]);
  assert.equal(selectGroups(groups, { start: dates[1], end: dates[0] }).length, 0);
  assert.equal(selectGroups(groups, { start: "10000-01-01" }).length, 0);
  assert.equal(selectGroups(groups, { end: "2026-02-30" }).length, 0);
  assert.equal(selectGroups(groups, { search: "Example[.]TEST", type: "domain" })[0].rows.length, 4);
  assert.equal(selectGroups(groups, {}).reduce((sum, g) => sum + g.rows.length, 0), rows.length);
  assert.equal(selectGroups(groups, { search: "unmatched" }).length, 0);
  assert.equal(sortGroups(selectGroups(groups), "editions", "desc")[0].type, "domain");
  assert.deepEqual(sortGroups(selectGroups(groups), "value", "asc").map((g) => g.value),
    selectGroups(groups).map((g) => g.value).sort());
});

test("sources are only safe HTTP(S) URLs; missing briefing and source are explicit", () => {
  assert.equal(safeSourceUrl("https://example.org/?a=1&b=2"), "https://example.org/?a=1&b=2");
  for (const unsafe of ["", "javascript:alert(1)", "data:text/html,x", "//example.org", "https://u:pw@example.org", "https://foo[.]test", "http:\\bad", "https://foo.test/\n", " https://example.org"]) {
    assert.equal(safeSourceUrl(unsafe), null, unsafe);
  }
  assert.equal(groups[0].rows[1].sourceUrl, null);
  const markup = groups.find((g) => g.value.startsWith("<script>"));
  assert.equal(markup.rows[0].briefingUrl, null);
  assert.equal(markup.rows[0].sourceUrl, null);
  assert.equal(editionCount(markup.rows), 0);
  assert.equal(editionCount([{ briefingUrl: "javascript:alert(1)" }]), 0);
});

test("filtered CSV exports exactly matching rows across selected groups and neutralizes formulas", () => {
  const selected = selectGroups(groups, { start: dates[1], end: dates[1] });
  const parsed = parseCsv(exportCsv(selected));
  assert.deepEqual(parsed[0], ["archive_date", "type", "value", "context", "briefing", "source_url"]);
  assert.equal(parsed.length - 1, rows.filter((r) => r.date === dates[1]).length);
  assert(parsed.slice(1).every((r) => r[0] === dates[1]));
  assert(parsed.some((r) => r[2] === "<script>alert(1)</script>" && r[3] === "'=1+1"));
  assert(parsed.some((r) => r[2] === "'@SUM(1,2)"));
  assert(parsed.some((r) => r[2] === "hxxps://example[.]test/Path"));
  const exact = parseCsv(exportCsv(selectGroups(groups, { search: "quoted" })));
  assert.equal(exact[1][3], rows[0].context);
  const dangerous = { date: dates[1], type: "other", value: "  +1", context: "\t=1", briefing: "－1", source_url: "\"ok\"" };
  assert.deepEqual(parseCsv(exportCsv([{ rows: [dangerous] }]))[1],
    [dates[1], "other", "'  +1", "'\t=1", "'－1", '"ok"']);
});

test("load indexes checked-in files and available briefings without mutating source bytes", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ioc-archive-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "iocs"));
  fs.mkdirSync(path.join(root, "hunting"));
  const filename = path.join(root, "iocs", dates[0] + ".csv");
  const raw = HEADER + "domain,example[.]test,context,hunting/2026-12-01.md,\r\n";
  fs.writeFileSync(filename, raw);
  fs.writeFileSync(path.join(root, "hunting", dates[0] + ".md"), "briefing");
  const archive = loadIocArchive(root);
  assert.equal(archive.rowCount, 1);
  assert.equal(archive.groups[0].rows[0].briefingUrl, "/hunting/2026-12-01/");
  assert.equal(archive.files[0].url, "/iocs/2026-12-01.csv");
  assert.equal(archive.firstDate, dates[0]);
  assert.equal(archive.lastDate, dates[0]);
  assert.equal(fs.readFileSync(filename, "utf8"), raw);
  fs.symlinkSync(filename, path.join(root, "iocs", "2026-12-02.csv"));
  fs.writeFileSync(path.join(root, "iocs", "notes.csv"), "unrelated");
  assert.deepEqual(listDailyCsvFiles(root), [dates[0] + ".csv"]);
  assert.equal(loadIocArchive(root).rowCount, 1);
  fs.writeFileSync(path.join(root, "iocs", "2026-12-03.csv"), Buffer.from([0xff]));
  assert.throws(() => loadIocArchive(root), /2026-12-03.csv/);
  assert.equal(validPayload(archive), true);
  assert.equal(validPayload({ ...archive, schemaVersion: 2 }), false);
  assert.equal(validPayload({ ...archive, groups: [{ rows: [] }] }), false);
});

test("empty archive and versioned client retain a valid deterministic static index", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ioc-empty-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const empty = loadIocArchive(root);
  assert.equal(empty.rowCount, 0);
  assert.equal(empty.firstDate, "");
  assert.deepEqual(selectGroups(empty.groups), []);
  assert.equal(validPayload(empty), true);
  const view = require("../src/_data/iocArchive")();
  const hash = require("node:crypto").createHash("sha256").update(view.clientSource).digest("hex");
  assert.equal(view.clientVersion, hash);
  assert.equal(view.rowCount, view.payload.groups.reduce((n, group) => n + group.rows.length, 0));
  assert.equal(validPayload(view.payload), true);
  assert.deepEqual(view.initial, sortGroups(selectGroups(view.payload.groups)).slice(0, 40));
});
