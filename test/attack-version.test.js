const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const attackHeatmap = require("../src/_data/attackHeatmap");

const digest = (value) => createHash("sha256").update(value).digest("hex");

test("ATT&CK data and client version tags fingerprint full payload and source", () => {
  const view = attackHeatmap();
  const { dataVersion, ...payload } = view.clientPayload;
  assert.match(dataVersion, /^[a-f0-9]{64}$/);
  assert.equal(view.dataVersion, dataVersion);
  assert.equal(dataVersion, digest(JSON.stringify(payload)));
  assert.notEqual(dataVersion, digest(JSON.stringify({ ...payload, archiveStart: "2020-01-01" })));
  assert.equal(view.clientVersion, digest(readFileSync(join(__dirname, "../src/js/attack.js"), "utf8")));
});
