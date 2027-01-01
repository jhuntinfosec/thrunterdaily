const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const test = require("node:test");
const uiAssets = require("../src/_data/uiAssets");
const VersionedAsset = require("../src/assets/ui-versioned.11ty.js");

test("copy and query assets use exact content-addressed paths and preserve legacy files", () => {
  const { records, urls } = uiAssets();
  const page = new VersionedAsset();
  for (const asset of records) {
    const version = createHash("sha256").update(asset.source).digest("hex");
    assert.ok(asset.url.includes(version));
    assert.equal(urls[asset.key], asset.url);
    assert.equal(page.data().permalink({ asset }), asset.url);
    const legacy = asset.url.replace(`-${version}`, "");
    assert.equal(page.render({ asset }), fs.readFileSync(path.join(__dirname, "..", "src", legacy), "utf8"));
  }
  assert.deepEqual(Object.keys(urls).sort(), ["copyCode", "queryLibrary", "queryStyle"]);
});

test("new HTML references versioned copy and library assets instead of cached legacy URLs", () => {
  const read = file => fs.readFileSync(path.join(__dirname, "../src", file), "utf8");
  const layout = read("_includes/layouts/base.njk");
  const detail = read("queries/detail.njk");
  const index = read("queries/index.njk");
  assert.match(layout, /src="{{ uiAssets\.urls\.copyCode }}"/);
  for (const template of [detail, index]) assert.match(template, /href="{{ uiAssets\.urls\.queryStyle }}"/);
  assert.match(index, /src="{{ uiAssets\.urls\.queryLibrary }}"/);
  assert.doesNotMatch(layout, /src="\/js\/copy-code\.js"/);
  assert.doesNotMatch(detail + index, /href="\/css\/query-library\.css"/);
});
