const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { setImmediate: flush } = require("node:timers/promises");
const test = require("node:test");
const { runInNewContext } = require("node:vm");

const PAGE_VERSION = "a".repeat(64);
const DATA_URL = `/attack/data-${PAGE_VERSION}.json`;
const versionAttribute = (name) => name === "data-attack-version" ? PAGE_VERSION : null;

// Minimal complete versioned payload for event-handler fixtures.
function matchingPayload(data = {}) {
  const windows = Object.fromEntries(["7", "30", "90", "all"].map((key) => [
    key, { techniques: [], tactics: [], other: [], ...data.windows?.[key] },
  ]));
  return { citations: [], ...data, dataVersion: PAGE_VERSION, windows };
}


test("ATT&CK window and citation details recover from a failed shared request", async () => {
  function element(attributes = {}) {
    return {
      attributes,
      events: {},
      hidden: true,
      textContent: "",
      innerHTML: "",
      getAttribute(name) { return this.attributes[name]; },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(type, fn) { this.events[type] = fn; },
      scrollIntoView() {},
    };
  }
  const nodes = Object.fromEntries([
    "heatmap", "heatmap-meta", "window-error", "technique-detail", "detail-title",
    "detail-meta", "detail-mitre", "detail-citations",
  ].map((name) => [`[data-${name}]`, element()]));
  const buttons = ["7", "30", "all"].map((days) => element({
    "data-window": days, "aria-pressed": String(days === "7"),
  }));
  const cell = element({ "data-technique-id": "T1059" });
  const emerging = element({ "data-technique-id": "T1059", "data-technique-window": "7" });
  const root = {
    getAttribute: versionAttribute,
    events: {},
    querySelector(selector) { return nodes[selector] || null; },
    querySelectorAll() { return buttons; },
    contains(node) { return node === cell || node === emerging; },
    addEventListener(type, fn) { this.events[type] = fn; },
  };
  const meta = nodes["[data-heatmap-meta]"];
  const heatmap = nodes["[data-heatmap]"];
  meta.textContent = "1 techniques · 1 technique-day";
  heatmap.innerHTML = "server-rendered seven-day heatmap";

  const technique = { id: "T1059", name: "Command and Scripting Interpreter", count: 2,
    level: 1, url: "https://attack.mitre.org/techniques/T1059/" };
  const data = {
    asOf: "2026-12-26",
    windows: {
      "7": { days: 7, techniqueCount: 1, citationCount: 1, techniques: [{ ...technique, count: 1 }] },
      "30": { days: 30, techniqueCount: 1, citationCount: 2, techniques: [technique],
        tactics: [{ name: "Execution", techniques: [technique] }] },
    },
    citations: ["2026-12-25", "2026-12-10"].map((date) => ({
      id: technique.id, date, context: "Example " + date, title: "Briefing",
      url: "/hunting/" + date + "/",
    })),
  };
  const requests = [];
  const source = readFileSync(join(__dirname, "../src/js/attack.js"), "utf8");
  runInNewContext(source, {
    document: { querySelector: () => root },
    fetch(url) {
      assert.equal(url, DATA_URL);
      return new Promise((resolve) => requests.push(resolve));
    },
  });
  const select30 = () => buttons[1].events.click();
  const pressed = () => buttons.map((button) => button.getAttribute("aria-pressed"));

  // A filter click shares the initial request. Do not label the old data as 30 days.
  select30();
  assert.equal(requests.length, 1);
  assert.deepEqual(pressed(), ["true", "false", "false"]);
  requests[0]({ ok: false, status: 503 });
  await flush();
  assert.deepEqual(pressed(), ["true", "false", "false"]);
  assert.equal(meta.textContent, "1 techniques · 1 technique-day");
  assert.equal(heatmap.innerHTML, "server-rendered seven-day heatmap");
  assert.equal(nodes["[data-window-error]"].hidden, false);

  // Retry without refreshing the page, coalescing rapid clicks into one request.
  buttons[2].events.click();
  select30();
  assert.equal(requests.length, 2);
  assert.deepEqual(pressed(), ["true", "false", "false"]);
  requests[1]({ ok: true, json: async () => matchingPayload(data) });
  await flush();
  assert.deepEqual(pressed(), ["false", "true", "false"]);
  assert.equal(meta.textContent, "1 techniques · 2 technique-days");
  assert.match(heatmap.innerHTML, /data-technique-id="T1059"/);
  assert.equal(nodes["[data-window-error]"].hidden, true);

  root.events.click({ target: { closest: () => cell } });
  await flush();
  assert.equal(requests.length, 2);
  assert.equal(nodes["[data-technique-detail]"].hidden, false);
  assert.match(nodes["[data-detail-meta]"].textContent, /2 technique-days/);
  assert.match(nodes["[data-detail-citations]"].innerHTML, /2026-12-10/);

  // Emerging rows always represent the latest seven days, independent of the heatmap.
  root.events.click({ target: { closest: () => emerging } });
  await flush();
  assert.deepEqual(pressed(), ["false", "true", "false"]);
  assert.match(nodes["[data-detail-meta]"].textContent, /1 technique-day in the latest 7 days/);
  assert.match(nodes["[data-detail-citations]"].innerHTML, /2026-12-25/);
  assert.doesNotMatch(nodes["[data-detail-citations]"].innerHTML, /2026-12-10/);
  select30();
  await flush();
  assert.match(nodes["[data-detail-meta]"].textContent, /1 technique-day in the latest 7 days/);

  root.events.click({ target: { closest: () => cell } });
  await flush();
  assert.match(nodes["[data-detail-meta]"].textContent, /2 technique-days in this window/);
  assert.equal(requests.length, 2);
});

