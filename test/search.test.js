const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { setImmediate: flush } = require("node:timers/promises");
const test = require("node:test");
const { runInNewContext } = require("node:vm");

test("Enter waits for the edited query rather than opening an old result", async () => {
  const clicks = [];
  const calls = [];
  const event = { preventDefault() {} };
  function element(tagName) {
    return {
      tagName,
      value: "",
      children: [],
      get childNodes() { return this.children; },
      content: { childNodes: [] },
      events: {},
      addEventListener(type, fn) { this.events[type] = fn; },
      appendChild(child) { this.children.push(child); },
      replaceChildren() { this.children = []; },
      querySelectorAll() { return this.children.flatMap((item) => item.children); },
      setAttribute() {},
      removeAttribute() {},
      click() { clicks.push(this.href); },
    };
  }
  const nodes = Object.fromEntries([
    [".site-search-form", "form"], ["#site-search", "input"],
    ["#site-search-panel", "div"], ["#site-search-status", "p"],
    ["#site-search-results", "ul"],
  ].map(([selector, tag]) => [selector, element(tag)]));
  const input = nodes["#site-search"];
  const list = nodes["#site-search-results"];
  const submit = () => nodes[".site-search-form"].events.submit(event);
  let timer;
  let resolveBeta;
  const betaReady = new Promise((resolve) => { resolveBeta = resolve; });
  const pagefind = {
    async search(query) {
      calls.push(query);
      if (query === "beta") await betaReady;
      return { results: [{ data: async () => ({ url: "/" + query, content: query }) }] };
    },
  };
  const source = readFileSync(join(__dirname, "../src/js/search.js"), "utf8");
  // Replace only the module boundary: exercise the real browser event handlers.
  const pagefindImport = 'import("/pagefind/pagefind.js")';
  assert.ok(source.includes(pagefindImport));
  runInNewContext(source.replace(pagefindImport, "Promise.resolve(pagefind)"), {
    pagefind, URLSearchParams,
    document: {
      querySelector: () => ({ querySelector: (s) => nodes[s] }),
      createElement: element,
      addEventListener() {},
    },
    window: {
      location: { search: "" },
      setTimeout(fn) { timer = fn; return 1; },
      clearTimeout() { timer = null; },
    },
  });
  const edit = (query) => {
    input.value = query;
    input.events.input(event);
  };

  edit("alpha");
  await timer();
  assert.equal(list.querySelectorAll()[0].href, "/alpha");

  edit("beta");
  submit(); // Before the debounce fires.
  assert.deepEqual(clicks, []);
  assert.equal(list.children.length, 0);
  await flush();
  assert.deepEqual(calls, ["alpha", "beta"]);

  submit(); // The replacement search is still in flight.
  assert.deepEqual(clicks, []);
  resolveBeta();
  await flush();
  assert.deepEqual(calls, ["alpha", "beta"]);
  submit();
  assert.deepEqual(clicks, ["/beta"]);
});
