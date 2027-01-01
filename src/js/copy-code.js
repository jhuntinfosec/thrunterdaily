(function () {
  const blocks = Array.from(document.querySelectorAll(".code-block"));
  if (!blocks.length) return;

  const RESET_DELAY_MS = 2000;
  const COPY_ICON =
    `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" ` +
    `stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true" focusable="false">` +
    `<rect x="5.25" y="5.25" width="8.5" height="8.5"/>` +
    `<path d="M10.75 5.25V2.25H2.25V10.75H5.25"/>` +
    `</svg>`;
  const CHECK_ICON =
    `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" ` +
    `stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true" focusable="false">` +
    `<path d="M3 8.5L6.5 12L13 4.5"/>` +
    `</svg>`;

  const liveRegion = document.createElement("p");
  liveRegion.className = "visually-hidden";
  liveRegion.setAttribute("role", "status");
  liveRegion.setAttribute("aria-live", "polite");
  if (document.body) {
    document.body.appendChild(liveRegion);
  }

  function announce(message) {
    liveRegion.textContent = "";
    liveRegion.textContent = message;
  }

  function fallbackCopy(text) {
    return new Promise((resolve, reject) => {
      if (!document.body || typeof document.execCommand !== "function") {
        reject(new Error("Clipboard copy is unavailable"));
        return;
      }
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      try {
        const ok = document.execCommand("copy");
        document.body.removeChild(textarea);
        if (ok) resolve();
        else reject(new Error("Copy command failed"));
      } catch (err) {
        document.body.removeChild(textarea);
        reject(err);
      }
    });
  }

  function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
    }
    return fallbackCopy(text);
  }

  blocks.forEach((block) => {
    if (block.querySelector(".code-copy-btn")) return;
    const code = block.querySelector("pre > code");
    if (!code) return;
    // Library details embed the original file as JSON: highlighted HTML can
    // normalize line endings, and unlike Markdown fences the file is exact.
    const original = block.querySelector("[data-query-original]");

    const button = document.createElement("button");
    button.type = "button";
    button.className = "code-copy-btn";
    button.setAttribute("aria-label", "Copy query to clipboard");
    button.setAttribute("title", "Copy query");
    button.setAttribute("data-pagefind-ignore", "");
    button.innerHTML = COPY_ICON;

    let resetTimer = null;

    function resetButton() {
      button.classList.remove("is-copied", "is-error");
      button.innerHTML = COPY_ICON;
      button.setAttribute("aria-label", "Copy query to clipboard");
      button.setAttribute("title", "Copy query");
      resetTimer = null;
    }

    button.addEventListener("click", async () => {
      if (resetTimer !== null) {
        window.clearTimeout(resetTimer);
        resetTimer = null;
      }

      try {
        const text = original ? JSON.parse(original.textContent) : (code.textContent || "").replace(/\r?\n$/, "");
        if (typeof text !== "string") throw new Error("Invalid original query");
        await copyText(text);
        button.classList.remove("is-error");
        button.classList.add("is-copied");
        button.innerHTML = CHECK_ICON;
        button.setAttribute("aria-label", "Copied to clipboard");
        button.setAttribute("title", "Copied");
        announce("Copied query to clipboard.");
        resetTimer = window.setTimeout(resetButton, RESET_DELAY_MS);
      } catch {
        button.classList.remove("is-copied");
        button.classList.add("is-error");
        button.innerHTML = COPY_ICON;
        button.setAttribute("aria-label", "Copy failed");
        button.setAttribute("title", "Copy failed");
        announce("Could not copy query to clipboard.");
        resetTimer = window.setTimeout(resetButton, RESET_DELAY_MS);
      }
    });

    block.appendChild(button);
  });
})();
