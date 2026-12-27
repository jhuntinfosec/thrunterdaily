const path = require("node:path");
const { loadWeeklySummaries } = require("../../lib/weekly");

module.exports = () => loadWeeklySummaries(path.join(__dirname, "../.."));
