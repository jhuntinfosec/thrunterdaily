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
npm run build    # writes _site/
npm start        # local preview with --serve
```

Homepage shows the latest dual edition (intel + hunting for the newest shared date). Nav tabs: **Hunting** and **Intel**, each with a date archive and per-day pages at `/hunting/YYYY-MM-DD/` and `/intel/YYYY-MM-DD/`. Briefing markdown is rendered as-is; do not invent or rewrite content in the site layer.

## Cloudflare Pages

Create a Pages project connected to this GitHub repo (`jhuntinfosec/thrunterdaily`), production branch `main`.

| Setting | Value |
| --- | --- |
| Framework preset | None (or Eleventy) |
| Build command | `npm run build` |
| Build output directory | `_site` |
| Root directory | `/` (repo root) |
| Node.js version | `20` or `22` (set via Pages environment variable `NODE_VERSION=22` if needed) |

Every push to `main` rebuilds the site.

### Custom domain: thrunterdaily.com

Zone `thrunterdaily.com` is already on Cloudflare. After the Pages project exists:

1. Pages → project → **Custom domains** → add `thrunterdaily.com` and `www.thrunterdaily.com`.
2. Because the zone is on the same Cloudflare account, Pages can attach the domain and write DNS for you. If you add records manually instead:

| Type | Name | Target / content |
| --- | --- | --- |
| CNAME | `www` | `<project>.pages.dev` |
| CNAME | `@` | `<project>.pages.dev` (Cloudflare CNAME flattening) |

Replace `<project>` with the Pages project subdomain (for example `thrunterdaily.pages.dev`). Prefer the Custom domains UI so TLS certificates are issued automatically.

Suggested project name: `thrunterdaily` so the preview host is `thrunterdaily.pages.dev`.

## Notes

- Queries are starting points. Tune index patterns, field names and thresholds for your environment before use.
- Network IOCs are defanged (`hxxp`, `[.]`, `[@]`) so they do not render as live links. Hashes are unchanged. To refang a file, for example:
  `sed -e 's/hxxps:/https:/g; s/hxxp:/http:/g; s/\[\.\]/./g; s/\[@\]/@/g' iocs/2026-12-09.csv`
- Content is provided as-is for defensive use.
