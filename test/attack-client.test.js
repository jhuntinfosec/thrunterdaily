const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { setImmediate: flush } = require("node:timers/promises");
const test = require("node:test");
const { runInNewContext } = require("node:vm");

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
    events: {},
    querySelector(selector) { return nodes[selector] || null; },
    querySelectorAll() { return buttons; },
    contains(node) { return node === cell || node === emerging; },
    addEventListener(type, fn) { this.events[type] = fn; },
  };
  const meta = nodes["[data-heatmap-meta]"];
  const heatmap = nodes["[data-heatmap]"];
  meta.textContent = "1 techniques · 1 citations";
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
      assert.equal(url, "/attack/data.json");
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
  assert.equal(meta.textContent, "1 techniques · 1 citations");
  assert.equal(heatmap.innerHTML, "server-rendered seven-day heatmap");
  assert.equal(nodes["[data-window-error]"].hidden, false);

  // Retry without refreshing the page, coalescing rapid clicks into one request.
  buttons[2].events.click();
  select30();
  assert.equal(requests.length, 2);
  assert.deepEqual(pressed(), ["true", "false", "false"]);
  requests[1]({ ok: true, json: async () => data });
  await flush();
  assert.deepEqual(pressed(), ["false", "true", "false"]);
  assert.equal(meta.textContent, "1 techniques · 2 citations");
  assert.match(heatmap.innerHTML, /data-technique-id="T1059"/);
  assert.equal(nodes["[data-window-error]"].hidden, true);

  root.events.click({ target: { closest: () => cell } });
  await flush();
  assert.equal(requests.length, 2);
  assert.equal(nodes["[data-technique-detail]"].hidden, false);
  assert.match(nodes["[data-detail-meta]"].textContent, /2 citations/);
  assert.match(nodes["[data-detail-citations]"].innerHTML, /2026-12-10/);

  // Emerging rows always represent the latest seven days, independent of the heatmap.
  root.events.click({ target: { closest: () => emerging } });
  await flush();
  assert.deepEqual(pressed(), ["false", "true", "false"]);
  assert.match(nodes["[data-detail-meta]"].textContent, /1 citation in the latest 7 days/);
  assert.match(nodes["[data-detail-citations]"].innerHTML, /2026-12-25/);
  assert.doesNotMatch(nodes["[data-detail-citations]"].innerHTML, /2026-12-10/);
  select30();
  await flush();
  assert.match(nodes["[data-detail-meta]"].textContent, /1 citation in the latest 7 days/);

  root.events.click({ target: { closest: () => cell } });
  await flush();
  assert.match(nodes["[data-detail-meta]"].textContent, /2 citations in this window/);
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
    querySelector: (selector) => selector === "[data-emerging-table]" ? table : null,
    querySelectorAll: () => [],
    addEventListener() {},
  };
  runInNewContext(readFileSync(join(__dirname, "../src/js/attack.js"), "utf8"), {
    document: { querySelector: () => root },
    fetch: async () => ({ ok: true, json: async () => ({}) }),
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
