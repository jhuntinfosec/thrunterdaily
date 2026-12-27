const path = require("node:path");
const { loadQueryLibrary } = require("../../lib/query-library");
module.exports = () => loadQueryLibrary(path.join(__dirname, "../.."));
