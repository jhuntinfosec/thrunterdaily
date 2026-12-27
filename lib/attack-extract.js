const fs = require("node:fs");
const path = require("node:path");
const {
  stripMarkdownInline,
  headingTextFromMarkdown,
  isContextHeadingText,
  findContextAnchor,
} = require("./heading-anchors");

const TECHNIQUE_ID_RE = /(?<![\w.])T\d{4}(?:\.\d{3})?\b/g;
const ATTACK_LABEL_RE = /\*\*ATT&CK(?:\s+for\s+ICS)?(?:\s*\(([^)]*)\))?:\*\*/i;
const DETECTION_ATTACK_RE = /(?:^|\.\s+|;\s+)ATT&CK:\s+/i;
const INTEL_FOOTER_RE = /^\*\*ATT&CK \(our mapping\):\*\*/i;
const DEFAULT_SECTIONS = ["hunting", "intel"];

function extractTitle(raw) {
  const firstLine = raw.split(/\r?\n/).find((line) => line.trim()) || "";
  return stripMarkdownInline(firstLine.replace(/^#+\s*/, ""));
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

function extractMappingLabel(line) {
  const match = String(line || "").match(ATTACK_LABEL_RE);
  if (match && match[1]) return match[1].trim();
  if (DETECTION_ATTACK_RE.test(line)) return "detection rule";
  return "";
}

function isAttackCitationLine(line) {
  return ATTACK_LABEL_RE.test(line) || DETECTION_ATTACK_RE.test(line);
}

function isIntelFooterLine(lines, index) {
  if (!INTEL_FOOTER_RE.test(String(lines[index] || "").trim())) return false;
  for (let i = index + 1; i < lines.length; i += 1) {
    if (String(lines[i] || "").trim()) return false;
  }
  return true;
}

function findContext(raw, lines, index, fallbackTitle) {
  const anchor = findContextAnchor(raw, index);
  if (anchor) return anchor;
  for (let i = index - 1; i >= 0; i -= 1) {
    const text = headingTextFromMarkdown(lines[i]);
    if (isContextHeadingText(text)) return { text, slug: "" };
  }
  return { text: fallbackTitle, slug: "" };
}

function extractCitationsFromMarkdown(raw, meta) {
  const lines = String(raw || "").split(/\r?\n/);
  const citations = [];

  lines.forEach((line, index) => {
    if (!isAttackCitationLine(line)) return;
    const ids = extractTechniqueIds(line);
    if (!ids.length) return;
    const intelFooter = meta.section === "intel" && isIntelFooterLine(lines, index);
    const context = intelFooter
      ? { text: "Intel briefing", slug: "" }
      : findContext(raw, lines, index, meta.title);
    const mapping = extractMappingLabel(line);
    const url = intelFooter || !context.slug ? meta.url : `${meta.url}#${context.slug}`;
    for (const id of ids) {
      citations.push({
        id,
        citedId: id,
        date: meta.date,
        title: meta.title,
        context: context.text,
        mapping,
        url,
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
  const sections = options.sections || DEFAULT_SECTIONS;
  return sections.flatMap((section) => loadSectionCitations(rootDir, section));
}

module.exports = {
  TECHNIQUE_ID_RE,
  extractTechniqueIds,
  extractCitationsFromMarkdown,
  extractMappingLabel,
  loadAttackCitations,
  loadSectionCitations,
  listBriefingFiles,
  extractTitle,
  stripMarkdownInline,
  DEFAULT_SECTIONS,
};
