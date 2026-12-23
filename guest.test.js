import { after, test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { api, base, chat, fresh, server, tool } from "./harness.js";
after(() => server.close());

const profile = {
  city: "Bengaluru",
  diet: "veg",
  allergens: [],
  budget: 1500,
  address: "12 Park Road",
};
const guest = async (preferences = {}) =>
  (await api("guest", { ...profile, ...preferences })).token;
const credentials = (name) => ({
  email: name + "@example.org",
  password: "testing123",
  transfer_cart: true,
});
const cart = (token) => tool(token, "view_cart");
const add = (token, dish_id = "D0001", extra = {}) =>
  tool(token, "add_to_cart", { dish_id, ...extra });

test("Web guests can shop but cannot approve orders through chat, HTTP or MCP", async () => {
  const token = await guest();
  await add(token);
  const events = await chat(token, "yes");
  assert(
    events.some((e) => e.action === "checkout_required" && e.step === "login"),
  );
  assert(!events.some((e) => e.review));
  const client = new Client({ name: "guest-checkout", version: "1" });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL("/mcp", base), {
        requestInit: { headers: { Authorization: "Bearer " + token } },
      }),
    );
    for (const [name, args] of [
      ["preview_order", {}],
      ["place_order", { confirmation_id: "invalid" }],
    ]) {
      await assert.rejects(tool(token, name, args), /sign in/i);
      const result = await client.callTool({ name, arguments: args });
      assert(result.isError);
      assert.match(result.content[0].text, /sign in/i);
    }
  } finally {
    await client.close();
  }
  assert.equal((await cart(token)).latest_order, null);
  const grader = await fresh(profile);
  await add(grader);
  assert.ok((await tool(grader, "preview_order")).confirmation_id);
});

test("Signup transfers a guest cart once, preserves its cap and requires fresh approval", async () => {
  const source = await guest();
  await add(source, "D0001", { max_total: 400 });
  const { token } = await api(
    "signup",
    { ...credentials("new"), profile },
    source,
  );
  await assert.rejects(cart(source), /sign in/i);
  const result = await api("checkout", undefined, token);
  assert.equal(result.total, 343);
  assert.equal(result.max_total, 400);
  assert.equal(result.review, null);
  assert.equal(result.latest_order, null);
  await assert.rejects(add(token), /limit/i);
  assert.ok((await chat(token, "yes")).some((e) => e.review));
  assert.equal((await cart(token)).latest_order, null);
});

test("Failed login leaves both carts intact and successful login retains guest restrictions", async () => {
  const creds = credentials("returning");
  const { token } = await api("signup", {
    ...creds,
    profile: { ...profile, diet: "nonveg" },
  });
  const source = await guest({
    allergens: ["peanut"],
    address: "5 Other Lane",
  });
  await add(source);
  await assert.rejects(
    api("login", { ...creds, password: "wrongpass" }, source),
  );
  assert.equal((await cart(token)).total, 0);
  assert.equal((await cart(source)).total, 343);
  const login = await api("login", creds, source);
  assert.equal((await cart(login.token)).total, 343);
  await assert.rejects(add(login.token, "D0002"), /diet/);
  await assert.rejects(add(login.token, "D0010"), /allergy/);
  assert.deepEqual(await api("profile", undefined, login.token), {
    ...profile,
    diet: "nonveg",
  });
});

test("A saved account cart wins a conflict and another signed-in user's cart cannot migrate", async () => {
  const creds = credentials("saved");
  const { token } = await api("signup", { ...creds, profile });
  await add(token);
  const source = await guest();
  await add(source, "D0005");
  const login = await api("login", creds, source);
  assert.match(login.notice, /saved cart/i);
  assert.deepEqual(
    (await cart(login.token)).items.map((d) => d.id),
    ["D0001"],
  );
  const other = await api(
    "signup",
    { ...credentials("independent"), profile },
    token,
  );
  assert.equal((await cart(other.token)).total, 0);
  assert.equal((await cart(token)).total, 343);
});

test("An incompatible guest item prevents the whole transfer and preserves account safety", async () => {
  const source = await guest();
  await add(source);
  await add(source, "D0010");
  const { token, notice } = await api(
    "signup",
    {
      ...credentials("allergies"),
      profile: { ...profile, allergens: ["peanut"] },
    },
    source,
  );
  assert.match(notice, /allergy/i);
  assert.equal((await cart(token)).total, 0);
  await assert.rejects(add(token, "D0010"), /allergy/);
});

test("An address change keeps cart items and invalidates outstanding checkout approvals", async () => {
  const { token } = await api("signup", { ...credentials("address"), profile });
  await add(token);
  const events = await chat(token, "preview");
  const { review_id } = events.find((e) => e.review).review;
  const address = "22 Lake Road";
  await api("address", { address }, token, "PUT");
  await assert.rejects(
    api("chat", { review_id, message: "yes" }, token),
    /changed|expired/i,
  );
  assert.equal((await cart(token)).total, 343);
  const { confirmation_id } = await tool(token, "preview_order");
  await api("address", { address: profile.address }, token, "PUT");
  await assert.rejects(
    tool(token, "place_order", { confirmation_id }),
    /confirmation/i,
  );
  assert.equal((await cart(token)).latest_order, null);
});
