const fs = require("node:fs");
const path = require("node:path");
const MarkdownIt = require("markdown-it");
const { addHeadingAnchors, collectHeadingAnchors } = require("./heading-anchors");
const { extractCitationsFromMarkdown, extractTitle, listBriefingFiles } = require("./attack-extract");

const md = new MarkdownIt({ html: false, linkify: false, typographer: false });
const TECHNIQUE_RE = /(?<![\w.])T\d{4}(?:\.\d{3})?(?!\w|[./]\d)/g;
const CVE_RE = /(?<![\p{L}\p{N}_-])CVE-\d{4}-\d{4,}(?![\p{L}\p{N}_-])/giu;
const ENTITY_TYPES = new Set(["actor", "malware"]);
const TYPE_LABELS = { actor: "Threat actor", malware: "Malware", cve: "CVE" };
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const sortText = (a, b) => a.localeCompare(b, "en");

function validDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function safeSource(url) {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return false;
  try {
    const parsed = new URL(url);
    return ["http:", "https:"].includes(parsed.protocol) && !parsed.username && !parsed.password;
  } catch { return false; }
}

function uniqueSources(sources) {
  return [...new Set(sources)].sort(sortText);
}

// Only rendered inline text (including inline code), never fenced code or URL
// destinations, counts as a mention. Each block keeps its own citations.
function parseBlocks(raw) {
  return md.parse(raw, {}).filter((token) => token.type === "inline" && token.map).map((token) => {
    const text = token.children.map((child) => {
      if (["text", "code_inline", "image"].includes(child.type)) return child.content;
      if (["softbreak", "hardbreak"].includes(child.type)) return " ";
      return "";
    }).join("").replace(/\s+/g, " ").trim();
    const sources = token.children.filter((child) => child.type === "link_open")
      .map((child) => child.attrGet("href")).filter(safeSource);
    return { text, sources: uniqueSources(sources), start: token.map[0], end: token.map[1] };
  });
}

function excerpt(text, needle) {
  const at = text.toLowerCase().indexOf(needle.toLowerCase());
  const start = Math.max(0, at - 75);
  const end = Math.min(text.length, Math.max(start + 260, at + needle.length));
  return `${start ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}

function loadDocuments(rootDir) {
  const docs = new Map();
  for (const section of ["intel", "hunting"]) {
    const dir = path.join(rootDir, section);
    for (const file of listBriefingFiles(dir)) {
      const date = file.slice(0, -3);
      if (!validDate(date)) continue;
      const raw = fs.readFileSync(path.join(dir, file), "utf8");
      const url = `/${section}/${date}/`;
      docs.set(`${section}/${file}`, { section, date, raw, url, title: extractTitle(raw), blocks: parseBlocks(raw) });
    }
  }
  return docs;
}

function makeEntity(type, id, name) {
  return { type, typeLabel: TYPE_LABELS[type], id, name, url: `/entities/${type}/${id}/`, aliases: [], appearances: [] };
}

function addAppearance(entity, doc, observation) {
  let appearance = entity.appearances.find((item) => item.url === doc.url);
  if (!appearance) {
    appearance = { section: doc.section, date: doc.date, title: doc.title, url: doc.url, observations: [] };
    entity.appearances.push(appearance);
  }
  // Within one edition, identical excerpts and sources do not inflate counts.
  if (!appearance.observations.some((item) => JSON.stringify(item) === JSON.stringify(observation))) {
    appearance.observations.push(observation);
  }
}

function cveEntities(docs) {
  const entities = new Map();
  for (const doc of docs.values()) {
    for (const block of doc.blocks) {
      const ids = [...new Set((block.text.match(CVE_RE) || []).map((id) => id.toUpperCase()))];
      for (const id of ids) {
        if (!entities.has(id)) entities.set(id, makeEntity("cve", id.toLowerCase(), id));
        addAppearance(entities.get(id), doc, {
          evidence: excerpt(block.text, id), sources: block.sources, sourceKind: "Links in the same text block (context, not independent verification)",
          kind: "Exact identifier mention", url: doc.url, techniques: [], hunt: false,
        });
      }
    }
  }
  return [...entities.values()];
}

function phrasePresent(text, phrase) {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "iu").test(text);
}

function validateMention(doc, entity, mention) {
  if (!doc || !mention || typeof mention.evidence !== "string" || !mention.evidence.trim()) return null;
  if (!phrasePresent(mention.evidence, entity.name)) return null;
  if (!Array.isArray(mention.sources) || !mention.sources.length || !mention.sources.every(safeSource)) return null;
  let blocks = doc.blocks;
  let anchor = null;
  if (mention.heading) {
    if (doc.section !== "hunting") return null;
    const headings = collectHeadingAnchors(doc.raw);
    const matches = headings.filter((h) => h.text === mention.heading);
    if (matches.length !== 1) return null;
    anchor = matches[0];
    const next = headings.find((h) => h.line > anchor.line);
    // Confirm the actual rendered briefing contains the deep link.
    if (!addHeadingAnchors(md.render(doc.raw), doc.raw).includes(`id="${anchor.slug}"`)) return null;
    blocks = blocks.filter((block) => block.start >= anchor.line && (!next || block.start < next.line));
  }
  const evidenceMatches = blocks.filter((block) => block.text.includes(mention.evidence));
  if (evidenceMatches.length !== 1) return null;
  const evidenceBlock = evidenceMatches[0];
  const availableSources = uniqueSources((anchor ? blocks : [evidenceBlock]).flatMap((block) => block.sources));
  if (!mention.sources.every((source) => availableSources.includes(source))) return null;
  if (mention.hunt && (!anchor || !blocks.some((block) => /\b(?:Elastic|KQL|ES\|QL) hunt\b/i.test(block.text)))) return null;
  const techniques = mention.techniques || [];
  if (!Array.isArray(techniques)) return null;
  if (techniques.length) {
    if (!anchor || !mention.mappingEvidence || typeof mention.mappingEvidence !== "string") return null;
    // A human annotation names each technique and the exact original mapping line.
    // Require that the same anchored briefing actually cites each ID on that line.
    const citations = extractCitationsFromMarkdown(doc.raw, doc).filter((citation) =>
      citation.url === `${doc.url}#${anchor.slug}` && citation.sourceLine === mention.mappingEvidence);
    const exactIds = new Set(mention.mappingEvidence.match(TECHNIQUE_RE) || []);
    if (!techniques.every((id) => exactIds.has(id) && citations.some((citation) => citation.id === id))) return null;
  }
  const aliases = mention.aliases || [];
  if (!Array.isArray(aliases) || !aliases.every((alias) => typeof alias === "string" && alias.trim() && phrasePresent(mention.evidence, alias))) return null;
  return {
    evidence: mention.evidence,
    sources: uniqueSources(mention.sources), sourceKind: "Sources explicitly selected from this briefing context",
    kind: "Reviewed direct mention", url: anchor ? `${doc.url}#${anchor.slug}` : doc.url,
    techniques: [...new Set(techniques)].sort(sortText), hunt: Boolean(mention.hunt), aliases,
  };
}

