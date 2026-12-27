const fs = require("node:fs");
const path = require("node:path");
const { resolveTechnique } = require("./attack-catalog");
const { queryDetailUrl } = require("./query-paths");

const DATE = /^\d{4}-\d{2}-\d{2}$/;
// Do not truncate malformed sub-techniques to a valid parent ID.
const ID = /(?<![\w.])T\d{4}(?:\.\d{3})?(?![\w.]|\/\d)/gi;

function parseQueryHeader(raw, date, briefingExists) {
  const fields = {};
  for (const line of String(raw).replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (!line.startsWith("//")) break;
    const field = line.match(/^\/\/\s*(Hunt|Date|ATT&CK|Briefing):\s*(.*?)\s*$/);
    if (field) {
      if (fields[field[1]] !== undefined && fields[field[1]] !== field[2]) return null;
      fields[field[1]] = field[2];
    }
  }
  if (!DATE.test(date) || fields.Date !== date || !fields.Hunt ||
      fields.Briefing !== `hunting/${date}.md` || !briefingExists) return null;
  const citedIds = [...new Set((fields["ATT&CK"]?.match(ID) || []).map((id) => id.toUpperCase()))];
  if (!citedIds.length) return null;
  const techniques = citedIds.map((citedId) => {
    const technique = resolveTechnique(citedId);
    return { id: technique.revoked && technique.mappedId ? technique.mappedId : citedId, citedId };
  });
  return { title: fields.Hunt, date, briefingUrl: `/hunting/${date}/`, techniques };
}

function loadHuntQueryIndex(rootDir) {
  const dir = path.join(rootDir, "queries");
  if (!fs.existsSync(dir)) return { available: false, records: [], unavailable: [] };
  const records = [];
  const unavailable = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || !DATE.test(entry.name)) continue;
    const date = entry.name;
    let count = 0;
    const briefingExists = fs.existsSync(path.join(rootDir, "hunting", `${date}.md`));
    for (const file of fs.readdirSync(path.join(dir, date), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!file.isFile() || !/\.(esql|kql)$/i.test(file.name)) continue;
      let record = null;
      try {
        record = parseQueryHeader(fs.readFileSync(path.join(dir, date, file.name), "utf8"), date, briefingExists);
      } catch {
        // Missing/unreadable metadata is not evidence of a technique match.
      }
      if (!record) {
        count++;
        continue;
      }
      records.push({
        ...record, file: file.name,
        libraryUrl: queryDetailUrl(date, file.name),
        url: `https://github.com/jhuntinfosec/thrunterdaily/blob/main/queries/${date}/${encodeURIComponent(file.name)}`,
      });
    }
    if (count) unavailable.push({ date, count });
  }
  return { available: true, records, unavailable };
}

module.exports = { parseQueryHeader, loadHuntQueryIndex };