test("Emerging TTPs table sorts numeric counts and preserves initial rank on ties", async () => {
  const rows = [
    { id: "first", current: 2, previous: 0, delta: 2 },
    { id: "second", current: 10, previous: 8, delta: 2 },
    { id: "third", current: 3, previous: 2, delta: 1 },
  ].map((row) => ({ ...row, getAttribute(name) { return String(row[name.slice(5)]); } }));
  const ordered = [...rows];
  const body = {
    querySelectorAll: () => [...ordered],
    appendChild(row) { ordered.splice(ordered.indexOf(row), 1); ordered.push(row); },
  };
  const controls = ["current", "previous", "delta"].map((key) => ({
    events: {},
    getAttribute: () => key,
    addEventListener(type, callback) { this.events[type] = callback; },
    parentElement: {
      sort: "none",
      getAttribute() { return this.sort; },
      setAttribute(name, value) { assert.equal(name, "aria-sort"); this.sort = value; },
    },
  }));
  const table = { querySelector: () => body, querySelectorAll: () => controls };
  const root = {
    getAttribute: versionAttribute,
    querySelector: (selector) => selector === "[data-emerging-table]" ? table : null,
    querySelectorAll: () => [],
    addEventListener() {},
  };
  runInNewContext(readFileSync(join(__dirname, "../src/js/attack.js"), "utf8"), {
    document: { querySelector: () => root },
    fetch: async () => ({ ok: true, json: async () => matchingPayload() }),
  });
  const order = () => ordered.map((row) => row.id);
  assert.deepEqual(order(), ["first", "second", "third"]);
  controls[0].events.click();
  assert.deepEqual(order(), ["second", "third", "first"]);
  assert.equal(controls[0].parentElement.sort, "descending");
  controls[0].events.click();
  assert.deepEqual(order(), ["first", "third", "second"]);
  assert.equal(controls[0].parentElement.sort, "ascending");
  controls[1].events.click();
  assert.deepEqual(order(), ["second", "third", "first"]);
  controls[2].events.click();
  assert.deepEqual(order(), ["first", "second", "third"]);
  assert.deepEqual(controls.map((control) => control.parentElement.sort), ["none", "none", "descending"]);
  await flush();
});

