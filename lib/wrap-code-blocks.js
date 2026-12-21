module.exports = function wrapCodeBlocks(md) {
  const defaultFence =
    md.renderer.rules.fence ||
    ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const lang = (token.info || "").trim().split(/\s+/)[0].toLowerCase();
    const rendered = defaultFence(tokens, idx, options, env, self);
    const attr = lang ? ` data-code-lang="${md.utils.escapeHtml(lang)}"` : "";
    return `<div class="code-block"${attr}>${rendered}</div>\n`;
  };
};
