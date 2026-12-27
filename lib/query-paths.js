const { createHash } = require("node:crypto");

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function queryDetailUrl(date, file) {
  // Always reserve a filename-specific suffix so punctuation and case cannot
  // cause a collision; identical names in another dated folder are distinct.
  const slug = file.replace(/[^a-zA-Z0-9-]+/g, "-").toLowerCase().replace(/^-+|-+$/g, "").slice(0, 100) || "query";
  const suffix = createHash("sha256").update(file).digest("hex").slice(0, 16);
  return `/queries/${date}/${slug}-${suffix}/`;
}

module.exports = { queryDetailUrl, validDate };
