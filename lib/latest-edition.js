// Both lists are sorted newest first by loadBriefings.
module.exports = function selectLatestEdition(huntingBriefings, intelBriefings) {
  const intelByDate = new Map(intelBriefings.map((briefing) => [briefing.date, briefing]));
  const hunting = huntingBriefings.find((briefing) => intelByDate.has(briefing.date));
  if (!hunting) return { date: null, hunting: null, intel: null };

  return { date: hunting.date, hunting, intel: intelByDate.get(hunting.date) };
};
