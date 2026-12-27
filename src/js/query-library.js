(function () {
  const keys = ["q", "language", "technique", "platform", "from", "to", "sort"];
  const defaults = { q: "", language: "", technique: "", platform: "", from: "", to: "", sort: "newest" };

  function validDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }
  function matches(row, filters) {
    if ((filters.from && !validDate(filters.from)) || (filters.to && !validDate(filters.to))) return false;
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
    const invalidRestoredDates = new Set();
    function control(key) { return form.elements.namedItem(key); }
    function restore() {
      const params = new URLSearchParams(window.location.search);
      invalidRestoredDates.clear();
      for (const key of keys) {
        const el = control(key);
        const value = params.get(key) || defaults[key];
        if ((key === "from" || key === "to") && value && !validDate(value)) invalidRestoredDates.add(key);
        el.value = value;
        if (el.tagName === "SELECT" && el.selectedIndex < 0) el.value = defaults[key];
      }
    }
    function update(save) {
      const filters = Object.fromEntries(keys.map(key => [key, control(key).value]));
      const invalidDates = ["from", "to"].filter(key => invalidRestoredDates.has(key) || (filters[key] && !validDate(filters[key])));
      for (const key of ["from", "to"]) {
        if (invalidDates.includes(key)) control(key).setAttribute("aria-invalid", "true");
        else control(key).removeAttribute("aria-invalid");
      }
      const invalidRange = Boolean(filters.from && filters.to && filters.from > filters.to);
      const invalid = invalidDates.length > 0 || invalidRange;
      const visible = rows.filter(row => !invalid && matches(row, filters)).length;
      for (const row of rows) row.el.hidden = invalid || !matches(row, filters);
      rows.sort((a, b) => compare(a, b, filters.sort));
      const fragment = document.createDocumentFragment();
      for (const row of rows) fragment.appendChild(row.el);
      results.appendChild(fragment);
      count.textContent = invalidDates.length ? "Enter valid dates in YYYY-MM-DD format or reset filters." : invalidRange ? "The starting date must not come after the ending date." : `${visible} of ${rows.length} queries`;
      empty.hidden = visible !== 0 || invalid;
      if (save) {
        const url = new URL(window.location.href);
        for (const key of keys) {
          if (invalidRestoredDates.has(key)) continue;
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
    const handleChange = event => { invalidRestoredDates.delete(event.target.name); update(true); };
    form.addEventListener("input", handleChange);
    form.addEventListener("change", handleChange);
    form.addEventListener("submit", event => { event.preventDefault(); update(true); });
    form.addEventListener("reset", event => {
      event.preventDefault();
      invalidRestoredDates.clear();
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
