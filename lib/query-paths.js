const { createHash } = require("node:crypto");

function queryDetailUrl(date, file) {
  // Always reserve a filename-specific suffix so punctuation and case cannot
  // cause a collision; identical names in another dated folder are distinct.
  const slug = file.replace(/[^a-zA-Z0-9-]+/g, "-").toLowerCase().replace(/^-+|-+$/g, "").slice(0, 100) || "query";
  const suffix = createHash("sha256").update(file).digest("hex").slice(0, 16);
  return `/queries/${date}/${slug}-${suffix}/`;
}

module.exports = { queryDetailUrl };
