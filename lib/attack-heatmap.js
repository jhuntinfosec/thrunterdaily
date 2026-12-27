const { catalog, OTHER_MATRIX_GROUPS, resolveTechnique } = require("./attack-catalog");

function parseIsoDate(isoDate) {
  const [year, month, day] = String(isoDate).split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function formatIsoDate(date) {
  return date.toISOString().slice(0, 10);
}

function addDays(isoDate, delta) {
  const date = parseIsoDate(isoDate);
  date.setUTCDate(date.getUTCDate() + delta);
  return formatIsoDate(date);
}

function isDated(date) {
  return typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)
    && Number.isFinite(parseIsoDate(date).getTime()) && formatIsoDate(parseIsoDate(date)) === date;
}

function latestDate(citations) {
  return citations.reduce((latest, citation) => {
    if (isDated(citation.date) && (!latest || citation.date > latest)) return citation.date;
    return latest;
  }, null);
}

function inInclusiveRange(date, start, end) {
  return date >= start && date <= end;
}

function windowRange(asOf, days) {
  if (!asOf) return { start: null, end: null };
  if (days == null) return { start: null, end: asOf };
  return { start: addDays(asOf, -(days - 1)), end: asOf };
}

function filterCitations(citations, { asOf, days } = {}) {
  const range = windowRange(asOf, days);
  return citations.filter((citation) => {
    if (!isDated(citation.date)) return false;
    if (range.end && citation.date > range.end) return false;
    if (range.start && citation.date < range.start) return false;
    return true;
  });
}

function citedIdsOf(citation) {
  if (Array.isArray(citation.citedIds) && citation.citedIds.length) return citation.citedIds;
  if (citation.citedId) return [citation.citedId];
  return citation.id ? [citation.id] : [];
}

function normalizeCitation(citation) {
  const citedId = citation.citedId || citation.id;
  const resolved = resolveTechnique(citedId);
  const mappedId =
    resolved.revoked && resolved.mappedId && resolved.mappedId !== citedId
      ? resolved.mappedId
      : citedId;
  return {
    ...citation,
    id: mappedId,
    citedId,
    citedIds: citedIdsOf({ ...citation, citedId }),
  };
}

function normalizeCitations(citations) {
  return citations.map(normalizeCitation);
}

function uniqueCitationKey(citation) {
  return `${citation.section}|${citation.date}|${citation.context}|${citation.id}`;
}

function dedupeCitations(citations) {
  const seen = new Map();
  const unique = [];
  for (const citation of normalizeCitations(citations)) {
    const key = uniqueCitationKey(citation);
    const existing = seen.get(key);
    if (existing) {
      const merged = new Set([...(existing.citedIds || []), ...(citation.citedIds || [])]);
      existing.citedIds = [...merged];
      existing.citedId = existing.citedIds[0];
      if (!existing.mapping && citation.mapping) existing.mapping = citation.mapping;
      continue;
    }
    seen.set(key, citation);
    unique.push(citation);
  }
  return unique;
}

function countByTechnique(citations) {
  const counts = new Map();
  for (const citation of citations) {
    counts.set(citation.id, (counts.get(citation.id) || 0) + 1);
  }
  return counts;
}

function citationsForTechnique(citations, techniqueId) {
  return citations
    .filter((citation) => citation.id === techniqueId)
    .map((citation) => ({
      date: citation.date,
      title: citation.title,
      context: citation.context,
      url: citation.url,
      section: citation.section,
      mapping: citation.mapping || "",
      citedId: citation.citedId || citation.id,
      citedIds: citedIdsOf(citation),
    }))
    .sort((a, b) => b.date.localeCompare(a.date) || a.context.localeCompare(b.context));
}

// Fixed citation counts: the same color has the same meaning in every window.
const HEAT_BANDS = [
  { level: 1, label: "1", max: 1 },
  { level: 2, label: "2–3", max: 3 },
  { level: 3, label: "4–7", max: 7 },
  { level: 4, label: "8–15", max: 15 },
  { level: 5, label: "16+", max: Infinity },
];

function heatLevel(count) {
  if (!count) return 0;
  return HEAT_BANDS.find((band) => count <= band.max).level;
}

function techniqueCell(id, count, citations, { includeCitations = true } = {}) {
  const technique = resolveTechnique(id);
  const cell = {
    id,
    name: technique.name,
    parent: technique.parent,
    parentName: technique.parentName,
    isSubtechnique: technique.isSubtechnique,
    matrix: technique.matrix,
    tactics: technique.tactics,
    tacticShortnames: technique.tacticShortnames,
    revoked: technique.revoked,
    deprecated: technique.deprecated,
    revokedBy: technique.revokedBy,
    mappedId: technique.mappedId,
    mappedName: technique.mappedName,
    url: technique.url,
    count,
  };
  if (includeCitations) cell.citations = citationsForTechnique(citations, id);
  return cell;
}