test("ATT&CK filters combine, count unique techniques, persist across windows, and reset", async () => {
  function element(attributes = {}) {
    return {
      attributes, value: "", events: {}, hidden: true, textContent: "", innerHTML: "",
      getAttribute(name) { return this.attributes[name]; },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(type, fn) { this.events[type] = fn; },
      scrollIntoView() {},
    };
  }
  const nodes = Object.fromEntries([
    "heatmap", "heatmap-meta", "window-error", "window-range", "attack-search",
    "attack-matrix", "attack-tactic", "attack-reset", "summary-scope", "summary-techniques",
    "summary-citations", "summary-briefings", "summary-first-seen",
  ].map((name) => [name, element()]));
  const windows = ["7", "30", "90", "all"].map((key) => element({
    "data-window": key, "aria-pressed": String(key === "7"),
  }));
  const root = {
    getAttribute: versionAttribute,
    querySelector: (selector) => nodes[selector.slice(6, -1)] || null,
    querySelectorAll: () => windows,
    addEventListener() {},
  };
  const powershell = { id: "T1059.001", name: "PowerShell", parent: "T1059",
    parentName: "Command and Scripting Interpreter", matrix: "enterprise",
    tactics: ["TA0002", "TA0003"], count: 2, level: 1, firstSeen: "2026-10-01" };
  const mobile = { id: "T1404", name: "Exploitation for Privilege Escalation",
    matrix: "mobile", tactics: [], count: 1, level: 1, firstSeen: "2026-12-26" };
  const short = {
    start: "2026-12-20", end: "2026-12-26", days: 7, techniqueCount: 2, citationCount: 3,
    briefingCount: 2, firstSeenCount: 1,
    techniques: [powershell, mobile],
    tactics: [
      { id: "TA0002", name: "Execution", techniques: [powershell] },
      { id: "TA0003", name: "Persistence", techniques: [powershell] },
      { id: "TA0004", name: "Privilege Escalation", techniques: [] },
    ],
    other: [{ matrix: "mobile", name: "Mobile", techniques: [mobile] },
      { matrix: "ics", name: "ICS", techniques: [] }],
  };
  const longerTechnique = { ...powershell, count: 4 };
  const long = { ...short, start: "2026-09-28", days: 90, citationCount: 5, briefingCount: 4, firstSeenCount: 2, techniques: [longerTechnique, mobile],
    tactics: short.tactics.map((tactic) => ({ ...tactic, techniques: tactic.techniques.length ? [longerTechnique] : [] })) };
  const payload = { asOf: "2026-12-26", windows: { "7": short, "90": long },
    citations: [
      ...["2026-10-01", "2026-12-10", "2026-12-25", "2026-12-25"].map((date, i) =>
        ({ date, id: powershell.id, section: "hunting", context: "Example " + i })),
      { date: "2026-12-26", id: mobile.id, section: "hunting", context: "Mobile" },
    ] };
  const metrics = () => ["techniques", "citations", "briefings", "first-seen"]
    .map((name) => nodes["summary-" + name].textContent);
  const requests = [];
  runInNewContext(readFileSync(join(__dirname, "../src/js/attack.js"), "utf8"), {
    document: { querySelector: () => root },
    fetch: () => new Promise((resolve) => requests.push(resolve)),
  });
  const search = (query) => {
    nodes["attack-search"].value = query;
    nodes["attack-search"].events.input();
  };
  const select = (name, value) => {
    nodes[name].value = value;
    nodes[name].events.change();
  };
  const meta = nodes["heatmap-meta"];
  const html = () => nodes.heatmap.innerHTML;

  // Failed initial request restores the previous filter state, then retry works.
  meta.textContent = "2 techniques · 3 technique-days";
  ["2", "3", "2", "1"].forEach((value, i) => {
    nodes["summary-" + ["techniques", "citations", "briefings", "first-seen"][i]].textContent = value;
  });
  search("PowerShell");
  requests[0]({ ok: false, status: 503 });
  await flush();
  assert.equal(nodes["attack-search"].value, "");
  assert.equal(meta.textContent, "2 techniques · 3 technique-days");
  assert.equal(nodes["window-error"].hidden, false);
  assert.deepEqual(metrics(), ["2", "3", "2", "1"]);

  // A 90-day click and a subsequent search share a request; latest filters win.
  windows[2].events.click();
  search("SCRIPTING INTERPRETER");
  assert.equal(requests.length, 2);
  requests[1]({ ok: true, json: async () => matchingPayload(payload) });
  await flush();
  assert.equal(windows[2].getAttribute("aria-pressed"), "true");
  assert.equal(meta.textContent, "1 of 2 techniques · 4 of 5 technique-days");
  assert.deepEqual(metrics(), ["1 of 2", "4 of 5", "3 of 4", "1 of 2"]);
  assert.match(nodes["window-range"].textContent, /2026-09-28 to 2026-12-26/);
  // Two tactic placements, one logical technique and four citations.
  assert.equal((html().match(/data-technique-id="T1059.001"/g) || []).length, 2);
  assert.match(html(), /class="heatmap-enterprise"/);
  assert.match(html(), /<details class="heatmap-tactic" data-heatmap-group="TA0004" open>/);
  assert.match(html(), /No archive citations/);
  assert.match(html(), /No matching techniques/);
  assert.match(html(), /Other matrices and unmapped techniques/);

  select("attack-tactic", "TA0002");
  await flush();
  assert.equal((html().match(/data-technique-id="T1059.001"/g) || []).length, 1);
  assert.equal(meta.textContent, "1 of 2 techniques · 4 of 5 technique-days");
  select("attack-matrix", "mobile");
  await flush();
  assert.match(html(), /No techniques match/);
  assert.equal(meta.textContent, "0 of 2 techniques · 0 of 5 technique-days");
  assert.deepEqual(metrics(), ["0 of 2", "0 of 5", "0 of 4", "0 of 2"]);

  nodes["attack-reset"].events.click();
  await flush();
  assert.equal(meta.textContent, "2 techniques · 5 technique-days");
  assert.deepEqual(metrics(), ["2", "5", "4", "2"]);
  assert.equal(windows[2].getAttribute("aria-pressed"), "true");
  select("attack-matrix", "mobile");
  await flush();
  assert.match(html(), /T1404/);
  assert.doesNotMatch(html(), /T1059/);
  assert.doesNotMatch(html(), /class="heatmap-enterprise"/);
  assert.equal(meta.textContent, "1 of 2 techniques · 1 of 5 technique-days");
  nodes["attack-reset"].events.click();
  search("t1059.001");
  windows[0].events.click();
  await flush();
  assert.equal(meta.textContent, "1 of 2 techniques · 2 of 3 technique-days");
  assert.deepEqual(metrics(), ["1 of 2", "2 of 3", "1 of 2", "0 of 1"]);
  assert.equal(nodes["attack-search"].value, "t1059.001");
  assert.equal(requests.length, 2);
});

