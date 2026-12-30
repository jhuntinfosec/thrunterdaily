const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { loadDocuments, buildEntityIndex, loadEntityIndex, safeSource } = require("../lib/entity-index");
const { matchesEntity, dateError } = require("../src/js/entities");

const DATE = "2026-01-02";
const LATER = "2026-01-04";
const ACTOR_SOURCE = "https://example.test/actor";
const MALWARE_SOURCE = "https://example.test/malware?a=1&b=2";
const mappingLine = "- **ATT&CK:** T1059.001 and T9999.12";
const heading = "Example Wolf (aka Shared Name): attributed campaign";
const hunting = `**Hunting Briefing**\n\n**${heading}**\n- CVE-2026-1000 and CVE-2026-1000 in the reported campaign.\n${mappingLine}\n- **Elastic hunt:** review telemetry\n\n- **Sources:** [Actor campaign](${ACTOR_SOURCE})\n\n**Unrelated malware section**\n- **ATT&CK:** T1055\n- **Elastic hunt:** an unrelated hunt\n- **Sources:** [Malware source](${MALWARE_SOURCE})\n`;
const intel = `**Intel Briefing**\n\n- Example Wolfish (aka Shared Name) reported as a separate actor ([source](${MALWARE_SOURCE})).\n- Sample Malware is an independently cited family ([source](${MALWARE_SOURCE})).\n- CVE-2026-1000 and cve-2026-1001 ([source](${MALWARE_SOURCE})).\n- [No visible identifier](https://example.test/CVE-2026-2000)\n- XCVE-2026-2001 CVE-2026-2002-extra CVE-2026-2003X CVE-2026-123\n\n\`\`\`txt\nCVE-2026-2004\n\`\`\`\n`;
const record = { type: "actor", id: "wolf", name: "Example Wolf", mentions: [{ briefing: `hunting/${DATE}.md`, evidence: "Example Wolf (aka Shared Name)", heading, aliases:["Shared Name"], sources:[ACTOR_SOURCE], hunt:true, mappingEvidence: mappingLine, techniques:["T1059.001"] }] };
const separate = { type:"actor", id:"wolfish", name:"Example Wolfish", mentions:[{briefing:`intel/${DATE}.md`,evidence:"Example Wolfish (aka Shared Name)",aliases:["Shared Name"],sources:[MALWARE_SOURCE]}] };
const malware = {type:"malware",id:"wolf",name:"Sample Malware",mentions:[{briefing:`intel/${DATE}.md`,evidence:"Sample Malware is an independently cited family",sources:[MALWARE_SOURCE]}]};

