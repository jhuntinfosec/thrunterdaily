// Advisory only: explicit vendor-style cluster identifiers, not automatic entity
// extraction or attribution. Keep the families intentionally narrow.
const CLUSTER_ID_RE = /(?<![\p{L}\p{N}_-])(?:CL-(?:CRI|UNK|STA)-\d{4}|O-UNC-\d{2,4}|UNC\d{2,5}|APT\d{1,4}|UAT-?\d{2,5}|Storm-\d{4}|UAC-\d{4})(?![\p{L}\p{N}_-])/giu;

function findUnreviewedActorLabels(docs, index, { all = false } = {}) {
  const known = new Set(index.entities.filter(e => e.type === "actor")
    .flatMap(e => [e.name, ...e.aliases.map(a => a.name)])
    .map(name => name.toUpperCase()));
  const latest = new Map();
  for (const doc of docs.values()) {
    if (!latest.has(doc.section) || latest.get(doc.section) < doc.date) latest.set(doc.section, doc.date);
  }
  const found = new Map();
  for (const [briefing, doc] of docs) {
    if (!all && doc.date !== latest.get(doc.section)) continue;
    for (const block of doc.blocks) {
      for (const match of block.text.matchAll(CLUSTER_ID_RE)) {
        const name = match[0].toUpperCase();
        if (known.has(name)) continue;
        if (!found.has(name)) found.set(name, new Map());
        const locations = found.get(name);
        // Deduplicate repeat mentions: first visible text occurrence per briefing.
        if (!locations.has(briefing)) locations.set(briefing, block.start + 1);
      }
    }
  }
  return [...found].sort(([a], [b]) => a.localeCompare(b, "en")).map(([name, locations]) => ({
    name,
    locations: [...locations].sort(([a], [b]) => a.localeCompare(b, "en"))
      .map(([briefing, line]) => ({ briefing, line })),
  }));
}

function formatCoverageWarnings(candidates) {
  return candidates.map(({ name, locations }) =>
    `[entity coverage] Review candidate ${name}: ${locations.map(({ briefing, line }) => `${briefing}:${line}`).join(", ")} (not automatically indexed or attributed)`);
}

module.exports = { findUnreviewedActorLabels, formatCoverageWarnings };
