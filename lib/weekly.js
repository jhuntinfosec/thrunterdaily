const fs = require("node:fs");
const path = require("node:path");
const { extractTitle, stripMarkdownInline, listBriefingFiles, loadAttackCitations } = require("./attack-extract");
const { addDays, dedupeCitations } = require("./attack-heatmap");
const { resolveTechnique } = require("./attack-catalog");
const { loadHuntQueryIndex } = require("./attack-queries");
const { queryDetailUrl } = require("./query-paths");

const SECTIONS = ["intel", "hunting"];
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const REPO = "https://github.com/jhuntinfosec/thrunterdaily";

function isDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function weekStart(date) {
  const weekday = new Date(date + "T00:00:00Z").getUTCDay();
  return addDays(date, -((weekday + 6) % 7));
}

function topline(raw) {
  const match = raw.match(/\*\*Top line:\*\*\s*([\s\S]*?)(?:\r?\n\r?\n|\r?\n\*\*|$)/i);
  if (!match) return "";
  const text = stripMarkdownInline(match[1]);
  return text.length > 420 ? text.slice(0, 417).trim() + "…" : text;
}

function loadWeeklyBriefings(rootDir) {
  return SECTIONS.flatMap(section => {
    const dir = path.join(rootDir, section);
    return listBriefingFiles(dir).flatMap(name => {
      const date = name.slice(0, -3);
      if (!isDate(date)) return [];
      const raw = fs.readFileSync(path.join(dir, name), "utf8");
      return [{section, date, title: extractTitle(raw), topline: topline(raw), url: `/${section}/${date}/`}];
    });
  });
}

function queryDirectoryDates(rootDir) {
  const dir = path.join(rootDir, "queries");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && isDate(entry.name))
    .map(entry => entry.name).sort();
}

function indexByDate(records) {
  const byDate = new Map();
  for (const record of records) {
    if (!byDate.has(record.date)) byDate.set(record.date, []);
    byDate.get(record.date).push(record);
  }
  return byDate;
}

