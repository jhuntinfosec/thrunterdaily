(function () {
  "use strict";
  function validFilterDate(date) {
    if (!date) return true;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith("0000-")) return false;
    const parsed = new Date(`${date}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
  }

  function dateError(from, to) {
    if (!validFilterDate(from) || !validFilterDate(to)) return "Enter valid calendar dates in YYYY-MM-DD format.";
    if (from && to && from > to) return "The start date must be on or before the end date.";
    return "";
  }

  function matchesEntity(entity, state) {
    const { search = "", type = "", from = "", to = "" } = state;
    if (dateError(from, to)) return false;
    if (type && entity.type !== type) return false;
    const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.every((term) => entity.search.includes(term))) return false;
    return entity.dates.some((date) => (!from || date >= from) && (!to || date <= to));
  }

  function init(root) {
    const form = root.querySelector("[data-entity-filters]");
    const search = form.querySelector("[data-entity-search]");
    const type = form.querySelector("[data-entity-type]");
    const from = form.querySelector("[data-entity-from]");
    const to = form.querySelector("[data-entity-to]");
    const status = root.querySelector("[data-entity-status]");
    const empty = root.querySelector("[data-entity-empty]");
    const rows = [...root.querySelectorAll("[data-entity-row]")].map((row) => ({
      row, type: row.dataset.type, search: row.dataset.search, dates: row.dataset.dates.split(","),
    }));
    function render() {
      const state = { search: search.value, type: type.value, from: from.value, to: to.value };
      let count = 0;
      for (const entity of rows) {
        const visible = matchesEntity(entity, state);
        entity.row.hidden = !visible;
        if (visible) count++;
      }
      const invalid = dateError(state.from, state.to);
      status.textContent = invalid || `${count} of ${rows.length} entities match`;
      empty.hidden = Boolean(count) || Boolean(invalid);
    }
    form.addEventListener("input", render);
    form.addEventListener("change", render);
    form.addEventListener("submit", (event) => { event.preventDefault(); render(); });
    form.addEventListener("reset", () => setTimeout(render, 0));
    form.hidden = false;
    render();
  }

  if (typeof module !== "undefined" && module.exports) module.exports = { matchesEntity, dateError };
  if (typeof document !== "undefined") {
    const root = document.querySelector("[data-entity-explorer]");
    if (root) init(root);
  }
}());
