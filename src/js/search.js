(function () {
  const root = document.querySelector("[data-site-search]");
  if (!root) return;

  const form = root.querySelector(".site-search-form");
  const input = root.querySelector("#site-search");
  const panel = root.querySelector("#site-search-panel");
  const status = root.querySelector("#site-search-status");
  const list = root.querySelector("#site-search-results");
  if (!form || !input || !panel || !status || !list) return;

  const MAX_RESULTS = 8;
  let pagefindPromise = null;
  let requestId = 0;
  let activeIndex = -1;
  let debounceTimer = 0;
  let searchChain = Promise.resolve();
  let pendingQuery = null;
  let renderedQuery = null;

  function loadPagefind() {
    if (!pagefindPromise) {
      pagefindPromise = import("/pagefind/pagefind.js").then(async (pagefind) => {
        if (typeof pagefind.init === "function") await pagefind.init();
        return pagefind;
      });
    }
    return pagefindPromise;
  }

  function setExpanded(open) {
    input.setAttribute("aria-expanded", open ? "true" : "false");
    panel.hidden = !open;
    if (!open) {
      input.removeAttribute("aria-activedescendant");
      activeIndex = -1;
    }
  }

  function clearResults() {
    renderedQuery = null;
    list.replaceChildren();
    status.textContent = "";
    setExpanded(false);
  }

  function resetSearch() {
    window.clearTimeout(debounceTimer);
    requestId++;
    pendingQuery = null;
    clearResults();
  }

  function optionLinks() {
    return Array.from(list.querySelectorAll("a"));
  }

  function setActive(index) {
    const links = optionLinks();
    if (!links.length) {
      activeIndex = -1;
      input.removeAttribute("aria-activedescendant");
      return;
    }

    activeIndex = (index + links.length) % links.length;
    links.forEach((link, i) => {
      const item = link.closest("li");
      const selected = i === activeIndex;
      item.classList.toggle("is-active", selected);
      link.setAttribute("aria-selected", selected ? "true" : "false");
      if (selected) {
        input.setAttribute("aria-activedescendant", link.id);
        link.scrollIntoView({ block: "nearest" });
      }
    });
  }

  function queryTerms(query) {
    return query.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  }

  function resultMatches(query, result) {
    const terms = queryTerms(query);
    if (!terms.length) return false;
    const meta = result.meta || {};
    const haystack = [result.content, meta.title, meta.section, meta.date, result.plain_excerpt]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    const words = haystack.match(/[\p{L}\p{N}]+/gu) || [];
    return terms.every((term) => words.some((word) => word.startsWith(term) || word.includes(term)));
  }

  function safeExcerpt(html) {
    const template = document.createElement("template");
    template.innerHTML = html || "";
    const walk = (node) => {
      Array.from(node.childNodes).forEach((child) => {
        if (child.nodeType === Node.ELEMENT_NODE) {
          if (child.tagName !== "MARK") {
            child.replaceWith(document.createTextNode(child.textContent || ""));
            return;
          }
          walk(child);
        }
      });
    };
    walk(template.content);
    return template.innerHTML;
  }

  function renderResults(query, results, total) {
    renderedQuery = query;
    list.replaceChildren();
    activeIndex = -1;
    input.removeAttribute("aria-activedescendant");

    if (!results.length) {
      status.textContent = `No briefings match “${query}”.`;
      setExpanded(true);
      return;
    }

    const shown = results.length;
    status.textContent =
      total > shown
        ? `${total} matches · showing ${shown}`
        : `${total} ${total === 1 ? "match" : "matches"}`;

    results.forEach((result, index) => {
      const item = document.createElement("li");
      item.setAttribute("role", "presentation");

      const link = document.createElement("a");
      link.href = result.url;
      link.id = `site-search-option-${index}`;
      link.setAttribute("role", "option");
      link.setAttribute("aria-selected", "false");

      const meta = document.createElement("span");
      meta.className = "site-search-meta";
      const section = result.meta && result.meta.section;
      const date = result.meta && result.meta.date;
      if (section) {
        const sectionEl = document.createElement("span");
        sectionEl.textContent = section;
        meta.appendChild(sectionEl);
      }
      if (section && date) {
        const sep = document.createElement("span");
        sep.setAttribute("aria-hidden", "true");
        sep.textContent = "·";
        meta.appendChild(sep);
      }
      if (date) {
        const dateEl = document.createElement("span");
        dateEl.textContent = date;
        meta.appendChild(dateEl);
      }

      const title = document.createElement("span");
      title.className = "site-search-title";
      title.textContent = (result.meta && result.meta.title) || result.url;

      const excerpt = document.createElement("span");
      excerpt.className = "site-search-excerpt";
      excerpt.innerHTML = safeExcerpt(result.excerpt);

      if (meta.childNodes.length) link.appendChild(meta);
      link.appendChild(title);
      if (result.excerpt) link.appendChild(excerpt);
      item.appendChild(link);
      list.appendChild(item);
    });

    setExpanded(true);
  }

  async function runSearch(raw) {
    const query = raw.trim();
    const current = ++requestId;

    if (!query) {
      clearResults();
      return;
    }

    pendingQuery = query;
    status.textContent = "Searching…";
    setExpanded(true);

    const run = async () => {
      if (current !== requestId) return;
      try {
        const pagefind = await loadPagefind();
        if (current !== requestId) return;
        const search = await pagefind.search(query);
        if (current !== requestId) return;

        const slice = search.results.slice(0, 20);
        const data = await Promise.all(slice.map((result) => result.data()));
        if (current !== requestId) return;
        if (input.value.trim() !== query) return;
        const matched = data.filter((result) => resultMatches(query, result));
        const total = matched.length === data.length ? search.results.length : matched.length;
        renderResults(query, matched.slice(0, MAX_RESULTS), total);
      } catch (error) {
        if (current !== requestId) return;
        clearResults();
        status.textContent = "Search is unavailable right now.";
        setExpanded(true);
      } finally {
        if (current === requestId) pendingQuery = null;
      }
    };

    searchChain = searchChain.then(run, run);
    await searchChain;
  }

  function scheduleSearch() {
    resetSearch();
    if (!input.value.trim()) return;
    debounceTimer = window.setTimeout(() => runSearch(input.value), 80);
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = input.value.trim();
    if (!query) return;

    if (renderedQuery === query) {
      const links = optionLinks();
      const link = links[activeIndex] || links[0];
      if (link) link.click();
      return;
    }

    window.clearTimeout(debounceTimer);
    if (pendingQuery !== query) runSearch(query);
  });

  input.addEventListener("input", scheduleSearch);
  input.addEventListener("focus", () => {
    loadPagefind().catch(() => {});
    if (input.value.trim() && list.children.length) setExpanded(true);
  });

  input.addEventListener("keydown", (event) => {
    const links = optionLinks();

    if (event.key === "Escape") {
      if (!panel.hidden || input.value) {
        event.preventDefault();
        input.value = "";
        resetSearch();
      }
      return;
    }

    if (event.key === "ArrowDown" && links.length) {
      event.preventDefault();
      setExpanded(true);
      setActive(activeIndex + 1);
      return;
    }

    if (event.key === "ArrowUp" && links.length) {
      event.preventDefault();
      setExpanded(true);
      setActive(activeIndex <= 0 ? links.length - 1 : activeIndex - 1);
      return;
    }

    if (event.key === "Home" && links.length && !panel.hidden) {
      event.preventDefault();
      setActive(0);
      return;
    }

    if (event.key === "End" && links.length && !panel.hidden) {
      event.preventDefault();
      setActive(links.length - 1);
    }
  });

  list.addEventListener("keydown", (event) => {
    const links = optionLinks();
    const current = links.indexOf(document.activeElement);
    if (event.key === "ArrowDown" && current >= 0) {
      event.preventDefault();
      const next = links[(current + 1) % links.length];
      next.focus();
      setActive(links.indexOf(next));
    } else if (event.key === "ArrowUp" && current >= 0) {
      event.preventDefault();
      const next = links[(current - 1 + links.length) % links.length];
      next.focus();
      setActive(links.indexOf(next));
    } else if (event.key === "Escape") {
      event.preventDefault();
      input.focus();
      input.value = "";
      resetSearch();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target;
    const tag = target && target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || (target && target.isContentEditable)) return;
    event.preventDefault();
    input.focus();
  });

  document.addEventListener("pointerdown", (event) => {
    if (!root.contains(event.target)) setExpanded(false);
  });

  const params = new URLSearchParams(window.location.search);
  const initial = params.get("q");
  if (initial) {
    input.value = initial;
    runSearch(initial);
  }
})();
