import { chromium, expect } from "@playwright/test";
import { base, api, server, tool } from "./harness.js";

let browser;
const errors = [];
async function openCart(quantity, viewport, dish_id = "D0001") {
  const { token } = await api("signup", {
    email: dish_id + "-" + quantity + "@example.org",
    password: "testing123",
    profile: {
      address: "12 Market Road",
      city: "Bengaluru",
      diet: "veg",
      allergens: [],
      budget: 5000,
    },
  });
  const setQuantity = (quantity) =>
    tool(token, "add_to_cart", { dish_id, quantity, mode: "set" });
  await setQuantity(quantity);
  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(6000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript((token) => {
    sessionStorage.token = token;
  }, token);
  await page.goto(base);
  const review = page
    .locator("#cart")
    .getByRole("button", { name: /Review order/i });
  await expect(review).toBeEnabled();
  return {
    page,
    review,
    setQuantity,
    cart: () => tool(token, "view_cart"),
    confirm: page.locator("#thread .checkout-confirm:visible"),
  };
}

try {
  browser = await chromium.launch({ channel: "chrome" });
  const { page, review, setQuantity, cart, confirm } = await openCart(1, {
    width: 1280,
    height: 820,
  });
  await review.click();
  await expect(confirm).toHaveText(/Place order.*343/i);
  await expect(page.locator("#cart .checkout-confirm")).toBeEnabled();
  await page.screenshot({ path: "/tmp/twig-checkout.png" });
  await page.locator("#thread .checkout-decline").click();
  await expect(review).toBeEnabled();
  await expect(confirm).toHaveCount(0);
  expect(await cart()).toMatchObject({ latest_order: null, total: 343 });

  // A second MCP client edits the cart while this tab is reviewing it.
  await review.click();
  await expect(confirm).toBeEnabled();
  await setQuantity(2);
  await expect(page.locator("#count")).toHaveText("2");
  await expect(review).toBeEnabled();
  await expect(confirm).toHaveCount(0);
  expect((await cart()).latest_order).toBeNull();
  await review.click();
  await expect(confirm).toHaveText(/Place order.*686/i);
  await page.locator("#cart .checkout-confirm").click();
  await expect(page.locator("#track b").first()).toBeVisible();
  await expect(page.locator("#count")).toHaveText("0");
  const { latest_order } = await cart();
  expect(latest_order.total).toBe(686);
  await page.screenshot({ path: "/tmp/twig-tracking.png" });
  await page.click("#orders");
  const history = page.locator("#ordersDialog");
  const card = history.locator(
    `.order-card[data-order-id="${latest_order.order_id}"]`,
  );
  await expect(history.locator(".order-card")).toHaveCount(1);
  await expect(card).toContainText("Mysore Masala Dosa");
  await card.locator(".order-cancel").click();
  await card.locator(".order-keep").click();
  expect((await cart()).latest_order.status).not.toBe("CANCELLED");
  await card.locator(".order-cancel").click();
  await card.locator(".order-confirm-cancel").click();
  await expect(card.locator(".order-status")).toHaveAttribute(
    "data-status",
    "CANCELLED",
  );
  await history.locator(".orders-close").click();
  await expect(page.locator("#track .order-status")).toHaveAttribute(
    "data-status",
    "CANCELLED",
  );
  expect((await cart()).latest_order.status).toBe("CANCELLED");
  await page.close();

  const mobile = await openCart(7, { width: 390, height: 800 });
  await mobile.review.click();
  await expect(mobile.confirm).toHaveText(/Place order.*2,?401/i);
  await mobile.confirm.click();
  await expect(mobile.confirm).toHaveText(/Confirm again.*2,?401/i);
  expect((await mobile.cart()).latest_order).toBeNull();
  expect(
    await mobile.page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await mobile.confirm.click();
  await expect(mobile.page.locator("#count")).toHaveText("0");
  expect((await mobile.cart()).latest_order.total).toBe(2401);
  await mobile.page.click("#orders");
  await expect(mobile.page.locator("#ordersDialog .order-card")).toBeVisible();
  // The original report showed a ₹184 paneer combo stuck on Review order.
  const paneer = await openCart(1, { width: 1250, height: 720 }, "D1216");
  await paneer.review.click();
  await expect(paneer.confirm).toHaveText("Place order · ₹184");
  await paneer.page.reload();
  await expect(paneer.confirm).toHaveText("Place order · ₹184");
  await expect(paneer.page.locator(".checkout--review")).toContainText(
    "Kadai Paneer (Combo)",
  );
  await paneer.confirm.click();
  await expect(paneer.page.locator("#track b")).toHaveText("Placed");
  expect((await paneer.cart()).latest_order.total).toBe(184);
  expect(errors).toEqual([]);
  console.log("Checkout, order history and mobile approval passed");
} finally {
  await browser?.close();
  server.close();
}
