const fs = require("node:fs");
const path = require("node:path");
const MarkdownIt = require("markdown-it");
const selectLatestEdition = require("./lib/latest-edition");
const wrapCodeBlocks = require("./lib/wrap-code-blocks");
const { addHeadingAnchors } = require("./lib/heading-anchors");
const { renderFeed } = require("./lib/rss-feed");
const { validDate } = require("./lib/query-library");

// linkify off: briefings already use explicit markdown links, and bare
// tokens like ASP.NET must not become http://ASP.NET.
const md = new MarkdownIt({
  html: false,
  linkify: false,
  typographer: true,
});
wrapCodeBlocks(md);

function stripMarkdownInline(text) {
  return text
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/_([^_]+)_/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\\([\\`*_{}[\]()#+\-.!|>])/g, "$1")
    .trim();
}

function extractTitle(raw) {
  const firstLine = raw.split(/\r?\n/).find((line) => line.trim()) || "";
  return stripMarkdownInline(firstLine.replace(/^#+\s*/, ""));
}

function extractTopline(raw) {
  const match = raw.match(/\*\*Top line:\*\*\s*([\s\S]*?)(?:\n\n|\n\*\*|$)/i);
  if (!match) return "";
  const text = stripMarkdownInline(match[1].replace(/\s+/g, " "));
  return text.length > 420 ? `${text.slice(0, 417).trim()}…` : text;
}

function loadBriefings(section) {
  const dir = path.join(__dirname, section);
  if (!fs.existsSync(dir)) return [];

  return fs
    .readdirSync(dir)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.md$/.test(name))
    .map((name) => {
      const date = name.replace(/\.md$/, "");
      const raw = fs.readFileSync(path.join(dir, name), "utf8");
      return {
        section,
        date,
        title: extractTitle(raw),
        topline: extractTopline(raw),
        content: section === "hunting" ? addHeadingAnchors(md.render(raw), raw) : md.render(raw),
        url: `/${section}/${date}/`,
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date));
}

function formatEditionDate(isoDate) {
  const [year, month, day] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

module.exports = function (eleventyConfig) {
  eleventyConfig.addPassthroughCopy({ "src/css": "css" });
  eleventyConfig.addPassthroughCopy({ "src/js": "js" });
  eleventyConfig.addPassthroughCopy({ "src/favicon.svg": "favicon.svg" });
  eleventyConfig.addPassthroughCopy({ "src/_headers": "_headers" });
  // Preserve original query bytes, while never publishing unrelated files in queries/.
  const queryDir = path.join(__dirname, "queries");
  if (fs.existsSync(queryDir)) {
    for (const entry of fs.readdirSync(queryDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !validDate(entry.name)) continue;
      eleventyConfig.addPassthroughCopy({
        [`queries/${entry.name}/*.[eE][sS][qQ][lL]`]: `queries/raw/${entry.name}`,
        [`queries/${entry.name}/*.[kK][qQ][lL]`]: `queries/raw/${entry.name}`,
      });
    }
  }

  eleventyConfig.addFilter("editionDate", formatEditionDate);
  eleventyConfig.addFilter("rssFeed", renderFeed);
  eleventyConfig.addFilter("json", (value) => JSON.stringify(value).replace(/</g, "\\u003c"));

  eleventyConfig.addGlobalData("huntingBriefings", () => loadBriefings("hunting"));
  eleventyConfig.addGlobalData("intelBriefings", () => loadBriefings("intel"));

  eleventyConfig.addGlobalData("latestEdition", () =>
    selectLatestEdition(loadBriefings("hunting"), loadBriefings("intel"))
  );

  return {
    dir: {
      input: "src",
      includes: "_includes",
      data: "_data",
      output: "_site",
    },
    htmlTemplateEngine: "njk",
    markdownTemplateEngine: "njk",
  };
};
