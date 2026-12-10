const assert = require("node:assert/strict");
const test = require("node:test");
const selectLatestEdition = require("../lib/latest-edition");

function briefing(section, date) {
  return { date, url: `/${section}/${date}/` };
}

const dec9 = "2026-12-09";
const dec10 = "2026-12-10";
const hunting9 = briefing("hunting", dec9);
const hunting10 = briefing("hunting", dec10);
const intel9 = briefing("intel", dec9);
const intel10 = briefing("intel", dec10);

test("latest common date stays on the homepage until both briefings arrive", () => {
  const intel = [intel10, intel9];
  assert.deepEqual(selectLatestEdition([hunting9], intel), {
    date: dec9,
    hunting: hunting9,
    intel: intel9,
  });
  assert.deepEqual(intel, [intel10, intel9], "the section archive retains the newer briefing");
  assert.deepEqual(selectLatestEdition([hunting10, hunting9], intel), {
    date: dec10,
    hunting: hunting10,
    intel: intel10,
  });
});

test("no shared date yields no dual edition", () => {
  const emptyEdition = { date: null, hunting: null, intel: null };
  assert.deepEqual(selectLatestEdition([hunting9], [intel10]), emptyEdition);
  assert.deepEqual(selectLatestEdition([], [intel10]), emptyEdition);
  assert.deepEqual(selectLatestEdition([], []), emptyEdition);
});
