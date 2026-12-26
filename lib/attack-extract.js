const fs = require("node:fs");
const path = require("node:path");

const TECHNIQUE_ID_RE = /(?<![\w.])T\d{4}(?:\.\d{3})?\b/g;
const ATTACK_LABEL_RE = /\*\*ATT&CK(?:\s+for\s+ICS)?(?:\s*\([^)]*\))?:\*\*/i;
const DETECTION_ATTACK_RE = /(?:^|\.\s+|;\s+)ATT&CK:\s+/i;
const HEADING_RE = /^\*\*(.+)\*\*\s*$/;
const SKIP_HEADINGS = new Set([
  "top line",
  "priority hunts",
  "named threat actors",
  "unattributed activity",
  "autonomous and ai-driven threats",
  "iocs & open directories",
  "new detections",
  "what",
  "who/what",
  "sources",
  "iocs",
  "status",
]);

function stripMarkdownInline(text) {
  return String(text || "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/_([^_]+)_/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\\([\\`*_{}[\]()#+\-.!|>])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTitle(raw) {
  const firstLine = raw.split(/\r?\n/).find((line) => line.trim()) || "";
  return stripMarkdownInline(firstLine.replace(/^#+\s*/, ""));
}

function headingText(line) {
  const match = line.trim().match(HEADING_RE);
  if (!match) return "";
  return stripMarkdownInline(match[1].replace(/^[^\w]+/, ""));
}

function isContextHeading(line) {
  const text = headingText(line);
  if (!text) return false;
  const normalized = text.toLowerCase().replace(/[:.]+$/, "");
  if (SKIP_HEADINGS.has(normalized)) return false;
  if (/^att&ck\b/i.test(normalized)) return false;
  return true;
}

function extractTechniqueIds(text) {
  const ids = [];
  const seen = new Set();
  const matches = String(text || "").match(TECHNIQUE_ID_RE) || [];
  for (const id of matches) {
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function isAttackCitationLine(line) {
  return ATTACK_LABEL_RE.test(line) || DETECTION_ATTACK_RE.test(line);
}

function findContext(lines, index) {
  for (let i = index - 1; i >= 0; i -= 1) {
    if (isContextHeading(lines[i])) return headingText(lines[i]);
  }
  return "";
}

function extractCitationsFromMarkdown(raw, meta) {
  const lines = String(raw || "").split(/\r?\n/);
  const citations = [];

  lines.forEach((line, index) => {
    if (!isAttackCitationLine(line)) return;
    const ids = extractTechniqueIds(line);
    if (!ids.length) return;
    const context = findContext(lines, index) || meta.title;
    for (const id of ids) {
      citations.push({
        id,
        date: meta.date,
        title: meta.title,
        context,
        url: meta.url,
        section: meta.section,
        sourceLine: line.trim(),
      });
    }
  });

  return citations;
}

function listBriefingFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.md$/.test(name))
    .sort();
}

function loadSectionCitations(rootDir, section) {
  const dir = path.join(rootDir, section);
  const citations = [];

  for (const name of listBriefingFiles(dir)) {
    const date = name.replace(/\.md$/, "");
    const raw = fs.readFileSync(path.join(dir, name), "utf8");
    const title = extractTitle(raw);
    citations.push(
      ...extractCitationsFromMarkdown(raw, {
        section,
        date,
        title,
        url: `/${section}/${date}/`,
      })
    );
  }

  return citations;
}

function loadAttackCitations(options = {}) {
  const rootDir = options.rootDir || path.join(__dirname, "..");
  const sections = options.sections || ["hunting"];
  return sections.flatMap((section) => loadSectionCitations(rootDir, section));
}

module.exports = {
  TECHNIQUE_ID_RE,
  extractTechniqueIds,
  extractCitationsFromMarkdown,
  loadAttackCitations,
  loadSectionCitations,
  extractTitle,
  stripMarkdownInline,
};
