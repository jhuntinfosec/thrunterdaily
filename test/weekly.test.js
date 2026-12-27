const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { addDays, buildHeatmap } = require("../lib/attack-heatmap");
const { loadAttackCitations } = require("../lib/attack-extract");
const { weekStart, buildWeeklySummaries, loadWeeklySummaries } = require("../lib/weekly");
const { queryDetailUrl } = require("../lib/query-paths");

const edition = (section, date) => ({section, date, title: section + date, url: `/${section}/${date}/`});
const citation = (date, id, context = "A") => ({ section: "hunting", date, id, context, url: `/hunting/${date}/#${context}` });
const weekdays = start => Array.from({length: 5}, (_, i) => addDays(start, i));
const editions = dates => dates.flatMap(date => ["intel", "hunting"].map(section => edition(section, date)));
const get = (summary, start) => summary.weeks.find(week => week.start === start);
const metric = (week, label) => week.metricsRows.find(row => row.label === label);
const queryIndex = (dates = []) => ({
  available: true,
  records: dates.map(date => ({date, title: "Hunt", file: "query.esql", url: `https://github.com/example/queries/${date}/query.esql`})),
  unavailable: [],
});

test("UTC Monday–Sunday weeks include year boundary, partial bounds and stable navigation", () => {
  assert.equal(weekStart("2026-01-01"), "2025-12-29");
  assert.equal(weekStart("2026-01-04"), "2025-12-29");
  assert.equal(weekStart("2026-01-05"), "2026-01-05");
  const summary = buildWeeklySummaries({
    briefings: editions(["2025-12-31", "2026-01-05", "2026-01-16", "2026-02-30"]),
    citations: [],
  });
  assert.deepEqual(summary.weeks.map(week => week.start), ["2026-01-12", "2026-01-05", "2025-12-29"]);
  const latest = summary.weeks[0];
  assert.equal(latest.end, "2026-01-18");
  assert.equal(latest.fullInterval, false);
  assert.equal(latest.queryTo, "2026-01-16");
  assert.equal(latest.isLatest, true);
  assert.equal(latest.prevUrl, "/weekly/2026-01-05/");
  assert.equal(latest.nextUrl, null);
  const oldest = summary.weeks.at(-1);
  assert.equal(oldest.end, "2026-01-04");
  assert.equal(oldest.fullInterval, false);
  assert.equal(oldest.queryFrom, "2025-12-31");
  assert.equal(oldest.days[0].inArchive, false);
  assert.equal(oldest.days[2].inArchive, true);
  assert.equal(oldest.days[3].intel, null);
  assert.equal(oldest.nextUrl, "/weekly/2026-01-05/");
  assert.equal(summary.asOf, "2026-01-16");
});

test("canonical distinct techniques, duplicate contexts and earlier archive appearance are counted once", () => {
  const dates = ["2025-12-22", "2025-12-29", "2026-01-05", "2026-01-06", "2026-01-12"];
  const c = [
    citation(dates[0], "T1059.001"),
    citation(dates[1], "T1059.003"),
    citation(dates[2], "T1059.001"),
    citation(dates[2], "T1059.001"),
    citation(dates[2], "T1059.001", "B"),
    citation(dates[3], "T1059.001"),
    citation(dates[3], "T1059.004"),
    citation("2026-01-07", "T1059.006"), // no published Hunting edition
    citation("not-a-date", "T1059.007"),
    { ...citation(dates[3], "T1059.008"), section: "intel" },
  ];
  const result = buildWeeklySummaries({briefings: editions(dates), citations: c});
  const week = get(result, "2026-01-05");
  assert.deepEqual(week.metrics, { techniques: 2, citations: 4, newTechniques: 1, queries: null });
  const returned = week.techniques.find(technique => technique.id === "T1059.001");
  assert.equal(returned.isNew, false); // absent in prior week, but earlier archive appearance
  assert.equal(returned.firstDate, "2025-12-22");
  assert.equal(returned.sources.length, 3);
  assert.deepEqual(returned.sources.map(source => source.url), [
    "/hunting/2026-01-05/#A", "/hunting/2026-01-05/#B", "/hunting/2026-01-06/#A",
  ]);
  assert.equal(week.techniques.find(technique => technique.id === "T1059.004").isNew, true);
});

