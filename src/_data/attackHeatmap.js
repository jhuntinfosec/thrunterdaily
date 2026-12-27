const path = require("node:path");
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const { loadAttackCitations, listBriefingFiles } = require("../../lib/attack-extract");
const { loadHuntQueryIndex } = require("../../lib/attack-queries");
const { buildAttackView, buildClientPayload, HEAT_BANDS } = require("../../lib/attack-heatmap");

module.exports = function attackHeatmap() {
  const rootDir = path.join(__dirname, "../..");
  const citations = loadAttackCitations({
    rootDir,
    sections: ["hunting", "intel"],
  });
  const firstBriefing = ["hunting", "intel"]
    .flatMap((section) => listBriefingFiles(path.join(rootDir, section)).map((name) => name.slice(0, -3)))
    .sort()[0];
  const view = buildAttackView(citations, { archiveStart: firstBriefing });
  view.heatBands = HEAT_BANDS;
  view.queryIndex = loadHuntQueryIndex(rootDir);
  const payload = buildClientPayload(view);
  // The whole logical payload is fingerprinted, including same-date revisions.
  view.dataVersion = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  view.clientPayload = { ...payload, dataVersion: view.dataVersion };
  // New HTML must not load an old cached client script either.
  view.clientSource = fs.readFileSync(path.join(rootDir, "src/js/attack.js"), "utf8");
  view.clientVersion = createHash("sha256").update(view.clientSource).digest("hex");
  view.editionDate = view.asOf;
  return view;
};
