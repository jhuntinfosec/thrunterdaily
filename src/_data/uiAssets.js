const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

// Bind copy controls and their positioning styles to the HTML's build. The
// original URLs remain available for old pages; current pages use new URLs
// whenever an asset's content changes, even with a warm browser cache.
const files = {
  copyCode: "js/copy-code.js",
  queryStyle: "css/query-library.css",
  queryLibrary: "js/query-library.js",
};

module.exports = function uiAssets() {
  const records = Object.entries(files).map(([key, file]) => {
    const source = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
    const version = createHash("sha256").update(source).digest("hex");
    const ext = path.extname(file);
    return { key, url: `/${file.slice(0, -ext.length)}-${version}${ext}`, source };
  });
  return { records, urls: Object.fromEntries(records.map(({ key, url }) => [key, url])) };
};
