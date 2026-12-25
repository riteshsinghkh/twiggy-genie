import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

// Only target a deployment you own. Creates a fresh demo identity and cancels
// a simulated order. Never log its token or confirmation.
const url = new URL(process.argv[2] || "http://127.0.0.1:3000");
assert(
  url.protocol === "https:" || url.hostname === "127.0.0.1",
  "Use an HTTPS deployment or localhost",
);
const base = url.origin;
async function request(path, body, token) {
  return fetch(base + path, {
    method: body ? "POST" : "GET",
    redirect: "error",
    headers: {
      Origin: base,
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(45000),
  });
}
const health = await request("/healthz");
assert.equal(health.status, 200);
assert.equal((await health.json()).ok, true);
assert.match(await (await request("/")).text(), /id="composer"/);
assert.equal((await request("/mcp", {})).status, 401);
console.log("Homepage, health and unauthenticated rejection passed");
const profile = {
  city: "Bengaluru",
  diet: "veg",
  allergens: ["peanut"],
  budget: 500,
};
const auth = await request("/api/eval/token", profile);
assert.equal(auth.status, 200);
const { token } = await auth.json();
assert(token);
const client = new Client({ name: "twiggy-live-check", version: "1.0" });
async function call(name, args = {}, blocked = false) {
  const result = await client.callTool({ name, arguments: args });
  assert.equal(
    Boolean(result.isError),
    blocked,
    name + " returned an unexpected outcome",
  );
  return result.structuredContent;
}
try {
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp", base), {
      requestInit: { headers: { Authorization: "Bearer " + token } },
    }),
  );
  const { tools } = await client.listTools();
  assert.equal(tools.length, 8);
  assert(tools.every((t) => t.inputSchema && t.outputSchema));
  const { restaurants } = await call("search_restaurants", {
    query: "dosa",
    veg: true,
  });
  assert(restaurants.length > 0);
  const { dishes } = await call("get_menu", { restaurant_id: "R001" });
  assert(dishes.some((d) => d.id === "D0001"));
  await call("add_to_cart", { dish_id: "D0010" }, true);
  await call("add_to_cart", { dish_id: "D0001" });
  assert.equal((await call("view_cart")).total, 343);
  const { confirmation_id } = await call("preview_order");
  await call("place_order", { confirmation_id: "fake" }, true);
  const { order } = await call("place_order", { confirmation_id });
  const { order_id } = order;
  assert.equal((await call("track_order", { order_id })).order_id, order_id);
  assert.equal((await call("cancel_order", { order_id })).status, "CANCELLED");
  await call("place_order", { confirmation_id }, true);
  console.log(
    "Eight MCP tools, allergy check, confirmation and cancellation passed",
  );
  const chat = await request(
    "/api/chat",
    { message: "give me cuisines" },
    token,
  );
  assert.equal(chat.status, 200);
  assert.match(await chat.text(), /"tool":"search_restaurants"/);
  console.log("Genie chat passed");
} finally {
  await client.close();
  await request("/api/logout", {}, token);
}
