// What Lighthouse CI does before it measures an address that starts a game at once (see
// lighthouse.ts): it opens the play page and skips the offer of the lessons, as a device that has
// played before has done, so that the address starts its game.

/**
 * @param {import("puppeteer-core").Browser} browser
 * @param {{ url: string }} context
 */
module.exports = async (browser, { url }) => {
  const page = await browser.newPage();
  await page.goto(new URL("/play", url).href);
  await page.locator("dialog#welcome .skip").click();
  await page.close();
};