test("comparable archived weekday schedules allow changes (including techniques absent this week)", () => {
  const priorDates = weekdays("2025-12-29");
  const currentDates = weekdays("2026-01-05");
  const dates = [...priorDates, ...currentDates, "2026-01-12"];
  const index = queryIndex(dates);
  index.unavailable.push({date: currentDates[0], count: 2});
  const summary = buildWeeklySummaries({
    briefings: editions(dates),
    citations: [
      citation(priorDates[0], "T1059.001"), citation(priorDates[1], "T1059.003"),
      citation(currentDates[0], "T1059.001"), citation(currentDates[1], "T1059.001"),
    ],
    queryDates: dates, queryIndex: index,
  });
  const week = get(summary, "2026-01-05");
  assert.equal(week.fullInterval, true);
  assert.equal(week.comparable, true);
  assert.equal(week.queriesComparable, true);
  assert.equal(week.coverage.intel, "1111100");
  assert.equal(metric(week, "Distinct cited techniques").delta, -1);
  assert.equal(metric(week, "Technique citations").delta, 0);
  assert.deepEqual(week.techniqueChanges.map(({id, current, previous, delta}) => [id, current, previous, delta]), [
    ["T1059.001", 2, 1, 1], ["T1059.003", 0, 1, -1],
  ]);
  assert.equal(week.metrics.queries, 7);
  assert.equal(metric(week, "Published query files").delta, 2);
  assert.equal(week.days[0].queryCount, 3);
  assert.equal(week.days[5].queryCount, null);
  assert.equal(week.days[5].inArchive, true);
  assert.equal(summary.weeks[0].comparable, false);
});

test("missing or shifted editions block comparison even when total availability matches", () => {
  const priorDates = weekdays("2025-12-29");
  const currentDates = weekdays("2026-01-05");
  const dates = [...priorDates, ...currentDates, "2026-01-12"];
  const briefings = editions(dates).filter(briefing => !(briefing.section === "intel" && briefing.date === currentDates[2]));
  briefings.push(edition("intel", "2026-01-10"));
  const result = buildWeeklySummaries({briefings, citations: []});
  const week = get(result, "2026-01-05");
  assert.equal(week.coverageCount.intel, 5);
  assert.equal(week.coverage.intel, "1101110");
  assert.equal(week.comparable, false);
  assert.equal(week.days[2].intel, null);
  assert.equal(week.days[2].hunting.date, currentDates[2]);
  assert.equal(week.metrics.techniques, 0); // observed zero mappings in actual editions
  assert.equal(metric(week, "Distinct cited techniques").delta, null);
  assert.deepEqual(week.techniqueChanges, []);
});

test("missing query directory makes only the query delta unavailable; observed empty folder is zero", () => {
  const priorDates = weekdays("2025-12-29");
  const currentDates = weekdays("2026-01-05");
  const dates = [...priorDates, ...currentDates, "2026-01-12"];
  const available = dates.filter(date => date !== currentDates[2]);
  const data = buildWeeklySummaries({briefings: editions(dates), citations: [],
    queryDates: available, queryIndex: queryIndex(available.filter(date => date !== currentDates[0]))});
  const week = get(data, "2026-01-05");
  assert.equal(week.comparable, true);
  assert.equal(week.queriesComparable, false);
  assert.equal(week.days[0].queryCount, 0);
  assert.equal(week.days[2].queryCount, null);
  assert.equal(metric(week, "Published query files").delta, null);
  assert.equal(metric(week, "Technique citations").delta, 0);
});

test("editionless gaps have unavailable metrics instead of inferred zero; empty archive yields no pages", () => {
  const input = {briefings: [edition("intel", "2025-12-29"), edition("hunting", "2026-01-12")], citations: []};
  const data = buildWeeklySummaries(input);
  const gap = get(data, "2026-01-05");
  assert.equal(gap.fullInterval, true);
  assert.equal(gap.coverageCount.intel, 0);
  assert.equal(gap.coverageCount.hunting, 0);
  assert.deepEqual(gap.metrics, {techniques: null, citations: null, newTechniques: null, queries: null});
  assert.equal(gap.comparable, false);
  assert.deepEqual(buildWeeklySummaries({briefings: [], citations: []}), { archiveStart: null, asOf: null, weeks: [] });
});