function countBriefings(citations) {
  if (citations.some((citation) => !citation.section)) return null;
  return new Set(citations.map((citation) => JSON.stringify([citation.section, citation.date]))).size;
}

function buildHeatmap(citations, { asOf, days, includeCitations = true } = {}) {
  const unique = dedupeCitations(citations);
  const windowCitations = filterCitations(unique, { asOf, days });
  const range = windowRange(asOf, days);
  const firstDates = new Map();
  for (const citation of unique) {
    if (!isDated(citation.date)) continue;
    if (!firstDates.has(citation.id) || citation.date < firstDates.get(citation.id)) {
      firstDates.set(citation.id, citation.date);
    }
  }
  const counts = countByTechnique(windowCitations);
  const maxCount = Math.max(0, ...counts.values());
  const cells = [...counts.entries()]
    .map(([id, count]) => {
      const cell = techniqueCell(id, count, windowCitations, { includeCitations });
      cell.level = heatLevel(count);
      cell.firstSeen = firstDates.get(id);
      cell.briefingCount = countBriefings(windowCitations.filter((citation) => citation.id === id));
      return cell;
    })
    .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));

  const tactics = catalog.tactics.map((tactic) => ({
    ...tactic,
    techniques: cells
      .filter((cell) => cell.matrix === "enterprise" && cell.tactics.includes(tactic.id))
      .sort((a, b) => a.id.localeCompare(b.id)),
  }));

  const other = OTHER_MATRIX_GROUPS.map((group) => ({
    ...group,
    techniques: cells
      .filter((cell) => cell.matrix === group.matrix)
      .sort((a, b) => a.id.localeCompare(b.id)),
  }));

  return {
    asOf,
    days: days == null ? "all" : days,
    citationCount: windowCitations.length,
    techniqueCount: cells.length,
    briefingCount: countBriefings(windowCitations),
    firstSeenCount: cells.filter((cell) => cell.firstSeen &&
      (!range.start || cell.firstSeen >= range.start) &&
      (!range.end || cell.firstSeen <= range.end)).length,
    maxCount,
    tactics,
    other,
    techniques: cells,
  };
}

function weeklyBuckets(asOf, weekCount = 8) {
  const buckets = [];
  for (let i = weekCount - 1; i >= 0; i -= 1) {
    const end = addDays(asOf, -(i * 7));
    const start = addDays(end, -6);
    buckets.push({ start, end, label: end });
  }
  return buckets;
}

function weeklyCounts(citations, techniqueId, asOf, weekCount = 8) {
  return weeklyBuckets(asOf, weekCount).map((bucket) => ({
    ...bucket,
    count: citations.filter(
      (citation) =>
        citation.id === techniqueId && inInclusiveRange(citation.date, bucket.start, bucket.end)
    ).length,
  }));
}

function buildEmergingTtps(citations, { asOf, weekCount = 8 } = {}) {
  const resolvedAsOf = asOf || latestDate(citations);
  if (!resolvedAsOf) {
    return {
      asOf: null,
      currentWindow: null,
      previousWindow: null,
      techniques: [],
    };
  }

  const unique = dedupeCitations(citations).filter((citation) => isDated(citation.date));
  const currentWindow = windowRange(resolvedAsOf, 7);
  const previousWindow = {
    start: addDays(resolvedAsOf, -13),
    end: addDays(resolvedAsOf, -7),
  };

  const current = unique.filter((citation) =>
    inInclusiveRange(citation.date, currentWindow.start, currentWindow.end)
  );
  const previous = unique.filter((citation) =>
    inInclusiveRange(citation.date, previousWindow.start, previousWindow.end)
  );
  const priorArchive = unique.filter((citation) => citation.date < currentWindow.start);

  const currentCounts = countByTechnique(current);
  const previousCounts = countByTechnique(previous);
  const priorIds = new Set(priorArchive.map((citation) => citation.id));
  const ids = new Set([...currentCounts.keys(), ...previousCounts.keys()]);

  const techniques = [...ids]
    .map((id) => {
      const currentCount = currentCounts.get(id) || 0;
      const previousCount = previousCounts.get(id) || 0;
      const delta = currentCount - previousCount;
      const isNew = currentCount > 0 && !priorIds.has(id);
      const rising = currentCount > previousCount;
      const technique = resolveTechnique(id);
      return {
        id,
        name: technique.name,
        parent: technique.parent,
        parentName: technique.parentName,
        matrix: technique.matrix,
        tactics: technique.tactics,
        mappedId: technique.mappedId,
        mappedName: technique.mappedName,
        revoked: technique.revoked,
        url: technique.url,
        currentCount,
        previousCount,
        delta,
        isNew,
        rising,
        sparkline: weeklyCounts(unique, id, resolvedAsOf, weekCount).map((bucket) => bucket.count),
        sparkMax: Math.max(
          1,
          ...weeklyCounts(unique, id, resolvedAsOf, weekCount).map((bucket) => bucket.count)
        ),
        citations: citationsForTechnique(current, id),
      };
    })
    .filter((technique) => technique.isNew || technique.rising)
    .sort((a, b) => {
      if (a.isNew !== b.isNew) return a.isNew ? -1 : 1;
      if (b.delta !== a.delta) return b.delta - a.delta;
      if (b.currentCount !== a.currentCount) return b.currentCount - a.currentCount;
      return a.id.localeCompare(b.id);
    });

  return {
    asOf: resolvedAsOf,
    currentWindow,
    previousWindow,
    techniques,
  };
}

