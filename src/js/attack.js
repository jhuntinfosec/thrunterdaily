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
  const detailClose = root.querySelector("[data-detail-close]");
  const detailContext = root.querySelector("[data-detail-context]");
  const detailQueryNote = root.querySelector("[data-detail-query-note]");
  const detailQueries = root.querySelector("[data-detail-queries]");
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
  let detailRequest = 0;
  let detailOpener = null;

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
      `data-technique-id="${escapeHtml(technique.id)}" aria-controls="technique-detail" aria-expanded="false" ` +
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

  function renderSummary(heatmap, matched, filtered) {
    const scope = root.querySelector("[data-summary-scope]");
    if (!scope) return;
    scope.textContent = (filtered ? "Filtered view · matches of selected window totals" : "Selected window totals") +
      (heatmap.end ? ` · As of ${heatmap.end} UTC` : " · No dated citations");

    const ids = new Set(matched.map((technique) => technique.id));
    const citations = windowCitations().filter((citation) => ids.has(citation.id));
    const briefingCount = citations.some((citation) => !citation.section) ? null
      : new Set(citations.map((citation) => JSON.stringify([citation.section, citation.date]))).size;
    const firstSeen = matched.some((technique) => !technique.firstSeen) ? null :
      matched.filter((technique) => (!heatmap.start || technique.firstSeen >= heatmap.start) &&
        (!heatmap.end || technique.firstSeen <= heatmap.end)).length;

    function metric(name, value, total) {
      const cell = root.querySelector(`[data-summary-${name}]`);
      if (!cell) return;
      const format = (number) => Number.isInteger(number) ? number.toLocaleString("en-US") : "—";
      cell.textContent = filtered ? `${format(value)} of ${format(total)}` : format(total);
    }
    metric("techniques", matched.length, heatmap.techniqueCount);
    metric("citations", citations.length, heatmap.citationCount);
    metric("briefings", briefingCount, heatmap.briefingCount);
    metric("first-seen", firstSeen, heatmap.firstSeenCount);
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
    renderSummary(heatmap, matched, filtered);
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

  function techniqueButtons() {
    return Array.from(root.querySelectorAll("[data-technique-id]")).filter(
      (button) => button.getAttribute("data-technique-id")
    );
  }

  function matchesSelection(button) {
    return button.getAttribute("data-technique-id") === pendingTechniqueId &&
      (button.getAttribute("data-technique-window") || null) === pendingTechniqueWindow;
  }

  function markSelected() {
    techniqueButtons().forEach((button) => {
      button.setAttribute("aria-expanded", String(Boolean(detailEl && !detailEl.hidden && matchesSelection(button))));
    });
  }

  function clearDetail() {
    if (detailContext) detailContext.textContent = "";
    if (detailCitations) detailCitations.innerHTML = "";
    if (detailQueryNote) detailQueryNote.textContent = "";
    if (detailQueries) detailQueries.innerHTML = "";
    if (detailMitre) {
      detailMitre.hidden = true;
      detailMitre.href = "https://attack.mitre.org/";
    }
  }

  function closeDetail(restoreFocus = true) {
    if (!detailEl || detailEl.hidden) return;
    const visible = (button) => !button.getClientRects || button.getClientRects().length;
    const target = detailOpener && root.contains(detailOpener) && visible(detailOpener) ? detailOpener :
      techniqueButtons().find((button) => matchesSelection(button) && visible(button));
    ++detailRequest;
    pendingTechniqueId = null;
    pendingTechniqueWindow = null;
    detailOpener = null;
    detailEl.hidden = true;
    clearDetail();
    markSelected();
    if (restoreFocus) (target || searchEl || windowButtons.find((button) =>
      button.getAttribute("aria-pressed") === "true"))?.focus?.({ preventScroll: true });
  }

  function renderQueries(technique, heatmap) {
    if (!detailQueryNote || !detailQueries) return;
    const index = payload.queryIndex;
    detailQueries.innerHTML = "";
    if (!index?.available || !heatmap?.start || !heatmap.end) {
      detailQueryNote.textContent = "Query association metadata is unavailable for this view.";
      return;
    }
    const inWindow = (row) => row.date >= heatmap.start && row.date <= heatmap.end;
    const records = (index.records || []).filter((row) => inWindow(row) &&
      row.techniques.some((item) => item.id === technique.id))
      .sort((a, b) => b.date.localeCompare(a.date) || a.file.localeCompare(b.file));
    const unavailable = (index.unavailable || []).filter(inWindow)
      .reduce((count, row) => count + row.count, 0);
    detailQueryNote.textContent = (records.length
      ? `${records.length} query file${records.length === 1 ? "" : "s"} explicitly tagged with this technique in query metadata. This is an association, not proof the query detects the technique.`
      : "No query files explicitly tagged with this technique in this window.") +
      (unavailable ? ` ${unavailable} query file${unavailable === 1 ? " lacks" : "s lack"} usable association metadata in this window.` : "");
    detailQueries.innerHTML = records.map((row) => {
      const mapped = row.techniques.filter((item) => item.id === technique.id && item.citedId !== technique.id)
        .map((item) => item.citedId);
      return `<li><time datetime="${escapeHtml(row.date)}">${escapeHtml(row.date)}</time>` +
        `<a href="${escapeHtml(row.url)}">${escapeHtml(row.title)} · ${escapeHtml(row.file)}</a>` +
        `<span class="detail-briefing"><a href="${escapeHtml(row.briefingUrl)}">Referenced briefing</a></span>` +
        (mapped.length ? `<span class="detail-mapping">Query metadata cited as ${escapeHtml(mapped.join(", "))}</span>` : "") +
        '</li>';
    }).join("");
  }

  function renderDetail(id, window = null) {
    const technique = findTechnique(id, window || currentWindow);
    if (!technique || !detailEl) return;
    const heatmap = currentHeatmap(window || currentWindow);
    const parent = technique.parent
      ? ` · sub-technique of ${technique.parent}${technique.parentName ? " " + technique.parentName : ""}`
      : "";

    detailTitle.textContent = `${technique.id} ${technique.name}`;
    const scope = window === "7" ? "in the latest 7 days (Emerging TTPs)" : "in this window";
    const dates = heatmap.start && heatmap.end ? ` · ${heatmap.start} to ${heatmap.end} UTC` : "";
    detailMeta.textContent = `${technique.count} citation${technique.count === 1 ? "" : "s"} ${scope}${dates}${parent}`;
    if (detailContext) {
      const matrix = { enterprise: "Enterprise", mobile: "Mobile", ics: "ICS", unmapped: "Unmapped" }[technique.matrix] || "Unknown matrix";
      const names = (technique.tactics || []).map((id, i) => {
        const label = heatmap.tactics?.find((tactic) => tactic.id === id)?.name;
        return label || technique.tacticShortnames?.[i]?.replace(/-/g, " ") || id;
      });
      const children = (heatmap.techniques || []).filter((cell) => cell.parent === technique.id).map((cell) => cell.id);
      detailContext.textContent = matrix + (names.length ? " · Tactics: " + names.join(", ") : " · Tactics unavailable") +
        (children.length ? " · Cited sub-techniques: " + children.join(", ") : "");
    }
    if (detailMitre) {
      detailMitre.hidden = false;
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
      .join("") || "<li>No briefing citations are available in this window.</li>";
    renderQueries(technique, heatmap);
    detailEl.hidden = false;
    markSelected();
  }

  function requestDetail(id, window, trigger) {
    pendingTechniqueId = id;
    pendingTechniqueWindow = window || null;
    detailOpener = trigger;
    const request = ++detailRequest;
    if (detailEl) {
      clearDetail();
      detailTitle.textContent = id;
      detailMeta.textContent = "Loading technique details…";
      detailEl.hidden = false;
      detailEl.scrollTop = 0;
      markSelected();
      detailClose?.focus?.({ preventScroll: true });
    }
    loadPayload()
      .then(() => {
        if (request !== detailRequest) return;
        const technique = findTechnique(id, window || currentWindow);
        if (technique && (window || matchesFilters(technique))) renderDetail(id, window);
        else closeDetail(false);
      })
      .catch(() => {
        if (request !== detailRequest || !detailEl) return;
        clearDetail();
        detailTitle.textContent = id;
        detailMeta.textContent = "Citation details could not be loaded. Select a technique to retry.";
      });
  }

  detailClose?.addEventListener("click", () => closeDetail());
  detailEl?.querySelectorAll?.("[data-detail-jump]").forEach((button) => {
    button.addEventListener("click", () => {
      const section = button.getAttribute("data-detail-jump");
      const target = detailEl.querySelector(`[data-detail-section="${section}"]`);
      if (!target) return;
      const headerHeight = detailEl.querySelector(".technique-detail-head")?.offsetHeight || 0;
      detailEl.scrollTop += target.getBoundingClientRect().top - detailEl.getBoundingClientRect().top - headerHeight;
      target.focus({ preventScroll: true });
    });
  });
  document.addEventListener?.("keydown", (event) => {
    if (event.key === "Escape" && detailEl && !detailEl.hidden) {
      event.preventDefault();
      closeDetail();
    }
  });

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
          else closeDetail(false);
        }
        markSelected();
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
    requestDetail(trigger.getAttribute("data-technique-id"), trigger.getAttribute("data-technique-window"), trigger);
  });

  loadPayload().catch(() => {});
})();
