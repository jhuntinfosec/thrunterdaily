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

Homepage shows the latest dual edition (intel + hunting for the newest shared date). Nav tabs: **Hunting**, **Intel**, **Queries**, and **ATT&CK**. Hunting and Intel each have a date archive and per-day pages at `/hunting/YYYY-MM-DD/` and `/intel/YYYY-MM-DD/`. The ATT&CK tab at `/attack/` builds a tactic heatmap and week-over-week Emerging TTPs view from technique IDs cited in `hunting/*.md`. A search box in the masthead queries a Pagefind index of hunting and intel articles. Briefing markdown is rendered as-is; do not invent or rewrite content in the site layer. The ATT&CK page references fingerprinted client and JSON assets to keep its rendered data and interactive view on the same build; `/attack/data.json` is retained for existing readers. If a cached page cannot retrieve its matching payload, it preserves the static view and prompts for retry or refresh.

## RSS feeds

Subscribe independently via any RSS reader:

- Intel: [https://thrunterdaily.com/intel/feed.xml](https://thrunterdaily.com/intel/feed.xml)
- Hunting: [https://thrunterdaily.com/hunting/feed.xml](https://thrunterdaily.com/hunting/feed.xml)

Each static RSS 2.0 feed retains up to the 30 newest published editions in its own section, even if the latest Intel and Hunting dates differ. Publication dates are midnight UTC on the edition filename's date; item GUIDs are canonical article URLs, stable on rebuild and content edits. Feed summaries use the existing Top line excerpt (or title if unavailable); the original articles remain unchanged. The canonical site origin comes from `src/_data/site.json`.

## Notes

- Queries are starting points. Tune index patterns, field names and thresholds for your environment before use.
- Network IOCs are defanged (`hxxp`, `[.]`, `[@]`) so they do not render as live links. Hashes are unchanged. To refang a file, for example:
  `sed -e 's/hxxps:/https:/g; s/hxxp:/http:/g; s/\[\.\]/./g; s/\[@\]/@/g' iocs/2026-12-09.csv`
- Content is provided as-is for defensive use.

## Hunt Query Library

The static **Queries** tab (`/queries/`) indexes every UTF-8 `.esql` or `.kql` file in a valid dated `queries/YYYY-MM-DD/` folder, even when metadata is incomplete. Query detail URLs include the date, filename slug and a deterministic filename hash; original UTF-8 files are emitted byte-for-byte to `/queries/raw/YYYY-MM-DD/<filename>`. All metadata and query text are built into HTML, so there is no runtime data request. Filters (search, language, ATT&CK, platform, inclusive UTC dates and sort) can be bookmarked in the URL. The site-wide briefing search continues to index briefings only.

The leading `// Hunt:`, `// Date:`, `// ATT&CK:`, `// Briefing:` and repeated `// Source:` comment headers supply metadata. Optional `// Platform:` or `// Platforms:` comments accept comma- or semicolon-separated explicit platform labels. Missing or conflicting metadata is unavailable, not guessed; the containing date and file extension determine archive date and language. ATT&CK associations use the same date/briefing/explicit ID checks as the ATT&CK tab, preserving the cited ID and any catalog revocation mapping. These are published starting points, not validated detection rules. Query content is neither rewritten nor executed. Copy uses the original UTF-8 string; the download preserves original bytes and line endings. The build rejects invalid UTF-8 rather than silently altering a file; symlinks and directories are not indexed or published.
