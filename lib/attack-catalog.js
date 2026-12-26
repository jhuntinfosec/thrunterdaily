const catalog = require("./data/attack-catalog.json");

const OTHER_MATRIX_GROUPS = [
  { id: "mobile", name: "Mobile", matrix: "mobile" },
  { id: "ics", name: "ICS", matrix: "ics" },
  { id: "unmapped", name: "Unmapped", matrix: "unmapped" },
];

function lookupTechnique(id) {
  return catalog.techniques[id] || null;
}

function resolveTechnique(id) {
  const record = lookupTechnique(id);
  if (!record) {
    return {
      id,
      name: id,
      matrix: "unmapped",
      tactics: [],
      tacticShortnames: [],
      parent: id.includes(".") ? id.split(".")[0] : null,
      isSubtechnique: id.includes("."),
      revoked: false,
      deprecated: false,
      revokedBy: null,
      mappedId: id,
      mappedName: id,
      url: `https://attack.mitre.org/techniques/${id.replace(".", "/")}/`,
    };
  }

  const mappedId = record.mappedId || record.id;
  const mapped = mappedId !== record.id ? lookupTechnique(mappedId) : record;
  const parentId = record.parent;
  const parent = parentId ? lookupTechnique(parentId) : null;

  return {
    id: record.id,
    name: record.name,
    matrix: record.matrix,
    tactics: record.tactics || [],
    tacticShortnames: record.tacticShortnames || [],
    parent: parentId,
    parentName: parent ? parent.name : null,
    isSubtechnique: Boolean(record.isSubtechnique),
    revoked: Boolean(record.revoked),
    deprecated: Boolean(record.deprecated),
    revokedBy: record.revokedBy || null,
    mappedId,
    mappedName: mapped ? mapped.name : record.name,
    url: record.url,
  };
}

function tacticById(tacticId) {
  return catalog.tactics.find((tactic) => tactic.id === tacticId) || null;
}

module.exports = {
  catalog,
  OTHER_MATRIX_GROUPS,
  lookupTechnique,
  resolveTechnique,
  tacticById,
};
