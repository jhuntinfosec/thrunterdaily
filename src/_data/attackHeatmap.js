const path = require("node:path");
const { loadAttackCitations, listBriefingFiles } = require("../../lib/attack-extract");
const { loadHuntQueryIndex } = require("../../lib/attack-queries");
const { buildAttackView, buildClientPayload, HEAT_BANDS } = require("../../lib/attack-heatmap");

module.exports = function attackHeatmap() {
  const rootDir = path.join(__dirname, "../..");
  const citations = loadAttackCitations({
    rootDir,
    sections: ["hunting"],
  });
  const firstBriefing = listBriefingFiles(path.join(rootDir, "hunting"))[0];
  const view = buildAttackView(citations, { archiveStart: firstBriefing?.slice(0, -3) });
  view.heatBands = HEAT_BANDS;
  view.queryIndex = loadHuntQueryIndex(rootDir);
  view.clientPayload = buildClientPayload(view);
  view.editionDate = view.asOf;
  return view;
};
