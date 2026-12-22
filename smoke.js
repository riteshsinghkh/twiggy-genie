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
  await page.click('[data-q*="spicy"]');
  await page.waitForSelector("#cart button");
  await page.waitForSelector("#send:enabled");
  await page.fill("#prompt", "yes");
  await page.click("#send");
  await page.waitForSelector("#track b");
  await page.setViewportSize({ width: 390, height: 800 });
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await page.click("#auth");
  await page.click("#switch");
  await page.fill("[name=email]", "demo@example.org");
  await page.fill("[name=password]", "testing123");
  await page.click("#save");
  await page.getByText("Sign out").waitFor();
  console.log("Browser smoke test passed");
} finally {
  await browser?.close();
  server.close();
}
