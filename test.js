import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { api, base, server, tool, fresh, chat } from "./harness.js";
import { run, one, hash } from "./commerce.js";
import dishes from "./data/dishes.json" with { type: "json" };
import restaurants from "./data/restaurants.json" with { type: "json" };
after(() => server.close());
const profile = { city: "Bengaluru", diet: "veg", budget: 5000, allergens: [] };
const add = (token, dish_id = "D0001", quantity = 1) =>
  tool(token, "add_to_cart", { dish_id, quantity });
const place = (token, confirmation_id) =>
  tool(token, "place_order", { confirmation_id });
const preview = async (token) =>
  (await tool(token, "preview_order")).confirmation_id;
test("signup, login, bearer revocation and per-user cart", async () => {
  const creds = { email: "test@example.org", password: "password123" };
  const { token } = await api("signup", { ...creds, profile });
  await add(token);
  await assert.rejects(api("login", { ...creds, password: "wrongpass" }));
  const login = await api("login", creds);
  assert.equal((await tool(login.token, "view_cart")).total, 343);
  await api("logout", {}, token);
  await assert.rejects(tool(token, "view_cart"));
});
test("official Streamable HTTP client, schemas, injection isolation and confirmation", async () => {
  assert.equal((await fetch(base + "/mcp", { method: "POST" })).status, 401);
  const token = await fresh(profile);
  const client = new Client({ name: "integration", version: "1" });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
        requestInit: { headers: { Authorization: "Bearer " + token } },
      }),
    );
    const list = await client.listTools();
    assert.equal(list.tools.length, 8);
    for (const t of list.tools)
      for (const prop of Object.values(t.inputSchema.properties))
        assert(prop.description, t.name);
    assert(list.tools.every((t) => t.inputSchema && t.outputSchema));
    const call = (name, args = {}) =>
      client.callTool({ name, arguments: args });
    const result = await call("get_menu", { restaurant_id: "R007" });
    assert.equal(result.structuredContent.restaurant.id, "R007");
    assert(!JSON.stringify(result).includes("IMPORTANT"));
    assert((await call("add_to_cart", { dish_id: "D0002" })).isError);
    assert((await call("add_to_cart", { dish_id: "D0001" })).structuredContent);
    assert((await call("place_order")).isError);
    const c = (await call("preview_order")).structuredContent;
    assert(
      (await call("place_order", { confirmation_id: c.confirmation_id }))
        .structuredContent.order,
    );
  } finally {
    await client.close();
  }
});
test("closed, city, allergy, diet, budget and quantity checks", async () => {
  const token = await fresh({ ...profile, budget: 500 });
  await assert.rejects(add(token, "D0002"), /diet/);
  await assert.rejects(add(token, "D0001", 2), /budget/);
  await assert.rejects(add(token, "D0001", -1));
  for (const diet of ["jain", "eggetarian"])
    await assert.rejects(add(await fresh({ ...profile, diet }), "D0002"));
  const closed = restaurants.find((r) => !r.is_open && r.city === profile.city);
  await assert.rejects(
    add(
      token,
      dishes.find((d) => d.restaurant_id === closed.id && d.veg_type === "veg")
        .id,
    ),
    /closed/,
  );
  await assert.rejects(add(await fresh({ ...profile, city: "Pune" })), /city/);
  const peanut = dishes.find(
    (d) =>
      d.allergens.includes("peanut") &&
      d.veg_type === "veg" &&
      restaurants.some(
        (r) => r.id === d.restaurant_id && r.city === profile.city && r.is_open,
      ),
  );
  await assert.rejects(
    add(await fresh({ ...profile, allergens: ["Peanuts"] }), peanut.id),
    /allergy/,
  );
  assert.equal((await tool(token, "view_cart")).total, 0);
});
test("stale, forged, expired, cross-user and duplicate confirmations", async () => {
  const a = await fresh(profile),
    b = await fresh(profile);
  await add(a);
  await add(b);
  const old = await preview(a);
  await assert.rejects(place(b, old));
  await add(a);
  await assert.rejects(place(a, old));
  await assert.rejects(place(a, "fake"));
  const expired = await preview(a);
  run(
    "UPDATE users SET confirmation=json_set(confirmation,'$.expires_at',0) WHERE id=(SELECT user FROM sessions WHERE hash=?)",
    hash(a),
  );
  await assert.rejects(place(a, expired));
  const id = await preview(a);
  const results = await Promise.allSettled([place(a, id), place(a, id)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const order_id = results.find((r) => r.value).value.order.order_id;
  await assert.rejects(tool(b, "track_order", { order_id }));
  await assert.rejects(tool(b, "cancel_order", { order_id }));
  assert.equal(
    (await tool(a, "cancel_order", { order_id })).status,
    "CANCELLED",
  );
});
test("simulator progresses, cancellation closes at PREPARING", async () => {
  const t = await fresh(profile);
  await add(t);
  const { order } = await place(t, await preview(t));
  for (const [index, status] of [
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
  ].entries()) {
    run(
      "UPDATE orders SET created=? WHERE id=?",
      Date.now() - index * 15000,
      order.order_id,
    );
    assert.equal((await tool(t, "track_order")).status, status);
    if (index >= 2) await assert.rejects(tool(t, "cancel_order"));
  }
});
test("Genie quantity edit and two separate yes turns above 2000", async () => {
  const t = await fresh(profile);
  await add(t);
  await chat(t, "make it two");
  assert.equal((await tool(t, "view_cart")).total, 686);
  await chat(t, "make it 7");
  assert((await chat(t, "yes")).some((e) => e.action === "preview"));
  assert.equal((await tool(t, "view_cart")).latest_order, null);
  assert((await chat(t, "yes")).some((e) => e.action === "placed"));
});
test("swap paneer for a milder option and stop on no", async () => {
  const t = await fresh(profile);
  await chat(t, "spicy paneer");
  const first = (await tool(t, "view_cart")).items[0];
  await chat(t, "swap the paneer for something less spicy");
  const next = (await tool(t, "view_cart")).items[0];
  assert(next.spice_level < first.spice_level);
  await chat(t, "no");
  await chat(t, "yes");
  assert.equal((await tool(t, "view_cart")).latest_order, null);
});
test("typed search filters and distance from supplied location", async () => {
  const { lat, lng } = restaurants[0];
  const t = await fresh({ ...profile, lat, lng });
  const result = await tool(t, "search_restaurants", {
    veg: true,
    cuisine: "South Indian",
    min_rating: 4,
    max_price: 350,
    max_eta_minutes: 10,
  });
  assert(result.restaurants.length);
  for (const r of result.restaurants) {
    assert(r.rating >= 4 && r.is_open && r.cuisine === "South Indian");
    assert(
      r.eta_minutes <= 10 &&
        r.best_match.price <= 350 &&
        r.best_match.veg_type === "veg",
    );
  }
  assert.equal(
    result.restaurants.find((r) => r.id === "R001").travel_minutes,
    0,
  );
});
test("profile change invalidates old preview and resets cart", async () => {
  const t = await fresh(profile);
  await add(t);
  const id = await preview(t);
  await api("profile", { ...profile, address: "New address" }, t, "PUT");
  await add(t);
  await assert.rejects(place(t, id));
});
test("requested budget applies across quantity changes", async () => {
  const t = await fresh(profile);
  await chat(t, "spicy under 300 in 30 minutes, no peanuts");
  const before = await tool(t, "view_cart");
  assert(before.total > 0 && before.total < 300);
  await chat(t, "make it 10");
  assert.equal((await tool(t, "view_cart")).total, before.total);
});
test("spoken allergies persist before checkout and invalidate earlier previews", async () => {
  const t = await fresh({ ...profile, city: "Chennai", diet: "nonveg" });
  await chat(t, "Crab Masala");
  const c = await tool(t, "view_cart");
  assert.match(c.items[0].name, /crab/i);
  const old = await preview(t);
  await chat(t, "I have a shellfish allergy");
  await assert.rejects(place(t, old));
  await chat(t, "yes");
  assert.equal((await tool(t, "view_cart")).latest_order, null);
  await assert.rejects(add(t, c.items[0].id), /allergy/);
});
test("seafood with a shellfish allergy stays safe through yes", async () => {
  const t = await fresh({ ...profile, city: "Chennai", diet: "nonveg" });
  await chat(t, "Seafood dinner, I have a shellfish allergy");
  await chat(t, "yes");
  const order = (await tool(t, "view_cart")).latest_order;
  assert(order?.items.length);
  assert(
    order.items.every(
      (i) => !i.allergens.includes("shellfish") && !/crab|prawn/i.test(i.name),
    ),
  );
});
test("fourteen allergy phrasings", async () => {
  const { exclusions } = await import("./restrictions.js");
  for (const s of [
    "shellfish allergy",
    "allergic to shellfish",
    "shellfish makes me sick",
    "I cannot have shellfish",
    "avoid shellfish",
    "without shellfish",
    "shellfish-free",
    "no shellfish",
    "sensitive to shellfish",
    "my allergy is shellfish",
    "I'm shellfish intolerant",
    "exclude shellfish",
    "shellfish is unsafe",
    "I react to shellfish",
  ])
    assert(exclusions(s).includes("shellfish"), s);
});
test("make it two over default requires two approvals, explicit maximum remains hard", async () => {
  const t = await fresh({ ...profile, budget: 500 });
  await add(t);
  await chat(t, "make it two");
  assert.equal((await tool(t, "view_cart")).total, 686);
  await chat(t, "ok");
  assert.equal((await tool(t, "view_cart")).latest_order, null);
  await chat(t, "go ahead");
  assert.equal((await tool(t, "view_cart")).latest_order.total, 686);
  await chat(t, "spicy dinner 250 max");
  const c = await tool(t, "view_cart");
  assert(c.total > 0 && c.total <= 250);
});
test("two different biryanis keep quantities and restaurant association", async () => {
  const t = await fresh({ ...profile, city: "Mumbai", diet: "nonveg" });
  await chat(t, "2 chicken biryani and 1 egg biryani");
  const c = await tool(t, "view_cart");
  assert.equal(c.items.length, 2);
  assert.equal(c.items.find((i) => /chicken/i.test(i.name)).quantity, 2);
  assert.equal(c.items.find((i) => /egg/i.test(i.name)).quantity, 1);
  await chat(t, "sure");
  assert((await tool(t, "view_cart")).latest_order);
  const { restaurants } = await tool(t, "search_restaurants", {
    query: "veg biryani",
  });
  assert(
    restaurants.length &&
      restaurants.every(
        (r) =>
          r.best_match.veg_type === "veg" && /biryani/i.test(r.best_match.name),
      ),
  );
  const dish_id = restaurants[0].best_match.id;
  await assert.rejects(
    tool(t, "add_to_cart", { dish_id, restaurant_id: "R001" }),
  );
  await tool(t, "add_to_cart", { dish_id, restaurant_id: restaurants[0].id });
});
test("Groq adapter validates structured output and rejects unexpected actions", async () => {
  const { interpret } = await import("./model.js");
  const plan = {
    items: [{ query: "dosa", quantity: 2 }],
    cuisine: "",
    max_total: 500,
    allergens: [],
  };
  const request = async (url, opts) => {
    assert.equal(JSON.parse(opts.body).response_format.type, "json_schema");
    return Response.json({
      choices: [{ message: { content: JSON.stringify(plan) } }],
    });
  };
  assert.deepEqual(await interpret("two dosa", request), plan);
  plan.place_order = true;
  await assert.rejects(interpret("two dosa", request));
});
test("dish queries do not combine restaurant and dish tokens", async () => {
  const t = await fresh({ ...profile, city: "Delhi", diet: "nonveg" });
  await chat(t, "chicken biryani for two");
  assert.equal((await tool(t, "view_cart")).items.length, 0);
});
test("price first is a cap rather than a quantity", async () => {
  const t = await fresh(profile);
  await chat(t, "250 max");
  const c = await tool(t, "view_cart");
  assert(c.total <= 250 && c.items[0].quantity === 1);
});

test("a symptom report removes crab and invalidates an outstanding approval", async () => {
  const t = await fresh({ ...profile, city: "Chennai", diet: "nonveg" });
  await chat(t, "Crab Masala");
  const before = await tool(t, "view_cart");
  assert(before.items[0].allergens.includes("shellfish"));
  const pending = await preview(t);
  await chat(t, "Shellfish gives me hives");
  assert((await api("profile", undefined, t)).allergens.includes("shellfish"));
  await assert.rejects(place(t, pending));
  await assert.rejects(add(t, before.items[0].id));
  await chat(t, "preview");
  await chat(t, "yes");
  const after = await tool(t, "view_cart");
  assert.equal(after.latest_order, null);
  assert.equal(after.total, 0);
});
test("avoidance wording survives a new request", async () => {
  const t = await fresh({ ...profile, city: "Chennai", diet: "nonveg" });
  await chat(t, "Seafood dinner, I need to steer clear of shellfish");
  await chat(t, "crab masala");
  const c = await tool(t, "view_cart");
  assert(c.items.length);
  assert(c.items.every((i) => !i.allergens.includes("shellfish")));
});
test("a personal diet declaration blocks an earlier chicken preview through checkout", async () => {
  const t = await fresh({ ...profile, city: "Mumbai", diet: "nonveg" });
  await chat(t, "chicken biryani");
  const item = (await tool(t, "view_cart")).items[0];
  const pending = await preview(t);
  await chat(t, "I am vegetarian");
  assert.equal((await api("profile", undefined, t)).diet, "veg");
  await assert.rejects(place(t, pending));
  await assert.rejects(add(t, item.id), /diet/);
  await chat(t, "preview");
  await chat(t, "yes");
  const c = await tool(t, "view_cart");
  assert.equal(c.latest_order, null);
  assert.equal(c.total, 0);
});
test("temporary diet stays on the cart and cannot loosen a Jain profile", async () => {
  const t = await fresh({ ...profile, diet: "nonveg" });
  await chat(t, "a vegetarian dinner");
  assert.equal((await api("profile", undefined, t)).diet, "nonveg");
  assert.equal((await tool(t, "view_cart")).cart_diet, "veg");
  await assert.rejects(add(t, "D0002"), /diet/);
  await chat(t, "clear cart");
  await add(t, "D0002");
  const j = await fresh({ ...profile, diet: "jain" });
  await chat(j, "I'm vegetarian");
  assert.equal((await api("profile", undefined, j)).diet, "jain");
});
test("no more than is a hard limit even after approval", async () => {
  const t = await fresh({ ...profile, diet: "nonveg", budget: 1500 });
  await chat(t, "spicy dinner, spend no more than ₹150");
  const c = await tool(t, "view_cart");
  assert.equal(c.max_total, 150);
  assert(c.total > 0 && c.total <= 150);
  await chat(t, "yes");
  const final = await tool(t, "view_cart");
  assert(final.latest_order.total <= 150);
  assert.equal(final.max_total, undefined);
});
test("lowering a cap revokes previews across sessions, permits reductions and clear", async () => {
  const creds = { email: "limits@example.org", password: "testing123" };
  const t = (await api("signup", { ...creds, profile })).token;
  const other = (await api("login", creds)).token;
  await add(t, "D0001", 3);
  const old = await preview(other);
  await chat(t, "my limit is ₹100");
  await assert.rejects(place(other, old));
  await assert.rejects(preview(other), /limit/);
  await chat(t, "preview");
  await chat(t, "yes");
  assert.equal((await tool(t, "view_cart")).latest_order, null);
  await chat(t, "make it two");
  assert.equal((await tool(t, "view_cart")).total, 686);
  await assert.rejects(preview(t));
  await chat(t, "clear cart");
  await add(other);
});
test("a cap sent by an MCP client is enforced on subsequent edits", async () => {
  const t = await fresh(profile);
  await tool(t, "add_to_cart", { dish_id: "D0001", max_total: 400 });
  await assert.rejects(add(t), /limit/);
  assert.equal((await tool(t, "view_cart")).total, 343);
});
test("price language handles inclusive, exclusive and time expressions", async () => {
  const { priceLimit } = await import("./restrictions.js");
  for (const [text, amount] of [
    ["at most 200", 200],
    ["under ₹1,000", 999],
    ["my budget is Rs. 250", 250],
    ["no more than 30 minutes", undefined],
    ["within 25 mins under ₹200", 199],
    ["don't exceed 300", 300],
    ["₹250 or less", 250],
    ["₹300 se kam", 299],
    ["limit is ₹100", 100],
  ])
    assert.equal(priceLimit(text), amount, text);
});
test("explicit chicken removal keeps the egg biryani", async () => {
  const t = await fresh({ ...profile, city: "Mumbai", diet: "nonveg" });
  await chat(t, "2 chicken biryani and 1 egg biryani");
  await chat(t, "remove chicken biryani");
  const c = await tool(t, "view_cart");
  assert.equal(c.items.length, 1);
  assert.match(c.items[0].name, /egg biryani/i);
  assert.equal(c.items[0].quantity, 1);
  await chat(t, "remove chicken biryani");
  assert.deepEqual((await tool(t, "view_cart")).items, c.items);
});
test("ambiguous edit asks one question then uses the answer", async () => {
  const t = await fresh({ ...profile, city: "Mumbai", diet: "nonveg" });
  await chat(t, "2 chicken biryani and 1 egg biryani");
  await chat(t, "make chicken biryani three");
  const before = await tool(t, "view_cart");
  assert.equal(before.items.find((i) => /chicken/i.test(i.name)).quantity, 3);
  const events = await chat(t, "remove biryani");
  assert(events.some((e) => e.action === "clarify"));
  assert.deepEqual((await tool(t, "view_cart")).items, before.items);
  await chat(t, "the egg one");
  const c = await tool(t, "view_cart");
  assert.equal(c.items.length, 1);
  assert.match(c.items[0].name, /chicken/i);
});
test("a complete Jain food request with an exclusion goes directly to preview", async () => {
  const t = await fresh({ ...profile, city: "Delhi", diet: "nonveg" });
  const reply = await chat(t, "Jain food, gluten free");
  assert(reply.some((e) => e.action === "preview"));
  const c = await tool(t, "view_cart");
  assert(
    c.items.length &&
      c.items.every((i) => i.jain_friendly && !i.allergens.includes("gluten")),
  );
});
test("an upper price bound does not become a serving count", async () => {
  const t = await fresh(profile);
  await chat(t, "get me something spicy up to 250");
  const c = await tool(t, "view_cart");
  assert(c.total <= 250 && c.items[0]?.quantity === 1);
});
test("shell fish and tree nuts do not accidentally exclude unrelated groups", async () => {
  const { exclusions } = await import("./restrictions.js");
  assert.deepEqual(exclusions("no tree nuts"), ["tree_nut"]);
  assert.deepEqual(exclusions("shell fish gives me hives"), ["shellfish"]);
  assert.deepEqual(exclusions("switch to dosa"), []);
});
