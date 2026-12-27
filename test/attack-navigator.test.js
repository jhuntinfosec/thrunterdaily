const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { setImmediate: flush } = require("node:timers/promises");
const { runInNewContext } = require("node:vm");
const test = require("node:test");
const { buildAttackView, buildClientPayload } = require("../lib/attack-heatmap");
const { catalog } = require("../lib/attack-catalog");

const version = "a".repeat(64);
const script = readFileSync(join(__dirname, "../src/js/attack.js"), "utf8");
const cite = (id, date, context = id) => ({ id, date, context, section: "hunting",
  title: "Fixture briefing", url: `/hunting/${date}/#${context}` });
const citations = [
  cite("T1037.001", "2026-12-26", "first"),
  cite("T1037.001", "2026-12-26", "first"), // same citation, only count once
  cite("T1037.001", "2026-12-22", "second"),
  cite("T1037", "2026-12-25"),
  cite("T1002", "2026-12-26", "mapped"),
  cite("T1560", "2026-12-26", "mapped"), // revoked and replacement canonicalize together
  cite("T1026", "2026-12-26"), // deprecated without a replacement
  cite("T9999", "2026-12-26"), // unknown
  cite("T0800", "2026-12-26"), // ICS
  cite("T1404", "2026-12-26"), // mobile
  cite("T1037.001", "2026-12-01", "month"),
  cite("T1037.001", "2026-10-01", "quarter"),
  cite("T1037.001", "2026-01-01", "archive"),
];
const payload = () => ({ ...buildClientPayload(buildAttackView(citations)), dataVersion: version });

