const path = require("node:path");
const { loadEntityIndex } = require("../lib/entity-index");

const args = process.argv.slice(2);
if (args.length > 1 || (args.length && args[0] !== "--all")) {
  console.error("Usage: npm run check:entities -- [--all]");
  process.exitCode = 2;
} else {
  let count = 0;
  loadEntityIndex(path.join(__dirname, ".."), {
    coverage: args[0] === "--all" ? "all" : "latest",
    warn: message => { count++; console.warn(message); },
  });
  console.log(`[entity coverage] ${count} candidate(s) for editorial review (advisory only)`);
}
