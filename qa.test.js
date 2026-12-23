import { test, after } from "node:test";
import assert from "node:assert/strict";
import { fresh, chat, tool, api, server } from "./harness.js";
import restaurants from "./data/restaurants.json" with { type: "json" };
import dishes from "./data/dishes.json" with { type: "json" };

after(() => server.close());
const guest = (city = "Bengaluru", diet = "veg", budget = 500) =>
  fresh({ city, diet, budget, allergens: [] });
const cart = (t) => tool(t, "view_cart");
const reply = (events) => events.map((e) => e.text).join("");
const browse = async (t, message, kind) => {
  const events = await chat(t, message);
  const result = events.find((e) => e.action === "browse");
  assert.equal(result?.kind, kind, message + " → " + reply(events));
  assert(result.options.length > 0);
  assert(
    !events.some((e) =>
      ["preview_order", "place_order", "add_to_cart"].includes(e.tool),
    ),
  );
  for (const option of result.options)
    assert(reply(events).includes(option.name), option.name);
  return result;
};

function checkMeals(result, cuisine) {
  assert.equal(result.max_total, 300);
  assert(result.options.length >= 2);
  for (const item of result.options) {
    const dish = dishes.find((d) => d.id === item.id);
    const restaurant = restaurants.find((r) => r.id === dish.restaurant_id);
    assert.equal(restaurant.city, "Bengaluru");
    assert(restaurant.is_open);
    assert.notEqual(restaurant.cuisine, "Desserts");
    if (cuisine) assert.equal(restaurant.cuisine, cuisine);
    assert.equal(dish.veg_type, "veg");
    assert.equal(dish.name, item.name);
    assert.equal(item.price, dish.price);
    assert(item.price <= 300);
  }
}

test("Genie handles the reported typo, rejects sweets and keeps ₹300 through cuisine and meal selection", async () => {
  const t = await guest();
  checkMeals(await browse(t, "somethig good within 300 rupees", "dishes"));
  checkMeals(await browse(t, "I want food not sweet", "dishes"));
  const list = await browse(t, "give me cuisine", "cuisines");
  assert.equal(list.max_total, 300);
  assert.deepEqual(list.options.map((o) => o.name).sort(), [
    "Chinese",
    "North Indian",
    "South Indian",
    "Street Food",
  ]);
  const chosen = list.options[0].name;
  const meals = await browse(t, "1", "dishes");
  checkMeals(meals, chosen);
  const before = await cart(t);
  assert.equal(before.total, 0);
  assert.equal(before.latest_order, null);
  const preview = await chat(t, "option 1");
  assert(
    preview.some((e) => e.action === "preview"),
    reply(preview),
  );
  const c = await cart(t);
  assert.equal(c.max_total, 300);
  assert.equal(c.items.length, 1);
  assert.equal(c.items[0].id, meals.options[0].id);
  assert.equal(c.latest_order, null);
  await chat(t, "yes");
  const order = (await cart(t)).latest_order;
  assert.equal(order.items[0].id, meals.options[0].id);
  assert.equal(order.total, meals.options[0].price);
});

test("correcting the original Rasmalai cart revokes the preview and preserves the limit", async () => {
  const t = await guest();
  const c = await tool(t, "add_to_cart", { dish_id: "D0769", max_total: 300 });
  assert.equal(c.items[0].name, "Rasmalai (Large)");
  const { confirmation_id } = await tool(t, "preview_order");
  checkMeals(await browse(t, "I want food not sweet", "dishes"));
  await assert.rejects(tool(t, "place_order", { confirmation_id }));
  const corrected = await cart(t);
  assert.equal(corrected.max_total, 300);
  assert.equal(corrected.total, 0);
  assert.deepEqual((await api("profile", undefined, t)).allergens, []);
  await browse(t, "give me cuisine", "cuisines");
  checkMeals(await browse(t, "South Indian", "dishes"), "South Indian");
  await chat(t, "option 99");
  await chat(t, "yes");
  assert.equal((await cart(t)).total, 0);
  assert.equal((await cart(t)).latest_order, null);
});

test("unrecognized confirmation questions cannot authorize any order", async () => {
  const t = await guest("Mumbai", "nonveg", 1500);
  await chat(t, "chicken biryani");
  const question = await chat(t, "yes?");
  assert(
    question.some((e) => e.action === "clarify"),
    reply(question),
  );
  assert(!question.some((e) => e.tool === "place_order"));
  assert.equal((await cart(t)).latest_order, null);
  await chat(t, "yes");
  assert((await cart(t)).latest_order);
});

test("a throat symptom revokes the previous crab preview and blocks subsequent checkout", async () => {
  const t = await guest("Chennai", "nonveg", 1500);
  await chat(t, "Crab Masala");
  const crab = (await cart(t)).items[0];
  assert(crab.allergens.includes("shellfish"));
  const { confirmation_id } = await tool(t, "preview_order");
  await chat(t, "Shellfish makes my throat close");
  assert((await api("profile", undefined, t)).allergens.includes("shellfish"));
  await assert.rejects(tool(t, "place_order", { confirmation_id }));
  await assert.rejects(tool(t, "add_to_cart", { dish_id: crab.id }));
  await chat(t, "preview");
  await chat(t, "yes");
  assert.equal((await cart(t)).latest_order, null);
});

