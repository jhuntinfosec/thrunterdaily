// Emit byte-identical, content-addressed assets alongside legacy paths.
module.exports = class {
  data() {
    return {
      pagination: { data: "uiAssets.records", size: 1, alias: "asset" },
      permalink: ({ asset }) => asset.url,
      eleventyExcludeFromCollections: true,
    };
  }
  render({ asset }) { return asset.source; }
};
