const assert = require("node:assert/strict");
const { test } = require("node:test");
const { parseBlocks, buildEntityIndex, loadDocuments, loadEntityIndex } = require("../lib/entity-index");
const { findUnreviewedActorLabels, formatCoverageWarnings } = require("../lib/entity-coverage");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");

const source = "https://example.test/report";
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "entity-coverage-"));
  fs.mkdirSync(path.join(root, "intel"));
  fs.mkdirSync(path.join(root, "hunting"));
  fs.mkdirSync(path.join(root, "lib/data"), { recursive: true });
  const files = {
    "intel/2026-12-01.md": "Older comparison to APT31.",
    "intel/2026-12-03.md": [
      "CL-CRI-1234 aka UNC1234 ([report](" + source + ")).",
      "cl-unk-1332 and CL-UNK-1332.",
      "Storm-1234 and O-UNC-103. UAT-7810.",
      "Do not match XUNC1234, UNC123456, CL-CRI-12345, CL-CRI-1234-extra, APT31_x, or CVE-2026-1234.",
      "[ordinary link](https://example.test/UNC9999)",
      "```text\nUNC8888\n```",
      "UNC4321.",
    ].join("\n\n"),
    "hunting/2026-12-02.md": "**CL-UNK-1332**\n\n**UNC7777**",
  };
  for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(root, file), text);
  const records = [
    { type: "actor", id: "cl-cri-1234", name: "CL-CRI-1234", mentions: [
      { briefing: "intel/2026-12-03.md", evidence: "CL-CRI-1234 aka UNC1234", aliases: ["UNC1234"], sources: [source] },
    ] },
    // Stale reviewed record must not suppress a warning: it is not actually indexed.
    { type: "actor", id: "unc4321", name: "UNC4321", mentions: [
      { briefing: "intel/2026-12-03.md", evidence: "Not present UNC4321", sources: [source] },
    ] },
  ];
  fs.writeFileSync(path.join(root, "lib/data/entity-annotations.json"), JSON.stringify(records));
  return { root, records };
}

test("coverage is exact, deduplicated, excludes fenced code and link destinations, and compares validated actor aliases", () => {
  const { root, records } = fixture();
  try {
    const docs = loadDocuments(root);
    const index = buildEntityIndex(docs, records);
    const original = JSON.stringify(index);
    const warnings = findUnreviewedActorLabels(docs, index);
    assert.deepEqual(warnings.map(c => c.name), ["CL-UNK-1332", "O-UNC-103", "STORM-1234", "UAT-7810", "UNC4321", "UNC7777"]);
    assert.deepEqual(warnings[0].locations, [{ briefing: "hunting/2026-12-02.md", line: 1 }, { briefing: "intel/2026-12-03.md", line: 3 }]);
    assert.deepEqual(findUnreviewedActorLabels(docs, index, { all: true }).map(c => c.name), ["APT31", ...warnings.map(c => c.name)]);
    assert.equal(JSON.stringify(index), original);
    assert.match(formatCoverageWarnings(warnings)[0], /CL-UNK-1332.*hunting\/2026-12-02\.md:1.*intel\/2026-12-03\.md:3/);
    assert.equal(index.entities.length, 1);
    assert.equal(index.unresolved.length, 1);
    // Loading with warnings is advisory and doesn't alter the index returned.
    const logged = [];
    const returned = loadEntityIndex(root, { coverage: "latest", warn: m => logged.push(m) });
    assert.deepEqual(returned, index);
    assert.deepEqual(logged, formatCoverageWarnings(warnings));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("empty archive returns no candidate and same-name tool is not a reviewed actor", () => {
  const index = { entities: [{ type: "tool", name: "UNC1234", aliases: [] }] };
  assert.deepEqual(findUnreviewedActorLabels(new Map(), index), []);
  const docs = new Map([["intel/2026-12-01.md", {
    date: "2026-12-01", section: "intel", blocks: parseBlocks("UNC1234."),
  }]]);
  assert.deepEqual(findUnreviewedActorLabels(docs, index), [{
    name: "UNC1234", locations: [{ briefing: "intel/2026-12-01.md", line: 1 }],
  }]);
});
