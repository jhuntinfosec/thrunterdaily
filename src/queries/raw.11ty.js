// Generate an original download only for files admitted by the library index.
// The index checks UTF-8 roundtrip equality; the JavaScript renderer returns
// the original string unchanged, including BOM and all original line endings.
module.exports = class {
  data() {
    return {
      pagination: { data: "queryLibrary.records", size: 1, alias: "query" },
      permalink: ({ query }) => `queries/raw/${query.date}/${query.file}`,
      eleventyExcludeFromCollections: true,
    };
  }
  render({ query }) { return query.raw; }
};
