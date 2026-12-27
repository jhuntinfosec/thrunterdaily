// RSS 2.0 is generated entirely at build time from the same edition records
// used by the section archives. No timestamps depend on when the build runs.
const RETENTION = 30;
const SECTIONS = {
  intel: { label: "Intel", description: "Daily threat intelligence briefings." },
  hunting: { label: "Hunting", description: "Daily threat hunting briefings." },
};

// XML 1.0 permits these code points only. A malformed source item must not
// invalidate the feed for every reader.
function xmlEscape(value) {
  return String(value ?? "")
    .replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function editionDate(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const value = new Date(`${date}T00:00:00.000Z`);
  return Number.isNaN(value.getTime()) || value.toISOString().slice(0, 10) !== date
    ? null
    : value.toUTCString();
}

function renderFeed(briefings, section, site) {
  if (!Object.hasOwn(SECTIONS, section)) throw new Error(`Unsupported RSS section: ${section}`);
  const { label, description } = SECTIONS[section];
  const channelUrl = new URL(`/${section}/`, site.url).href;
  const feedUrl = new URL("feed.xml", channelUrl).href;
  const channelTitle = `${site.name} — ${label}`;

  const seen = new Set();
  const items = [...briefings]
    .filter((briefing) => briefing.section === section && editionDate(briefing.date))
    .sort((a, b) => b.date.localeCompare(a.date))
    .filter(({ date }) => {
      if (seen.has(date)) return false;
      seen.add(date);
      return true;
    })
    .slice(0, RETENTION);

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    `    <title>${xmlEscape(channelTitle)}</title>`,
    `    <link>${xmlEscape(channelUrl)}</link>`,
    `    <description>${xmlEscape(description)}</description>`,
    `    <atom:link href="${xmlEscape(feedUrl)}" rel="self" type="application/rss+xml" />`,
    "    <language>en</language>",
    ...items.flatMap((briefing) => {
      const url = new URL(`${briefing.date}/`, channelUrl).href;
      const title = briefing.title || `${label} — ${briefing.date}`;
      // RSS descriptions can contain entity-encoded HTML. Escape once for
      // literal text in that HTML and again for XML. This preserves literal
      // angle brackets/ampersands even in readers that render descriptions as HTML.
      const summary = xmlEscape(xmlEscape(briefing.topline || title));
      return [
        "    <item>",
        `      <title>${xmlEscape(title)}</title>`,
        `      <link>${xmlEscape(url)}</link>`,
        `      <guid isPermaLink="true">${xmlEscape(url)}</guid>`,
        `      <pubDate>${editionDate(briefing.date)}</pubDate>`,
        `      <description>${summary}</description>`,
        "    </item>",
      ];
    }),
    "  </channel>",
    "</rss>",
    "",
  ].join("\n");
}

module.exports = { renderFeed, RETENTION };