// Offline strict validation of the emitted subset of MITRE Navigator layer
// format 4.5 (pinned v5.3.2, 76bf61f12f68; see README for compatibility).
// Upstream publishes a property-table specification, not a JSON Schema.
function validateLayer(layer) {
  const string = (s) => assert.equal(typeof s, "string");
  const rgb = (s) => assert.match(s, /^#[0-9a-f]{6}$/i);
  const entries = (rows) => {
    assert(Array.isArray(rows));
    for (const { name, value } of rows) { string(name); string(value); }
  };
  string(layer.name);
  string(layer.description);
  assert.equal(layer.domain, "enterprise-attack");
  assert.deepEqual(layer.versions, { attack: catalog.enterpriseVersion, navigator: "5.3.2", layer: "4.5" });
  assert(Array.isArray(layer.techniques));
  assert.equal(layer.layout.expandedSubtechniques, "annotated");
  assert.equal(layer.layout.showAggregateScores, false);
  assert.equal(layer.layout.countUnscored, false);
  assert.equal(typeof layer.selectTechniquesAcrossTactics, "boolean");
  assert.equal(layer.selectSubtechniquesWithParent, false);
  assert(layer.gradient.minValue < layer.gradient.maxValue);
  assert(layer.gradient.colors.length >= 2);
  layer.gradient.colors.forEach(rgb);
  for (const item of layer.legendItems) { string(item.label); rgb(item.color); }
  assert.equal(layer.legendItems.length, 5);
  entries(layer.metadata);
  const ids = new Set();
  for (const entry of layer.techniques) {
    assert.match(entry.techniqueID, /^T\d{4}(\.\d{3})?$/);
    assert(!ids.has(entry.techniqueID));
    ids.add(entry.techniqueID);
    const record = catalog.techniques[entry.techniqueID];
    assert.equal(record.matrix, "enterprise");
    assert(!record.revoked && !record.deprecated);
    if (entry.tactic != null) assert(record.tacticShortnames.includes(entry.tactic));
    assert(Number.isSafeInteger(entry.score) && entry.score > 0);
    rgb(entry.color); string(entry.comment); entries(entry.metadata);
    for (const { label, url } of entry.links) {
      string(label);
      assert.match(url, /^https:\/\/thrunterdaily\.com\/hunting\/\d{4}-\d{2}-\d{2}\//);
    }
  }
}

function setup() {
  function element(attrs = {}) {
    return { attrs, value: "", disabled: false, hidden: false, textContent: "", innerHTML: "", handlers: {},
      getAttribute(name) { return this.attrs[name]; },
      setAttribute(name, value) { this.attrs[name] = value; },
      addEventListener(type, fn) { this.handlers[type] = fn; },
    };
  }
  const nodes = Object.fromEntries(["heatmap", "heatmap-meta", "window-error", "window-range", "navigator-export",
    "navigator-status", "attack-search", "attack-matrix", "attack-tactic", "attack-reset"].map((name) => [name, element()]));
  nodes["navigator-export"].disabled = true;
  const windows = ["7", "30", "90", "all"].map((key) => element({ "data-window": key, "aria-pressed": String(key === "7") }));
  const modes = ["matrix", "list"].map((key) => element({ "data-view": key, "aria-pressed": String(key === "matrix") }));
  const root = {
    getAttribute: (name) => ({ "data-attack-version": version, "data-site-url": "https://thrunterdaily.com" })[name],
    querySelector: (selector) => nodes[selector.slice(6, -1)] || null,
    querySelectorAll: (selector) => selector === "[data-window]" ? windows : selector === "[data-view]" ? modes : [],
    addEventListener() {},
  };
  let lastBlob;
  const downloads = [];
  const requests = [];
  const revocations = [];
  class BlobURL extends URL {
    static createObjectURL(blob) { lastBlob = blob; return "blob:local-test"; }
    static revokeObjectURL(url) { revocations.push(url); }
  }
  runInNewContext(script, {
    Blob, URL: BlobURL, setTimeout: (fn) => fn(),
    document: {
      querySelector: () => root, body: { appendChild() {} },
      createElement: () => ({ click() { downloads.push({ file: this.download, blob: lastBlob, href: this.href }); }, remove() {} }),
    },
    fetch(url, options) {
      assert.equal(url, `/attack/data-${version}.json`);
      return new Promise(resolve => requests.push({ resolve, options }));
    },
  });
  const clickWindow = (key) => windows.find((w) => w.attrs["data-window"] === key).handlers.click();
  const clickMode = (mode) => modes.find((w) => w.attrs["data-view"] === mode).handlers.click();
  const filter = (kind, value) => {
    const input = nodes["attack-" + kind];
    input.value = value;
    input.handlers[kind === "search" ? "input" : "change"]();
  };
  const exportButton = nodes["navigator-export"];
  const download = async () => {
    const previous = downloads.length;
    exportButton.handlers.click();
    if (downloads.length === previous) return null;
    const { file, blob, href } = downloads.at(-1);
    assert.equal(blob.type, "application/json");
    assert.equal(href, "blob:local-test");
    assert.equal(revocations.at(-1), href);
    return { file, layer: JSON.parse(await blob.text()) };
  };
  return { nodes, windows, modes, requests, exportButton, clickWindow, clickMode, filter, download };
}

const metadata = (layer) => Object.fromEntries(layer.metadata.map(({ name, value }) => [name, value]));
const counts = (layer) => Object.fromEntries(layer.techniques.map((t) => [t.techniqueID, t.score]));

test("Navigator layer exports one canonical annotation per matching Enterprise technique in each window/mode", async () => {
  const ui = setup();
  assert(ui.exportButton.disabled);
  assert.equal(await ui.download(), null);
  ui.requests[0].resolve({ ok: true, json: async () => payload() });
  await flush();
  assert(!ui.exportButton.disabled); // initial server-rendered seven-day matrix
  for (const [i, window] of ["7", "30", "90", "all"].entries()) {
    ui.clickWindow(window);
    assert(ui.exportButton.disabled);
    await flush();
    for (const mode of ["matrix", "list"]) {
      ui.clickMode(mode);
      await flush();
      const { file, layer } = await ui.download();
      validateLayer(layer);
      assert.equal(file, `thrunter-daily-attack-${window}-2026-12-26.json`);
      assert.deepEqual(counts(layer), { "T1037.001": i + 2, T1037: 1, T1560: 1 });
      assert(layer.techniques.every(t => !("tactic" in t)));
      const meta = metadata(layer);
      assert.equal(meta["Exported unique techniques"], "3");
      assert.equal(meta["Exported citations"], String(i + 4));
      assert.equal(meta["Matched techniques"], "7");
      assert.equal(meta["Matched citations"], String(i + 8));
      assert.match(ui.nodes["navigator-status"].textContent, /4 excluded \(4 citations\): 2 other matrix, 1 unknown, 1 retired, 0 unsupported/);
      const sub = layer.techniques.find(t => t.techniqueID === "T1037.001");
      assert.equal(sub.links.length, i + 2);
      assert.equal(sub.color, i < 2 ? "#c4dbe3" : "#8fb8c9");
      assert.equal(layer.techniques.find(t => t.techniqueID === "T1560").links.length, 1);
      assert.match(layer.description, /not prevalence, risk, tested detections or coverage/i);
      assert.match(layer.description, /unscored, not zero coverage/i);
    }
  }
  assert.equal(ui.requests.length, 1);
});

test("Navigator export uses combined filters and active tactic, with explicit empty or excluded states", async () => {
  const ui = setup();
  ui.requests[0].resolve({ ok: true, json: async () => payload() });
  await flush();
  ui.filter("search", "T1037");
  ui.filter("matrix", "enterprise");
  ui.filter("tactic", "TA0003"); // Persistence: parent and sub-technique have two tactics each
  await flush();
  const { layer } = await ui.download();
  validateLayer(layer);
  assert.deepEqual(counts(layer), { "T1037.001": 2, T1037: 1 });
  assert(layer.techniques.every(t => t.tactic === "persistence"));
  assert.equal(layer.selectTechniquesAcrossTactics, false);
  assert.equal(metadata(layer)["Technique search"], "T1037");
  assert.equal(metadata(layer)["Enterprise tactic filter"], "TA0003");
  assert.equal(metadata(layer)["Matched citations"], "3");
  ui.filter("matrix", "mobile");
  await flush();
  assert(ui.exportButton.disabled);
  assert.match(ui.nodes["navigator-status"].textContent, /No techniques match/);
  assert.equal(await ui.download(), null);
  ui.nodes["attack-reset"].handlers.click();
  ui.filter("matrix", "unmapped");
  await flush();
  assert(ui.exportButton.disabled);
  assert.match(ui.nodes["navigator-status"].textContent, /0 of 1 techniques.*1 unknown/);
  ui.nodes["attack-reset"].handlers.click();
  ui.filter("search", "T1026");
  await flush();
  assert(ui.exportButton.disabled);
  assert.match(ui.nodes["navigator-status"].textContent, /1 retired/);
});

test("Navigator export cannot use mismatched or unsupported payload and becomes available after correct retry", async () => {
  const ui = setup();
  ui.clickWindow("90");
  ui.requests[0].resolve({ ok: true, json: async () => ({ ...payload(), dataVersion: "b".repeat(64) }) });
  await flush();
  assert(ui.exportButton.disabled);
  assert.match(ui.nodes["navigator-status"].textContent, /Retry/);
  assert.equal(await ui.download(), null);
  assert.equal(ui.windows[0].attrs["aria-pressed"], "true");
  ui.clickWindow("90");
  assert.equal(ui.requests[1].options.cache, "reload");
  ui.requests[1].resolve({ ok: true, json: async () => payload() });
  await flush();
  assert(!ui.exportButton.disabled);
  assert.equal(ui.windows[2].attrs["aria-pressed"], "true");
  const { layer } = await ui.download();
  validateLayer(layer);
  assert.equal(metadata(layer).Window, "Last 90 days");
  assert.equal(counts(layer)["T1037.001"], 4);

  // Matching transport version is not a license to guess a missing vocabulary.
  const unsupported = setup();
  unsupported.requests[0].resolve({ ok: true, json: async () => ({ ...payload(), enterpriseVersion: "" }) });
  await flush();
  assert(unsupported.exportButton.disabled);
  assert.match(unsupported.nodes["navigator-status"].textContent, /vocabulary version required/);
  assert.equal(await unsupported.download(), null);

  // An Enterprise technique with an unusable tactic membership cannot be exported.
  const missingTactic = setup();
  const incomplete = payload();
  incomplete.windows["7"].techniques.find(t => t.id === "T1037.001").tactics = ["TA9999"];
  missingTactic.requests[0].resolve({ ok: true, json: async () => incomplete });
  await flush();
  assert.match(missingTactic.nodes["navigator-status"].textContent, /1 unsupported/);
  const { layer: partial } = await missingTactic.download();
  assert(!counts(partial)["T1037.001"]);
  validateLayer(partial);
});
