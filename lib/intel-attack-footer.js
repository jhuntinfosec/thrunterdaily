const TECHNIQUE_ID_RE = /(?<![\w.])T\d{4}(?:\.\d{3})?\b/g;
const FOOTER_RE = /<p><strong>ATT&amp;CK \(our mapping\):<\/strong>([\s\S]*?)<\/p>\s*$/;

function decorateIntelAttackFooter(html) {
  return String(html || "").replace(FOOTER_RE, (_match, rest) => {
    const linked = String(rest).replace(TECHNIQUE_ID_RE, (id) => `<a href="/attack/#${id}">${id}</a>`);
    return `<p class="intel-attack-map"><strong>ATT&amp;CK (our mapping):</strong>${linked}</p>\n`;
  });
}

module.exports = {
  decorateIntelAttackFooter,
};
