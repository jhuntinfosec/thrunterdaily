# thrunterdaily

A personal project with daily threat intel and threat hunting briefings, an ES|QL hunt query library, and defanged IOC lists.

The **Thrunter Daily** static newspaper site renders `hunting/` and `intel/` markdown into a broadsheet suitable for Cloudflare Pages at [thrunterdaily.com](https://thrunterdaily.com).

## Layout

| Path | Contents |
| --- | --- |
| `intel/YYYY-MM-DD.md` | Daily threat intel briefing |
| `hunting/YYYY-MM-DD.md` | Daily threat hunting briefing, with hunt queries and a New Detections section |
| `queries/YYYY-MM-DD/` | Hunt queries from that day's hunting briefing, one file each (`.esql`, occasionally `.kql`). Each file starts with a comment header giving the hunt name, date, ATT&CK IDs and source links |
| `iocs/YYYY-MM-DD.csv` | IOCs from that day's briefings. Columns: `type,value,context,briefing,source_url` |
| `src/` | Eleventy templates and CSS for the newspaper site |
| `_site/` | Generated static output (gitignored) |

## Site (local)

```bash
npm install
npm run build    # writes _site/ and builds the Pagefind search index
npm start        # build, then local preview with --serve
```

Homepage shows the latest dual edition (intel + hunting for the newest shared date). Nav tabs: **Hunting**, **Intel**, **Queries**, and **ATT&CK**. Hunting and Intel each have a date archive and per-day pages at `/hunting/YYYY-MM-DD/` and `/intel/YYYY-MM-DD/`. The ATT&CK tab at `/attack/` builds a tactic heatmap and week-over-week Emerging TTPs view from technique IDs cited in `hunting/*.md` and from the `**ATT&CK (our mapping):**` footer on each `intel/*.md` briefing. An All / Hunting / Intel source filter updates the heatmap, Emerging TTPs, and summary counts. In All mode, counts are labelled **technique-days** (one canonical technique per UTC publication date across both sources); Hunting and Intel show context-level citation counts, and the technique detail panel still lists both Hunting and Intel citations. Intel technique IDs link to `/attack/#T1190`-style anchors that open the matching detail panel. A search box in the masthead queries a Pagefind index of hunting and intel articles. Briefing markdown is rendered as-is; do not invent or rewrite content in the site layer. The ATT&CK page references fingerprinted client and JSON assets to keep its rendered data and interactive view on the same build; `/attack/data.json` is retained for existing readers. If a cached page cannot retrieve its matching payload, it preserves the static view and prompts for retry or refresh.

## RSS feeds

Subscribe independently via any RSS reader:

- Intel: [https://thrunterdaily.com/intel/feed.xml](https://thrunterdaily.com/intel/feed.xml)
- Hunting: [https://thrunterdaily.com/hunting/feed.xml](https://thrunterdaily.com/hunting/feed.xml)

Each static RSS 2.0 feed retains up to the 30 newest published editions in its own section, even if the latest Intel and Hunting dates differ. Publication dates are midnight UTC on the edition filename's date; item GUIDs are canonical article URLs, stable on rebuild and content edits. Feed summaries use the existing Top line excerpt (or title if unavailable); the original articles remain unchanged. The canonical site origin comes from `src/_data/site.json`.

## Weekly archive

The static `/weekly/` index and stable `/weekly/YYYY-MM-DD/` pages (Monday start dates) summarize Monday–Sunday UTC publication intervals. The archive range comes from dated Intel/Hunting files, not the build clock. Missing editions are shown explicitly; no data before or after archive bounds is assumed. Partial boundary weeks do not show comparisons. Comparisons require both weeks to be archive-bounded and to have identical, nonempty weekday availability for each edition section; unpublished days are not imputed. Query-file comparisons also require matching nonempty query-directory weekday availability.

Technique citations come from the same explicit Hunting mappings and canonical context-level deduplication as the Hunting view of ATT&CK, with first appearances calculated against all earlier dated Hunting editions. A cited technique is counted once per week regardless of repeated citations. Query totals count dated .esql/.kql files, including those without usable ATT&CK metadata; a missing query directory is unavailable, not zero. A week with no Hunting editions has no technique count. Source links resolve to briefings, cited contexts and original query directories; filtered Query Library links use the same published archive date bounds and tagged files also link directly to local query pages. These are publication/citation measures, not incident counts, detection efficacy, or threat prevalence. No new runtime infrastructure.

## ATT&CK Navigator export

On the ATT&CK page, **Download Navigator layer** saves a JSON file locally for the selected source, date window, matrix, tactic and technique search. Use the JSON file with Navigator's **Open Existing Layer → Upload from local** action; the site does not upload it or make an external request. The same canonical technique set supplies the matrix/list and the layer. Dates are inclusive UTC archive dates; scores are exact technique-days in All mode or briefing citation counts in single-source modes, not estimates of adversary prevalence, risk, detection efficacy or coverage. Unannotated techniques are unscored, not zero coverage.

The export targets [Navigator layer format 4.5, pinned to Navigator v5.3.2](https://github.com/mitre-attack/attack-navigator/blob/76bf61f12f68b80a1eaeb3a2f9d3a816efc22ce1/layers/spec/v4.5/layerformat.md) and the Enterprise ATT&CK version in the bundled catalog (currently **20.2**). Navigator v5.3.2 resolves ATT&CK versions by major version; use a local Navigator with the corresponding Enterprise 20 vocabulary rather than silently upgrading a historical layer. The full catalog revision is recorded in the layer metadata. Exact ID annotations appear under every supported tactic unless the dashboard tactic filter selects one membership. Sub-techniques are annotated separately, with parent aggregation disabled; fixed count colors and the legend match the dashboard. Briefing links refer to the original dated archive anchors.

Only active, mapped Enterprise IDs with supported tactic memberships can be exported. Canonical active replacements for revoked IDs keep the dashboard's already-deduplicated counts; unmatched revoked/deprecated IDs, unknown IDs, other matrices and unsupported memberships are excluded, with technique and selected-unit totals shown in the UI and the layer metadata. Empty selections or missing/incompatible page data disable export; retry the view or refresh if necessary.

The offline validation in `test/attack-navigator.test.js` checks the emitted subset of the pinned v4.5 property-table specification (the upstream specification is not a machine-readable JSON Schema), canonical ATT&CK IDs and tactic membership, filters, counts, score semantics, link shape and stale-payload behavior. Local import compatibility can be checked by opening a downloaded fixture using Navigator v5.3.2 and a corresponding offline Enterprise vocabulary; no third-party app is required for the site build or test suite.

## Notes

- Queries are starting points. Tune index patterns, field names and thresholds for your environment before use.
- Network IOCs are defanged (`hxxp`, `[.]`, `[@]`) so they do not render as live links. Hashes are unchanged. To refang a file, for example:
  `sed -e 's/hxxps:/https:/g; s/hxxp:/http:/g; s/\[\.\]/./g; s/\[@\]/@/g' iocs/2026-12-09.csv`
- Content is provided as-is for defensive use.

## Hunt Query Library

The static **Queries** tab (`/queries/`) indexes every UTF-8 `.esql` or `.kql` file in a valid dated `queries/YYYY-MM-DD/` folder, even when metadata is incomplete. Query detail URLs include the date, filename slug and a deterministic filename hash; original UTF-8 files are emitted byte-for-byte to `/queries/raw/YYYY-MM-DD/<filename>`. All metadata and query text are built into HTML, so there is no runtime data request. Filters (search, language, ATT&CK, platform, inclusive UTC dates and sort) can be bookmarked in the URL. The site-wide briefing search continues to index briefings only.

The leading `// Hunt:`, `// Date:`, `// ATT&CK:`, `// Briefing:` and repeated `// Source:` comment headers supply metadata. Optional `// Platform:` or `// Platforms:` comments accept comma- or semicolon-separated explicit platform labels. Missing or conflicting metadata is unavailable, not guessed; the containing date and file extension determine archive date and language. ATT&CK associations use the same date/briefing/explicit ID checks as the ATT&CK tab, preserving the cited ID and any catalog revocation mapping. These are published starting points, not validated detection rules. Query content is neither rewritten nor executed. Copy uses the original UTF-8 string; the download preserves original bytes and line endings. The build rejects invalid UTF-8 rather than silently altering a file; symlinks and directories are not indexed or published.

## IOC Explorer

The **IOCs** tab at `/iocs/` indexes valid UTF-8 regular daily CSV files at build time (not symlinks or unrelated files); each is also downloadable unmodified at `/iocs/YYYY-MM-DD.csv`. Search matches indicator text/type and per-row context, briefing or source URL. Date filters use the daily CSV filename (UTC, inclusive), not observation timestamps. Groups combine normalized type and value: type is trimmed/lowercased, domain and hash values are case-insensitive, and every other value (including URLs and emails) remains exact. No refanging or network lookups occur. Archive first/last always refer to the full publication archive; matching editions count distinct linked briefing paths among filtered rows, not source-row count. Unavailable/invalid sources are not linked. These are reported indicators, not validation or blocklist recommendations.

Filtered downloads contain every matching original provenance row across all result pages, with columns `archive_date,type,value,context,briefing,source_url`. Cells are quoted, and spreadsheet-formula-like values (including leading whitespace before a formula sign, or leading tab/line breaks) are prefixed with an apostrophe for spreadsheet safety. This changes only the filtered export, never the original daily files. Invalid UTF-8 or malformed CSV fails the build rather than silently altering source rows. The initial preview and filter index are embedded in the same static page, with fingerprinted JavaScript; no additional backend or runtime data request is needed.

## Threat Intelligence Explorer

`/entities/` is intentionally limited to a reviewed set of threat actor, malware and tool/kit mentions in `lib/data/entity-annotations.json`. Stable paths use `/entities/{actor|malware|tool}/{id}/`. Campaign names, CVEs and other vulnerability reporting remain in the original Intel and Hunting briefings (and briefing search), but are not indexed as entities or given entity detail pages. Dates refer to archive publication, not observed activity. Counts are distinct section/date briefings; the date filters match actual mention dates and do not treat the interval between first and last as continuous.

To add a reviewed entity, choose an enduring lowercase hyphenated `id` under `type` (`actor`, `malware` or `tool`) and `name`. Add `mentions` containing:

- `briefing`: exact `intel/YYYY-MM-DD.md` or `hunting/YYYY-MM-DD.md` path.
- `evidence`: unique literal visible-text phrase containing the canonical name; `sources`: explicit HTTP(S) citation URLs from that same block.
- For a hunting section where sources are listed separately, `heading`: exact context heading text (as returned by `collectHeadingAnchors`); links are validated inside that heading section. `hunt: true` validates a hunt exists in that section and links to the related campaign context.
- `aliases`: optional explicitly documented aliases appearing in the evidence phrase. Each retains its own provenance; shared/ambiguous names are flagged, never merged. Overlapping vendor labels remain separate unless the briefing explicitly documents equivalence. Named malicious kits and relevant dual-use/offensive tools belong under `tool` rather than being described as malware. A campaign-only label, vulnerability, filename or unverified panel lead is not a standalone malware entity.
- `mappingEvidence` and `techniques`: optional exact original ATT&CK mapping line and reviewed list of cited technique IDs for the same anchored section. These are the briefing's **campaign-level** mappings, not automatically attributed to all entities in the section. Do not add unrelated techniques/hunts merely from the same edition or infer actor/malware ownership. Unvalidated annotations are omitted and reported as unresolved. Unreviewed historical mentions are outside the current index, not a count of unresolved mentions.

All output is built locally by Eleventy. No network enrichment, external API, backend or live query execution is used. Source links are carried from the published briefings; their remote contents are not re-verified during builds.

### Advisory actor-label coverage check

The normal static build warns (in build logs only) about candidate vendor-style actor identifiers in the latest available Intel and Hunting editions, including when the two editions publish on different dates. Run `npm run check:entities` for the same review before publishing, or `npm run check:entities -- --all` for an archive-wide review.

The check uses the entity parser's visible Markdown blocks (not fenced code or link destinations) and compares exact names against validated actor names and explicit aliases. It reports one candidate with the first source line per briefing for supported CL-CRI/CL-UNK/CL-STA, UNC, APT, UAT, Storm, O-UNC and UAC identifier formats. It does not claim exhaustive entity recall: a comparison-only reference can be a valid warning, and other naming schemes, malware and tools still require editorial review. Warnings never block publication, add records, merge labels or infer attribution. Review any suggested candidate against its source before deciding whether to annotate it.
