(function () {
  const keys = ["q", "language", "technique", "platform", "from", "to", "sort"];
  const defaults = { q: "", language: "", technique: "", platform: "", from: "", to: "", sort: "newest" };

  function matches(row, filters) {
    const text = filters.q.trim().toLowerCase();
    const tagged = filters.technique === "unknown" ? !row.techniques.length : row.techniques.includes(filters.technique);
    const platform = filters.platform === "unknown" ? !row.platforms.length : row.platforms.includes(filters.platform);
    return (!text || row.search.includes(text)) && (!filters.language || row.language === filters.language) &&
      (!filters.technique || tagged) && (!filters.platform || platform) &&
      (!filters.from || row.date >= filters.from) && (!filters.to || row.date <= filters.to);
  }

  function tie(a, b) {
    return a.file.localeCompare(b.file, "en") || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
  }
  function compare(a, b, sort) {
    if (sort === "title") return a.title.localeCompare(b.title, "en", { sensitivity: "base" }) || b.date.localeCompare(a.date) || tie(a, b);
    if (sort === "oldest") return a.date.localeCompare(b.date) || tie(a, b);
    return b.date.localeCompare(a.date) || tie(a, b);
  }

  if (typeof module === "object" && module.exports) module.exports = { matches, compare, defaults };
  if (typeof document === "undefined") return;

  const library = document.querySelector("[data-query-library]");
  if (library) {
    const form = library.querySelector("[data-query-filters]");
    const results = library.querySelector("[data-query-results]");
    const count = library.querySelector("[data-query-count]");
    const empty = library.querySelector("[data-query-empty]");
    const rows = [...results.querySelectorAll("[data-query-row]")].map(el => ({
      el, date: el.dataset.date, title: el.dataset.title, file: el.dataset.file,
      language: el.dataset.language, search: el.dataset.search,
      techniques: JSON.parse(el.dataset.techniques), platforms: JSON.parse(el.dataset.platforms).map(p => p.id),
    }));
    function control(key) { return form.elements.namedItem(key); }
    function restore() {
      const params = new URLSearchParams(window.location.search);
      for (const key of keys) {
        const el = control(key);
        el.value = params.get(key) || defaults[key];
        if (el.tagName === "SELECT" && el.selectedIndex < 0) el.value = defaults[key];
      }
    }
    function update(save) {
      const filters = Object.fromEntries(keys.map(key => [key, control(key).value]));
      const invalidRange = Boolean(filters.from && filters.to && filters.from > filters.to);
      const visible = rows.filter(row => !invalidRange && matches(row, filters)).length;
      for (const row of rows) row.el.hidden = invalidRange || !matches(row, filters);
      rows.sort((a, b) => compare(a, b, filters.sort));
      const fragment = document.createDocumentFragment();
      for (const row of rows) fragment.appendChild(row.el);
      results.appendChild(fragment);
      count.textContent = invalidRange ? "The starting date must not come after the ending date." : `${visible} of ${rows.length} queries`;
      empty.hidden = visible !== 0 || invalidRange;
      if (save) {
        const url = new URL(window.location.href);
        for (const key of keys) {
          if (filters[key] === defaults[key]) url.searchParams.delete(key);
          else url.searchParams.set(key, filters[key]);
        }
        window.history.replaceState(null, "", url);
      }
    }
    // All rows are part of the HTML; no asynchronous fetch or cache state can
    // strand a reader. Controls appear only after successful initialization.
    restore();
    update(false);
    form.hidden = false;
    form.addEventListener("input", () => update(true));
    form.addEventListener("change", () => update(true));
    form.addEventListener("submit", event => { event.preventDefault(); update(true); });
    form.addEventListener("reset", event => {
      event.preventDefault();
      for (const key of keys) control(key).value = defaults[key];
      update(true);
    });
    window.addEventListener("popstate", () => { restore(); update(false); });
  }

  const detail = document.querySelector("[data-query-detail]");
  if (detail) {
    const copy = detail.querySelector("[data-query-copy]");
    const status = detail.querySelector("[data-query-copy-status]");
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      copy.hidden = false;
      copy.addEventListener("click", async () => {
        try {
          const raw = JSON.parse(detail.querySelector("[data-query-original]").textContent);
          await navigator.clipboard.writeText(raw);
          status.textContent = "Original query copied.";
        } catch {
          status.textContent = "Could not copy. Try again or download the original file.";
        }
      });
    }
  }
})();