function fixture(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "entity-index-test-"));
  try {
    for (const section of ["intel", "hunting"]) fs.mkdirSync(path.join(root, section));
    fs.writeFileSync(path.join(root, `hunting/${DATE}.md`), hunting);
    fs.writeFileSync(path.join(root, `intel/${DATE}.md`), intel);
    fs.writeFileSync(path.join(root, `intel/${LATER}.md`), "**Intel Briefing**\n\nCVE-2026-1000 again; no linked source.\n");
    fs.writeFileSync(path.join(root, "intel/2026-02-31.md"), "CVE-2026-2005");
    return fn(loadDocuments(root));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

test("CVEs and vulnerabilities remain in briefing text but never get entity pages or backlinks", () => fixture((docs) => {
  const index = buildEntityIndex(docs);
  assert.deepEqual(index.entities, []);
  assert.deepEqual(Object.keys(index.byBriefing), []);
  assert.match(docs.get(`intel/${DATE}.md`).raw, /CVE-2026-1000/);
  assert.match(docs.get(`hunting/${DATE}.md`).raw, /CVE-2026-1000/);
  assert.equal(docs.has("intel/2026-02-31.md"), false);

  const invalidTypes = ["cve", "vulnerability", "vuln", "campaign"].map(type => ({
    type, id: "cve-2026-1000", name: "CVE-2026-1000",
    mentions: [{ briefing: `intel/${DATE}.md`, evidence: "CVE-2026-1000 and cve-2026-1001", sources: [MALWARE_SOURCE] }],
  }));
  const reviewed = buildEntityIndex(docs, [record, separate, malware, ...invalidTypes]);
  assert.deepEqual(reviewed.entities.map(e => e.type), ["actor", "actor", "malware"]);
  assert.equal(reviewed.unresolved.length, invalidTypes.length);
  assert.deepEqual(reviewed.byBriefing[`/intel/${DATE}/`].map(e => e.name), ["Example Wolfish", "Sample Malware"]);
  assert.deepEqual(reviewed.byBriefing[`/hunting/${DATE}/`].map(e => e.name), ["Example Wolf"]);
  assert.equal(reviewed.byBriefing[`/intel/${LATER}/`], undefined);
}));

test("reviewed annotations keep similar entities, namespaces, shared aliases and explicit campaign references distinct", () => fixture((docs) => {
  const index = buildEntityIndex(docs,[record,separate,malware]);
  assert.deepEqual(index.unresolved,[]);
  assert.deepEqual(index.ambiguous,["shared name"]);
  const wolf = index.entities.find((e) => e.url === "/entities/actor/wolf/");
  const wolfish = index.entities.find((e) => e.url === "/entities/actor/wolfish/");
  const sample = index.entities.find((e) => e.url === "/entities/malware/wolf/");
  assert.ok(wolf && wolfish && sample);
  assert.equal(wolf.count,1);
  assert.equal(wolfish.count,1);
  assert.equal(sample.count,1);
  assert.ok(wolf.aliases[0].ambiguous && wolfish.aliases[0].ambiguous);
  assert.deepEqual(wolf.aliases[0].sources,[ACTOR_SOURCE]);
  assert.equal(wolf.aliases[0].url,`/hunting/${DATE}/#example-wolf-aka-shared-name-attributed-campaign`);
  const observation = wolf.appearances[0].observations[0];
  assert.deepEqual(observation.techniques,["T1059.001"]);
  assert.equal(observation.hunt,true);
  for (const entity of [wolfish,sample]) {
    assert.deepEqual(entity.appearances[0].observations[0].techniques,[]);
    assert.equal(entity.appearances[0].observations[0].hunt,false);
  }
  assert.deepEqual(index,buildEntityIndex(docs,[record,separate,malware]));
}));

test("stale, malformed, wrong-context, ambiguous evidence and truncated techniques never produce an association", () => fixture((docs) => {
  const badMentions = [
    {...record.mentions[0],sources:[MALWARE_SOURCE]}, // only in different heading
    {...record.mentions[0],techniques:["T1055"]}, // different hunt in same briefing
    {...record.mentions[0],techniques:["T9999"]}, // malformed numeric suffix must not be truncated
    {...record.mentions[0],evidence:"does not exist"},
    {...record.mentions[0],aliases:["Invented alias"]},
    {...record.mentions[0],briefing:"hunting/2026-01-03.md"},
    {...separate.mentions[0]}, // name merely a prefix of Wolfish
    {...record.mentions[0],sources:["javascript:alert(1)"]},
    null,
  ];
  const index=buildEntityIndex(docs,[{...record,mentions:badMentions}]);
  assert.equal(index.unresolved.length,badMentions.length);
  assert.equal(index.entities.filter((e) => e.type==="actor").length,0);
  assert.deepEqual(index.entities,[]);
  for (const unsafe of ["//example.test","https:example.test","javascript:alert(1)","https://user:pass@example.test/",null]) assert.equal(safeSource(unsafe),false);
  assert.equal(safeSource(MALWARE_SOURCE),true);
}));

test("search type and date filters combine, using actual appearance dates, not interval bounds", () => {
  const row={type:"actor",search:"example wolf shared name",dates:[DATE,LATER]};
  assert.ok(matchesEntity(row,{search:"SHARED wolf",type:"actor",from:DATE,to:DATE}));
  assert.ok(!matchesEntity(row,{search:"shared wolf",type:"malware"}));
  assert.ok(!matchesEntity(row,{from:"2026-01-03",to:"2026-01-03"}));
  assert.ok(!matchesEntity(row,{from:LATER,to:DATE}));
  assert.ok(matchesEntity(row,{from:LATER}));
  assert.ok(matchesEntity(row,{}));
  for (const invalid of ["10000-01-01", "2026-02-29", "2026-13-01", "2026-00-01", "0000-01-01"]) {
    assert.equal(matchesEntity(row,{from:invalid}),false);
    assert.match(dateError(invalid,""),/valid calendar dates/);
  }
  assert.equal(dateError("2024-02-29",""),"");
});

test("checked-in annotation seed remains reviewable against the exact published archive", () => {
  const index=loadEntityIndex(path.join(__dirname,".."));
  assert.deepEqual(index.unresolved,[]);
  assert.ok(index.entities.every(entity => ["actor", "malware", "tool"].includes(entity.type)));
  assert.ok(Object.values(index.byBriefing).flat().every(entity => /^\/entities\/(actor|malware|tool)\//.test(entity.url)));
  assert.ok(index.entities.some((entity) => entity.url==="/entities/actor/lazarus/" && entity.aliases.some((a) => a.name==="Hidden Cobra")));
  assert.ok(index.entities.some((entity) => entity.url==="/entities/malware/blindingcan/"));
  assert.ok(index.entities.length >= 280);
  assert.ok(Object.keys(index.byBriefing).length >= 48);
  const get = (type, id) => index.entities.find(e => e.type === type && e.id === id);
  for (const [type,id] of [["actor","plume-castle"], ["actor","storm-2562"], ["actor","o-unc-103"], ["actor","vapor-panda"], ["malware","remcos"], ["tool","hostile-harbor"], ["tool","artex"], ["tool","cobalt-strike"]]) {
    assert.ok(get(type,id), `Missing ${type}/${id}`);
  }
  assert.ok(get("actor","plume-castle").aliases.some(a => a.name === "UNC6851"));
  assert.ok(!get("actor","plume-castle").aliases.some(a => a.name === "Storm-2562"));
  assert.ok(!get("actor","vapor-panda").aliases.some(a => a.name === "O-UNC-103"));
  // GTIG's UNC6671 spans several extortion brands, not an exact Helix alias.
  assert.ok(get("actor","helix").aliases.some(a => a.name === "CL-CRI-1192"));
  assert.ok(!get("actor","helix").aliases.some(a => a.name === "UNC6671"));
  assert.ok(get("actor","unc6671"));
  assert.ok(get("tool","redamon").appearances.some(a => a.date === "2026-12-23"));
  for (const id of ["cl-cri-1313", "cl-unk-1332"]) {
    const actor = get("actor",id);
    assert.ok(actor);
    assert.deepEqual(actor.aliases, []);
    assert.equal(actor.searchText,id);
    assert.deepEqual(actor.appearances.filter(a => a.date === "2026-12-29").map(a => a.section).sort(), ["hunting","intel"]);
  }


  assert.ok(index.entities.every(e => !["operation-shadowcloud","contagious-interview","trojanpony","cve-2026-142748"].includes(e.id)));
  assert.ok(get("actor","rhysida").nameAmbiguous && get("malware","rhysida").nameAmbiguous);
  assert.ok(matchesEntity({type:"tool",search:"hostile harbor",dates:[DATE]},{type:"tool",search:"harbor"}));
  assert.ok(!matchesEntity({type:"tool",search:"hostile harbor",dates:[DATE]},{type:"malware"}));
});

test("entity templates escape markup-like names, excerpts and citation attributes", () => {
  // Nunjucks is the Eleventy template engine already in the locked dependencies.
  const nunjucks=require("nunjucks");
  const env=new nunjucks.Environment(null,{autoescape:true});
  env.addFilter("editionDate",(date)=>date);
  const template=(file)=>fs.readFileSync(path.join(__dirname,"../src",file),"utf8").replace(/^---\n[\s\S]*?\n---\n/,"");
  const name="Example <script>alert(1)</script>";
  const entity={name,type:"malware",typeLabel:"Malware",url:"/entities/malware/fixture/",count:1,first:DATE,last:DATE,aliases:[],dates:[DATE],searchText:name.toLowerCase(),appearances:[{title:"Briefing",section:"intel",date:DATE,url:`/intel/${DATE}/`,observations:[{kind:"Reviewed direct mention",evidence:name,sourceKind:"Selected source",sources:[MALWARE_SOURCE],url:`/intel/${DATE}/`,techniques:[],hunt:false}]}]};
  const renderedIndex=env.renderString(template("entities/index.njk"),{entityExplorer:{entities:[entity],unresolved:[],ambiguous:[]}});
  const renderedDetail=env.renderString(template("entities/detail.njk"),{entity});
  const renderedLayout=env.renderString(template("_includes/layouts/base.njk"),{title:name,description:name,site:{name:"Test",description:"Test",repo:"https://example.test"},nav:"entities",content:renderedDetail});
  for (const output of [renderedIndex,renderedDetail,renderedLayout]) {
    assert.ok(output.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
    assert.ok(!output.includes("<script>alert(1)</script>"));
  }
  assert.ok(!renderedIndex.includes('value="cve"'));
  assert.ok(renderedIndex.includes('value="tool"'));
  assert.ok(!renderedIndex.includes('value="campaign"'));
  assert.ok(renderedIndex.includes("Search name or alias"));
  assert.ok(renderedDetail.includes('href="https://example.test/malware?a=1&amp;b=2"'));
  assert.ok(renderedLayout.includes('<title>Example &lt;script&gt;alert(1)&lt;/script&gt;'));
});

test("Unit 42's documented InfraSync to SysCore Agent rename has one family and preserves source-backed briefing context", () => {
  const index=loadEntityIndex(path.join(__dirname,".."));
  const family=index.entities.filter(e => e.type === "malware" && (e.id === "infrasync" || e.id === "syscore-agent"));
  assert.equal(family.length,1);
  const [entity]=family;
  assert.equal(entity.url,"/entities/malware/syscore-agent/");
  assert.equal(entity.appearances.filter(a => a.date === "2026-12-30").length,2);
  assert.ok(entity.aliases.some(a => a.name === "InfraSync" && !a.ambiguous));
  assert.ok(entity.searchText.includes("infrasync") && entity.searchText.includes("syscore agent"));
  for (const section of ["intel","hunting"]) {
    const url=`/${section}/2026-12-30/`;
    const appearance=entity.appearances.find(a => a.url === url);
    assert.equal(appearance.observations.length,1);
    assert.equal(appearance.observations[0].sources.length,2);
    assert.equal(index.byBriefing[url].filter(e => family.some(f => f.url === e.url)).length,1);
    if (section === "hunting") {
      assert.equal(appearance.observations[0].hunt,true);
      assert.equal(appearance.observations[0].techniques.length,6);
    }
  }
});
