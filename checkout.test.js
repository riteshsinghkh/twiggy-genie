import { test, after } from "node:test";
import assert from "node:assert/strict";
import { fresh, chat, tool, api, base, server } from "./harness.js";

after(() => server.close());

async function guest(quantity = 1) {
  const token = await fresh({
    city: "Bengaluru",
    diet: "veg",
    allergens: [],
    budget: 5000,
  });
  await tool(token, "add_to_cart", { dish_id: "D0001", quantity });
  return token;
}
const orders = async (token) => (await api("orders", undefined, token)).orders;
const click = (token, review_id, message = "yes") =>
  api("chat", { message, review_id }, token);

function review(events) {
  const card = events.find((event) => event.action === "preview")?.review;
  assert(card?.review_id && typeof card.review_id === "string");
  assert(card.expires_at > Date.now());
  assert.doesNotMatch(JSON.stringify(events), /confirmation_id/);
  return card;
}

async function rejectClick(token, review_id) {
  const res = await fetch(base + "/api/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    body: JSON.stringify({ message: "yes", review_id }),
  });
  assert.equal(res.status, 400, await res.text());
}

test("Order review belongs to one session and is separate from the MCP confirmation", async () => {
  const owner = await guest();
  const other = await guest();
  const card = review(await chat(owner, "preview"));
  assert.equal(card.total, 343);
  assert.equal(card.items[0].id, "D0001");
  assert.equal(card.city, "Bengaluru");
  assert.equal(card.address, (await api("profile", undefined, owner)).address);
  await assert.rejects(
    tool(owner, "place_order", { confirmation_id: card.review_id }),
  );
  await chat(other, "preview");
  await rejectClick(other, card.review_id);
  assert.deepEqual(await orders(owner), []);
  const placed = await click(owner, card.review_id);
  assert(placed.some((e) => e.action === "placed"));
  await rejectClick(owner, card.review_id);
  const history = await orders(owner);
  assert.equal(history.length, 1);
  assert.equal(history[0].total, 343);
  assert.equal(
    history[0].order_id,
    (await tool(owner, "view_cart")).latest_order.order_id,
  );
  assert.deepEqual(await orders(other), []);
});

test("A superseded or declined review cannot approve another checkout", async () => {
  const token = await guest();
  const first = review(await chat(token, "preview"));
  const next = review(await chat(token, "preview"));
  assert.notEqual(first.review_id, next.review_id);
  await rejectClick(token, first.review_id);
  await click(token, next.review_id, "no");
  await rejectClick(token, next.review_id);
  assert.deepEqual(await orders(token), []);
  assert.equal((await tool(token, "view_cart")).total, 343);
});

test("A repeated click on the first review cannot replace the second approval above ₹2,000", async () => {
  const token = await guest(7);
  const first = review(await chat(token, "preview"));
  assert.equal(first.total, 2401);
  assert.equal(first.requires_second_confirmation, true);
  const second = review(await click(token, first.review_id));
  assert.equal(second.second, true);
  assert.equal(second.total, first.total);
  assert.notEqual(second.review_id, first.review_id);
  await rejectClick(token, first.review_id);
  assert.deepEqual(await orders(token), []);
  await click(token, second.review_id);
  assert.deepEqual(
    (await orders(token)).map((o) => o.total),
    [2401],
  );
});

test("Typed approval in a stale browser tab cannot authorize a newer review", async () => {
  const token = await guest();
  const first = review(await chat(token, "preview"));
  const second = review(await chat(token, "preview"));
  for (const visible_review of [first.review_id, null]) {
    await assert.rejects(
      api("chat", { message: "Yes!", visible_review }, token),
      /changed or expired/,
    );
  }
  assert.deepEqual(await orders(token), []);
  const events = await api(
    "chat",
    { message: "go ahead", visible_review: second.review_id },
    token,
  );
  assert.ok(events.some((e) => e.action === "placed"));
});
