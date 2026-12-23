import { chromium, expect } from "@playwright/test";
import { base, api, server, tool } from "./harness.js";
const { run } = await import("./commerce.js");
let browser;
try {
  const { token } = await api("signup", {
    email: "tracking@example.org",
    password: "tracking-123",
    profile: {
      city: "Bengaluru",
      diet: "veg",
      address: "25 Sample Lane",
      budget: 1500,
    },
  });
  async function purchase(dish_id) {
    await tool(token, "add_to_cart", { dish_id });
    const { confirmation_id } = await tool(token, "preview_order");
    return (await tool(token, "place_order", { confirmation_id })).order;
  }
  const older = await purchase("D0001"),
    latest = await purchase("D0005");
  browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 390, height: 812 } });
  await page.addInitScript((t) => {
    sessionStorage.token = t;
  }, token);
  await page.goto(base);
  await expect(page.locator("#track .order-status")).toHaveAttribute(
    "data-status",
    "PLACED",
  );
  await page.click("#orders");
  const card = page.locator(
    '[data-order-id="' + older.order_id + '"] .order-status',
  );
  await expect(card).toHaveAttribute("data-status", "PLACED");
  // Accelerate the disposable server clock without waiting a real minute.
  for (const [seconds, status] of [
    [16, "ACCEPTED"],
    [31, "PREPARING"],
    [46, "OUT_FOR_DELIVERY"],
    [61, "DELIVERED"],
  ]) {
    run(
      "UPDATE orders SET created=? WHERE id=?",
      Date.now() - seconds * 1000,
      older.order_id,
    );
    await expect(card).toHaveAttribute("data-status", status);
    await expect(
      page
        .locator("#thread .update")
        .filter({ hasText: older.order_id.slice(-6) })
        .last(),
    ).toContainText(status.replaceAll("_", " "));
  }
  await page.click(".orders-close");
  await tool(token, "cancel_order", { order_id: latest.order_id });
  await expect(page.locator("#thread .update").last()).toContainText(
    "CANCELLED",
  );
  await page.fill("#prompt", "What's the status of my order?");
  await page.click("#send");
  await expect(page.locator("#thread .reply").last()).toContainText(
    "CANCELLED",
  );
  await page.locator("#thread summary").last().click();
  await expect(page.locator("#thread details").last()).toContainText(
    "track order",
  );
  console.log(
    "Live updates for overlapping orders and the chat tool trace passed",
  );
} finally {
  await browser?.close();
  server.close();
}
