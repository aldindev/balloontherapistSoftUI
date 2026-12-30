// Before the build, replace data/albums.json with the version published from /admin/.
// If the storage can't be read, the build fails on purpose: the current site then
// stays online, instead of going back to an older list of albums.
import { readFileSync, writeFileSync } from "node:fs";
import { getStore } from "@netlify/blobs";

export const onPreBuild = async ({ constants, utils }) => {
  try {
    const store = getStore({
      name: "gallery",
      siteID: constants.SITE_ID,
      token: constants.NETLIFY_API_TOKEN,
    });
    const published = await store.get("published.json", { type: "json" });
    if (!published) {
      console.log("Nothing published from /admin/ yet. Using data/albums.json from the repo.");
      return;
    }
    const { site } = JSON.parse(readFileSync("data/albums.json", "utf8"));
    writeFileSync("data/albums.json", JSON.stringify({ site: published.site ?? site, albums: published.albums }, null, 2) + "\n");
    console.log(`Using ${published.albums.length} albums published on ${published.publishedAt}.`);
  } catch (error) {
    utils.build.failBuild("Could not read the published albums.", { error });
  }
};
