const fs = require("node:fs");
const path = require("node:path");
const { parseQueryHeader } = require("./attack-queries");
const { queryDetailUrl, validDate } = require("./query-paths");

function safeSource(value) {
  try {
    const url = new URL(value);
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password && !/\s/.test(value)) return value;
  } catch { /* not a URL */ }
  return null;
}

function metadata(raw, date, file, briefingExists) {
  const fields = {};
  const sources = new Set();
  const platforms = new Map();
  const header = raw.replace(/^\uFEFF/, "");
  for (const line of header.split(/\r?\n/)) {
    if (!line.startsWith("//")) break;
    const field = line.match(/^\/\/\s*(Hunt|Date|Briefing|Source|Platforms?):\s*(.*?)\s*$/);
    if (!field || !field[2]) continue;
    const [, key, value] = field;
    if (key === "Source") {
      const url = safeSource(value);
      if (url) sources.add(url);
    } else if (key === "Platform" || key === "Platforms") {
      for (const platform of value.split(/[,;]/).map(part => part.trim()).filter(Boolean)) {
        const id = platform.toLowerCase();
        if (id !== "unknown" && !platforms.has(id)) platforms.set(id, platform);
      }
    } else {
      // Conflicting singleton metadata is not evidence of a match.
      fields[key] = fields[key] === undefined || fields[key] === value ? value : null;
    }
  }
  const verifiedBriefing = fields.Briefing === `hunting/${date}.md` && briefingExists && fields.Date === date;
  const association = verifiedBriefing && fields.Hunt ? parseQueryHeader(header, date, briefingExists) : null;
  const techniques = association?.techniques || [];
  return {
    title: fields.Hunt || file,
    briefingUrl: verifiedBriefing ? `/hunting/${date}/` : null,
    techniques,
    // Canonical mappings let the ATT&CK dashboard deep-link to a filtered list;
    // retain the cited ID in metadata and allow searching/filtering either ID.
    techniqueIds: [...new Set(techniques.flatMap(({ id, citedId }) => [id, citedId]))].sort(),
    sources: [...sources],
    platforms: [...platforms].sort(([a], [b]) => a.localeCompare(b, "en")).map(([id, label]) => ({ id, label })),
  };
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

// Lightweight, presentation-only highlighting. Never parse, translate,
// rewrite, execute or evaluate query text. Every token is HTML escaped.
function highlightQuery(raw) {
  const tokens = /\/\/[^\r\n]*|"""[\s\S]*?"""|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\b(?:FROM|WHERE|EVAL|KEEP|DROP|SORT|LIMIT|STATS|BY|AS|IN|LIKE|RLIKE|AND|OR|NOT|IS|NULL|TRUE|FALSE|RENAME|DISSECT|GROK|MV_EXPAND|ENRICH|LOOKUP|JOIN|LET|PROJECT|EXTEND|SUMMARIZE|DISTINCT|HAS|CONTAINS|BETWEEN|TAKE|TOP|ORDER|ASC|DESC)\b|\b\d+(?:\.\d+)?\b/gi;
  let result = "";
  let pos = 0;
  for (const match of raw.matchAll(tokens)) {
    const token = match[0];
    const type = token.startsWith("//") ? "comment" : /^['"]/.test(token) ? "string" : /^\d/.test(token) ? "number" : "keyword";
    result += escapeHtml(raw.slice(pos, match.index)) + `<span class="query-token-${type}">${escapeHtml(token)}</span>`;
    pos = match.index + token.length;
  }
  return result + escapeHtml(raw.slice(pos));
}

function loadQueryLibrary(rootDir) {
  const directory = path.join(rootDir, "queries");
  const records = [];
  if (!fs.existsSync(directory)) return { records, techniqueIds: [], platforms: [] };
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const date = entry.name;
    if (!entry.isDirectory() || !validDate(date)) continue;
    const briefingExists = fs.existsSync(path.join(rootDir, "hunting", `${date}.md`));
    for (const file of fs.readdirSync(path.join(directory, date), { withFileTypes: true })) {
      const language = file.name.match(/\.(esql|kql)$/i)?.[1].toLowerCase();
      if (!file.isFile() || !language) continue;
      const bytes = fs.readFileSync(path.join(directory, date, file.name));
      const raw = bytes.toString("utf8");
      // Fail rather than silently serving altered text for a non-UTF-8 query.
      if (!Buffer.from(raw, "utf8").equals(bytes)) throw new Error(`Invalid UTF-8 query: ${date}/${file.name}`);
      const meta = metadata(raw, date, file.name, briefingExists);
      records.push({
        ...meta, date, file: file.name, language,
        url: queryDetailUrl(date, file.name),
        downloadUrl: `/queries/raw/${date}/${encodeURIComponent(file.name)}`,
        raw, highlighted: highlightQuery(raw),
        searchText: [meta.title, file.name, date, language, language === "esql" ? "ES|QL" : "KQL", ...meta.techniqueIds, ...meta.sources, ...meta.platforms.map(p => p.label), raw].join(" ").toLowerCase(),
      });
    }
  }
  records.sort((a, b) => b.date.localeCompare(a.date) || a.file.localeCompare(b.file, "en") || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  const techniqueIds = [...new Set(records.flatMap(row => row.techniqueIds))].sort();
  const platformOptions = new Map();
  for (const row of records) for (const platform of row.platforms) {
    if (!platformOptions.has(platform.id)) platformOptions.set(platform.id, platform.label);
  }
  const platforms = [...platformOptions].sort(([a], [b]) => a.localeCompare(b, "en")).map(([id, label]) => ({ id, label }));
  return { records, techniqueIds, platforms };
}

module.exports = { loadQueryLibrary, highlightQuery, metadata, validDate };
