const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { setImmediate: flush } = require("node:timers/promises");
const test = require("node:test");
const { runInNewContext } = require("node:vm");
const MarkdownIt = require("markdown-it");
const wrapCodeBlocks = require("../lib/wrap-code-blocks");

function createMockElement(tagName) {
  const classes = new Set();
  const attrs = {};
  const listeners = {};
  return {
    tagName: tagName.toUpperCase(),
    type: "",
    innerHTML: "",
    textContent: "",
    value: "",
    style: {},
    children: [],
    attrs,
    listeners,
    get className() {
      return Array.from(classes).join(" ");
    },
    set className(val) {
      classes.clear();
      String(val || "")
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => classes.add(c));
    },
    classList: {
      add(...names) {
        names.forEach((n) => classes.add(n));
      },
      remove(...names) {
        names.forEach((n) => classes.delete(n));
      },
      contains(name) {
        return classes.has(name);
      },
    },
    setAttribute(name, val) {
      attrs[name] = String(val);
    },
    getAttribute(name) {
      return attrs[name];
    },
    addEventListener(type, fn) {
      listeners[type] = fn;
    },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      return child;
    },
    select() {},
    querySelector(selector) {
      if (selector === ".code-copy-btn") {
        return this.children.find((c) => c.classList.contains("code-copy-btn")) || null;
      }
      if (selector === "[data-query-original]") return this._original || null;
      if (selector === "pre > code") {
        return this._code || null;
      }
      return null;
    },
  };
}

function runCopyScript({ codeText, originalJson, clipboard, execCommand }) {
  const block = createMockElement("div");
  block.className = "code-block";
  const code = createMockElement("code");
  code.textContent = codeText;
  block._code = code;
  if (originalJson !== undefined) {
    block._original = createMockElement("script");
    block._original.textContent = originalJson;
  }

  const body = createMockElement("body");
  let nextTimerId = 1;
  const timers = new Map();

  const source = readFileSync(join(__dirname, "../src/js/copy-code.js"), "utf8");
  runInNewContext(source, {
    navigator: clipboard ? { clipboard } : {},
    document: {
      body,
      querySelectorAll(selector) {
        return selector === ".code-block" ? [block] : [];
      },
      createElement: createMockElement,
      execCommand,
    },
    window: {
      setTimeout(fn, ms) {
        const id = nextTimerId++;
        timers.set(id, { fn, ms });
        return id;
      },
      clearTimeout(id) {
        timers.delete(id);
      },
    },
  });

  const button = block.querySelector(".code-copy-btn");
  const liveRegion = body.children[0];
  return { block, button, liveRegion, timers };
}

test("wrapCodeBlocks wraps fenced esql and kql blocks without altering content or inline code", () => {
  const md = new MarkdownIt({ html: false, linkify: false, typographer: true });
  wrapCodeBlocks(md);

  const raw = [
    "Inline `process.name` stays inline.",
    "",
    "```esql",
    "FROM logs-endpoint.events.process-*",
    "| LIMIT 10",
    "```",
    "",
    "```kql",
    "data_stream.dataset:citrix_adc.*",
    "```",
    "",
    "```",
    "plain block",
    "```",
  ].join("\n");

  const html = md.render(raw);
  assert.match(html, /<p>Inline <code>process\.name<\/code> stays inline\.<\/p>/);
  assert.match(
    html,
    /<div class="code-block" data-code-lang="esql"><pre><code class="language-esql">FROM logs-endpoint\.events\.process-\*\n\| LIMIT 10\n<\/code><\/pre>\n<\/div>/
  );
  assert.match(
    html,
    /<div class="code-block" data-code-lang="kql"><pre><code class="language-kql">data_stream\.dataset:citrix_adc\.\*\n<\/code><\/pre>\n<\/div>/
  );
  assert.match(
    html,
    /<div class="code-block"><pre><code>plain block\n<\/code><\/pre>\n<\/div>/
  );
});