test("technique drawer closes, restores focus, ignores closed requests and scopes query metadata", async () => {
  let focused = null;
  function element(attributes = {}) {
    return {
      attributes, events: {}, hidden: true, textContent: "", innerHTML: "",
      getAttribute(name) { return this.attributes[name]; },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(type, callback) { this.events[type] = callback; },
      focus() { focused = this; },
    };
  }
  const nodes = Object.fromEntries([
    "technique-detail", "detail-title", "detail-meta", "detail-mitre", "detail-context",
    "detail-citations", "detail-close", "detail-query-note", "detail-queries",
  ].map((name) => [name, element()]));
  const cell = element({ "data-technique-id": "T1059.001" });
  const root = {
    getAttribute: versionAttribute,
    events: {}, querySelector: (selector) => nodes[selector.slice(6, -1)] || null,
    querySelectorAll: (selector) => selector === "[data-technique-id]" ? [cell] : [],
    contains: (node) => node === cell,
    addEventListener(type, fn) { this.events[type] = fn; },
  };
  const doc = { events: {}, querySelector: () => root,
    addEventListener(type, callback) { this.events[type] = callback; } };
  const technique = { id: "T1059.001", name: "PowerShell", matrix: "enterprise",
    tactics: ["TA0002"], count: 1, url: "https://attack.mitre.org/techniques/T1059/001/" };
  const record = (date, id, file) => ({
    date, title: "Example", file, url: "https://example.test/" + file,
    briefingUrl: "/hunting/" + date + "/", techniques: [{ id, citedId: id }],
  });
  const data = {
    asOf: "2026-12-25",
    windows: { "7": { start: "2026-12-19", end: "2026-12-25", days: 7, techniques: [technique],
      tactics: [{ id: "TA0002", name: "Execution", techniques: [technique] }] } },
    citations: [{ id: technique.id, date: "2026-12-25", title: "Briefing", context: "Hunt A",
      url: "/hunting/2026-12-25/#hunt-a" }],
    queryIndex: { available: true, records: [
      record("2026-12-25", technique.id, "matched.esql"),
      record("2026-12-18", technique.id, "old.esql"),
      record("2026-12-25", "T1059", "parent.esql"),
    ], unavailable: [{ date: "2026-12-25", count: 1 }, { date: "2026-12-18", count: 2 }] },
  };
  let calls = [];
  runInNewContext(readFileSync(join(__dirname, "../src/js/attack.js"), "utf8"), {
    document: doc, fetch: () => new Promise((resolve) => calls.push(resolve)),
  });
  const click = () => root.events.click({ target: { closest: () => cell } });
  click();
  assert.equal(focused, nodes["detail-close"]);
  assert.equal(cell.getAttribute("aria-expanded"), "true");
  nodes["detail-close"].events.click();
  assert.equal(focused, cell);
  assert.equal(cell.getAttribute("aria-expanded"), "false");
  calls[0]({ ok: false });
  await flush();
  assert.equal(nodes["technique-detail"].hidden, true);

  click();
  calls[1]({ ok: false });
  await flush();
  assert.match(nodes["detail-meta"].textContent, /could not be loaded/);
  assert.equal(nodes["detail-citations"].innerHTML, "");
  click();
  calls[2]({ ok: true, json: async () => matchingPayload(data) });
  await flush();
  assert.match(nodes["detail-context"].textContent, /Execution/);
  assert.match(nodes["detail-citations"].innerHTML, /#hunt-a/);
  assert.match(nodes["detail-queries"].innerHTML, /matched.esql/);
  assert.doesNotMatch(nodes["detail-queries"].innerHTML, /old.esql|parent.esql/);
  assert.match(nodes["detail-query-note"].textContent, /1 query file lacks usable/);
  doc.events.keydown({ key: "Escape", preventDefault() {} });
  assert.equal(nodes["technique-detail"].hidden, true);
  assert.equal(focused, cell);
  assert.equal(cell.getAttribute("aria-expanded"), "false");

  // Same cached payload, but the exact technique has no available mapped records.
  data.queryIndex.records = [];
  click();
  await flush();
  assert.match(nodes["detail-query-note"].textContent, /No query files explicitly tagged/);
  data.queryIndex.available = false;
  click();
  await flush();
  assert.match(nodes["detail-query-note"].textContent, /metadata is unavailable/);
});

test("matrix/list switching shares filters, unique rows, sort state, and the detail drawer", async () => {
  function element(attributes = {}) {
    return {
      attributes, value: "", events: {}, hidden: true, textContent: "", innerHTML: "",
      getAttribute(name) { return this.attributes[name]; },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(type, fn) { this.events[type] = fn; },
      focus() {},
    };
  }
  const nodes = Object.fromEntries([
    "heatmap", "heatmap-meta", "window-error", "attack-search", "attack-reset",
    "technique-detail", "detail-title", "detail-meta", "detail-mitre", "detail-citations",
  ].map((name) => [name, element()]));
  const windows = ["7", "all"].map((key) => element({
    "data-window": key, "aria-pressed": String(key === "7"),
  }));
  const modes = ["matrix", "list"].map((key) => element({
    "data-view": key, "aria-pressed": String(key === "matrix"),
  }));
  const cell = element({ "data-technique-id": "T1059" });
  const sorts = ["count", "name", "delta", "briefingCount"].map((key) => element({ "data-list-sort": key }));
  const root = {
    getAttribute: versionAttribute,
    events: {},
    querySelector: (selector) => nodes[selector.slice(6, -1)] || null,
    querySelectorAll: (selector) => selector === "[data-window]" ? windows :
      selector === "[data-view]" ? modes : selector === "[data-technique-id]" ? [cell] : [],
    contains: (target) => [cell, ...sorts].includes(target),
    addEventListener(type, fn) { this.events[type] = fn; },
  };
  const techniques = [
    { id: "T1059", name: "Command and Scripting Interpreter", count: 10, briefingCount: 3,
      previousCount: 15, delta: -5, matrix: "enterprise", tactics: ["TA0002", "TA0003"], level: 4 },
    { id: "T1078", name: "Valid Accounts", count: 2, briefingCount: 2,
      previousCount: 0, delta: 2, matrix: "enterprise", tactics: ["TA0003"], level: 2 },
    { id: "T1404", name: "Exploitation for Privilege Escalation", count: 1, briefingCount: null,
      previousCount: 1, delta: 0, matrix: "mobile", tactics: [], level: 1 },
  ];
  const week = {
    start: "2026-12-19", end: "2026-12-25", days: 7, techniqueCount: 3, citationCount: 13,
    techniques, comparison: { available: true, start: "2026-12-12", end: "2026-12-18" },
    tactics: [{ id: "TA0002", name: "Execution", techniques: [techniques[0]] },
      { id: "TA0003", name: "Persistence", techniques: techniques.slice(0, 2) }],
    other: [{ id: "mobile", matrix: "mobile", name: "Mobile", techniques: [techniques[2]] }],
  };
  const all = { ...week, start: "2026-11-24", days: "all", comparison: { available: false },
    techniques: techniques.map((t) => ({ ...t, delta: null, previousCount: null })) };
  const requests = [];
  runInNewContext(readFileSync(join(__dirname, "../src/js/attack.js"), "utf8"), {
    document: { querySelector: () => root },
    fetch: () => new Promise((resolve) => requests.push(resolve)),
  });
  const order = () => [...nodes.heatmap.innerHTML.matchAll(/data-list-technique="([^"]+)"/g)].map((m) => m[1]);
  const click = (target) => root.events.click({ target: { closest: (selector) =>
    selector === "[data-list-sort]" ? (sorts.includes(target) ? target : null) :
      (target === cell ? target : null) } });
  nodes.heatmap.innerHTML = "server-rendered matrix";
  modes[1].events.click();
  requests[0]({ ok: false });
  await flush();
  assert.equal(modes[0].getAttribute("aria-pressed"), "true");
  assert.equal(nodes.heatmap.innerHTML, "server-rendered matrix");

  modes[1].events.click();
  nodes["attack-search"].value = "T10";
  nodes["attack-search"].events.input();
  requests[1]({ ok: true, json: async () => matchingPayload({ asOf: "2026-12-25", windows: { "7": week, all }, citations: [] }) });
  await flush();
  assert.equal(modes[1].getAttribute("aria-pressed"), "true");
  assert.deepEqual(order(), ["T1059", "T1078"]);
  assert.equal(nodes["heatmap-meta"].textContent, "2 of 3 techniques · 12 of 13 technique-days");
  assert.match(nodes.heatmap.innerHTML, /2026-12-12 to 2026-12-18/);
  click(sorts[0]);
  assert.deepEqual(order(), ["T1078", "T1059"]);
  click(sorts[1]);
  assert.deepEqual(order(), ["T1059", "T1078"]);
  click(sorts[2]);
  assert.deepEqual(order(), ["T1078", "T1059"]);
  click(sorts[2]);
  assert.deepEqual(order(), ["T1059", "T1078"]);

  modes[0].events.click();
  await flush();
  assert.equal((nodes.heatmap.innerHTML.match(/data-technique-id="T1059"/g) || []).length, 2);
  assert.equal(nodes["attack-search"].value, "T10");
  modes[1].events.click();
  await flush();
  assert.deepEqual(order(), ["T1059", "T1078"]); // ascending change persists
  nodes["attack-reset"].events.click();
  await flush();
  assert.deepEqual(order(), ["T1059", "T1404", "T1078"]);
  click(sorts[3]);
  assert.deepEqual(order(), ["T1059", "T1078", "T1404"]);
  click(sorts[3]);
  assert.deepEqual(order(), ["T1078", "T1059", "T1404"]); // unknown stays last
  windows[1].events.click();
  await flush();
  assert.match(nodes.heatmap.innerHTML, /Change unavailable/);
  assert.match(nodes.heatmap.innerHTML, /data-list-sort="delta" disabled/);
  click(cell);
  await flush();
  assert.equal(nodes["technique-detail"].hidden, false);
  assert.match(nodes["detail-title"].textContent, /T1059/);
  assert.equal(cell.getAttribute("aria-expanded"), "true");
  assert.equal(requests.length, 2);
});

test("successful HTTP responses with old schema or wrong page version are retryable and never render", async () => {
  function element(attributes = {}) {
    return {
      attributes, events: {}, hidden: true, textContent: "", innerHTML: "",
      getAttribute(name) { return this.attributes[name]; },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(type, fn) { this.events[type] = fn; },
    };
  }
  const nodes = Object.fromEntries(["heatmap", "heatmap-meta", "window-range", "window-error"]
    .map((name) => [name, element()]));
  const windows = ["7", "90"].map((key) => element({
    "data-window": key, "aria-pressed": String(key === "7"),
  }));
  const modes = ["matrix", "list"].map((key) => element({
    "data-view": key, "aria-pressed": String(key === "matrix"),
  }));
  const root = {
    getAttribute: versionAttribute, querySelector: (selector) => nodes[selector.slice(6, -1)] || null,
    querySelectorAll: (selector) => selector === "[data-window]" ? windows :
      selector === "[data-view]" ? modes : [], addEventListener() {},
  };
  nodes.heatmap.innerHTML = "server-rendered current page";
  nodes["heatmap-meta"].textContent = "1 techniques · 1 technique-day";
  nodes["window-range"].textContent = "2026-12-19 to 2026-12-25 (UTC, inclusive)";
  const requests = [];
  runInNewContext(readFileSync(join(__dirname, "../src/js/attack.js"), "utf8"), {
    document: { querySelector: () => root },
    fetch(url, options) {
      assert.equal(url, DATA_URL);
      return new Promise((resolve) => requests.push({ resolve, cache: options.cache }));
    },
  });
  const data = matchingPayload({
    asOf: "2026-12-25",
    windows: { "90": { start: "2026-09-27", end: "2026-12-25", days: 90,
      techniqueCount: 2, citationCount: 5 } },
  });
  const oldSchema = { ...data, windows: { ...data.windows } };
  delete oldSchema.dataVersion;
  delete oldSchema.windows["90"];
  const priorDate = { ...data, dataVersion: "b".repeat(64), asOf: "2026-12-24" };
  const sameDateRevision = { ...data, dataVersion: "c".repeat(64) };
  const incompleteMatchingTag = { ...data, windows: { ...data.windows } };
  delete incompleteMatchingTag.windows["90"];

  // Every response is HTTP 200, including the stale versions. Neither window nor list
  // is allowed to commit, even when the response has a valid shape and identical date.
  const rejected = [oldSchema, priorDate, sameDateRevision, incompleteMatchingTag];
  for (let i = 0; i < rejected.length; i++) {
    windows[1].events.click();
    modes[1].events.click();
    assert.equal(requests.length, i + 1);
    assert.equal(requests[i].cache, i === 0 ? "default" : "reload");
    requests[i].resolve({ ok: true, json: async () => rejected[i] });
    await flush();
    assert.equal(windows[0].getAttribute("aria-pressed"), "true");
    assert.equal(modes[0].getAttribute("aria-pressed"), "true");
    assert.equal(nodes.heatmap.innerHTML, "server-rendered current page");
    assert.equal(nodes["heatmap-meta"].textContent, "1 techniques · 1 technique-day");
    assert.match(nodes["window-range"].textContent, /2026-12-25/);
    assert.equal(nodes["window-error"].hidden, false);
  }
  windows[1].events.click();
  modes[1].events.click();
  assert.equal(requests.length, 5);
  assert.equal(requests[4].cache, "reload");
  requests[4].resolve({ ok: true, json: async () => data });
  await flush();
  assert.equal(windows[1].getAttribute("aria-pressed"), "true");
  assert.equal(modes[1].getAttribute("aria-pressed"), "true");
  assert.equal(nodes["heatmap-meta"].textContent, "2 techniques · 5 technique-days");
  assert.match(nodes["window-range"].textContent, /2026-09-27 to 2026-12-25/);
  assert.equal(nodes["window-error"].hidden, true);
  modes[0].events.click();
  await flush();
  assert.equal(requests.length, 5); // Matching payload remains cached.
});

test("unversioned cached HTML keeps its static view and asks for refresh, without fetching latest data", async () => {
  const error = { hidden: true };
  const heatmap = { innerHTML: "original markup" };
  let click;
  const button = {
    getAttribute: () => "90",
    addEventListener(type, fn) { click = fn; },
  };
  const root = {
    getAttribute: () => null,
    querySelector: (selector) => selector === "[data-window-error]" ? error :
      selector === "[data-heatmap]" ? heatmap : null,
    querySelectorAll: (selector) => selector === "[data-window]" ? [button] : [],
    addEventListener() {},
  };
  let requests = 0;
  runInNewContext(readFileSync(join(__dirname, "../src/js/attack.js"), "utf8"), {
    document: { querySelector: () => root }, fetch: () => { requests++; },
  });
  click();
  await flush();
  assert.equal(requests, 0);
  assert.equal(heatmap.innerHTML, "original markup");
  assert.equal(error.hidden, false);
  assert.match(error.textContent, /Refresh this page/);
});

test("Emerging source changes replace one scroll region and preserve sort; unrelated view changes do not rebuild it", async () => {
  function element(attributes = {}) {
    return {
      attributes, events: {}, value: "", hidden: true, textContent: "", innerHTML: "",
      getAttribute(name) { return this.attributes[name]; },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(type, fn) { this.events[type] = fn; },
    };
  }
  let replacements = 0, contents, table;
  const makeTable = (values) => {
    const rows = values.map(([current, previous, delta]) => element({
      "data-current": String(current), "data-previous": String(previous), "data-delta": String(delta),
    }));
    const body = {
      querySelectorAll: () => [...rows],
      appendChild(row) { rows.splice(rows.indexOf(row), 1); rows.push(row); },
    };
    const controls = ["current", "previous", "delta"].map(key => ({
      ...element({ "data-emerging-sort": key }), parentElement: element({ "aria-sort": "none" }),
    }));
    return {
      querySelector: () => body, querySelectorAll: () => controls,
      controls, counts: () => rows.map(r => Number(r.getAttribute("data-current"))),
      set outerHTML(_) { assert.fail("Replacing the table nests scroll wrappers; replace the outer region"); },
    };
  };
  table = makeTable([[1, 0, 1], [3, 0, 3]]);
  contents = {
    set outerHTML(html) {
      replacements++;
      const values = [...html.matchAll(/data-current="(\d+)" data-previous="(\d+)" data-delta="(-?\d+)"/g)]
        .map(m => m.slice(1).map(Number));
      table = values.length ? makeTable(values) : null;
    },
  };
  const panel = {
    querySelector(selector) {
      if (selector === "[data-emerging-table]") return table;
      if (selector === ".emerging-table-wrap, .attack-empty") return contents;
      if (selector === "[data-emerging-table], .attack-empty") return table || contents;
      return null;
    },
  };
  const nodes = { "emerging-panel": panel, heatmap: element(), "attack-search": element() };
  const windows = ["7", "30", "all"].map(key => element({ "data-window": key, "aria-pressed": String(key === "7") }));
  const sources = ["all", "hunting", "intel"].map(key => element({ "data-source": key, "aria-pressed": String(key === "all") }));
  const root = {
    getAttribute: versionAttribute,
    querySelector: selector => selector === "[data-emerging-table]" ? table : nodes[selector.slice(6, -1)] || null,
    querySelectorAll: selector => selector === "[data-window]" ? windows : selector === "[data-source]" ? sources : [],
    addEventListener() {},
  };
  const { buildAttackView, buildClientPayload } = require("../lib/attack-heatmap");
  const makeCitation = (id, date, section) => ({ id, date, section, title: "Briefing", context: id, url: `/${section}/${date}/` });
  const data = buildClientPayload(buildAttackView([
    makeCitation("T1059", "2026-12-25", "hunting"),
    makeCitation("T1078", "2026-12-24", "hunting"),
    makeCitation("T1078", "2026-12-25", "hunting"),
    makeCitation("T1078", "2026-12-26", "hunting"),
  ]));
  runInNewContext(readFileSync(join(__dirname, "../src/js/attack.js"), "utf8"), {
    document: { querySelector: () => root },
    fetch: async () => ({ ok: true, json: async () => ({ ...data, dataVersion: PAGE_VERSION }) }),
  });
  await flush();
  table.controls[0].events.click();
  assert.deepEqual(table.counts(), [3, 1]);
  windows[1].events.click();
  await flush();
  nodes["attack-search"].value = "T1059";
  nodes["attack-search"].events.input();
  await flush();
  assert.equal(replacements, 0);
  assert.equal(table.controls[0].parentElement.getAttribute("aria-sort"), "descending");
  sources[1].events.click();
  await flush();
  assert.equal(replacements, 1);
  assert.deepEqual(table.counts(), [3, 1]);
  assert.equal(table.controls[0].parentElement.getAttribute("aria-sort"), "descending");
  sources[2].events.click();
  await flush();
  assert.equal(replacements, 2);
  assert.equal(table, null);
  sources[0].events.click();
  await flush();
  assert.equal(replacements, 3);
  assert.deepEqual(table.counts(), [3, 1]);
  assert.equal(table.controls[0].parentElement.getAttribute("aria-sort"), "descending");
});
