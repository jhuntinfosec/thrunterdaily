const path = require("node:path");
const { loadEntityIndex } = require("../../lib/entity-index");

module.exports = () => loadEntityIndex(path.join(__dirname, "../.."), { coverage: "latest" });
