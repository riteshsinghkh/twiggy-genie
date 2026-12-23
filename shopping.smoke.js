import { chromium, expect } from "@playwright/test";
import { base, server } from "./harness.js";

let browser;
try {
  browser = await chromium.launch({ channel: "chrome" });
  const desktop = { width: 1280, height: 850 };
  const page = await browser.newPage({ viewport: desktop });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const find = (selector) => page.locator(selector);
  const click = (selector) => find(selector).click();
  const credentials = async () => {
    await find("#settings [name=email]").fill("shopping@example.org");
    await find("#settings [name=password]").fill("demo-shopping-2026");
  };

  await page.goto(base);
  await expect(find("#cart .empty")).toBeVisible();
  await click("#browse");
  await expect(find("#discoverDialog")).toBeVisible();
  await find("#discoverSearch").fill("Dosa");
  await click('.discover-restaurant[data-id="R001"]');
  const dosa = find('.discover-add[data-id="D0001"]');
  await expect(dosa).toBeEnabled();
  await page.screenshot({ path: "/tmp/shop-menu.png" });
  await dosa.click();
  await expect(find(".discover-note")).toContainText("Added");
  await expect(find("#count")).toHaveText("1");
  await click(".discover-cart");
  await expect(find("#discoverDialog")).toBeHidden();
  await click(".cart-plus");
  await expect(find(".cart-total")).toContainText("₹686");
  await click(".cart-minus");
  await expect(find(".cart-total")).toContainText("₹343");
  await expect(find(".checkout--review .checkout-confirm")).toHaveCount(0);

  await click(".cart-login");
  await expect(find("#heading")).toHaveText("Sign in");
  await page.screenshot({ path: "/tmp/shop-login.png" });
  await click(".auth-back");
  await expect(find(".cart-quantity")).toHaveText("1");
  await page.setViewportSize({ width: 390, height: 812 });
  await expect(find("#mobile-cart")).toContainText("₹343");
  await click("#mobile-cart");
  await click(".cart-login");
  await click("#switch");
  await expect(find("#heading")).toHaveText("Create account");
  await credentials();
  const address = find("#settings [name=address]");
  await expect(address).toHaveValue("");
  await address.fill("12 Market Road");
  expect(
    await page.evaluate(() => document.body.scrollWidth <= innerWidth),
  ).toBe(true);
  await click("#save");

  const place = find("#thread .checkout-confirm");
  await expect(place).toHaveText(/Place order.*343/);
  await expect(find("#track")).toBeEmpty();
  await expect(find(".checkout--review")).toContainText("12 Market Road");
  await expect(find(".checkout--review")).toContainText("Mysore Masala Dosa");
  await page.setViewportSize(desktop);
  await page.screenshot({ path: "/tmp/shop-review.png" });
  await place.click();
  await expect(find("#track .order-status")).toBeVisible();
  await expect(find("#count")).toHaveText("0");

  await expect(find("#auth")).toHaveText("Sign out");
  await click("#auth");
  await expect(find("#auth")).toHaveText("Sign in");
  await expect(find("#cart .empty")).toBeVisible();
  await expect(find("#track")).toBeEmpty();
  await click("#auth");
  await credentials();
  await click("#save");
  await expect(find("#auth")).toHaveText("Sign out");
  await click("#orders");
  const cards = find("#ordersDialog .order-card");
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText("Mysore Masala Dosa");
  await expect(cards).toContainText("₹343");
  await expect(cards).toContainText("12 Market Road");
  await expect(cards).toContainText("Pay on delivery");
  expect(errors).toEqual([]);
  console.log(
    "Shopping, guest cart, sign-up, approval and returning customer history passed",
  );
} finally {
  await browser?.close();
  server.close();
}
