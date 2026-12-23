import { chromium } from "@playwright/test";
import { base, server } from "./harness.js";
import assert from "node:assert/strict";
let browser;
try {
  browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 820 },
  });
  page.setDefaultTimeout(5000);
  page.on("pageerror", (e) => console.error(e.message));
  await page.goto(base);
  await page.waitForSelector(".empty");
  await page.screenshot({ path: "/tmp/twiggy-home.png" });
  // Replay the reported conversation through the visible web app.
  async function say(text) {
    await page.fill("#prompt", text);
    await page.click("#send");
    await page.waitForSelector("#send:enabled");
  }
  await say("somethig good within 300 rupees");
  await page.waitForSelector(".choices button");
  await say("I want food not sweet");
  await say("give me cuisine");
  const choices = page.locator(".choices button");
  const labels = await choices.allTextContents();
  assert(labels.some((s) => s.includes("South Indian")));
  assert(!labels.some((s) => s.includes("Dessert")));
  assert.equal(await page.textContent("#count"), "0");
  await choices.filter({ hasText: "South Indian" }).click();
  await page.waitForSelector("#send:enabled");
  await choices.first().click();
  await page.waitForSelector("#send:enabled");
  assert.equal(await page.textContent("#count"), "1");
  assert.match(await page.textContent("#budget"), /300/);
  await say("clear cart");
  await page.click("#reset");
  await page.click('[data-q*="spicy"]');
  await page.waitForSelector("#cart button");
  await page.waitForSelector("#send:enabled");
  await page.fill("#prompt", "yes");
  await page.click("#send");
  await page.waitForSelector("#next-step");
  assert.equal(await page.locator("#track b").count(), 0);
  const before = await page.textContent(".cart-total");
  await page.setViewportSize({ width: 390, height: 800 });
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await page.click("#next-step");
  await page.click("#switch");
  await page.fill("[name=email]", "demo@example.org");
  await page.fill("[name=password]", "testing123");
  await page.fill("[name=address]", "22 Lake Road");
  await page.click("#save");
  await page.getByText("Sign out").waitFor();
  await page.waitForSelector("#thread .checkout--review");
  assert.equal(await page.textContent(".cart-total"), before);
  assert.equal(await page.locator("#track b").count(), 0);
  await page.click(".cart-edit");
  await page.fill("[name=address]", "27 Lake Road");
  await page.click("#save");
  await page
    .locator(".checkout-address")
    .filter({ hasText: "27 Lake Road" })
    .waitFor();
  await say("yes");
  await page.waitForSelector("#track b");
  console.log("Browser smoke test passed");
} finally {
  await browser?.close();
  server.close();
}
