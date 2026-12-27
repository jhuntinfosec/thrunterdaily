(function () {
  const root = document.querySelector("[data-attack-page]");
  if (!root) return;
  const expectedVersion = root.getAttribute("data-attack-version");
  const dataUrl = /^[a-f0-9]{64}$/.test(expectedVersion || "")
    ? `/attack/data-${expectedVersion}.json` : null;

  const heatmapEl = root.querySelector("[data-heatmap]");
  const metaEl = root.querySelector("[data-heatmap-meta]");
  const windowError = root.querySelector("[data-window-error]");
  const rangeEl = root.querySelector("[data-window-range]");
  const searchEl = root.querySelector("[data-attack-search]");
  const matrixEl = root.querySelector("[data-attack-matrix]");
  const tacticEl = root.querySelector("[data-attack-tactic]");
  const resetEl = root.querySelector("[data-attack-reset]");
  const navigatorButton = root.querySelector("[data-navigator-export]");
  const navigatorStatus = root.querySelector("[data-navigator-status]");
  const siteUrl = root.getAttribute("data-site-url");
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
  const modeButtons = Array.from(root.querySelectorAll("[data-view]"))
    .filter((button) => button.getAttribute("data-view"));
  let currentWindow = "7";
  let requestedWindow = currentWindow;
  let currentMode = "matrix";
  let requestedMode = currentMode;
  let listSort = { key: "count", direction: "descending" };
  let matrixScroll = 0;
  let listScroll = 0;
  const groupStates = new Map();
  let viewRequest = 0;
  const emptyFilters = () => ({ search: "", matrix: "", tactic: "" });
  let activeFilters = emptyFilters();
  let navigatorReady = false;
  let payload = null;
  let payloadPromise = null;
  let reloadPayload = false;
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
    if (!dataUrl) return Promise.reject(new Error("Page data version unavailable; refresh the page"));
    if (!payloadPromise) {
      payloadPromise = fetch(dataUrl, { cache: reloadPayload ? "reload" : "default" })
        .then((response) => {
          if (!response.ok) throw new Error("ATT&CK data request failed");
          return response.json();
        })
        .then((data) => {
          // A successful HTTP response is not necessarily from this page's build.
          const validWindow = (window) => window && Array.isArray(window.techniques) &&
            Array.isArray(window.tactics) && Array.isArray(window.other);
          if (!data || data.dataVersion !== expectedVersion || !Array.isArray(data.citations) ||
              !["7", "30", "90", "all"].every((key) => validWindow(data.windows?.[key]))) {
            throw new Error("ATT&CK data does not match this page version");
          }
          payload = data;
          reloadPayload = false;
          return data;
        })
        .catch((error) => {
          // Share an in-flight request, but never cache failed or incompatible data.
          payloadPromise = null;
          reloadPayload = true;
          throw error;
        });
    }
    return payloadPromise;
  }

  function currentHeatmap(window = currentWindow) {
    return payload?.windows?.[window] || null;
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

  // The export and both display modes share this canonical, unique technique set.
  function selectedTechniques(heatmap) {
    return (heatmap?.techniques || []).filter((technique) => matchesFilters(technique));
  }

  const navigatorBands = [
    { label: "1 citation", max: 1, color: "#e6eef1" },
    { label: "2–3 citations", max: 3, color: "#c4dbe3" },
    { label: "4–7 citations", max: 7, color: "#8fb8c9" },
    { label: "8–15 citations", max: 15, color: "#376d84" },
    { label: "16+ citations", max: Infinity, color: "#16465a" },
  ];

  function navigatorScope() {
    const heatmap = currentHeatmap();
    // Never guess the vocabulary version or derive a layer from a different build.
    if (!heatmap || !/^\d+\.\d+$/.test(payload?.enterpriseVersion || "")) return null;
    const matched = selectedTechniques(heatmap);
    const tactics = new Map(heatmap.tactics.map((tactic) => [tactic.id, tactic.shortname]));
    const exported = [];
    const excluded = { other: 0, unmapped: 0, retired: 0, unsupported: 0 };
    let excludedCitations = 0;
    for (const technique of matched) {
      let reason;
      if (technique.matrix === "unmapped") reason = "unmapped";
      else if (technique.matrix !== "enterprise") reason = "other";
      else if (technique.revoked || technique.deprecated) reason = "retired";
      else if (!/^T\d{4}(?:\.\d{3})?$/.test(technique.id) ||
          technique.revoked !== false || technique.deprecated !== false ||
          !Number.isSafeInteger(technique.count) || technique.count < 1 ||
          !technique.tactics?.length ||
          !technique.tactics.every((id) => /^[a-z][a-z-]*$/.test(tactics.get(id) || ""))) reason = "unsupported";
      if (reason) {
        excluded[reason]++;
        excludedCitations += technique.count;
      } else exported.push(technique);
    }
    const citationCount = exported.reduce((sum, technique) => sum + technique.count, 0);
    const tactic = activeFilters.tactic ? tactics.get(activeFilters.tactic) : null;
    return { heatmap, matched, exported, excluded, excludedCitations, citationCount, tactic };
  }

  function exclusionText(scope) {
    const { other, unmapped, retired, unsupported } = scope.excluded;
    return `${other + unmapped + retired + unsupported} excluded (${scope.excludedCitations} citations): ` +
      `${other} other matrix, ${unmapped} unknown, ${retired} retired, ${unsupported} unsupported.`;
  }

  function updateNavigatorExport(ready, message = "Navigator export unavailable. Retry a window, filter, or view; refresh if needed.") {
    navigatorReady = ready;
    if (!navigatorButton || !navigatorStatus) return;
    navigatorButton.disabled = true;
    const scope = ready ? navigatorScope() : null;
    if (!scope) {
      navigatorStatus.textContent = ready ? "Navigator export unavailable: matching ATT&CK vocabulary version required. Refresh this page." : message;
      return;
    }
    if (!scope.matched.length) {
      navigatorStatus.textContent = "No techniques match this view; nothing to export.";
      return;
    }
    navigatorButton.disabled = !scope.exported.length;
    navigatorStatus.textContent = `${scope.exported.length} of ${scope.matched.length} techniques (${scope.citationCount} citations) exportable to Enterprise Navigator. ` +
      exclusionText(scope);
  }

  function navigatorLayer(scope) {
    const { heatmap, matched, exported, citationCount, tactic } = scope;
    const dates = heatmap.start && heatmap.end ? `${heatmap.start} to ${heatmap.end}` : "No dated citations";
    const windowLabel = currentWindow === "all" ? "All time" : `Last ${currentWindow} days`;
    const citationsById = new Map();
    for (const citation of windowCitations(currentWindow)) {
      if (!citationsById.has(citation.id)) citationsById.set(citation.id, []);
      citationsById.get(citation.id).push(citation);
    }
    const meta = (name, value) => ({ name, value: String(value) });
    const briefingLinks = (id) => {
      const links = new Map();
      for (const citation of citationsById.get(id) || []) {
        // Only link to the existing dated local briefing anchors. No external
        // indicator URLs and no network request is made during export.
        if (!/^\/hunting\/\d{4}-\d{2}-\d{2}\/(?:#.*)?$/.test(citation.url || "")) continue;
        try {
          const url = new URL(citation.url, siteUrl).href;
          if (!url.startsWith("https://")) continue;
          links.set(url, { url, label: `${citation.date} · ${citation.context || citation.title || id}` });
        } catch { /* No usable briefing URL. */ }
      }
      return [...links.values()];
    };
    return {
      name: `Thrunter Daily · ${windowLabel} · ${dates} UTC`,
      versions: { attack: payload.enterpriseVersion, navigator: "5.3.2", layer: "4.5" },
      domain: "enterprise-attack",
      description: "Scores are counts of published Thrunter Daily hunting-briefing citations in the selected archive view, not prevalence, risk, tested detections or coverage. Unannotated techniques are unscored, not zero coverage. A tactic-spanning technique has one logical citation count, even when displayed under several tactics. " + exclusionText(scope),
      layout: { showID: true, showAggregateScores: false, countUnscored: false, expandedSubtechniques: "annotated" },
      selectTechniquesAcrossTactics: !tactic,
      selectSubtechniquesWithParent: false,
      techniques: exported.map((technique) => ({
        techniqueID: technique.id,
        // The v4.5 format applies an annotation without tactic to all supported
        // memberships. A tactic-filtered layer annotates only the visible tactic.
        ...(tactic ? { tactic } : {}),
        score: technique.count,
        color: navigatorBands.find((band) => technique.count <= band.max).color,
        comment: `${technique.count} published briefing citation${technique.count === 1 ? "" : "s"} in ${dates} UTC. Not a detection-coverage claim.`,
        metadata: [
          meta("Cited briefings", technique.briefingCount ?? "Unavailable"),
          meta("First cited in archive", technique.firstSeen || "Unavailable"),
        ],
        links: briefingLinks(technique.id),
      })),
      // Fixed colors match the dashboard bins. Explicit technique colors override
      // the Navigator gradient, while scores remain the exact citation counts.
      gradient: { colors: [navigatorBands[0].color, navigatorBands.at(-1).color], minValue: 1, maxValue: 16 },
      legendItems: navigatorBands.map(({ label, color }) => ({ label, color })),
      metadata: [
        meta("Window", windowLabel), meta("Inclusive UTC dates", dates),
        meta("Archive begins", payload.archiveStart || "Unavailable"),
        meta("Enterprise ATT&CK catalog", payload.enterpriseVersion),
        meta("Technique search", activeFilters.search.trim() || "None"),
        meta("Matrix filter", activeFilters.matrix || "All matrices"),
        meta("Enterprise tactic filter", activeFilters.tactic || "All tactics"),
        meta("Matched techniques", matched.length),
        meta("Matched citations", matched.reduce((sum, technique) => sum + technique.count, 0)),
        meta("Exported unique techniques", exported.length), meta("Exported citations", citationCount),
        meta("Excluded techniques", exclusionText(scope)),
      ],
    };
  }

  navigatorButton?.addEventListener("click", () => {
    if (!navigatorReady || navigatorButton.disabled) return;
    const scope = navigatorScope();
    if (!scope?.exported.length) return;
    const layer = navigatorLayer(scope);
    const blob = new Blob([JSON.stringify(layer, null, 2) + "\n"], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `thrunter-daily-attack-${currentWindow}-${scope.heatmap.end || "undated"}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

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

  function effectiveSort(heatmap) {
    return listSort.key === "delta" && !heatmap.comparison?.available
      ? { key: "count", direction: "descending" } : listSort;
  }

  function renderTechniqueList(heatmap, matched, filtered) {
    const comparison = heatmap.comparison;
    const sort = effectiveSort(heatmap);
    const sign = sort.direction === "ascending" ? 1 : -1;
    const sorted = [...matched].sort((a, b) => {
      const av = a[sort.key];
      const bv = b[sort.key];
      let order = 0;
      if (sort.key === "name") order = sign * String(av).localeCompare(String(bv), "en", { sensitivity: "base" });
      else if (!Number.isFinite(av) || !Number.isFinite(bv)) {
        // Unknown numeric values sort last in both directions.
        order = Number(Number.isFinite(bv)) - Number(Number.isFinite(av));
      } else order = sign * (av - bv);
      return order || a.id.localeCompare(b.id);
    });
    const header = (key, label) => `<th scope="col" aria-sort="${sort.key === key ? sort.direction : "none"}">` +
      `<button type="button" data-list-sort="${key}"${key === "delta" && !comparison?.available ? " disabled" : ""}>${label}</button></th>`;
    const format = (value) => Number.isFinite(value) ? value.toLocaleString("en-US") : "—";
    const matrixName = { enterprise: "Enterprise", mobile: "Mobile", ics: "ICS", unmapped: "Unmapped" };
    const note = comparison?.available
      ? `Change compares dated citation counts with the preceding equal-length window (${comparison.start} to ${comparison.end} UTC), not adversary activity.`
      : comparison?.start
        ? `Change unavailable: preceding window (${comparison.start} to ${comparison.end} UTC) begins before archive coverage.`
        : "Change unavailable for all time or when dated comparison data is missing.";
    const rows = sorted.map((technique) => {
      const tactics = (technique.tactics || []).map((id, i) =>
        heatmap.tactics?.find((tactic) => tactic.id === id)?.name ||
        technique.tacticShortnames?.[i]?.replace(/-/g, " ") || id);
      const delta = comparison?.available && Number.isFinite(technique.delta) ? technique.delta : null;
      const change = delta > 0 ? "+" + format(delta) : format(delta);
      return `<tr data-list-technique="${escapeHtml(technique.id)}">` +
        `<th scope="row"><button type="button" class="technique-link" data-technique-id="${escapeHtml(technique.id)}" aria-controls="technique-detail" aria-expanded="false">` +
        `<span class="technique-id">${escapeHtml(technique.id)}</span><span class="technique-name">${escapeHtml(technique.name)}</span></button></th>` +
        `<td class="technique-list-number"><span class="technique-list-badge heatmap-cell--${technique.level}">${format(technique.count)}</span></td>` +
        `<td class="technique-list-number">${format(technique.briefingCount)}</td>` +
        `<td class="technique-list-number">${change}${delta != null ? `<span class="technique-list-prior">vs ${format(technique.previousCount)}</span>` : ""}</td>` +
        `<td><span class="technique-list-matrix">${escapeHtml(matrixName[technique.matrix] || "Unknown")}</span>` +
        `<span class="technique-list-tactics">${escapeHtml(tactics.join(", ") || "Tactics unavailable")}</span></td></tr>`;
    }).join("");
    const empty = !payload.asOf ? "No dated citation data is available." :
      filtered ? "No techniques match these filters." : "No techniques cited in this window.";
    return '<h3 class="heatmap-matrix-title">Technique list</h3>' +
      '<p class="technique-list-note" id="technique-list-description">One row per canonical technique cited in this window. ' +
      escapeHtml(note) + ' A dash indicates unavailable data.</p>' +
      '<div class="technique-list-wrap" role="region" aria-label="Sortable technique list" tabindex="0">' +
      '<table class="technique-list" data-technique-list aria-describedby="technique-list-description">' +
      '<caption class="visually-hidden">Sortable techniques</caption><thead><tr>' + header("name", "Technique") +
      header("count", "Citations") + header("briefingCount", "Cited briefings") +
      header("delta", "Change") + '<th scope="col">Matrix / tactics</th>' +
      '</tr></thead><tbody>' + (rows || `<tr><td colspan="5" class="attack-empty">${empty}</td></tr>`) +
      '</tbody></table></div>';
  }

  function renderHeatmap() {
    const heatmap = currentHeatmap();
    if (!heatmap || !heatmapEl) return;
    const matched = selectedTechniques(heatmap);
    const ids = new Set(matched.map((technique) => technique.id));
    const filtered = Boolean(activeFilters.search.trim() || activeFilters.matrix || activeFilters.tactic);
    for (const group of heatmapEl.querySelectorAll?.("[data-heatmap-group]") || []) {
      groupStates.set(group.getAttribute("data-heatmap-group"), group.open);
    }
    const oldMatrix = heatmapEl.querySelector?.(".heatmap-enterprise");
    if (oldMatrix) matrixScroll = oldMatrix.scrollLeft;
    const oldList = heatmapEl.querySelector?.(".technique-list-wrap");
    if (oldList) listScroll = oldList.scrollLeft;

    function renderGroup(group, other = false) {
      const cells = group.techniques.filter((technique) => ids.has(technique.id));
      const key = group.id || group.matrix;
      const oldOpen = groupStates.get(key);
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
    heatmapEl.innerHTML = currentMode === "list" ? renderTechniqueList(heatmap, matched, filtered) : sections.join("");
    const matrix = heatmapEl.querySelector?.(".heatmap-enterprise");
    if (matrix) matrix.scrollLeft = matrixScroll;
    const list = heatmapEl.querySelector?.(".technique-list-wrap");
    if (list) list.scrollLeft = listScroll;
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
        `<span class="detail-briefing"><a href="${escapeHtml(row.briefingUrl)}">Referenced briefing</a>` +
        (row.libraryUrl ? ` · <a href="${escapeHtml(row.libraryUrl)}">View in Query Library</a>` : "") + `</span>` +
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
        detailMeta.textContent = "Citation details could not be loaded. Select a technique to retry, or refresh the page.";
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

  function requestView(window = requestedWindow, mode = requestedMode) {
    requestedWindow = window;
    requestedMode = mode;
    const filters = readFilters();
    const request = ++viewRequest;
    updateNavigatorExport(false, "Updating selection; Navigator export will be available after the view loads.");
    loadPayload()
      .then(() => {
        if (request !== viewRequest) return;
        if (!payload.windows[window]) throw new Error("Window data unavailable");
        currentWindow = window;
        currentMode = mode;
        activeFilters = filters;
        renderHeatmap();
        windowButtons.forEach((button) => {
          button.setAttribute("aria-pressed", button.getAttribute("data-window") === window ? "true" : "false");
        });
        modeButtons.forEach((button) => {
          button.setAttribute("aria-pressed", String(button.getAttribute("data-view") === mode));
        });
        if (windowError) windowError.hidden = true;
        if (detailEl && !detailEl.hidden && pendingTechniqueId && !pendingTechniqueWindow) {
          const technique = findTechnique(pendingTechniqueId);
          if (technique && matchesFilters(technique)) renderDetail(pendingTechniqueId);
          else closeDetail(false);
        }
        markSelected();
        updateNavigatorExport(true);
      })
      .catch(() => {
        if (request !== viewRequest) return;
        requestedWindow = currentWindow;
        requestedMode = currentMode;
        writeFilters(activeFilters);
        updateNavigatorExport(false);
        if (windowError) {
          if (!dataUrl) windowError.textContent = "This cached page has no matching data version. Refresh this page.";
          windowError.hidden = false;
        }
      });
  }

  windowButtons.forEach((button) => {
    button.addEventListener("click", () => requestView(button.getAttribute("data-window") || "7"));
  });
  modeButtons.forEach((button) => {
    button.addEventListener("click", () => requestView(requestedWindow, button.getAttribute("data-view")));
  });
  searchEl?.addEventListener("input", () => requestView());
  matrixEl?.addEventListener("change", () => requestView());
  tacticEl?.addEventListener("change", () => requestView());
  resetEl?.addEventListener("click", () => {
    writeFilters(emptyFilters());
    requestView();
  });

  root.addEventListener("click", (event) => {
    const sortButton = event.target.closest("[data-list-sort]");
    const key = sortButton?.getAttribute("data-list-sort");
    if (currentMode === "list" && root.contains(sortButton) &&
        ["name", "count", "briefingCount", "delta"].includes(key) && !sortButton.disabled) {
      const current = effectiveSort(currentHeatmap());
      listSort = { key, direction: current.key === key
        ? (current.direction === "ascending" ? "descending" : "ascending")
        : (key === "name" ? "ascending" : "descending") };
      renderHeatmap();
      markSelected();
      heatmapEl.querySelector?.(`[data-list-sort="${key}"]`)?.focus({ preventScroll: true });
      return;
    }
    const trigger = event.target.closest("[data-technique-id]");
    if (!trigger || !root.contains(trigger)) return;
    requestDetail(trigger.getAttribute("data-technique-id"), trigger.getAttribute("data-technique-window"), trigger);
  });

  loadPayload().then(() => {
    if (!viewRequest) updateNavigatorExport(true);
  }).catch(() => {
    if (!viewRequest) updateNavigatorExport(false);
  });
})();
