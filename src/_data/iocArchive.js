const path = require("node:path");
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const { loadIocArchive } = require("../../lib/ioc-archive");
const { PAGE_SIZE, selectGroups, sortGroups } = require("../js/ioc-explorer");

module.exports = function () {
  const root = path.join(__dirname, "../..");
  const archive = loadIocArchive(root);
  const clientSource = fs.readFileSync(path.join(root, "src/js/ioc-explorer.js"), "utf8");
  return {
    ...archive,
    initial: sortGroups(selectGroups(archive.groups)).slice(0, PAGE_SIZE),
    payload: {
      schemaVersion: archive.schemaVersion,
      groups: archive.groups,
      types: archive.types,
    },
    clientSource,
    clientVersion: createHash("sha256").update(clientSource).digest("hex"),
  };
};
