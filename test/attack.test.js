const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { extractCitationsFromMarkdown, extractTechniqueIds, loadAttackCitations } = require("../lib/attack-extract");
const { addHeadingAnchors } = require("../lib/heading-anchors");
const MarkdownIt = require("markdown-it");
const { resolveTechnique } = require("../lib/attack-catalog");
const {
  addDays,
  buildEmergingTtps,
  buildHeatmap,
  filterCitations,
} = require("../lib/attack-heatmap");

const meta = {
  section: "hunting",
  date: "2026-12-17",
  title: "Threat Hunting Briefing: December 17, 2026",
  url: "/hunting/2026-12-17/",
};

test("extracts technique IDs from ATT&CK label variants used in hunting briefings", () => {
  const raw = [
    "**1. Example hunt: poisoned updater**",
    "- **ATT&CK:** T1195.002, T1059.001, T1071.004/T1572 (DoH)",
    "**2. Second hunt**",
    "- **ATT&CK (our mapping):** T1190, T1552.001 / T1552.004 (credentials in files, SSH keys)",
    "**3. Third hunt**",
    "- **ATT&CK (SOCRadar mapping):** T1133, T1021.001",
    "**4. Follow-on hunt**",
    "- **ATT&CK (our mapping):** T1190, T1005; follow-on T1505.003 via forged ViewState",
    "**5. Label cites an extra ID**",
    "- **ATT&CK (from 1Password, plus our T1021.004):** T1204.002, T1021.004",
    "**ICS hunt**",
    "- **ATT&CK for ICS:** T0883 (Internet Accessible Device), T0846",
    "**Mobile hunt**",
    "- **ATT&CK (Mobile, our mapping):** T1658, T1404, T1437.001",
    "**Program Execution via Launchctl Submit**",
    "- Type: eql (building block), written in EQL. ATT&CK: T1569, T1569.001",
  ].join("\n");

  const citations = extractCitationsFromMarkdown(raw, meta);
  const ids = citations.map((citation) => citation.id);

  assert.deepEqual(extractTechniqueIds("T1071.004/T1572 (DoH)"), ["T1071.004", "T1572"]);
  assert.deepEqual(extractTechniqueIds("T1195.002 (ATLAS AML.T0010 ML supply chain)"), ["T1195.002"]);
  assert.ok(ids.includes("T1195.002"));
  assert.ok(ids.includes("T1059.001"));
  assert.ok(ids.includes("T1071.004"));
  assert.ok(ids.includes("T1572"));
  assert.ok(ids.includes("T1552.001"));
  assert.ok(ids.includes("T1552.004"));
  assert.ok(ids.includes("T1505.003"));
  assert.ok(ids.includes("T1021.004"));
  assert.ok(ids.includes("T0883"));
  assert.ok(ids.includes("T1437.001"));
  assert.ok(ids.includes("T1569.001"));

  const powershell = citations.find((citation) => citation.id === "T1059.001");
  assert.equal(powershell.context, "1. Example hunt: poisoned updater");
  assert.equal(powershell.url, "/hunting/2026-12-17/#1-example-hunt-poisoned-updater");
  assert.equal(powershell.date, "2026-12-17");
  assert.equal(citations.find((citation) => citation.id === "T1190" && citation.mapping === "our mapping").mapping, "our mapping");
  assert.equal(citations.find((citation) => citation.id === "T1133").mapping, "SOCRadar mapping");
});

