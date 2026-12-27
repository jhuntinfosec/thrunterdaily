(function () {
  "use strict";

  const PAGE_SIZE = 40;
  const EXPORT_FIELDS = ["archive_date", "type", "value", "context", "briefing", "source_url"];
  const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;

  function safeSourceUrl(value) {
    if (typeof value !== "string" || !/^https?:\/\//i.test(value) || /[\x00-\x20\x7f\\]/.test(value)) return null;
    try {
      const url = new URL(value);
      if (!["http:", "https:"].includes(url.protocol) || !url.hostname ||
          url.username || url.password || url.hostname.includes("[.]")) return null;
      return url.href;
    } catch {
      return null;
    }
  }

  function safeBriefingPath(value) {
    return typeof value === "string" && /^\/(hunting|intel)\/\d{4}-\d{2}-\d{2}\/$/.test(value);
  }

  function editionCount(rows) {
    return new Set(rows.filter((row) => safeBriefingPath(row.briefingUrl)).map((row) => row.briefingUrl)).size;
  }

  function validDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const time = new Date(value + "T00:00:00Z");
    return !Number.isNaN(time.getTime()) && time.toISOString().slice(0, 10) === value;
  }

  function selectGroups(groups, filters = {}) {
    const needle = (filters.search || "").trim().toLowerCase();
    const results = [];
    if ((filters.start && !validDate(filters.start)) || (filters.end && !validDate(filters.end)) ||
        (filters.start && filters.end && filters.start > filters.end)) return results;
    for (const group of groups) {
      if (filters.type && group.type !== filters.type) continue;
      const rows = group.rows.filter((row) => {
        if (filters.start && row.date < filters.start) return false;
        if (filters.end && row.date > filters.end) return false;
        if (!needle) return true;
        return [group.type, row.type, row.value, row.context, row.briefing, row.source_url]
          .some((value) => value.toLowerCase().includes(needle));
      });
      if (rows.length) results.push({ ...group, rows, editions: editionCount(rows) });
    }
    return results;
  }

  function sortGroups(groups, key = "last", direction = "desc") {
    return [...groups].sort((a, b) => {
      const primary = compare(a[key], b[key]) * (direction === "asc" ? 1 : -1);
      return primary || compare(a.type, b.type) || compare(a.value, b.value);
    });
  }

  function spreadsheetCell(value) {
    const text = String(value);
    // Quote each complete cell and prefix formula-like values with an
    // apostrophe, including leading whitespace/control and full-width signs.
    // Never mutate the underlying daily CSVs.
    const guarded = /^[\s\u0000-\u001f]*[=+\-@＝＋－＠]/u.test(text) || /^[\t\r\n]/.test(text)
      ? "'" + text
      : text;
    return '"' + guarded.replace(/"/g, '""') + '"';
  }

  function exportCsv(results) {
    const records = [EXPORT_FIELDS];
    for (const group of results) {
      for (const row of group.rows) {
        records.push([row.date, row.type, row.value, row.context, row.briefing, row.source_url]);
      }
    }
    return records.map((fields) => fields.map(spreadsheetCell).join(",")).join("\r\n") + "\r\n";
  }

  function validPayload(payload) {
    return payload && payload.schemaVersion === 1 && Array.isArray(payload.groups) &&
      Array.isArray(payload.types) && payload.types.every((type) => typeof type === "string") &&
      payload.groups.every((group) => group &&
        ["type", "value", "first", "last"].every((key) => typeof group[key] === "string") &&
        Array.isArray(group.rows) && group.rows.length > 0 && group.rows.every((row) => row &&
          ["date", "type", "value", "context", "briefing", "source_url"].every((key) => typeof row[key] === "string")));
  }

  function init(root) {
    const data = root.querySelector("[data-ioc-payload]");
    const status = root.querySelector("[data-ioc-status]");
    const error = root.querySelector("[data-ioc-error]");
    const controls = root.querySelector("[data-ioc-controls]");
    const search = root.querySelector("[data-ioc-search]");
    const type = root.querySelector("[data-ioc-type]");
    const start = root.querySelector("[data-ioc-start]");
    const end = root.querySelector("[data-ioc-end]");
    const reset = root.querySelector("[data-ioc-reset]");
    const download = root.querySelector("[data-ioc-download]");
    const tbody = root.querySelector("[data-ioc-results]");
    const empty = root.querySelector("[data-ioc-empty]");
    const previous = root.querySelector("[data-ioc-prev]");
    const next = root.querySelector("[data-ioc-next]");
    const pageLabel = root.querySelector("[data-ioc-page]");
    const pagination = root.querySelector("[data-ioc-pagination]");
    const sortButtons = [...root.querySelectorAll("[data-ioc-sort]")];
    let payload, results, page = 1, key = "last", direction = "desc";

    function disableOnError() {
      controls.disabled = true;
      sortButtons.forEach((button) => { button.disabled = true; });
      previous.disabled = true;
      next.disabled = true;
      error.textContent = "Interactive explorer unavailable. Try refreshing or download the original daily CSVs below.";
      error.hidden = false;
    }

    function element(tag, text) {
      const node = root.ownerDocument.createElement(tag);
      if (text !== undefined) node.textContent = text;
      return node;
    }


    function appendLink(parent, text, url) {
      const link = element("a", text);
      link.setAttribute("href", url);
      parent.append(link);
    }

    function resultRow(group) {
      const tr = element("tr");
      const value = element("th");
      value.scope = "row";
      const details = element("details");
      const summary = element("summary");
      summary.append(element("code", group.value));
      details.append(summary);
      const list = element("ul");
      list.className = "ioc-citations";
      for (const row of group.rows) {
        const citation = element("li");
        citation.append(element("strong", row.date + " · " + (row.context || "Context unavailable")));
        citation.append(element("div", "Published value: "));
        citation.lastChild.append(element("code", row.value));
        const briefing = element("div", "Briefing: ");
        if (safeBriefingPath(row.briefingUrl)) {
          appendLink(briefing, row.briefing, row.briefingUrl);
        } else {
          briefing.append(element("span", (row.briefing ? row.briefing + " — " : "") + "unavailable"));
        }
        citation.append(briefing);
        const source = element("div", "Source: ");
        const sourceUrl = safeSourceUrl(row.sourceUrl);
        if (sourceUrl) appendLink(source, row.source_url, sourceUrl);
        else source.append(element("span", row.source_url ? "unavailable (invalid URL)" : "unavailable"));
        citation.append(source);
        list.append(citation);
      }
      details.append(list);
      value.append(details);
      tr.append(value, element("td", group.type), element("td", group.first),
        element("td", group.last), element("td", String(group.editions)));
      return tr;
    }

    function render() {
      const badDate = start.validity.badInput || end.validity.badInput ||
        (start.value && !validDate(start.value)) || (end.value && !validDate(end.value));
      const reversed = start.value && end.value && start.value > end.value;
      const invalid = badDate || reversed;
      start.setAttribute("aria-invalid", String(Boolean(invalid)));
      end.setAttribute("aria-invalid", String(Boolean(invalid)));
      results = invalid ? [] : sortGroups(selectGroups(payload.groups, {
        search: search.value, type: type.value, start: start.value, end: end.value,
      }), key, direction);
      const pageCount = Math.max(1, Math.ceil(results.length / PAGE_SIZE));
      page = Math.max(1, Math.min(page, pageCount));
      const offset = (page - 1) * PAGE_SIZE;
      const selected = results.slice(offset, offset + PAGE_SIZE);
      const fragment = root.ownerDocument.createDocumentFragment();
      selected.forEach((group) => fragment.append(resultRow(group)));
      tbody.replaceChildren(fragment);
      const rowCount = results.reduce((sum, group) => sum + group.rows.length, 0);
      status.textContent = badDate ? "Enter valid four-digit-year publication dates." :
        reversed ? "Start date must not follow end date." :
        results.length + " of " + payload.groups.length + " unique indicators · " + rowCount + " matching source rows" +
        (results.length ? " · Showing " + (offset + 1) + "–" + (offset + selected.length) : "");
      empty.hidden = Boolean(results.length) || Boolean(invalid);
      download.disabled = !results.length || Boolean(invalid);
      previous.disabled = page === 1;
      next.disabled = page === pageCount;
      pagination.hidden = pageCount === 1;
      pageLabel.textContent = "Page " + page + " of " + pageCount;
      sortButtons.forEach((button) => {
        button.closest("th").setAttribute("aria-sort", button.dataset.iocSort === key
          ? (direction === "asc" ? "ascending" : "descending")
          : "none");
      });
    }

    const guardedRender = () => {
      try { render(); } catch { disableOnError(); }
    };
    try {
      payload = JSON.parse(data.textContent);
      if (!validPayload(payload)) throw new Error("Invalid IOC index");
      render();
    } catch {
      disableOnError();
      return;
    }
    error.hidden = true;
    controls.disabled = false;
    sortButtons.forEach((button) => { button.disabled = false; });
    const changed = () => { page = 1; guardedRender(); };
    search.addEventListener("input", changed);
    [type, start, end].forEach((control) => control.addEventListener("change", changed));
    reset.addEventListener("click", () => {
      search.value = type.value = start.value = end.value = "";
      key = "last"; direction = "desc";
      changed();
    });
    sortButtons.forEach((button) => {
      button.addEventListener("click", () => {
        const nextKey = button.dataset.iocSort;
        direction = nextKey === key ? (direction === "asc" ? "desc" : "asc") :
          (["value", "type"].includes(nextKey) ? "asc" : "desc");
        key = nextKey;
        changed();
      });
    });
    previous.addEventListener("click", () => { page--; guardedRender(); });
    next.addEventListener("click", () => { page++; guardedRender(); });
    download.addEventListener("click", () => {
      if (!results.length) return;
      try {
        const blob = new Blob([exportCsv(results)], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = element("a");
        link.href = url;
        link.download = "thrunterdaily-iocs-filtered.csv";
        link.hidden = true;
        root.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch { disableOnError(); }
    });
  }

  if (typeof module === "object" && module.exports) {
    module.exports = { PAGE_SIZE, editionCount, selectGroups, sortGroups, exportCsv, validPayload, safeSourceUrl, validDate };
  } else if (typeof document !== "undefined") {
    const root = document.querySelector("[data-ioc-explorer]");
    if (root) init(root);
  }
})();
