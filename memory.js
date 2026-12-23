// Each candidate represents one complete past basket, never a partial order.
// History is newest first so equal counts resolve to the most recent purchase.
export function repeatIntent(text) {
  if (/\b(?:cancel|track|status|remove|delete|stop)\b/.test(text)) return;
  if (
    /\b(?:usual|regular order|what i normally (?:eat|get|order))\b/.test(text)
  )
    return "usual";
  if (
    /\b(?:re-?order|repeat that order|(?:repeat|same as|order) (?:my |the )?(?:last|previous) (?:order|meal)|same as (?:the )?last time|order (?:it|that|my last meal) again)\b/.test(
      text,
    )
  )
    return "last";
}

export async function repeatOrder({
  kind,
  t,
  cart,
  filters,
  call,
  preview,
  ask,
  refuse,
  send,
}) {
  if (cart.items.length)
    return ask(
      "Your cart already has items. Say “clear cart” before repeating a past order.",
    );
  const requested = t
    .match(/\bfrom (.+?)(?=,| under | within | below | please|$)/)?.[1]
    .trim();
  const normalize = (s) =>
    s
      .toLowerCase()
      .replace(/['’]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const history = cart.recent_orders.filter(
    (o) => !requested || normalize(o.restaurant) === normalize(requested),
  );
  if (!history.length)
    return ask(
      "I couldn’t find a past order" +
        (requested ? " from that restaurant" : "") +
        " to repeat. What would you like instead?",
    );
  const counts = new Map();
  for (const order of history) {
    const key = order.items
      .map((i) => i.id + ":" + i.quantity)
      .sort()
      .join(",");
    if (!counts.has(key)) counts.set(key, { order, count: 0 });
    counts.get(key).count++;
  }
  const candidates = [...counts.values()];
  if (kind === "usual") candidates.sort((a, b) => b.count - a.count);
  else candidates.splice(1);
  const menus = new Map();
  for (const { order, count } of candidates) {
    if (order.items.length > 10) continue;
    const restaurant_id = order.items[0].restaurant_id;
    if (!menus.has(restaurant_id))
      menus.set(
        restaurant_id,
        await call("get_menu", {
          ...filters,
          restaurant_id,
          max_price: cart.max_total ?? 100000,
        }),
      );
    const menu = menus.get(restaurant_id);
    if (!menu.restaurant.is_open) continue;
    const items = order.items.map((i) => ({
      dish: menu.dishes.find((d) => d.id === i.id),
      quantity: i.quantity,
    }));
    if (items.some((i) => !i.dish)) continue;
    const total = items.reduce((sum, i) => sum + i.dish.price * i.quantity, 0);
    if (total > (cart.max_total ?? Infinity)) continue;
    const [first, ...additional_items] = items.map((i) => ({
      dish_id: i.dish.id,
      quantity: i.quantity,
    }));
    await call("add_to_cart", {
      ...first,
      restaurant_id,
      additional_items,
      allow_budget_review: true,
    });
    send({
      text:
        (kind === "last"
          ? "Your last order"
          : count > 1
            ? "You’ve ordered this meal " + count + " times"
            : "A previous meal") +
        " from " +
        order.restaurant +
        ". I checked today’s menu and prices. ",
    });
    return preview();
  }
  return refuse(
    "I can’t repeat that meal with the current menu and your restrictions. Your cart is unchanged.",
  );
}
