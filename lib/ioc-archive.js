const fs = require("node:fs");
const path = require("node:path");
const { safeSourceUrl, validDate } = require("../src/js/ioc-explorer");

const CSV_FIELDS = ["type", "value", "context", "briefing", "source_url"];

// Strict, dependency-free CSV reader: quoted fields, escaped quotes, embedded
// commas and CR/LF, with optional BOM. Malformed input fails the build instead
// of silently truncating citations. Preserve field content exactly.
function parseCsv(text) {
  const rows = [];
  let row = [], field = "", quoted = false, closed = false;
  const finishField = () => {
    row.push(field);
    field = "";
    closed = false;
  };
  const finishRow = () => {
    const hasContent = row.length || field !== "" || closed;
    finishField();
    if (hasContent) rows.push(row);
    row = [];
  };
  for (let i = text.startsWith("\uFEFF") ? 1 : 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
        closed = true;
      } else {
        field += ch;
      }
    } else if (ch === ",") {
      finishField();
    } else if (ch === "\n" || ch === "\r") {
      finishRow();
      if (ch === "\r" && text[i + 1] === "\n") i++;
    } else if (closed) {
      throw new Error("Unexpected character after closing quote");
    } else if (ch === '"') {
      if (field !== "") throw new Error("Quote in unquoted CSV field");
      quoted = true;
    } else {
      field += ch;
    }
  }
  if (quoted) throw new Error("Unterminated quoted CSV field");
  if (row.length || field !== "" || closed) finishRow();
  return rows;
}

function readDailyCsv(text, date) {
  if (!validDate(date)) throw new Error("Invalid archive date: " + date);
  const [header, ...rows] = parseCsv(text);
  if (!header || header.length !== CSV_FIELDS.length ||
      new Set(header).size !== header.length ||
      CSV_FIELDS.some((field) => !header.includes(field))) {
    throw new Error("Expected CSV columns: " + CSV_FIELDS.join(","));
  }
  return rows.map((fields, index) => {
    if (fields.length !== header.length) throw new Error("Wrong column count in data row " + (index + 1));
    const row = Object.fromEntries(header.map((name, column) => [name, fields[column]]));
    if (!row.type.trim() || !row.value.trim()) throw new Error("Missing IOC type/value in data row " + (index + 1));
    return { date, ...row };
  });
}

function normalizeIoc(type, value) {
  const normalizedType = type.trim().toLowerCase();
  // DNS names and hexadecimal digests are case-insensitive. Apply no
  // rewriting of the indicator, scheme, ports, paths, or defanging syntax.
  // URLs, emails, filenames, and unrecognized types retain case/whitespace.
  const normalizedValue = ["domain", "sha256", "sha1", "md5"].includes(normalizedType)
    ? value.toLowerCase()
    : value;
  return [normalizedType, normalizedValue];
}

function groupIocs(rows, availableBriefings = new Set()) {
  const groups = new Map();
  for (const row of rows) {
    const [type, normalizedValue] = normalizeIoc(row.type, row.value);
    const key = JSON.stringify([type, normalizedValue]);
    let group = groups.get(key);
    if (!group) {
      group = { type, value: row.value, first: row.date, last: row.date, rows: [] };
      groups.set(key, group);
    }
    if (row.date < group.first) group.first = row.date;
    if (row.date > group.last) group.last = row.date;
    const knownBriefing = availableBriefings.has(row.briefing) &&
      /^(intel|hunting)\/\d{4}-\d{2}-\d{2}\.md$/.test(row.briefing);
    group.rows.push({
      ...row,
      briefingUrl: knownBriefing ? "/" + row.briefing.slice(0, -3) + "/" : null,
      sourceUrl: safeSourceUrl(row.source_url),
    });
  }
  return [...groups.values()];
}

function listDailyCsvFiles(rootDir) {
  const dir = path.join(rootDir, "iocs");
  if (!fs.existsSync(dir) || !fs.lstatSync(dir).isDirectory()) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^\d{4}-\d{2}-\d{2}\.csv$/.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

function loadIocArchive(rootDir) {
  const dir = path.join(rootDir, "iocs");
  const files = listDailyCsvFiles(rootDir);
  const briefings = new Set();
  for (const section of ["hunting", "intel"]) {
    const briefingDir = path.join(rootDir, section);
    if (!fs.existsSync(briefingDir)) continue;
    for (const name of fs.readdirSync(briefingDir)) {
      if (/^\d{4}-\d{2}-\d{2}\.md$/.test(name) && validDate(name.slice(0, -3))) briefings.add(section + "/" + name);
    }
  }
  const rows = [];
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  for (const name of files) {
    try {
      rows.push(...readDailyCsv(decoder.decode(fs.readFileSync(path.join(dir, name))), name.slice(0, -4)));
    } catch (error) {
      throw new Error("iocs/" + name + ": " + error.message, { cause: error });
    }
  }
  return {
    schemaVersion: 1,
    firstDate: files[0]?.slice(0, -4) || "",
    lastDate: files.at(-1)?.slice(0, -4) || "",
    files: files.map((name) => ({ date: name.slice(0, -4), url: "/iocs/" + name })).reverse(),
    types: [...new Set(rows.map((row) => normalizeIoc(row.type, row.value)[0]))].sort(),
    rowCount: rows.length,
    groups: groupIocs(rows, briefings),
  };
}

module.exports = { CSV_FIELDS, parseCsv, readDailyCsv, normalizeIoc, safeSourceUrl, groupIocs, listDailyCsvFiles, loadIocArchive };