test("heading anchors skip topline paragraphs and land on the hunt title", () => {
  const raw = [
    "**Threat Hunting Briefing: December 25, 2026**",
    "",
    "**Top line:** Hunt the **Eclipse Adoptium CI compromise** first.",
    "",
    "**1. Named threat actors**",
    "",
    "**1. Eclipse Adoptium CI compromise**",
    "- **ATT&CK:** T1195.002",
  ].join("\n");
  const md = new MarkdownIt({ html: false, linkify: false, typographer: true });
  const html = addHeadingAnchors(md.render(raw), raw);
  assert.match(html, /<p id="1-eclipse-adoptium-ci-compromise"><strong>1\. Eclipse Adoptium CI compromise<\/strong><\/p>/);
  assert.doesNotMatch(html, /<p id="1-eclipse-adoptium-ci-compromise"><strong>Top line:/);
  const citations = extractCitationsFromMarkdown(raw, meta);
  assert.equal(citations[0].url, "/hunting/2026-12-17/#1-eclipse-adoptium-ci-compromise");
});

test("numbered New Detections headings do not become citation context", () => {
  const raw = [
    "**5. New Detections**",
    "**NetScaler Superuser Binding Followed by Authentication Control Removal**",
    "- **ATT&CK:** T1098 (Account Manipulation), T1556.004 (Modify Authentication Process: Network Device Authentication)",
  ].join("\n");
  const citations = extractCitationsFromMarkdown(raw, {
    ...meta,
    date: "2026-11-25",
    url: "/hunting/2026-11-25/",
  });
  assert.equal(citations[0].context, "NetScaler Superuser Binding Followed by Authentication Control Removal");
  assert.match(citations[0].url, /#netscaler-superuser-binding-followed-by-authentication-control-removal$/);
});

test("maps Enterprise techniques, sub-techniques, and revoked IDs onto official tactics", () => {
  const powershell = resolveTechnique("T1059.001");
  assert.equal(powershell.name, "PowerShell");
  assert.equal(powershell.parent, "T1059");
  assert.equal(powershell.parentName, "Command and Scripting Interpreter");
  assert.deepEqual(powershell.tacticShortnames, ["execution"]);

  const exploit = resolveTechnique("T1190");
  assert.equal(exploit.name, "Exploit Public-Facing Application");
  assert.ok(exploit.tactics.includes("TA0001"));

  const revoked = resolveTechnique("T1562.001");
  assert.equal(revoked.revoked, true);
  assert.equal(revoked.mappedId, "T1685");
  assert.ok(revoked.tacticShortnames.includes("defense-impairment"));

  const mobile = resolveTechnique("T1404");
  assert.equal(mobile.matrix, "mobile");
  const ics = resolveTechnique("T0883");
  assert.equal(ics.matrix, "ics");
});

test("heatmap groups cited techniques by tactic and shades by citation frequency", () => {
  const citations = [
    { id: "T1190", date: "2026-12-24", title: "A", context: "Hunt A", url: "/hunting/2026-12-24/", section: "hunting" },
    { id: "T1190", date: "2026-12-25", title: "B", context: "Hunt B", url: "/hunting/2026-12-25/", section: "hunting" },
    { id: "T1059.001", date: "2026-12-25", title: "B", context: "Hunt B", url: "/hunting/2026-12-25/", section: "hunting" },
    { id: "T1404", date: "2026-12-25", title: "B", context: "Mobile hunt", url: "/hunting/2026-12-25/", section: "hunting" },
    { id: "T1190", date: "2026-12-01", title: "Old", context: "Old hunt", url: "/hunting/2026-12-01/", section: "hunting" },
  ];

  const heatmap = buildHeatmap(citations, { asOf: "2026-12-25", days: 7 });
  const initialAccess = heatmap.tactics.find((tactic) => tactic.shortname === "initial-access");
  const execution = heatmap.tactics.find((tactic) => tactic.shortname === "execution");
  const t1190 = initialAccess.techniques.find((technique) => technique.id === "T1190");
  const t1059 = execution.techniques.find((technique) => technique.id === "T1059.001");

  assert.equal(heatmap.citationCount, 4);
  assert.equal(t1190.count, 2);
  assert.equal(t1059.count, 1);
  assert.equal(t1059.parent, "T1059");
  assert.ok(t1190.level >= t1059.level);
  assert.equal(heatmap.other.find((group) => group.matrix === "mobile").techniques[0].id, "T1404");
  assert.equal(filterCitations(citations, { asOf: "2026-12-25", days: 7 }).length, 4);
});

test("emerging TTPs compare the latest week with the prior week and flag NEW techniques", () => {
  const citations = [
    { id: "T1190", date: "2026-12-10", title: "Old", context: "Older hunt", url: "/hunting/2026-12-10/", section: "hunting" },
    { id: "T1190", date: "2026-12-14", title: "Prev", context: "Prior week exploit", url: "/hunting/2026-12-14/", section: "hunting" },
    { id: "T1059.001", date: "2026-12-14", title: "Prev", context: "Prior week hunt", url: "/hunting/2026-12-14/", section: "hunting" },
    { id: "T1059.001", date: "2026-12-20", title: "Now", context: "Current hunt A", url: "/hunting/2026-12-20/", section: "hunting" },
    { id: "T1059.001", date: "2026-12-21", title: "Now", context: "Current hunt B", url: "/hunting/2026-12-21/", section: "hunting" },
    { id: "T1059.001", date: "2026-12-22", title: "Now", context: "Current hunt C", url: "/hunting/2026-12-22/", section: "hunting" },
    { id: "T1685", date: "2026-12-24", title: "Now", context: "Brand new hunt", url: "/hunting/2026-12-24/", section: "hunting" },
    { id: "T1190", date: "2026-12-25", title: "Now", context: "Still seen", url: "/hunting/2026-12-25/", section: "hunting" },
  ];

  const emerging = buildEmergingTtps(citations, { asOf: "2026-12-25" });
  const powershell = emerging.techniques.find((technique) => technique.id === "T1059.001");
  const fresh = emerging.techniques.find((technique) => technique.id === "T1685");
  const exploit = emerging.techniques.find((technique) => technique.id === "T1190");

  assert.equal(emerging.currentWindow.start, "2026-12-19");
  assert.equal(emerging.previousWindow.start, "2026-12-12");
  assert.equal(emerging.previousWindow.end, "2026-12-18");
  assert.equal(powershell.currentCount, 3);
  assert.equal(powershell.previousCount, 1);
  assert.equal(powershell.delta, 2);
  assert.equal(powershell.isNew, false);
  assert.equal(powershell.rising, true);
  assert.equal(fresh.isNew, true);
  assert.equal(fresh.currentCount, 1);
  assert.equal(fresh.previousCount, 0);
  assert.equal(exploit, undefined, "flat week-over-week counts are not emerging");
  assert.equal(addDays("2026-12-25", -6), "2026-12-19");
  assert.ok(powershell.sparkline.length >= 4);
});

test("consolidates revoked ATT&CK IDs before heatmap counts and emerging TTP windows", () => {
  const citations = [
    { id: "T1574.002", date: "2026-12-14", title: "Prev", context: "Prior sideload A", url: "/hunting/2026-12-14/", section: "hunting" },
    { id: "T1574.002", date: "2026-12-15", title: "Prev", context: "Prior sideload B", url: "/hunting/2026-12-15/", section: "hunting" },
    { id: "T1574.001", date: "2026-12-16", title: "Prev", context: "Prior DLL", url: "/hunting/2026-12-16/", section: "hunting" },
    { id: "T1574.001", date: "2026-12-21", title: "Now", context: "Current DLL A", url: "/hunting/2026-12-21/", section: "hunting" },
    { id: "T1574.002", date: "2026-12-22", title: "Now", context: "Current sideload", url: "/hunting/2026-12-22/", section: "hunting" },
    { id: "T1562.001", date: "2026-12-10", title: "Old", context: "Older impair", url: "/hunting/2026-12-10/", section: "hunting" },
    { id: "T1685", date: "2026-12-24", title: "Now", context: "Current disable tools", url: "/hunting/2026-12-24/", section: "hunting" },
  ];

  const heatmap = buildHeatmap(citations, { asOf: "2026-12-25", days: null });
  const dll = heatmap.techniques.find((technique) => technique.id === "T1574.001");
  const revokedSideload = heatmap.techniques.find((technique) => technique.id === "T1574.002");
  const disableTools = heatmap.techniques.find((technique) => technique.id === "T1685");
  const revokedImpair = heatmap.techniques.find((technique) => technique.id === "T1562.001");

  assert.equal(dll.count, 5);
  assert.equal(revokedSideload, undefined);
  assert.equal(disableTools.count, 2);
  assert.equal(revokedImpair, undefined);
  assert.ok(dll.citations.some((citation) => citation.citedIds.includes("T1574.002")));

  const emerging = buildEmergingTtps(citations, { asOf: "2026-12-25" });
  const dllTrend = emerging.techniques.find((technique) => technique.id === "T1574.001");
  const disableToolsTrend = emerging.techniques.find((technique) => technique.id === "T1685");
  assert.equal(dllTrend, undefined, "folded revoked citations show a week-over-week drop, not a rise");
  assert.equal(disableToolsTrend.isNew, false, "T1685 is not NEW when T1562.001 already appeared");
  assert.equal(disableToolsTrend.currentCount, 1);
  assert.equal(disableToolsTrend.previousCount, 0);
});

test("loads ATT&CK citations from the hunting archive and stays extensible to other sections", () => {
  const hunting = loadAttackCitations({
    rootDir: path.join(__dirname, ".."),
    sections: ["hunting"],
  });
  const intel = loadAttackCitations({
    rootDir: path.join(__dirname, ".."),
    sections: ["intel"],
  });

  assert.ok(hunting.length > 100);
  assert.ok(hunting.every((citation) => citation.section === "hunting"));
  assert.ok(hunting.some((citation) => citation.id === "T1190"));
  assert.ok(hunting.some((citation) => citation.id === "T1059.001"));
  assert.ok(hunting.some((citation) => citation.context));
  assert.equal(
    hunting.filter((citation) => /new detections/i.test(citation.context)).length,
    0
  );
  assert.ok(intel.length > 100);
  assert.ok(intel.every((citation) => citation.section === "intel"));
  assert.ok(intel.every((citation) => citation.context === "Intel briefing"));
  assert.ok(intel.every((citation) => citation.mapping === "our mapping"));
  assert.ok(intel.every((citation) => citation.url === `/intel/${citation.date}/`));
  assert.ok(intel.some((citation) => citation.id === "T1190"));
  assert.equal(intel.filter((citation) => citation.date === "2026-12-02").map((citation) => citation.id).join(","), "T1505.003");
});

test("intel footer mappings ignore the preceding section heading and keep a clean briefing URL", () => {
  const raw = [
    "**Threat Intel Briefing: December 25, 2026**",
    "",
    "**Other news**",
    "- Example item.",
    "",
    "**ATT&CK (our mapping):** T1190, T1053, T1078.001",
  ].join("\n");
  const citations = extractCitationsFromMarkdown(raw, {
    section: "intel",
    date: "2026-12-25",
    title: "Threat Intel Briefing: December 25, 2026",
    url: "/intel/2026-12-25/",
  });
  assert.deepEqual(citations.map((citation) => citation.id), ["T1190", "T1053", "T1078.001"]);
  assert.ok(citations.every((citation) => citation.context === "Intel briefing"));
  assert.ok(citations.every((citation) => citation.mapping === "our mapping"));
  assert.ok(citations.every((citation) => citation.url === "/intel/2026-12-25/"));
  assert.equal(citations.some((citation) => /other-news/i.test(citation.url) || citation.context === "Other news"), false);
});

test("approved intel archive footers extract the reviewer-approved technique IDs", () => {
  const expected = {
    "2026-11-24": "T1046, T1078, T1078.001, T1090, T1102, T1190, T1195.001, T1204, T1552, T1566, T1566.004, T1572, T1574.001",
    "2026-11-25": "T1068, T1078, T1083, T1098.005, T1176.002, T1190, T1195.002, T1204, T1530, T1552.007, T1557, T1566, T1566.004, T1606.001",
    "2026-11-26": "T1021, T1068, T1078, T1078.001, T1110, T1114, T1114.002, T1176.001, T1190, T1195.002, T1486, T1505.003, T1528, T1583.008, T1677, T1685",
    "2026-11-27": "T1053.005, T1059.001, T1059.007, T1102.001, T1114, T1176.001, T1190, T1195.001, T1195.002, T1204.002, T1213.003, T1496, T1528, T1530, T1557, T1566",
    "2026-11-30": "T1078.001, T1083, T1190, T1491.002, T1552, T1552.001, T1566.004, T1657, T1677",
    "2026-12-01": "T0831, T1070, T1102, T1190, T1195.002, T1204.002, T1404, T1491, T1513, T1552, T1566, T1606.001, T1677",
    "2026-12-02": "T1505.003",
    "2026-12-03": "T1027.013, T1059.001, T1059.007, T1078, T1090, T1098.005, T1102, T1133, T1190, T1195.001, T1195.002, T1552.001, T1552.005, T1566, T1595",
    "2026-12-04": "T1059.001, T1115, T1176.001, T1190, T1195.001, T1204.004, T1480.001, T1505.003, T1528, T1539, T1552, T1552.001",
    "2026-12-07": "T1053.005, T1059.001, T1136, T1190, T1195.002, T1203, T1204.002, T1404, T1528, T1552, T1566.001, T1574.001",
    "2026-12-08": "T1021, T1059.001, T1083, T1102, T1190, T1204.004, T1505.001, T1611",
    "2026-12-09": "T0813, T0836, T1053.005, T1068, T1098.005, T1110.003, T1133, T1136, T1176.001, T1190, T1204.004, T1543.001, T1546.004, T1564.003, T1567.001, T1572, T1659, T1685, T1698",
    "2026-12-10": "T1078, T1087.002, T1190, T1219.002, T1505.003, T1552, T1552.001, T1557, T1566.003, T1677",
    "2026-12-11": "T1001.003, T1053.005, T1110.003, T1136, T1176.001, T1190, T1195.001, T1486, T1505.003, T1505.004, T1542.003, T1552, T1552.005, T1566, T1584, T1586.002, T1657",
    "2026-12-14": "T1021, T1078, T1098.005, T1190, T1195.002, T1505.003, T1528, T1552.001, T1557, T1566, T1684.002",
    "2026-12-15": "T1046, T1068, T1111, T1133, T1176.001, T1190, T1195.001, T1195.002, T1204.002, T1204.004, T1486, T1539, T1552, T1552.001, T1555.003, T1566.003, T1574.001, T1595.002, T1659, T1677, T1685",
    "2026-12-16": "T1078, T1102.001, T1136, T1176.002, T1190, T1195.001, T1486, T1542.001, T1552, T1552.001, T1552.004, T1566, T1606.002, T1649, T1677",
    "2026-12-17": "T1027.003, T1056.003, T1070, T1133, T1136, T1190, T1219, T1404, T1480.001, T1552, T1553.002, T1566.004, T1634.001, T1658",
    "2026-12-18": "T1021.004, T1036.011, T1056.001, T1068, T1113, T1136, T1189, T1190, T1195.002, T1204, T1219.002, T1528, T1548.002, T1566.001, T1566.003, T1573",
    "2026-12-21": "T1021.007, T1056.003, T1059.001, T1078, T1190, T1195.001, T1204.004, T1218.007, T1552.001, T1566.003, T1677",
    "2026-12-22": "T1027, T1078, T1195.001, T1203, T1204.002, T1528, T1550.001, T1552, T1553.002, T1566.003, T1574.001",
    "2026-12-23": "T1078, T1078.001, T1098.003, T1136, T1189, T1190, T1204.004, T1219, T1496.001, T1539, T1552, T1557, T1566.003, T1634.001, T1659",
    "2026-12-24": "T1055, T1056.003, T1136, T1190, T1195.001, T1195.002, T1204.002, T1204.004, T1219, T1539, T1566, T1566.003, T1620",
    "2026-12-25": "T1053, T1078.001, T1098, T1176.001, T1190, T1195.002, T1203, T1428, T1498, T1539, T1550.004, T1552.001, T1555.003, T1574.001, T1677, T1684.001",
  };
  const intel = loadAttackCitations({
    rootDir: path.join(__dirname, ".."),
    sections: ["intel"],
  });
  assert.equal(Object.keys(expected).length, 24);
  for (const [date, ids] of Object.entries(expected)) {
    const cited = intel.filter((citation) => citation.date === date).map((citation) => citation.citedId);
    assert.deepEqual(cited, ids.split(", "), date);
  }
});

test("catalog follows revoked replacement chains for uncited legacy IDs", () => {
  const plist = resolveTechnique("T1150");
  const loginItem = resolveTechnique("T1162");
  const legacySideload = resolveTechnique("T1073");
  assert.equal(plist.mappedId, "T1647");
  assert.equal(loginItem.mappedId, "T1647");
  assert.equal(legacySideload.mappedId, "T1574.001");
});

test("90-day and all-time payloads expose inclusive UTC bounds", () => {
  const { buildAttackView, buildClientPayload } = require("../lib/attack-heatmap");
  const citations = ["2026-09-27", "2026-09-28", "2026-12-26", "2026-12-27"].map((date) => ({
    ...meta, id: "T1059", date, context: "Example " + date,
  }));
  const data = buildClientPayload(buildAttackView(citations, {
    asOf: "2026-12-26", archiveStart: "2026-09-01",
  }));
  assert.equal(data.windows[90].start, "2026-09-28");
  assert.equal(data.windows[90].end, "2026-12-26");
  assert.equal(data.windows[90].citationCount, 2);
  assert.equal(data.windows.all.start, "2026-09-01");
  assert.equal(data.windows.all.end, "2026-12-26");
  assert.equal(data.windows.all.citationCount, 3);
});

test("heatmap bands are absolute, including when window maxima change", () => {
  const { heatLevel } = require("../lib/attack-heatmap");
  assert.deepEqual([0, 1, 2, 3, 4, 7, 8, 15, 16, 100].map(heatLevel),
    [0, 1, 2, 2, 3, 3, 4, 4, 5, 5]);

  const rows = [
    { ...meta, date: "2026-12-25", id: "T1059", context: "Recent interpreter" },
    ...Array.from({ length: 20 }, (_, i) => ({
      ...meta, date: addDays("2026-11-26", i), id: "T1190", context: "Older citation " + i,
    })),
  ];
  const week = buildHeatmap(rows, { asOf: "2026-12-25", days: 7 });
  const month = buildHeatmap(rows, { asOf: "2026-12-25", days: 30 });
  assert.equal(week.maxCount, 1);
  assert.equal(month.maxCount, 20);
  assert.equal(week.techniques.find((t) => t.id === "T1059").level, 1);
  assert.equal(month.techniques.find((t) => t.id === "T1059").level, 1);
  assert.equal(month.techniques.find((t) => t.id === "T1190").level, 5);
  assert.deepEqual(week.tactics.map((tactic) => tactic.id), month.tactics.map((tactic) => tactic.id));
  assert.ok(week.tactics.some((tactic) => !tactic.techniques.length));
  assert.deepEqual(week.other.map((group) => group.matrix), ["mobile", "ics", "unmapped"]);
  assert.ok(week.other.every((group) => !group.techniques.length));
});

test("window summaries deduplicate citations, briefing dates and canonical first appearances", () => {
  const { buildAttackView, buildClientPayload } = require("../lib/attack-heatmap");
  const citation = (id, date, context, section = "hunting") => ({ ...meta, id, date, context, section });
  const rows = [
    citation("T1059", "2026-12-01", "Older interpreter"),
    citation("T1059", "2026-12-24", "Interpreter again"),
    citation("T1078", "2026-12-25", "Account one"),
    citation("T1078", "2026-12-25", "Account two"),
    citation("T1078", "2026-12-25", "Different briefing", "intel"),
    citation("T1562.001", "2026-12-25", "Duplicate revoked mapping"),
    citation("T1685", "2026-12-25", "Duplicate revoked mapping"),
    citation("T1190", "", "Undated"),
    citation("T1190", "2026-02-31", "Invalid calendar date"),
    citation("T1190", "2026-12-26", "After the as-of date"),
  ];
  const view = buildAttackView(rows, { asOf: "2026-12-25", archiveStart: "2026-12-01" });
  const payload = buildClientPayload(view);
  const week = payload.windows[7];
  assert.equal(week.techniqueCount, 3);
  assert.equal(week.citationCount, 3);
  assert.equal(week.briefingCount, 3);
  assert.equal(week.firstSeenCount, 2);
  const account = week.techniques.find((t) => t.id === "T1078");
  assert.equal(account.count, 1);
  assert.equal(account.briefingCount, 2);
  assert.equal(view.windows[7].techniques.find((t) => t.id === "T1078").citations.length, 3);
  assert.equal(account.firstSeen, "2026-12-25");
  assert.ok(week.tactics.filter((tactic) => tactic.techniques.some((t) => t.id === "T1078")).length > 1);
  assert.equal(week.techniques.find((t) => t.id === "T1059").firstSeen, "2026-12-01");
  assert.equal(week.techniques.find((t) => t.id === "T1685").firstSeen, "2026-12-25");
  assert.equal(payload.windows.all.firstSeenCount, 3);
  assert.equal(payload.undatedCitationCount, 2);
  assert.ok(payload.citations.every((c) => c.date && c.date !== "2026-02-31"));
});

test("empty and undated archives report zero dated counts; unknown briefing identity is unavailable", () => {
  const { buildAttackView } = require("../lib/attack-heatmap");
  const view = buildAttackView([{ ...meta, id: "T1059", date: null, context: "Unknown date" }]);
  assert.equal(view.asOf, null);
  assert.equal(view.undatedCitationCount, 1);
  for (const window of Object.values(view.windows)) {
    assert.equal(window.techniqueCount, 0);
    assert.equal(window.citationCount, 0);
    assert.equal(window.briefingCount, 0);
    assert.equal(window.firstSeenCount, 0);
  }
  const unclear = buildAttackView([{ ...meta, id: "T1059", date: "2026-12-25", section: null }]);
  assert.equal(unclear.windows[7].techniqueCount, 1);
  assert.equal(unclear.windows[7].briefingCount, null);
});

test("technique list compares only a supported preceding equal-length window", () => {
  const { buildAttackView, buildClientPayload } = require("../lib/attack-heatmap");
  const records = [
    { ...meta, id: "T1059", date: "2026-12-11", context: "before comparison" },
    { ...meta, id: "T1059", date: "2026-12-12", context: "prior start" },
    { ...meta, id: "T1059", date: "2026-12-18", context: "prior end" },
    { ...meta, id: "T1059", date: "2026-12-19", context: "current start" },
    { ...meta, id: "T1078", date: "2026-12-25", context: "first current" },
  ];
  const view = buildClientPayload(buildAttackView(records, { archiveStart: "2026-11-24", asOf: "2026-12-25" }));
  assert.deepEqual(view.windows[7].comparison, { start: "2026-12-12", end: "2026-12-18", available: true });
  const interpreter = view.windows[7].techniques.find((t) => t.id === "T1059");
  assert.equal(interpreter.count, 1);
  assert.equal(interpreter.previousCount, 2);
  assert.equal(interpreter.delta, -1);
  const account = view.windows[7].techniques.find((t) => t.id === "T1078");
  assert.equal(account.previousCount, 0);
  assert.equal(account.delta, 1);
  for (const key of ["30", "90", "all"]) {
    assert.equal(view.windows[key].comparison.available, false);
    assert.ok(view.windows[key].techniques.every((t) => t.previousCount === null && t.delta === null));
  }
});

test("source filters and same-day Hunting+Intel overlap change counts without dropping citations", () => {
  const { buildAttackView, buildClientPayload, citationsForCounting } = require("../lib/attack-heatmap");
  const citation = (id, date, context, section) => ({
    ...meta, id, date, context, section, title: `${section} ${date}`, url: `/${section}/${date}/`,
  });
  const rows = [
    citation("T1190", "2026-12-24", "Hunt A", "hunting"),
    citation("T1190", "2026-12-25", "Hunt B", "hunting"),
    citation("T1190", "2026-12-25", "Hunt C", "hunting"),
    citation("T1190", "2026-12-25", "Intel briefing", "intel"),
    citation("T1059.001", "2026-12-25", "Intel briefing", "intel"),
    citation("T1078", "2026-12-20", "Older hunt", "hunting"),
    citation("T1078", "2026-12-25", "Intel briefing", "intel"),
  ];

  const huntingOnly = buildHeatmap(rows, { asOf: "2026-12-25", days: 7, source: "hunting" });
  const intelOnly = buildHeatmap(rows, { asOf: "2026-12-25", days: 7, source: "intel" });
  const combined = buildHeatmap(rows, { asOf: "2026-12-25", days: 7, source: "all" });
  assert.equal(huntingOnly.techniques.find((technique) => technique.id === "T1190").count, 3);
  assert.equal(intelOnly.techniques.find((technique) => technique.id === "T1190").count, 1);
  assert.equal(combined.techniques.find((technique) => technique.id === "T1190").count, 2);
  assert.equal(combined.techniques.find((technique) => technique.id === "T1190").citations.length, 4);
  assert.equal(intelOnly.techniques.find((technique) => technique.id === "T1059.001").count, 1);
  assert.equal(huntingOnly.techniques.find((technique) => technique.id === "T1059.001"), undefined);
  assert.equal(citationsForCounting(rows, "all").filter((row) => row.id === "T1190" && row.date === "2026-12-25").length, 1);

  const view = buildAttackView(rows, { asOf: "2026-12-25", archiveStart: "2026-12-20" });
  const payload = buildClientPayload(view);
  assert.equal(payload.windows[7].techniques.find((technique) => technique.id === "T1190").count, 2);
  assert.equal(view.sources.hunting.windows[7].techniques.find((technique) => technique.id === "T1190").count, 3);
  assert.equal(view.sources.intel.windows[7].techniques.find((technique) => technique.id === "T1190").count, 1);
  assert.equal(payload.sources, undefined);
  assert.ok(payload.citations.some((item) => item.section === "hunting" && item.id === "T1190"));
  assert.ok(payload.citations.some((item) => item.section === "intel" && item.id === "T1190"));

  const emergingAll = view.emerging.techniques.find((technique) => technique.id === "T1190");
  const emergingHunting = view.sources.hunting.emerging.techniques.find((technique) => technique.id === "T1190");
  assert.equal(emergingAll.currentCount, 2);
  assert.equal(emergingHunting.currentCount, 3);
});

test("intel ATT&CK footer decoration links technique IDs to the heatmap", () => {
  const { decorateIntelAttackFooter } = require("../lib/intel-attack-footer");
  const html = "<p>Body copy.</p>\n<p><strong>ATT&amp;CK (our mapping):</strong> T1190, T1505.003</p>\n";
  const decorated = decorateIntelAttackFooter(html);
  assert.match(decorated, /class="intel-attack-map"/);
  assert.match(decorated, /href="\/attack\/#T1190"/);
  assert.match(decorated, /href="\/attack\/#T1505.003"/);
  assert.match(decorateIntelAttackFooter("<p>No mapping.</p>\n"), /No mapping/);
});
