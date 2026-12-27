const assert = require("node:assert/strict");
const test = require("node:test");
const { spawnSync } = require("node:child_process");
const { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { renderFeed, RETENTION } = require("../lib/rss-feed");
const selectLatestEdition = require("../lib/latest-edition");
const site = require("../src/_data/site.json");

function briefing(section, date, extra = {}) {
  return { section, date, title: `${section} ${date}`, topline: "Excerpt", url: `/${section}/${date}/`, ...extra };
}

function guidLinks(xml) {
  return [...xml.matchAll(/<guid isPermaLink="true">([^<]+)<\/guid>/g)].map((match) => match[1]);
}
const canonical = (section, date) => new URL(`/${section}/${date}/`, site.url).href;

test("feeds are independent in paired, staggered and disjoint edition fixtures", () => {
  const i1 = briefing("intel", "2026-12-24");
  const i2 = briefing("intel", "2026-12-25");
  const h1 = briefing("hunting", "2026-12-24");
  const h2 = briefing("hunting", "2026-12-26");
  const cases = [
    { intel: [i1], hunting: [h1], latest: "2026-12-24" },
    { intel: [i1, i2], hunting: [h1, h2], latest: "2026-12-24" },
    { intel: [i2], hunting: [h2], latest: null },
    { intel: [], hunting: [h2], latest: null },
  ];
  for (const { intel, hunting, latest } of cases) {
    const combined = [...intel, ...hunting];
    for (const [section, wanted] of [["intel", intel], ["hunting", hunting]]) {
      assert.deepEqual(
        guidLinks(renderFeed(combined, section, site)),
        wanted.map(({ date }) => canonical(section, date)).sort().reverse()
      );
    }
    assert.equal(selectLatestEdition(hunting, intel).date, latest);
  }
});

test("retention and ordering are deterministic; stable GUIDs survive edits and rebuilds", () => {
  const briefings = Array.from({ length: RETENTION + 4 }, (_, index) => {
    const date = new Date(Date.UTC(2026, 10, index + 1)).toISOString().slice(0, 10);
    return briefing("intel", date);
  });
  const duplicate = { ...briefings[5] };
  const invalid = briefing("intel", "2026-11-31");
  const feed = renderFeed([...briefings, duplicate, invalid], "intel", site);
  const expected = briefings.map(({ date }) => canonical("intel", date)).sort().reverse().slice(0, RETENTION);
  assert.deepEqual(guidLinks(feed), expected);
  assert.equal(new Set(guidLinks(feed)).size, RETENTION);
  assert.equal(feed, renderFeed(briefings.slice().reverse(), "intel", site));
  assert.deepEqual(guidLinks(renderFeed(briefings.map((item) => ({ ...item, title: "Edited" })), "intel", site)), expected);
  assert.ok(!feed.includes("2026-11-31"));
});

test("RSS escapes XML, preserves literal excerpt text and uses canonical dates and URLs", () => {
  const b = briefing("intel", "2026-12-25", {
    title: 'A&B <img src="x"> \'quoted\' 😀\u0000',
    topline: 'Literal <script> & "quote" \u0001',
    url: "https://untrusted.example/",
  });
  const xml = renderFeed([b], "intel", { ...site, url: "https://example.test" });
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"'));
  assert.ok(xml.endsWith("</rss>\n"));
  assert.ok(xml.includes('<atom:link href="https://example.test/intel/feed.xml" rel="self" type="application/rss+xml" />'));
  assert.ok(xml.includes("<title>A&amp;B &lt;img src=&quot;x&quot;&gt; &apos;quoted&apos; 😀</title>"));
  assert.ok(xml.includes("<description>Literal &amp;lt;script&amp;gt; &amp;amp; &amp;quot;quote&amp;quot; </description>"));
  assert.ok(xml.includes("<pubDate>Fri, 25 Dec 2026 00:00:00 GMT</pubDate>"));
  assert.deepEqual(guidLinks(xml), ["https://example.test/intel/2026-12-25/"]);
  assert.ok(!xml.includes("untrusted.example"));
  assert.ok(!xml.includes("\u0000") && !xml.includes("\u0001"));
  const missing = renderFeed([briefing("intel", "2026-12-25", { topline: "", title: "" })], "intel", site);
  assert.ok(missing.includes("<description>Intel — 2026-12-25</description>"));
});

test("Eleventy emits independent static feeds, valid article paths and discoverable section links", () => {
  const root = join(__dirname, "..");
  const output = mkdtempSync(join(tmpdir(), "thrunter-rss-test-"));
  try {
    const result = spawnSync(process.execPath, [
      join(root, "node_modules/@11ty/eleventy/cmd.cjs"), `--output=${output}`,
    ], { cwd: root, encoding: "utf8", timeout: 60_000 });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const read = (path) => readFileSync(join(output, path), "utf8");
    const homepage = read("index.html");
    for (const section of ["intel", "hunting"]) {
      const xml = read(`${section}/feed.xml`);
      const dates = readdirSync(join(root, section)).filter((file) => /^\d{4}-\d{2}-\d{2}\.md$/.test(file))
        .map((file) => file.slice(0, -3)).sort().reverse().slice(0, RETENTION);
      assert.deepEqual(guidLinks(xml), dates.map((date) => canonical(section, date)));
      assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
      assert.ok(xml.endsWith("</rss>\n"));
      const alternate = new RegExp(`<link rel="alternate" type="application/rss\\+xml"[^>]+href="/${section}/feed.xml">`);
      assert.match(homepage, alternate);
      assert.match(read(`${section}/index.html`), alternate);
      assert.ok(read(`${section}/index.html`).includes(`href="/${section}/feed.xml" type="application/rss+xml"`));
      for (const date of dates) {
        assert.ok(existsSync(join(output, section, date, "index.html")));
        assert.ok(read(`${section}/${date}/index.html`).includes(`href="/${section}/feed.xml" type="application/rss+xml"`));
      }
      assert.ok(read("_headers").includes(`/${section}/feed.xml\n  Content-Type: application/rss+xml; charset=UTF-8`));
    }
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
});