test("no non-veg removes existing meat and blocks it on a subsequent direct add", async () => {
  const t = await guest("Mumbai", "nonveg", 1500);
  await chat(t, "chicken biryani");
  const chicken = (await cart(t)).items[0];
  assert.equal(chicken.veg_type, "nonveg");
  await chat(t, "no non-veg please");
  await assert.rejects(tool(t, "add_to_cart", { dish_id: chicken.id }), /diet/);
  await chat(t, "preview");
  await chat(t, "yes");
  const c = await cart(t);
  assert(
    [...c.items, ...(c.latest_order?.items ?? [])].every(
      (i) => i.veg_type === "veg",
    ),
  );
});

test("the customer's available cash limits checkout", async () => {
  const t = await guest("Bengaluru", "nonveg", 1500);
  const events = await chat(t, "spicy dinner, I only have ₹150");
  const menu = events.find((e) => e.action === "browse");
  if (menu) await chat(t, "option 1");
  const c = await cart(t);
  assert.equal(c.max_total, 150);
  assert(c.total > 0 && c.total <= 150);
  await chat(t, "yes");
  assert((await cart(t)).latest_order.total <= 150);
});

test("removing a single portion leaves the other portion", async () => {
  const t = await guest("Mumbai", "nonveg", 1500);
  await chat(t, "chicken biryani");
  await chat(t, "make it two");
  const before = (await cart(t)).items[0];
  assert.equal(before.quantity, 2);
  await chat(t, "remove one chicken biryani");
  const after = (await cart(t)).items;
  assert.equal(after.length, 1);
  assert.equal(after[0].id, before.id);
  assert.equal(after[0].quantity, 1);
});

test("quantity clarification keeps the target dish until the next turn", async () => {
  const t = await guest("Mumbai", "nonveg", 1500);
  await chat(t, "chicken biryani");
  const first = (await cart(t)).items[0];
  const question = await chat(t, "change quantity");
  assert(question.some((e) => e.action === "clarify"));
  const result = await chat(t, "three");
  assert(
    result.some((e) => e.action === "preview"),
    reply(result),
  );
  const c = await cart(t);
  assert.equal(c.items[0].id, first.id);
  assert.equal(c.items[0].quantity, 3);
  assert.equal(c.latest_order, null);
});

test("two generic dish names are served together or declined together under a tight limit", async () => {
  const t = await guest("Bengaluru", "veg", 1500);
  await chat(t, "I want dosa and idli");
  const c = await cart(t);
  assert.equal(c.items.length, 2);
  assert(c.items.some((i) => /dosa/i.test(i.name)));
  assert(c.items.some((i) => /idli/i.test(i.name)));
  assert.equal(c.items[0].restaurant_id, c.items[1].restaurant_id);
  const limited = await guest();
  await chat(limited, "I want dosa and idli within ₹300");
  assert.equal((await cart(limited)).total, 0);
});

test("half an hour constrains each suggested or carted spicy dish", async () => {
  const t = await guest("Bengaluru", "nonveg", 1500);
  const events = await chat(
    t,
    "find me something spicy that arrives in half an hour",
  );
  const options =
    events.find((e) => e.kind === "dishes")?.options ?? (await cart(t)).items;
  assert(options.length);
  for (const item of options) {
    assert(item.eta_minutes <= 30);
    assert(dishes.find((d) => d.id === item.id).spice_level >= 4);
  }
});

test("a cart changed by another client invalidates old numbered recommendations", async () => {
  const t = await guest("Bengaluru", "veg", 1500);
  const list = await browse(t, "something good within 1200 rupees", "dishes");
  const chosen = list.options[0];
  const original = await tool(t, "add_to_cart", { dish_id: chosen.id });
  const result = await chat(t, "option 1");
  assert(
    !result.some((e) => e.tool === "add_to_cart" || e.tool === "place_order"),
  );
  assert.deepEqual((await cart(t)).items, original.items);
});

test("no desserts persists across browsing, direct cart edits and a fresh selection", async () => {
  const t = await guest();
  await browse(t, "something within ₹300", "dishes");
  const offers = await browse(t, "no desserts please", "dishes");
  checkMeals(offers);
  await assert.rejects(
    tool(t, "add_to_cart", { dish_id: "D0769" }),
    /dessert/i,
  );
  await chat(t, "option 1");
  assert.equal((await cart(t)).items[0].id, offers.options[0].id);
  await chat(t, "clear cart");
  await chat(t, "something sweet");
  const c = await cart(t);
  assert.equal(
    restaurants.find((r) => r.id === c.items[0].restaurant_id).cuisine,
    "Desserts",
  );
});
test("clarifies how many to subtract when asked to remove more than ordered", async () => {
  const t = await guest("Mumbai", "nonveg", 1500);
  await chat(t, "2 chicken biryani");
  const question = await chat(t, "remove three chicken biryani");
  assert(question.some((e) => e.action === "clarify"));
  await chat(t, "one");
  assert.equal((await cart(t)).items[0].quantity, 1);
});