function annotatedEntities(docs, annotations) {
  const entities = [];
  const unresolved = [];
  const ids = new Set();
  for (const record of annotations) {
    if (!record || !ENTITY_TYPES.has(record.type) || typeof record.id !== "string" || !ID_RE.test(record.id) || typeof record.name !== "string" || !record.name.trim() || !Array.isArray(record.mentions)) {
      unresolved.push("Invalid entity record");
      continue;
    }
    const key = `${record.type}/${record.id}`;
    if (ids.has(key)) { unresolved.push(`Duplicate entity identity: ${key}`); continue; }
    ids.add(key);
    const entity = makeEntity(record.type, record.id, record.name);
    for (const mention of record.mentions) {
      const doc = docs.get(mention?.briefing);
      const observation = validateMention(doc, entity, mention);
      if (!observation) { unresolved.push(`${key}: unresolved annotation in ${mention?.briefing || "unknown briefing"}`); continue; }
      for (const alias of observation.aliases) {
        if (alias.toLowerCase() === entity.name.toLowerCase()) continue;
        if (!entity.aliases.some((item) => item.name === alias && item.url === observation.url && JSON.stringify(item.sources) === JSON.stringify(observation.sources))) {
          entity.aliases.push({ name: alias, url: observation.url, sources: observation.sources });
        }
      }
      delete observation.aliases;
      addAppearance(entity, doc, observation);
    }
    if (entity.appearances.length) entities.push(entity);
  }
  return { entities, unresolved };
}

function buildEntityIndex(docs, annotations = []) {
  const reviewed = annotatedEntities(docs, annotations);
  const entities = [...cveEntities(docs), ...reviewed.entities];
  const aliasOwners = new Map();
  for (const entity of entities) {
    for (const name of [entity.name, ...entity.aliases.map((alias) => alias.name)]) {
      const key = name.trim().toLowerCase();
      const owners = aliasOwners.get(key) || new Set();
      owners.add(entity.url);
      aliasOwners.set(key, owners);
    }
  }
  const ambiguous = [...aliasOwners].filter(([, owners]) => owners.size > 1).map(([name]) => name).sort(sortText);
  const byBriefing = Object.create(null);
  for (const entity of entities) {
    entity.aliases.sort((a, b) => sortText(a.name, b.name) || sortText(a.url, b.url));
    for (const alias of entity.aliases) alias.ambiguous = ambiguous.includes(alias.name.trim().toLowerCase());
    entity.nameAmbiguous = ambiguous.includes(entity.name.trim().toLowerCase());
    entity.appearances.sort((a, b) => b.date.localeCompare(a.date) || sortText(a.section, b.section));
    entity.dates = [...new Set(entity.appearances.map((a) => a.date))].sort();
    entity.first = entity.dates[0];
    entity.last = entity.dates.at(-1);
    entity.count = entity.appearances.length;
    entity.searchText = [entity.name, ...entity.aliases.map((alias) => alias.name)].join(" ").toLowerCase();
  }
  entities.sort((a, b) => sortText(a.type, b.type) || sortText(a.name, b.name) || sortText(a.id, b.id));
  for (const entity of entities) {
    for (const appearance of entity.appearances) {
      (byBriefing[appearance.url] ||= []).push({ typeLabel: entity.typeLabel, name: entity.name, url: entity.url });
    }
  }
  return { entities, byBriefing, unresolved: reviewed.unresolved.sort(sortText), ambiguous };
}

function loadEntityIndex(rootDir) {
  const file = path.join(rootDir, "lib/data/entity-annotations.json");
  const records = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
  return buildEntityIndex(loadDocuments(rootDir), records);
}

module.exports = { parseBlocks, loadDocuments, loadEntityIndex, buildEntityIndex, safeSource };