function slimCitation(citation) {
  return {
    id: citation.id,
    citedId: citation.citedId || citation.id,
    citedIds: citedIdsOf(citation),
    date: citation.date,
    title: citation.title,
    context: citation.context,
    mapping: citation.mapping || "",
    url: citation.url,
    section: citation.section,
  };
}

function buildAttackView(citations, options = {}) {
  const asOf = options.asOf || latestDate(citations);
  const deduped = dedupeCitations(citations).map(slimCitation);
  const unique = deduped.filter((citation) => isDated(citation.date));
  const archiveStart = options.archiveStart || unique.reduce((first, citation) =>
    !first || citation.date < first ? citation.date : first, null);
  const windows = Object.fromEntries([7, 30, 90, "all"].map((key) => {
    const days = key === "all" ? null : key;
    const range = windowRange(asOf, days);
    const heatmap = buildHeatmap(unique, { asOf, days });
    const previousEnd = days != null && range.start ? addDays(range.start, -1) : null;
    const previousStart = previousEnd ? addDays(previousEnd, -(days - 1)) : null;
    // Do not treat the period before the first archived briefing as zero activity.
    const comparisonAvailable = Boolean(previousStart && archiveStart && archiveStart <= previousStart);
    const previousCounts = comparisonAvailable
      ? countByTechnique(filterCitations(unique, { asOf: previousEnd, days })) : null;
    for (const technique of heatmap.techniques) {
      technique.previousCount = previousCounts ? previousCounts.get(technique.id) || 0 : null;
      technique.delta = technique.previousCount == null ? null : technique.count - technique.previousCount;
    }
    return [key, { ...heatmap,
      start: days == null ? archiveStart : range.start, end: range.end,
      comparison: { start: previousStart, end: previousEnd, available: comparisonAvailable } }];
  }));
  return {
    asOf,
    archiveStart,
    undatedCitationCount: deduped.length - unique.length,
    citationCount: unique.length,
    techniqueCount: new Set(unique.map((citation) => citation.id)).size,
    briefingCount: countBriefings(unique),
    emerging: buildEmergingTtps(unique, { asOf }),
    windows,
    citations: unique,
  };
}

function buildClientPayload(view) {
  const slimWindow = (heatmap) => ({
    asOf: heatmap.asOf,
    days: heatmap.days,
    start: heatmap.start,
    end: heatmap.end,
    citationCount: heatmap.citationCount,
    techniqueCount: heatmap.techniqueCount,
    briefingCount: heatmap.briefingCount,
    firstSeenCount: heatmap.firstSeenCount,
    comparison: heatmap.comparison,
    maxCount: heatmap.maxCount,
    tactics: heatmap.tactics.map((tactic) => ({
      id: tactic.id,
      name: tactic.name,
      shortname: tactic.shortname,
      techniques: tactic.techniques.map(({ citations, ...cell }) => cell),
    })),
    other: heatmap.other.map((group) => ({
      id: group.id,
      name: group.name,
      matrix: group.matrix,
      techniques: group.techniques.map(({ citations, ...cell }) => cell),
    })),
    techniques: heatmap.techniques.map(({ citations, ...cell }) => cell),
  });

  return {
    asOf: view.asOf,
    enterpriseVersion: catalog.enterpriseVersion,
    archiveStart: view.archiveStart,
    undatedCitationCount: view.undatedCitationCount,
    citations: view.citations,
    queryIndex: view.queryIndex,
    windows: {
      7: slimWindow(view.windows[7]),
      30: slimWindow(view.windows[30]),
      90: slimWindow(view.windows[90]),
      all: slimWindow(view.windows.all),
    },
  };
}

module.exports = {
  addDays,
  latestDate,
  windowRange,
  filterCitations,
  dedupeCitations,
  normalizeCitations,
  heatLevel,
  HEAT_BANDS,
  buildHeatmap,
  weeklyBuckets,
  weeklyCounts,
  buildEmergingTtps,
  buildAttackView,
  buildClientPayload,
};