function buildWeeklySummaries({ briefings, citations, queryIndex = { available: false, records: [], unavailable: [] }, queryDates = [] }) {
  const editions = new Map(SECTIONS.map(section => [section, new Map()]));
  for (const briefing of briefings) {
    if (isDate(briefing.date) && editions.has(briefing.section)) {
      editions.get(briefing.section).set(briefing.date, briefing);
    }
  }
  const editionDates = [...new Set(SECTIONS.flatMap(section => [...editions.get(section).keys()]))].sort();
  const archiveStart = editionDates[0] || null;
  const asOf = editionDates.at(-1) || null;
  if (!archiveStart) return { archiveStart, asOf, weeks: [] };

  // Same extraction and canonical deduplication as the ATT&CK dashboard.
  // No techniques are inferred from text outside tagged Hunting citations.
  const unique = dedupeCitations(citations.filter(citation =>
    citation.section === "hunting" && editions.get("hunting").has(citation.date)
  ));
  const firstDates = new Map();
  for (const citation of unique) {
    const first = firstDates.get(citation.id);
    if (!first || citation.date < first) firstDates.set(citation.id, citation.date);
  }
  const byDate = indexByDate(unique);
  const queryRecords = indexByDate(queryIndex.records || []);
  const unavailable = new Map((queryIndex.unavailable || []).map(row => [row.date, row.count]));
  const queryDays = new Set(queryDates);
  const weeks = [];
  for (let start = weekStart(archiveStart); start <= asOf; start = addDays(start, 7)) {
    const end = addDays(start, 6);
    const fullInterval = start >= archiveStart && end <= asOf;
    const days = WEEKDAYS.map((weekday, index) => {
      const date = addDays(start, index);
      const inArchive = date >= archiveStart && date <= asOf;
      const intel = editions.get("intel").get(date) || null;
      const hunting = editions.get("hunting").get(date) || null;
      const queryAvailable = inArchive && queryIndex.available && queryDays.has(date);
      const queries = queryAvailable ? (queryRecords.get(date) || []).map(query => ({
        ...query, libraryUrl: queryDetailUrl(date, query.file),
      })) : [];
      const unavailableCount = queryAvailable ? unavailable.get(date) || 0 : 0;
      return {
        weekday, date, inArchive, intel, hunting, queryAvailable, queries, unavailableCount,
        queryCount: queryAvailable ? queries.length + unavailableCount : null,
        queryUrl: queryAvailable ? `${REPO}/tree/main/queries/${date}` : null,
      };
    });

    const coverage = Object.fromEntries(SECTIONS.map(section => [
      section, days.map(day => day[section] ? "1" : "0").join(""),
    ]));
    const coverageCount = Object.fromEntries(SECTIONS.map(section => [
      section, days.filter(day => day[section]).length,
    ]));
    const queryCoverage = days.map(day => day.queryAvailable ? "1" : "0").join("");
    const queryDayCount = days.filter(day => day.queryAvailable).length;
    const byTechnique = new Map();
    const thisWeekCitations = days.flatMap(day => byDate.get(day.date) || []);
    for (const citation of thisWeekCitations) {
      if (!byTechnique.has(citation.id)) byTechnique.set(citation.id, []);
      byTechnique.get(citation.id).push(citation);
    }
    const techniques = [...byTechnique].map(([id, sources]) => ({
      id, name: resolveTechnique(id).name, citationCount: sources.length,
      firstDate: firstDates.get(id), isNew: firstDates.get(id) >= start,
      sources: sources.map(source => ({ date: source.date, context: source.context, url: source.url })),
    })).sort((a, b) => b.citationCount - a.citationCount || a.id.localeCompare(b.id));

    const metrics = {
      techniques: coverageCount.hunting ? techniques.length : null,
      citations: coverageCount.hunting ? thisWeekCitations.length : null,
      newTechniques: coverageCount.hunting ? techniques.filter(technique => technique.isNew).length : null,
      queries: queryDayCount ? days.reduce((sum, day) => sum + (day.queryCount ?? 0), 0) : null,
    };

    const prior = weeks.at(-1);
    let comparisonReason = "";
    if (!prior) comparisonReason = "No prior calendar week in the archive.";
    else if (!fullInterval || !prior.fullInterval) comparisonReason = "One or both weeks fall partly outside the archive date bounds.";
    else if (SECTIONS.some(section => !coverageCount[section] || coverage[section] !== prior.coverage[section])) {
      comparisonReason = "Edition availability differs by weekday, or a section has no editions in one of the weeks.";
    }
    const comparable = !comparisonReason;
    const queriesComparable = comparable && queryDayCount > 0 && queryCoverage === prior.queryCoverage;
    const metricsRows = [
      ["Hunting editions", coverageCount.hunting, prior?.coverageCount.hunting, comparable],
      ["Intel editions", coverageCount.intel, prior?.coverageCount.intel, comparable],
      ["Distinct cited techniques", metrics.techniques, prior?.metrics.techniques, comparable],
      ["Technique citations", metrics.citations, prior?.metrics.citations, comparable],
      ["First archive appearances", metrics.newTechniques, prior?.metrics.newTechniques, comparable],
      ["Published query files", metrics.queries, prior?.metrics.queries, queriesComparable],
    ].map(([label, value, priorValue, canCompare]) => {
      const comparableValues = canCompare && value != null && priorValue != null;
      return { label, value, priorValue: comparableValues ? priorValue : null, delta: comparableValues ? value - priorValue : null };
    });
    const techniqueChanges = comparable ? (() => {
      const currentCounts = new Map(techniques.map(technique => [technique.id, technique.citationCount]));
      const priorCounts = new Map(prior.techniques.map(technique => [technique.id, technique.citationCount]));
      return [...new Set([...currentCounts.keys(), ...priorCounts.keys()])].map(id => {
        const current = currentCounts.get(id) || 0;
        const previous = priorCounts.get(id) || 0;
        return { id, name: resolveTechnique(id).name, current, previous, delta: current - previous };
      }).filter(technique => technique.delta !== 0)
        .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.id.localeCompare(b.id));
    })() : [];
    const week = {
      start, end, url: `/weekly/${start}/`, fullInterval, isLatest: false, days, techniques, metrics,
      queryFrom: start < archiveStart ? archiveStart : start, queryTo: end > asOf ? asOf : end,
      coverage, coverageCount, queryCoverage, queryDayCount, comparisonReason, comparable, queriesComparable,
      metricsRows, techniqueChanges, leadingChanges: techniqueChanges.slice(0, 10), prevUrl: prior?.url || null, nextUrl: null,
    };
    if (prior) prior.nextUrl = week.url;
    weeks.push(week);
  }
  weeks.at(-1).isLatest = true;
  return { archiveStart, asOf, weeks: weeks.reverse() };
}

function loadWeeklySummaries(rootDir) {
  return buildWeeklySummaries({
    briefings: loadWeeklyBriefings(rootDir),
    citations: loadAttackCitations({ rootDir, sections: ["hunting"] }),
    queryIndex: loadHuntQueryIndex(rootDir),
    queryDates: queryDirectoryDates(rootDir),
  });
}

module.exports = { isDate, weekStart, buildWeeklySummaries, loadWeeklySummaries };