test("repository loader preserves source links and untagged query counts deterministically", t => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "weekly-test-"));
  t.after(() => fs.rmSync(rootDir, {recursive: true, force: true}));
  for (const section of ["intel", "hunting", "queries/2026-01-05"]) fs.mkdirSync(path.join(rootDir, section), {recursive: true});
  fs.writeFileSync(path.join(rootDir, "hunting/2026-01-05.md"), "**Hunting sample**\n\n**Top line:** Existing [source](https://example.test/) text.\n\n**1. Defensive hunt description**\n- **ATT&CK:** T1059.001; T1059.001\n");
  fs.writeFileSync(path.join(rootDir, "intel/2026-01-05.md"), "**Intel sample**\n\n**Top line:** <script>literal</script>\n");
  fs.writeFileSync(path.join(rootDir, "queries/2026-01-05/query.esql"), "// Hunt: test\n// Date: 2026-01-05\n// ATT&CK: T1059.001\n// Briefing: hunting/2026-01-05.md\nFROM logs-*\n");
  fs.writeFileSync(path.join(rootDir, "queries/2026-01-05/no-metadata.kql"), "DeviceEvents");
  fs.writeFileSync(path.join(rootDir, "queries/2026-01-05/ignore.txt"), "not a query");
  const a = loadWeeklySummaries(rootDir);
  const b = loadWeeklySummaries(rootDir);
  assert.deepEqual(a, b);
  const day = a.weeks[0].days[0];
  assert.equal(day.hunting.topline, "Existing source text.");
  assert.equal(day.intel.topline, "<script>literal</script>");
  assert.equal(day.queryCount, 2);
  assert.equal(day.unavailableCount, 1);
  assert.equal(day.queries[0].file, "query.esql");
  assert.equal(day.queries[0].libraryUrl, queryDetailUrl(day.date, day.queries[0].file));
  assert.match(day.queries[0].url, /^https:\/\/github\.com\/jhuntinfosec\/thrunterdaily\/blob\/main\/queries\//);
  assert.equal(a.weeks[0].metrics.citations, 1);
  assert.match(a.weeks[0].techniques[0].sources[0].url, /^\/hunting\/2026-01-05\/#/);
});

test("actual archive weekly counts match existing ATT&CK heatmap aggregation for identical intervals", () => {
  const rootDir = path.join(__dirname, "..");
  const summary = loadWeeklySummaries(rootDir);
  const citations = loadAttackCitations({rootDir, sections:["hunting"]});
  for (const week of summary.weeks) {
    if (!week.coverageCount.hunting) continue;
    const expected = buildHeatmap(citations, {asOf:week.end, days:7, source:"hunting"});
    assert.equal(week.metrics.techniques, expected.techniqueCount);
    assert.equal(week.metrics.citations, expected.citationCount);
    assert.equal(week.metrics.newTechniques, expected.firstSeenCount);
  }
});

test("weekly HTML escapes report excerpts, titles, citation contexts and query metadata", () => {
  // Nunjucks is Eleventy's locked template engine; disable automatic escaping in
  // this test to require the explicit escapes within the weekly template.
  const nunjucksPath = require.resolve("nunjucks", {paths: [path.dirname(require.resolve("@11ty/eleventy"))]});
  const nunjucks = require(nunjucksPath);
  const renderer = new nunjucks.Environment(null, {autoescape: false});
  const template = fs.readFileSync(path.join(__dirname, "../src/weekly/week.njk"), "utf8").replace(/^---[\s\S]*?---\r?\n/, "");
  const date = "2026-01-05";
  const payload = "<script>weekly-provenance</script>";
  const summary = buildWeeklySummaries({
    briefings: [{...edition("hunting", date), title: payload, topline: payload}],
    citations: [citation(date, "T1059.001", payload)],
    queryDates: [date], queryIndex: {
      available: true, records: [{date, title: payload, file: payload + ".esql", url: "https://example.test/query.esql"}], unavailable: [],
    },
  });
  // Real extraction generates only sanitized heading anchors.
  summary.weeks[0].techniques[0].sources[0].url = "/hunting/2026-01-05/#context";
  const html = renderer.renderString(template, {week: summary.weeks[0], weekly: summary});
  assert.ok(!html.includes(payload));
  assert.ok((html.match(/&lt;script&gt;weekly-provenance&lt;\/script&gt;/g) || []).length >= 5);
  assert.match(html, /href="\/queries\/\?from=2026-01-05&amp;to=2026-01-05"/);
  assert.match(html, /href="https:\/\/example.test\/query.esql"/);
});
