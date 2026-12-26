(function () {
  const root = document.querySelector("[data-attack-page]");
  if (!root) return;

  const heatmapEl = root.querySelector("[data-heatmap]");
  const metaEl = root.querySelector("[data-heatmap-meta]");
  const windowError = root.querySelector("[data-window-error]");
  const rangeEl = root.querySelector("[data-window-range]");
  const searchEl = root.querySelector("[data-attack-search]");
  const matrixEl = root.querySelector("[data-attack-matrix]");
  const tacticEl = root.querySelector("[data-attack-tactic]");
  const resetEl = root.querySelector("[data-attack-reset]");
  const detailEl = root.querySelector("[data-technique-detail]");
  const detailTitle = root.querySelector("[data-detail-title]");
  const detailMeta = root.querySelector("[data-detail-meta]");
  const detailMitre = root.querySelector("[data-detail-mitre]");
  const detailCitations = root.querySelector("[data-detail-citations]");
  const windowButtons = Array.from(root.querySelectorAll("[data-window]"));
  let currentWindow = "7";
  let requestedWindow = currentWindow;
  let viewRequest = 0;
  const emptyFilters = () => ({ search: "", matrix: "", tactic: "" });
  let activeFilters = emptyFilters();
  let payload = null;
  let payloadPromise = null;
  let pendingTechniqueId = null;
  let pendingTechniqueWindow = null;

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function loadPayload() {
    if (payload) return Promise.resolve(payload);
    if (!payloadPromise) {
      payloadPromise = fetch("/attack/data.json")
        .then((response) => {
          if (!response.ok) throw new Error("ATT&CK data request failed");
          return response.json();
        })
        .then((data) => {
          payload = data;
          return data;
        })
        .catch((error) => {
          // Share an in-flight request, but let a later click retry a failure.
          payloadPromise = null;
          throw error;
        });
    }
    return payloadPromise;
  }

  function currentHeatmap(window = currentWindow) {
    return (payload && (payload.windows[window] || payload.windows["7"])) || null;
  }

  function windowCitations(window) {
    const heatmap = currentHeatmap(window);
    if (!heatmap) return [];
    const days = heatmap.days;
    return (payload.citations || []).filter((citation) => {
      if (!payload.asOf) return true;
      if (citation.date > payload.asOf) return false;
      if (days === "all" || days == null) return true;
      const start = shiftDate(payload.asOf, -(Number(days) - 1));
      return citation.date >= start;
    });
  }

  function shiftDate(isoDate, delta) {
    const [year, month, day] = isoDate.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day + delta));
    return date.toISOString().slice(0, 10);
  }

  function findTechnique(id, window) {
    const heatmap = currentHeatmap(window);
    if (!heatmap) return null;
    const technique = (heatmap.techniques || []).find((item) => item.id === id) || null;
    if (!technique) return null;
    return {
      ...technique,
      citations: windowCitations(window)
        .filter((citation) => citation.id === id)
        .sort((a, b) => b.date.localeCompare(a.date) || a.context.localeCompare(b.context)),
    };
  }

  function renderCell(technique) {
    return (
      `<button type="button" class="heatmap-cell heatmap-cell--${technique.level}" ` +
      `data-technique-id="${escapeHtml(technique.id)}" ` +
      `title="${escapeHtml(technique.id + " " + technique.name + " · " + technique.count)}">` +
      `<span class="technique-id">${escapeHtml(technique.id)}</span>` +
      `<span class="technique-name">${escapeHtml(technique.name)}</span>` +
      `<span class="heatmap-count" aria-label="${technique.count} citations">${technique.count}</span>` +
      `</button>`
    );
  }

  function readFilters() {
    return {
      search: searchEl?.value || "",
      matrix: matrixEl?.value || "",
      tactic: tacticEl?.value || "",
    };
  }

  function writeFilters(filters) {
    if (searchEl) searchEl.value = filters.search;
    if (matrixEl) matrixEl.value = filters.matrix;
    if (tacticEl) tacticEl.value = filters.tactic;
  }

  function matchesFilters(technique, filters = activeFilters) {
    const query = filters.search.trim().toLowerCase();
    const text = [technique.id, technique.name, technique.parent, technique.parentName]
      .filter(Boolean).join(" ").toLowerCase();
    return (!query || text.includes(query))
      && (!filters.matrix || technique.matrix === filters.matrix)
      && (!filters.tactic || (technique.matrix === "enterprise" && (technique.tactics || []).includes(filters.tactic)));
  }

  function renderHeatmap() {
    const heatmap = currentHeatmap();
    if (!heatmap || !heatmapEl) return;
    const matched = (heatmap.techniques || []).filter((technique) => matchesFilters(technique));
    const ids = new Set(matched.map((technique) => technique.id));
    const filtered = Boolean(activeFilters.search.trim() || activeFilters.matrix || activeFilters.tactic);
    const oldGroups = new Map(Array.from(heatmapEl.querySelectorAll?.("[data-heatmap-group]") || [],
      (group) => [group.getAttribute("data-heatmap-group"), group.open]));
    const oldMatrix = heatmapEl.querySelector?.(".heatmap-enterprise");
    const matrixScroll = oldMatrix?.scrollLeft || 0;

    function renderGroup(group, other = false) {
      const cells = group.techniques.filter((technique) => ids.has(technique.id));
      const key = group.id || group.matrix;
      const oldOpen = oldGroups.get(key);
      // A matching search result should not be hidden under a collapsed heading.
      const open = filtered && cells.length ? true : oldOpen !== false;
      const empty = !payload.asOf ? "No dated citation data"
        : group.techniques.length ? "No matching techniques" : "No archive citations";
      return (
        `<details class="heatmap-tactic${other ? " heatmap-tactic--other" : ""}" data-heatmap-group="${escapeHtml(key)}"${open ? " open" : ""}>` +
          `<summary class="heatmap-tactic-heading"><span>${escapeHtml(group.name)}</span>` +
          `<span class="heatmap-tactic-count">${cells.length} techniques</span></summary>` +
          `<div class="heatmap-cells">${cells.length ? cells.map(renderCell).join("") : `<p class="heatmap-empty-cell">${empty}</p>`}</div></details>`
      );
    }

    const enterprise = (!activeFilters.matrix || activeFilters.matrix === "enterprise")
      ? (heatmap.tactics || []).filter((tactic) => !activeFilters.tactic || tactic.id === activeFilters.tactic)
      : [];
    const other = !activeFilters.tactic
      ? (heatmap.other || []).filter((group) => !activeFilters.matrix || group.matrix === activeFilters.matrix)
      : [];
    const sections = [];
    if (!matched.length) {
      sections.push(`<p class="attack-empty">${!payload.asOf ? "No dated citation data is available." :
        filtered ? "No techniques match these filters." : "No techniques cited in this window."}</p>`);
    }
    if (enterprise.length) {
      sections.push('<h3 class="heatmap-matrix-title">Enterprise ATT&amp;CK</h3>' +
        '<div class="heatmap-enterprise" role="region" aria-label="Enterprise ATT&CK tactic matrix" tabindex="0">' +
        enterprise.map((group) => renderGroup(group)).join("") + '</div>');
    }
    if (other.length) {
      sections.push('<h3 class="heatmap-matrix-title">Other matrices and unmapped techniques</h3>' +
        '<div class="heatmap-other">' + other.map((group) => renderGroup(group, true)).join("") + '</div>');
    }
    heatmapEl.innerHTML = sections.join("");
    const matrix = heatmapEl.querySelector?.(".heatmap-enterprise");
    if (matrix) matrix.scrollLeft = matrixScroll;
    if (metaEl) {
      const citations = matched.reduce((count, technique) => count + technique.count, 0);
      metaEl.textContent = filtered
        ? `${matched.length} of ${heatmap.techniqueCount} techniques · ${citations} of ${heatmap.citationCount} citations`
        : `${heatmap.techniqueCount} techniques · ${heatmap.citationCount} citations`;
    }
    if (rangeEl) {
      const range = heatmap.start && heatmap.end
        ? `${heatmap.start} to ${heatmap.end} (UTC, inclusive)` : "No dated citations";
      rangeEl.textContent = range + (payload.archiveStart ? ` · Archive begins ${payload.archiveStart}` : "");
    }
  }

  function citationNotes(citation, techniqueId) {
    const notes = [];
    const cited = (citation.citedIds && citation.citedIds.length ? citation.citedIds : [citation.citedId])
      .filter(Boolean)
      .filter((id, index, list) => list.indexOf(id) === index);
    const revokedCited = cited.filter((id) => id !== techniqueId);
    if (revokedCited.length) notes.push(`cited as ${revokedCited.join(", ")}`);
    if (citation.mapping) notes.push(citation.mapping);
    return notes.join(" · ");
  }

  function renderDetail(id, window = null) {
    const technique = findTechnique(id, window || currentWindow);
    if (!technique || !detailEl) return;

    const parent = technique.parent
      ? ` · sub-technique of ${technique.parent}${technique.parentName ? " " + technique.parentName : ""}`
      : "";

    detailTitle.textContent = `${technique.id} ${technique.name}`;
    const scope = window === "7" ? "in the latest 7 days (Emerging TTPs)" : "in this window";
    detailMeta.textContent = `${technique.count} citation${technique.count === 1 ? "" : "s"} ${scope}${parent}`;
    if (detailMitre) {
      detailMitre.href = technique.url;
      detailMitre.textContent = `MITRE ATT&CK: ${technique.id}`;
    }

    detailCitations.innerHTML = (technique.citations || [])
      .map((citation) => {
        const notes = citationNotes(citation, technique.id);
        return (
          `<li><time datetime="${escapeHtml(citation.date)}">${escapeHtml(citation.date)}</time>` +
          `<a href="${escapeHtml(citation.url)}">${escapeHtml(citation.context || citation.title)}</a>` +
          `<span class="detail-briefing">${escapeHtml(citation.title)}</span>` +
          (notes ? `<span class="detail-mapping">${escapeHtml(notes)}</span>` : "") +
          `</li>`
        );
      })
      .join("");

    detailEl.hidden = false;
    detailEl.scrollIntoView({ block: "start", behavior: "smooth" });
  }

  function requestDetail(id, window) {
    pendingTechniqueId = id;
    pendingTechniqueWindow = window;
    loadPayload()
      .then(() => {
        if (pendingTechniqueId) {
          const technique = findTechnique(pendingTechniqueId, pendingTechniqueWindow || currentWindow);
          if (technique && (pendingTechniqueWindow || matchesFilters(technique))) {
            renderDetail(pendingTechniqueId, pendingTechniqueWindow);
          }
        }
      })
      .catch(() => {
        if (detailEl) {
          detailEl.hidden = false;
          detailTitle.textContent = "Technique details";
          detailMeta.textContent = "Citation details could not be loaded. Select a technique to retry.";
        }
      });
  }

  const emergingTable = root.querySelector("[data-emerging-table]");
  if (emergingTable) {
    const body = emergingTable.querySelector("tbody");
    const rows = Array.from(body.querySelectorAll("tr"));
    const controls = Array.from(emergingTable.querySelectorAll("[data-emerging-sort]"));
    controls.forEach((control) => {
      control.addEventListener("click", () => {
        const key = control.getAttribute("data-emerging-sort");
        const direction = control.parentElement.getAttribute("aria-sort") === "descending"
          ? "ascending" : "descending";
        controls.forEach((other) => {
          other.parentElement.setAttribute("aria-sort", other === control ? direction : "none");
        });
        const sign = direction === "ascending" ? 1 : -1;
        // Sort a copy of the initial rank; ties preserve server-rendered order.
        [...rows].sort((a, b) => sign * (
          Number(a.getAttribute("data-" + key)) - Number(b.getAttribute("data-" + key))
        )).forEach((row) => body.appendChild(row));
      });
    });
  }

  function requestView(window = requestedWindow) {
    requestedWindow = window;
    const filters = readFilters();
    const request = ++viewRequest;
    loadPayload()
      .then(() => {
        if (request !== viewRequest) return;
        if (!payload.windows[window]) throw new Error("Window data unavailable");
        currentWindow = window;
        activeFilters = filters;
        renderHeatmap();
        windowButtons.forEach((button) => {
          button.setAttribute("aria-pressed", button.getAttribute("data-window") === window ? "true" : "false");
        });
        if (windowError) windowError.hidden = true;
        if (detailEl && !detailEl.hidden && pendingTechniqueId && !pendingTechniqueWindow) {
          const technique = findTechnique(pendingTechniqueId);
          if (technique && matchesFilters(technique)) renderDetail(pendingTechniqueId);
          else detailEl.hidden = true;
        }
      })
      .catch(() => {
        if (request !== viewRequest) return;
        requestedWindow = currentWindow;
        writeFilters(activeFilters);
        if (windowError) windowError.hidden = false;
      });
  }

  windowButtons.forEach((button) => {
    button.addEventListener("click", () => requestView(button.getAttribute("data-window") || "7"));
  });
  searchEl?.addEventListener("input", () => requestView());
  matrixEl?.addEventListener("change", () => requestView());
  tacticEl?.addEventListener("change", () => requestView());
  resetEl?.addEventListener("click", () => {
    writeFilters(emptyFilters());
    requestView();
  });

  root.addEventListener("click", (event) => {
    const trigger = event.target.closest("[data-technique-id]");
    if (!trigger || !root.contains(trigger)) return;
    requestDetail(trigger.getAttribute("data-technique-id"), trigger.getAttribute("data-technique-window"));
  });

  loadPayload().catch(() => {});
})();