test("copy-code injects double-square button, copies without trailing newline, and resets checkmark", async () => {
  const copied = [];
  const { button, liveRegion, timers } = runCopyScript({
    codeText: "FROM logs-*\n| SORT @timestamp DESC\n",
    clipboard: {
      async writeText(text) {
        copied.push(text);
      },
    },
  });

  assert.ok(button, "copy button should be appended");
  assert.equal(button.type, "button");
  assert.equal(button.getAttribute("data-pagefind-ignore"), "");
  assert.match(button.innerHTML, /<rect /);
  assert.equal(button.classList.contains("is-copied"), false);

  button.listeners.click();
  await flush();

  assert.deepEqual(copied, ["FROM logs-*\n| SORT @timestamp DESC"]);
  assert.equal(button.classList.contains("is-copied"), true);
  assert.match(button.innerHTML, /M3 8\.5L6\.5 12L13 4\.5/);
  assert.equal(button.getAttribute("aria-label"), "Copied to clipboard");
  assert.equal(liveRegion.textContent, "Copied query to clipboard.");
  assert.equal(timers.size, 1);

  const firstTimerId = Array.from(timers.keys())[0];
  button.listeners.click();
  await flush();
  assert.equal(timers.has(firstTimerId), false);
  assert.equal(timers.size, 1);

  const [{ fn, ms }] = Array.from(timers.values());
  assert.equal(ms, 2000);
  fn();
  assert.equal(button.classList.contains("is-copied"), false);
  assert.match(button.innerHTML, /<rect /);
  assert.equal(button.getAttribute("aria-label"), "Copy query to clipboard");
});

test("copy-code falls back to execCommand when navigator.clipboard is unavailable", async () => {
  let execCalls = 0;
  const { button } = runCopyScript({
    codeText: "data_stream.dataset:okta.system\n",
    clipboard: null,
    execCommand(cmd) {
      execCalls++;
      return cmd === "copy";
    },
  });

  button.listeners.click();
  await flush();

  assert.equal(execCalls, 1);
  assert.equal(button.classList.contains("is-copied"), true);
});

test("library uses the shared icon and copies original JSON text without trimming or HTML newline normalization", async () => {
  const raw = '\uFEFF// Example query\r\nFROM logs-*\r\n| WHERE name == "<test>"\r\n';
  const copied = [];
  const { button, liveRegion, timers } = runCopyScript({
    codeText: raw.replaceAll("\r\n", "\n"),
    originalJson: JSON.stringify(raw),
    clipboard: { async writeText(text) { copied.push(text); } },
  });
  assert.match(button.innerHTML, /<rect /);
  await button.listeners.click();
  assert.deepEqual(copied, [raw]);
  assert.equal(button.getAttribute("aria-label"), "Copied to clipboard");
  assert.equal(liveRegion.textContent, "Copied query to clipboard.");
  assert.match(button.innerHTML, /M3 8\.5L6\.5 12L13 4\.5/);
  [...timers.values()][0].fn();
  assert.match(button.innerHTML, /<rect /);
});

test("library uses the shared clipboard fallback and reports failure without false success", async () => {
  let original;
  let fallbackCalls = 0;
  const raw = "FROM logs-*\n";
  const { button, liveRegion } = runCopyScript({
    codeText: "not the original",
    originalJson: JSON.stringify(raw),
    clipboard: { async writeText(text) { original = text; throw new Error("denied"); } },
    execCommand(cmd) { fallbackCalls++; assert.equal(cmd, "copy"); return false; },
  });
  await button.listeners.click();
  assert.equal(original, raw);
  assert.equal(button.classList.contains("is-error"), true);
  assert.equal(button.classList.contains("is-copied"), false);
  assert.equal(button.getAttribute("aria-label"), "Copy failed");
  assert.equal(liveRegion.textContent, "Could not copy query to clipboard.");
  assert.match(button.innerHTML, /<rect /);
  assert.equal(fallbackCalls, 1);
});

test("malformed library JSON fails closed instead of silently copying altered displayed text", async () => {
  let calls = 0;
  const { button } = runCopyScript({
    codeText: "display",
    originalJson: "{}",
    clipboard: { async writeText() { calls++; } },
  });
  await button.listeners.click();
  assert.equal(calls, 0);
  assert.equal(button.getAttribute("aria-label"), "Copy failed");
});
