import { after, test } from "node:test";
import assert from "node:assert/strict";
import { api, chat, fresh, server, tool } from "./harness.js";
after(() => server.close());
const profile = {
  city: "Bengaluru",
  diet: "veg",
  budget: 1800,
  allergens: [],
  address: "42 Demo Lane",
};
const user = () => fresh(profile);
const cart = (t) => tool(t, "view_cart");
const reply = (events) => events.map((e) => e.text).join("");
async function buy(t, id, other) {
  await tool(t, "add_to_cart", {
    dish_id: id,
    quantity: 1,
    additional_items: other ? [{ dish_id: other, quantity: 2 }] : [],
  });
  const { confirmation_id } = await tool(t, "preview_order");
  const { order } = await tool(t, "place_order", { confirmation_id });
  return order;
}
test("Usual ranks complete baskets, survives another login and skips cancellations", async () => {
  const creds = { email: "usual@example.org", password: "experience-test" };
  const { token: t } = await api("signup", { ...creds, profile });
  await buy(t, "D0001", "D0005");
  await buy(t, "D0005");
  await buy(t, "D0001", "D0005");
  await buy(t, "D0006");
  await buy(t, "D0003");
  await tool(t, "cancel_order");
  const { token } = await api("login", creds);
  const events = await chat(token, "My usual from Chaat Hub 1?");
  assert.match(reply(events), /2 times/);
  assert(events.some((e) => e.action === "preview"));
  assert(!events.some((e) => e.tool === "place_order"));
  assert.deepEqual(
    (await cart(token)).items.map((i) => [i.id, i.quantity]),
    [
      ["D0001", 1],
      ["D0005", 2],
    ],
  );
  const history = await tool(token, "view_cart", { include_history: true });
  assert.equal(history.recent_orders.length, 4);
  assert.doesNotMatch(
    JSON.stringify(history),
    /Demo Lane|payment|confirmation_id/,
  );
  await chat(token, "clear cart");
  await chat(token, "same as last time");
  assert.equal((await cart(token)).items[0].id, "D0006");
  assert.deepEqual(
    (await tool(await user(), "view_cart", { include_history: true }))
      .recent_orders,
    [],
  );
});
test("Reorders cannot bypass changed allergies, caps, city or a named restaurant", async () => {
  const t = await user();
  await buy(t, "D0010");
  await chat(t, "my usual from Unknown Cafe");
  assert.equal((await cart(t)).total, 0);
  await chat(t, "repeat my last order under ₹100");
  assert.equal((await cart(t)).total, 0);
  await api("profile", { ...profile, allergens: ["peanut"] }, t, "PUT");
  await chat(t, "reorder");
  assert.equal((await cart(t)).total, 0);
  await api("profile", { ...profile, city: "Pune" }, t, "PUT");
  assert((await chat(t, "my usual")).some((e) => e.action === "clarify"));
  assert.equal((await cart(t)).total, 0);
});
test("Natural quantity edits and relative spice changes preserve portions and revoke previews", async () => {
  const t = await user();
  const start = await chat(t, "Could I get two masala dosas?");
  assert.equal((await cart(t)).items[0].quantity, 2);
  const first = start.find((e) => e.review).review;
  await chat(t, "one more please");
  assert.equal((await cart(t)).items[0].quantity, 3);
  await assert.rejects(
    api("chat", { message: "yes", review_id: first.review_id }, t),
    /changed/,
  );
  await chat(t, "actually make that two instead");
  const before = (await cart(t)).items[0];
  assert.equal(before.quantity, 2);
  await chat(t, "could you make it milder?");
  const after = (await cart(t)).items[0];
  assert.equal(after.quantity, 2);
  assert(after.spice_level < before.spice_level);
  assert.equal((await cart(t)).latest_order, null);
});
test("Mixed order asks one question before changing a particular quantity", async () => {
  const t = await user();
  const events = await chat(t, "I’d like 2 masala dosas and an idli please");
  assert.equal(
    events.filter((e) => e.running).length,
    events.filter((e) => e.tool).length,
  );
  assert.equal(
    (await cart(t)).items.find((i) => /dosa/i.test(i.name)).quantity,
    2,
  );
  const question = await chat(t, "add one more");
  assert.equal(reply(question).split("?").length, 2);
  await chat(t, "idli");
  assert.deepEqual(
    (await cart(t)).items.map((i) => i.quantity),
    [2, 2],
  );
});
test("Order status questions call tracking without placing a new order", async () => {
  const t = await user();
  await buy(t, "D0001");
  const events = await chat(t, "What’s the status of my order?");
  assert.match(reply(events), /PLACED/);
  assert(events.some((e) => e.tool === "track_order"));
  assert.equal((await api("orders", undefined, t)).orders.length, 1);
});
test("A milder savoury meal stays savoury and within the original cap", async () => {
  const t = await user();
  await chat(t, "get me a veg meal for less than 250");
  const c = await cart(t);
  await chat(t, "can you make it milder?");
  const updated = await cart(t);
  assert(updated.total < 250);
  assert(updated.items[0].spice_level < c.items[0].spice_level);
  assert.doesNotMatch(
    updated.items[0].name,
    /rasmalai|custard|chikki|jamun|brownie/i,
  );
});
test("Unverifiable ingredients block checkout even alongside a recognized allergy", async () => {
  const t = await user();
  await chat(t, "dosa");
  await chat(t, "I'm allergic to sesame and peanuts");
  assert.equal((await cart(t)).total, 0);
  await chat(t, "yes");
  assert.equal((await cart(t)).latest_order, null);
  await assert.rejects(tool(t, "add_to_cart", { dish_id: "D0001" }), /allergy/);
});
test("Additional allergy wording and spending limits survive a follow-up", async () => {
  const { exclusions, priceLimit } = await import("./restrictions.js");
  for (const m of [
    "shellfish is a big no for me",
    "shellfish makes me throw up",
    "anything but shellfish",
    "free from shellfish",
    "never include shellfish",
  ])
    assert(exclusions(m).includes("shellfish"), m);
  for (const m of [
    "I only want to spend 250",
    "do not go above 250",
    "nothing over 250",
    "250 is my limit",
  ])
    assert.equal(priceLimit(m), 250, m);
  const t = await user();
  await chat(t, "spicy lunch, nothing over 250");
  await chat(t, "one more please");
  assert.equal((await cart(t)).max_total, 250);
  assert((await cart(t)).total <= 250);
});
test("Unavailable group meals offer alternatives without silently changing the order", async () => {
  const t = await fresh({ ...profile, city: "Pune", budget: 400 });
  const events = await chat(t, "order 10 paneer biryanis for the office");
  const offered = events.find((e) => e.action === "alternatives");
  assert(offered, reply(events));
  assert.equal((await cart(t)).total, 0);
  const chosen = offered.options[0];
  assert.equal(chosen.quantity, 10);
  assert.match(chosen.name, /paneer/i);
  await chat(t, "option 1");
  const c = await cart(t);
  assert.equal(c.total, chosen.price * 10);
  assert.equal(c.items[0].quantity, 10);
  assert.equal(c.latest_order, null);
  assert((await chat(t, "yes")).some((e) => e.review?.second));
  assert.equal((await cart(t)).latest_order, null);
});
