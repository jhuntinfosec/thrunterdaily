const path = require("node:path");
const { loadAttackCitations } = require("../../lib/attack-extract");
const { buildAttackView, buildClientPayload } = require("../../lib/attack-heatmap");

module.exports = function attackHeatmap() {
  const citations = loadAttackCitations({
    rootDir: path.join(__dirname, "../.."),
    sections: ["hunting"],
  });
  const view = buildAttackView(citations);
  view.clientPayload = buildClientPayload(view);
  view.editionDate = view.asOf;
  return view;
};
