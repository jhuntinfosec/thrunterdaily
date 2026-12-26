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

function headingTextFromMarkdown(line) {
  const match = String(line || "").trim().match(HEADING_RE);
  if (!match) return "";
  return stripMarkdownInline(match[1].replace(/^[^\w]+/, ""));
}

function headingTextFromHtml(innerHtml) {
  const text = String(innerHtml || "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
  return stripMarkdownInline(text.replace(/^[^\w]+/, ""));
}

function normalizeHeadingKey(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/^\d+\.\s*/, "")
    .replace(/[:.]+$/, "")
    .trim();
}

function isContextHeadingText(text) {
  if (!text) return false;
  const normalized = normalizeHeadingKey(text);
  if (SKIP_HEADINGS.has(normalized)) return false;
  if (/^att&ck\b/i.test(normalized)) return false;
  return true;
}

function slugifyHeading(text) {
  const slug = String(text || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 96)
    .replace(/-+$/g, "");
  return slug || "section";
}

function uniqueSlug(base, used) {
  let slug = base;
  let n = 2;
  while (used.has(slug)) {
    slug = `${base}-${n}`;
    n += 1;
  }
  used.add(slug);
  return slug;
}

function collectHeadingAnchors(raw) {
  const used = new Set();
  const anchors = [];
  const lines = String(raw || "").split(/\r?\n/);
  const firstContentIndex = lines.findIndex((line) => line.trim());
  lines.forEach((line, index) => {
    if (index === firstContentIndex && /briefing/i.test(line)) return;
    const text = headingTextFromMarkdown(line);
    if (!isContextHeadingText(text)) return;
    anchors.push({
      line: index,
      text,
      slug: uniqueSlug(slugifyHeading(text), used),
    });
  });
  return anchors;
}

function findContextAnchor(raw, lineIndex) {
  const anchors = collectHeadingAnchors(raw);
  for (let i = anchors.length - 1; i >= 0; i -= 1) {
    if (anchors[i].line < lineIndex) return anchors[i];
  }
  return null;
}

function addHeadingAnchors(html, raw) {
  const anchors = collectHeadingAnchors(raw);
  const unused = anchors.map((anchor) => ({ ...anchor, used: false }));
  return String(html || "").replace(
    /<p><strong>((?:(?!<\/strong>)[\s\S])*)<\/strong><\/p>/g,
    (match, inner) => {
      const text = headingTextFromHtml(inner);
      if (!isContextHeadingText(text)) return match;
      const slug = slugifyHeading(text);
      const anchor =
        unused.find((item) => !item.used && item.slug === slug) ||
        unused.find((item) => !item.used && slugifyHeading(item.text) === slug);
      if (!anchor) return match;
      anchor.used = true;
      return `<p id="${anchor.slug}"><strong>${inner}</strong></p>`;
    }
  );
}

module.exports = {
  SKIP_HEADINGS,
  stripMarkdownInline,
  headingTextFromMarkdown,
  isContextHeadingText,
  normalizeHeadingKey,
  slugifyHeading,
  collectHeadingAnchors,
  findContextAnchor,
  addHeadingAnchors,
};
