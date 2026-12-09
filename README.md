# thrunterdaily

A personal project with daily threat intel and threat hunting briefings, an ES|QL hunt query library, and defanged IOC lists.

## Layout

| Path | Contents |
| --- | --- |
| `intel/YYYY-MM-DD.md` | Daily threat intel briefing |
| `hunting/YYYY-MM-DD.md` | Daily threat hunting briefing, with hunt queries and a New Detections section |
| `queries/YYYY-MM-DD/` | Hunt queries from that day's hunting briefing, one file each (`.esql`, occasionally `.kql`). Each file starts with a comment header giving the hunt name, date, ATT&CK IDs and source links |
| `iocs/YYYY-MM-DD.csv` | IOCs from that day's briefings. Columns: `type,value,context,briefing,source_url` |

## Notes

- Queries are starting points. Tune index patterns, field names and thresholds for your environment before use.
- Network IOCs are defanged (`hxxp`, `[.]`, `[@]`) so they do not render as live links. Hashes are unchanged. To refang a file, for example:
  `sed -e 's/hxxps:/https:/g; s/hxxp:/http:/g; s/\[\.\]/./g; s/\[@\]/@/g' iocs/2026-12-09.csv`
- Content is provided as-is for defensive use.
