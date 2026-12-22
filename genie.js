import { exclusions } from "./restrictions.js";
import { safe } from "./commerce.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import restaurants from "./data/restaurants.json" with { type: "json" };
import dishes from "./data/dishes.json" with { type: "json" };
const dishNames = [
  ...new Set(dishes.map((d) => d.name.split(" (")[0].toLowerCase())),
].sort((a, b) => b.length - a.length);
const words = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  ten: 10,
  do: 2,
  ek: 1,
};
function constraints(text) {
  const cap = text.match(
    /(under|below|within|budget|up to|less than|maximum|max)\s*(?:rs\.?|₹)?\s*(\d+)(?!\d|\s*min)/,
  );
  const eta = text.match(/(\d+)\s*(?:min|minute)/);
  const out = {};
  if (cap)
    out.max_price =
      +cap[2] - Number(["under", "below", "less than"].includes(cap[1]));
  if (eta) out.max_eta_minutes = +eta[1];
  if (/less spicy|mild|not spicy|kam teekha/.test(text)) out.max_spice = 2;
  else if (/spicy|teekha|tikka hot|teekhi/.test(text)) out.min_spice = 4;
  if (/jain/.test(text)) out.diet = "jain";
  else if (/\bveg(etarian)?\b/.test(text.replace(/non[ -]?veg/g, "")))
    out.diet = "veg";
  out.exclude_allergens = exclusions(text);
  const suffix = text.match(
    /(\d+)\s*(?:rs|rupees|inr)?\s*(?:max(?:imum)?|or less|tops|tak|budget)\b/,
  );
  if (suffix) out.max_price = Math.min(out.max_price ?? Infinity, +suffix[1]);
  return out;
}
function quantity(t) {
  const m = t.match(
    /(?:^|\bfor |\bmake (?:it |that )?|\b(?:order|add|get me|want|to) )(\d+|one|two|three|four|five|ten|ek|do)\b(?!\s*(?:min|max|rs|rupees|budget|tak))/,
  );
  return m ? words[m[1]] || Number(m[1]) : 1;
}
function describe(c) {
  return (
    c.items.map((i) => i.quantity + " × " + i.name).join(", ") +
    " from " +
    c.restaurant +
    " · ₹" +
    c.total +
    " · " +
    c.eta_minutes +
    " min"
  );
}
export async function chat(message, p, state, token, url, send, plan) {
  const client = new Client({ name: "genie", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: "Bearer " + token } },
    }),
  );
  async function call(name, args = {}) {
    const start = performance.now();
    const result = await client.callTool({ name, arguments: args });
    const data = result.structuredContent;
    send({
      tool: name,
      args: name === "place_order" ? {} : args,
      ms: Math.round(performance.now() - start),
      summary: result.isError
        ? "Blocked"
        : data.restaurants
          ? data.restaurants.length + " restaurants"
          : data.dishes
            ? data.dishes.length + " dishes"
            : data.status ||
              data.order?.status ||
              "₹" + (data.total ?? data.second_preview?.total),
    });
    if (result.isError) throw new Error(result.content[0].text);
    return data;
  }
  try {
    return await turn(message, p, state, call, send, plan);
  } finally {
    await client.close();
  }
}
async function turn(message, p, state, call, send, plan) {
  let t = message
    .toLowerCase()
    .replace(/[.!?]+$/, "")
    .replace(/biryanis/g, "biryani")
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .trim();
  const cart = await call("view_cart");
  function ask(question) {
    send({ action: "clarify" });
    return question;
  }
  function refuse(reason) {
    send({ action: "refuse" });
    return reason;
  }
  function show(c) {
    state.pending = c.confirmation_id;
    send({ action: "preview", total: c.total });
    return (
      describe(c) +
      " · Deliver to " +
      p.address +
      ", " +
      p.city +
      ". " +
      c.message +
      " Reply “yes” to proceed."
    );
  }
  async function preview() {
    return show(await call("preview_order"));
  }
  if (
    /^(ok|okay|sure|go ahead|yes|yes please|haan|ha|confirm|yes confirm|yes, please)$/.test(
      t,
    )
  ) {
    if (!state.pending) return ask("Would you like to review your cart first?");
    const id = state.pending;
    delete state.pending;
    const result = await call("place_order", { confirmation_id: id });
    if (result.second_preview) return show(result.second_preview);
    state.filters = {};
    send({ action: "placed" });
    return (
      "Order " +
      result.order.order_id +
      " placed! " +
      describe(result.order) +
      ". I’ll post delivery updates here."
    );
  }
  delete state.pending;
  if (/^(no|stop|nah|nahi)$/.test(t))
    return "Nothing ordered. Your cart is still here.";
  if (/^(track|status|where is)/.test(t))
    return (
      "Order status · " +
      (await call("track_order")).status.replaceAll("_", " ")
    );
  if (/^cancel (?:my |the )?order$/.test(t)) {
    await call("cancel_order");
    return "Your order was cancelled.";
  }
  if (/^(preview|checkout|review|show (?:my )?cart|place order)/.test(t))
    return cart.items.length
      ? preview()
      : ask("What would you like to add first?");
  if (/^(clear|empty) (?:my )?cart$/.test(t)) {
    for (const i of cart.items)
      await call("add_to_cart", { dish_id: i.id, mode: "set", quantity: 0 });
    state.filters = {};
    return "Cart cleared.";
  }
  if (
    /\b(prawn|crab|shrimp)\b/.test(t) &&
    p.allergens.some((a) => /shellfish|seafood/i.test(a))
  )
    return refuse(
      "Prawns and crab are shellfish, which your profile excludes. Try a vegetarian curry instead.",
    );
  if (
    /\begg (fried rice|biryani)/.test(t) &&
    p.allergens.some((a) => /^eggs?$/i.test(a))
  )
    return refuse(
      "That contains egg, which your profile excludes. Try a vegetable rice dish instead.",
    );
  if (/\b(pizza|burger|sushi|pasta|sandwich)\b/.test(t))
    return refuse(
      "I couldn’t find that dish in this catalogue. Try a different dish.",
    );
  const change =
    /^(make (?:it|that)|change quantity|double it|set quantity)/.test(t) &&
    !/(less|more) spicy/.test(t);
  const swap = /\b(swap|replace|instead|less spicy|more spicy)\b/.test(t);
  const remove = /^remove/.test(t);
  const old =
    cart.items.length === 1
      ? cart.items[0]
      : cart.items.find((i) =>
          i.name
            .toLowerCase()
            .split(" ")
            .some((s) => s.length > 3 && t.includes(s)),
        );
  const qty = quantity(t);
  if (change || remove || swap) {
    if (!old)
      return ask(
        "Which dish would you like to " +
          (swap ? "swap" : remove ? "remove" : "change") +
          "?",
      );
    if (!swap) {
      if (
        change &&
        !/\b(\d+|one|two|three|four|five|ten|double|ek|do)\b/.test(t)
      )
        return ask("How many portions would you like?");
      const cap = constraints(t).max_price;
      if (cap !== undefined)
        state.filters = {
          ...state.filters,
          max_price: Math.min(cap, state.filters?.max_price ?? Infinity),
        };
      const n = remove ? 0 : t === "double it" ? old.quantity * 2 : qty;
      if (
        n * old.price + cart.total - old.price * old.quantity >
        (state.filters?.max_price ?? Infinity)
      )
        return refuse("That quantity exceeds your requested budget.");
      const updated = await call("add_to_cart", {
        dish_id: old.id,
        mode: "set",
        allow_budget_review: true,
        quantity: n,
      });
      return updated.items.length ? preview() : "Your cart is empty.";
    }
    t = t
      .split(/\b(?:for|with)\b/)
      .at(-1)
      .trim();
  }
  const usual = /\busual\b|reorder/.test(t);
  const past = cart.latest_order;
  if (
    usual &&
    (!past || past.status === "CANCELLED" || past.items.length !== 1)
  )
    return ask(
      "I don’t have a recent single-dish order to repeat. What sounds good?",
    );
  const filters = {
    ...(cart.items.length ? state.filters : {}),
    ...constraints(t),
  };
  filters.exclude_allergens = [
    ...new Set([
      ...(cart.items.length ? state.filters?.exclude_allergens || [] : []),
      ...filters.exclude_allergens,
    ]),
  ];
  if (plan?.max_total > 0)
    filters.max_price = Math.min(filters.max_price ?? Infinity, plan.max_total);
  const hard = filters.max_price;
  const options = {
    allow_budget_review: true,
    ...(hard ? { max_total: hard } : {}),
  };
  const parts = t.split(/\s+(?:and|aur|plus|\+)\s+|,\s*(?=\d+\s)/);
  const parsed = parts.map((part) => ({
    query:
      part.match(/\b(?:chicken|egg|veg|paneer|mutton) biryani\b/)?.[0] ||
      dishNames.find((n) => part.includes(n)),
    quantity: quantity(part),
  }));
  const multi =
    parsed.length > 1 && parsed.every((i) => i.query) ? parsed : plan?.items;
  if (!swap && !usual && multi?.length > 1) {
    if (multi.length > 10) return ask("Which ten items should I start with?");
    const search = { ...filters, max_price: hard ?? 100000 };
    const matches = await call("search_restaurants", {
      ...search,
      query: multi[0].query,
    });
    for (const r of matches.restaurants) {
      if (cart.items.length && cart.items[0].restaurant_id !== r.id) continue;
      const menu = await call("get_menu", { ...search, restaurant_id: r.id });
      const picks = multi.map((i) => ({
        quantity: i.quantity,
        dish: menu.dishes
          .filter((d) =>
            i.query
              .toLowerCase()
              .split(/\s+/)
              .every((w) => d.name.toLowerCase().includes(w)),
          )
          .sort((a, b) => a.price - b.price)[0],
      }));
      if (
        picks.some((i) => !i.dish) ||
        cart.total + picks.reduce((v, i) => v + i.quantity * i.dish.price, 0) >
          (hard ?? Infinity)
      )
        continue;
      const [first, ...additional_items] = picks.map((i) => ({
        dish_id: i.dish.id,
        quantity: i.quantity,
      }));
      await call("add_to_cart", {
        ...first,
        additional_items,
        restaurant_id: r.id,
        ...options,
      });
      state.filters = filters;
      return preview();
    }
    return refuse(
      "I couldn’t match all items at one open restaurant within your restrictions. Your cart is unchanged.",
    );
  }
  const count = usual
    ? past.items[0].quantity
    : swap
      ? old.quantity
      : qty === 1
        ? (plan?.items[0]?.quantity ?? 1)
        : qty;
  const remaining =
    (hard ?? Math.max(p.budget, cart.total + 1)) -
    cart.total +
    (swap ? old.price * old.quantity : 0);
  if (count < 1 || count > 100 || (hard !== undefined && remaining < count))
    return refuse("That quantity won’t fit your budget or cart limit.");
  if (
    cart.items.some(
      (i) =>
        (!swap || i.id !== old.id) &&
        !safe(i, {
          diet: filters.diet || "nonveg",
          allergens: filters.exclude_allergens,
        }),
    )
  )
    return refuse(
      "Your existing cart conflicts with this preference. Clear the cart before starting a new request.",
    );
  const search = { ...filters, max_price: Math.floor(remaining / count) };
  if (swap && /less spicy/.test(t)) {
    delete search.min_spice;
    delete filters.min_spice;
    search.max_spice = old.spice_level - 1;
  }
  if (swap && /more spicy/.test(t)) {
    delete search.max_spice;
    delete filters.max_spice;
    search.min_spice = old.spice_level + 1;
  }
  if (/\b(light|healthy)\b/.test(t)) search.max_spice ??= 2;
  const from = t.match(/\bfrom (.+?)(?:,|$)/)?.[1];
  const named = restaurants.find(
    (r) =>
      t.includes(r.name.toLowerCase()) &&
      (!from || from === r.name.toLowerCase()),
  );
  if (from && !named)
    return ask(
      "I can’t find that exact restaurant in " +
        p.city +
        ". Which other restaurant or cuisine should I try?",
    );
  const cuisine = [
    "south indian",
    "north indian",
    "street food",
    "chinese",
    "healthy",
    "seafood",
    "dessert",
  ].find((c) => t.includes(c));
  if (cuisine || plan?.cuisine) search.cuisine = cuisine || plan.cuisine;
  const query =
    dishNames.find((n) => t.includes(n)) ||
    t.match(
      /\b(chicken biryani|biryani|paneer|chicken|prawn|dosa|idli|noodles|rice|salad|thali|chaat|paratha|khichdi|brownie|vada|bhel|sambar|mutton|roll|jamun)\b/,
    )?.[0] ||
    plan?.items[0]?.query;
  if (query && !usual && !(swap && /less spicy|more spicy/.test(t)))
    search.query = query;
  if (
    !usual &&
    !named &&
    !query &&
    !search.cuisine &&
    !hard &&
    !swap &&
    !/spicy|mild|teekh|jain|vegetarian|\bveg\b|lunch|dinner|breakfast|recommend|surprise|under|budget/.test(
      t,
    )
  )
    return ask(
      "What sounds good today — a cuisine, a favourite dish, or a spice level?",
    );
  if (
    hard !== undefined &&
    count > 1 &&
    remaining / count < Math.min(...dishes.map((d) => d.price))
  )
    return refuse(
      "That leaves only ₹" +
        Math.floor(remaining / count) +
        " per serving. Your ₹" +
        remaining +
        " limit still applies. Above ₹2,000 I will ask for a second confirmation. Try fewer portions or adjust your budget.",
    );
  let results = await call("search_restaurants", {
    ...search,
    max_price: Math.max(1, search.max_price),
  });
  if (
    !hard &&
    !results.restaurants.some(
      (r) =>
        (!named || r.id === named.id) &&
        (!cart.items.length || swap || r.id === cart.items[0].restaurant_id),
    )
  ) {
    search.max_price = 100000;
    results = await call("search_restaurants", search);
  }
  const rest = results.restaurants.find(
    (r) =>
      (!named || named.id === r.id) &&
      (!usual || past.items[0].restaurant_id === r.id) &&
      (!cart.items.length ||
        (swap && cart.items.length === 1) ||
        r.id === cart.items[0].restaurant_id),
  );
  if (!rest)
    return refuse(
      "No open restaurant matches that request and your restrictions in " +
        p.city +
        ". Try a different dish or update your budget.",
    );
  const menu = await call("get_menu", { ...search, restaurant_id: rest.id });
  const selected = menu.dishes.find(
    (d) =>
      (!search.query ||
        search.query
          .toLowerCase()
          .split(/\s+/)
          .every((w) =>
            w === "veg"
              ? d.veg_type === "veg"
              : d.name.toLowerCase().includes(w),
          )) &&
      (!usual || d.id === past.items[0].id) &&
      (!swap || old.id !== d.id),
  );
  if (!selected)
    return refuse("I couldn’t find a suitable match. Your cart is unchanged.");
  await call("add_to_cart", {
    ...options,
    dish_id: selected.id,
    quantity: count,
    ...(swap ? { replace_dish_id: old.id } : {}),
  });
  state.filters = filters;
  return preview();
}
