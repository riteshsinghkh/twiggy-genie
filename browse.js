import { dessertPreference } from "./restrictions.js";

// Browsing is read-only until a dish (not just a cuisine) is chosen.
const cuisineName =
  /\b(south indian|north indian|street food|chinese|biryani|healthy|seafood|desserts?)\b/;
const ordinals = [
  "first",
  "second",
  "third",
  "fourth",
  "fifth",
  "sixth",
  "seventh",
  "eighth",
];
function numberChoice(t) {
  const match = t.match(
    /^(?:(?:please|i'll (?:take|have)|i want|add|choose|pick|go with|order|select|give me|the|option|number|choice|dish|cuisine) )*#?(\d+|first|second|third|fourth|fifth|sixth|seventh|eighth)(?: one| option| please| to (?:my )?cart)*$/,
  );
  if (!match) return;
  return ordinals.includes(match[1])
    ? ordinals.indexOf(match[1])
    : Number(match[1]) - 1;
}

function cuisineOptions(restaurants) {
  const prices = new Map();
  for (const r of restaurants) {
    prices.set(
      r.cuisine,
      Math.min(prices.get(r.cuisine) ?? Infinity, r.min_price),
    );
  }
  return [...prices]
    .map(([name, min_price]) => ({ name, min_price }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function dishOption(r, d) {
  return {
    id: d.id,
    restaurant_id: r.id,
    name: d.name,
    restaurant: r.name,
    cuisine: r.cuisine,
    price: d.price,
    eta_minutes: d.eta_minutes,
  };
}

async function dishOptions(restaurants, filters, call, skip) {
  // Prefer distinct dishes across cuisines, then fill from individual menus.
  const dishes = new Map();
  const seenCuisines = new Set();
  const add = (r, d) => {
    const base = d.name.split(" (")[0];
    if (!skip.has(base) && !dishes.has(base))
      dishes.set(base, dishOption(r, d));
  };
  for (const r of restaurants) {
    if (!seenCuisines.has(r.cuisine)) add(r, r.best_match);
    seenCuisines.add(r.cuisine);
  }
  for (const r of restaurants) add(r, r.best_match);
  for (const r of restaurants) {
    if (dishes.size >= 3) break;
    const menu = await call("get_menu", { ...filters, restaurant_id: r.id });
    for (const d of menu.dishes) add(r, d);
  }
  return [...dishes.values()].slice(0, 3);
}

function clarification(send, text) {
  send({ action: "clarify" });
  return text;
}

function selectionKey(cart, p) {
  return JSON.stringify([
    cart.items,
    p.city,
    cart.max_total,
    cart.cart_diet,
    cart.exclude_desserts,
    p.diet,
    p.allergens,
  ]);
}

// A substitution needs an explicit choice. Never silently relax spending,
// dietary, time or spice constraints to fulfil an unavailable request.
export async function offerAlternatives({
  p,
  cart,
  state,
  filters,
  count,
  query,
  call,
  send,
}) {
  const ceiling = cart.max_total;
  const perItem = ceiling == null ? 100000 : Math.floor(ceiling / count);
  if (perItem < 1) return;
  const related = query?.match(/\b(chicken|paneer|mutton|egg|prawn)\b/i)?.[0];
  const search = {
    ...filters,
    max_price: perItem,
    exclude_desserts: true,
    ...(related ? { query: related } : {}),
  };
  const { restaurants } = await call("search_restaurants", search);
  const options = [];
  for (const r of restaurants) {
    const d = r.best_match;
    if (related && !d.name.toLowerCase().includes(related.toLowerCase()))
      continue;
    if (options.some((o) => o.name === d.name)) continue;
    options.push({ ...dishOption(r, d), quantity: count });
  }
  options.sort((a, b) => a.price - b.price);
  options.splice(3);
  if (!options.length) return;
  state.browse = {
    kind: "dishes",
    options,
    search,
    snapshot: selectionKey(cart, p),
    filters,
  };
  const choices = options.map((o, i) => ({
    label: i + 1 + " · " + count + " × " + o.name + " · ₹" + count * o.price,
    message: "option " + (i + 1),
  }));
  send({ action: "alternatives", options, choices });
  const lines = options.map(
    (o, i) =>
      choices[i].label + " · " + o.restaurant + " · " + o.eta_minutes + " min",
  );
  return [
    "No exact match in " +
      p.city +
      ". Nothing added. Here are savoury alternatives with the full totals.",
    ...lines,
    "Would you like one of these instead? Reply with its number.",
  ].join("\n");
}

export async function browse({
  t,
  p,
  state,
  cart,
  call,
  send,
  filters = {},
  preview,
}) {
  const previous = state.browse;
  delete state.browse;
  const text = t
    .replace(/\bsom(?:e?th(?:ing|ig|ng)|thing)\b/g, "something")
    .replace(/\bcuis(?:ine|in|ne|ene)s?\b/g, "cuisine")
    .replace(/\s+/g, " ")
    .trim();
  // Restaurant-specific requests belong to the order handler, which verifies names.
  if (/\bfrom\s+.+\d+/.test(text)) return null;
  if (/^(?:option|choice|number|dish)\s*#?$/.test(text)) {
    if (previous) state.browse = previous;
    return clarification(
      send,
      previous
        ? "Which number would you like from the list?"
        : "Would you like to see dishes or cuisines?",
    );
  }
  const number = numberChoice(text);
  const answer = text
    .replace(/^(?:i want|give me|i'll take) /, "")
    .replace(/ please$/, "");
  const selected =
    number === undefined
      ? previous?.options.find((o) => o.name.toLowerCase() === answer)
      : previous?.options[number];
  if (number !== undefined && !selected) {
    if (previous) state.browse = previous;
    return clarification(
      send,
      previous
        ? "Which option would you like? Choose a number from 1 to " +
            previous.options.length +
            "."
        : "Which dish or cuisine would you like to see?",
    );
  }
  const preference = dessertPreference(text);
  const cuisine = (
    preference === "exclude" ? text.replace(/\bdesserts?\b/g, "") : text
  ).match(cuisineName)?.[1];
  const cuisineList =
    /\bcuisine\b|\b(types|kinds) of food\b/.test(text) && !cuisine;
  const vague =
    /\b(?:something|anything|kuch) (?:good|nice|tasty|delicious|yummy|accha|acha)\b/.test(
      text,
    );
  const suggestions =
    /\b(?:suggest(?:ions?)?|recommend(?:ations?)?|browse|options?|choices?|show me|what(?:'s| is) available|what can i (?:get|eat))\b/.test(
      text,
    );
  const more =
    /^(?:show me |give me )?(?:more|more options|other options|something else|what else|anything else)$/.test(
      text,
    );
  const byCuisine =
    selected && previous.kind === "cuisines" ? selected.name : cuisine;
  const cuisineRequest =
    cuisine &&
    (/\bcuisine\b/.test(text) ||
      text
        .replace(/^(?:show me|give me|i want|how about) /, "")
        .replace(/ please$/, "") === cuisine);
  const refine =
    previous &&
    /^(?:make it )?(?:spicy|mild|less spicy|not spicy|vegetarian|veg|jain|no peanuts|gluten free|dairy free)$/.test(
      text,
    );
  const genericMeal =
    /^(?:i want |give me |get me )?(?:some )?(?:food|something to eat|a meal)$/.test(
      text,
    );
  const openBudgetRequest =
    /^(?:(?:i want|give me|get me|suggest|find me) )?(?:something|anything|food|a meal) (?:within|under|below|up to|for|at most)\s*(?:₹|rs\.?|inr)?\s*\d+(?:\s*(?:rupees|rs|inr))?(?: please)?$/.test(
      text,
    );
  if (
    !selected &&
    !openBudgetRequest &&
    !cuisineList &&
    !suggestions &&
    !more &&
    !cuisineRequest &&
    !refine &&
    !genericMeal &&
    preference !== "exclude" &&
    !vague
  )
    return null;
  if (
    !selected &&
    /^(?:swap|replace|remove|delete|drop|make it (?:two|three|\d+))\b/.test(
      text,
    )
  )
    return null;
  const limit = cart.max_total ?? filters.max_price ?? p.budget;
  const remaining = limit - cart.total;
  if (
    vague &&
    !suggestions &&
    !previous &&
    cart.max_total == null &&
    filters.max_price == null &&
    preference !== "exclude"
  ) {
    return clarification(
      send,
      "Would you like to see available cuisines, or should I suggest a few meals within ₹" +
        limit +
        "?",
    );
  }
  if (remaining < 1 && !selected?.quantity) {
    send({ action: "refuse" });
    return (
      "There’s no room left in your ₹" +
      limit +
      " budget. Remove a dish or clear the cart to see new options."
    );
  }

  const snapshot = selectionKey(cart, p);
  if (selected && previous.kind === "dishes") {
    if (snapshot !== previous.snapshot)
      return clarification(
        send,
        "Your cart or preferences changed. Would you like fresh options?",
      );
    const menu = await call("get_menu", {
      ...previous.search,
      restaurant_id: selected.restaurant_id,
    });
    const item = menu.dishes.find((d) => d.id === selected.id);
    if (
      !menu.restaurant.is_open ||
      !item ||
      item.price !== selected.price ||
      item.price * (selected.quantity ?? 1) >
        (selected.quantity && cart.max_total == null ? Infinity : remaining)
    ) {
      return clarification(
        send,
        "That option is no longer available within your preferences. Would you like new suggestions?",
      );
    }
    await call("add_to_cart", {
      dish_id: item.id,
      restaurant_id: item.restaurant_id,
      quantity: selected.quantity ?? 1,
      allow_budget_review: true,
      ...(cart.max_total != null ? { max_total: cart.max_total } : {}),
    });
    state.filters = { ...previous.filters };
    return preview();
  }

  const carried = previous?.filters ?? {};
  const active = { ...carried, ...filters };
  if (!cart.exclude_desserts) delete active.exclude_desserts;
  if (filters.min_spice != null) delete active.max_spice;
  if (filters.max_spice != null) delete active.min_spice;
  const search = { ...active, max_price: remaining };
  if (suggestions && !cuisineList) {
    const dish = text.match(
      /\b(?:(?:paneer|chicken|egg|mutton|veg) biryani|masala dosa|dosa|idli|noodles|paneer|paratha|thali|salad|sandwich|pizza|burger|brownie|rasmalai|chaat|sambar|fried rice)\b/,
    )?.[0];
    if (dish) search.query = dish;
    if ((dish === "rasmalai" || dish === "brownie") && !cart.exclude_desserts)
      search.cuisine = "Desserts";
  }
  const chosen =
    byCuisine ?? (more || refine ? previous?.search.cuisine : undefined);
  if (cuisineList) delete search.cuisine;
  else if (chosen) search.cuisine = chosen;
  if (!cuisineList && preference === "only" && !cart.exclude_desserts)
    search.cuisine = "Desserts";
  if (!cuisineList && !/dessert/i.test(search.cuisine ?? ""))
    search.exclude_desserts = true;
  if (cart.exclude_desserts || preference === "exclude")
    search.exclude_desserts = true;

  const result = await call("search_restaurants", search);
  const available = result.restaurants.filter(
    (r) => !cart.items.length || cart.items[0].restaurant_id === r.id,
  );
  const kind = cuisineList ? "cuisines" : "dishes";
  const correcting = preference === "exclude" && previous?.kind === "dishes";
  const skip = new Set(
    (more || correcting) && previous?.kind === "dishes"
      ? previous.options.map((o) => o.name.split(" (")[0])
      : [],
  );
  let options = cuisineList
    ? cuisineOptions(available)
    : await dishOptions(available, search, call, skip);
  if (correcting && options.length === 0)
    options = await dishOptions(available, search, call, new Set());
  if (!options.length) {
    if (cart.items.length)
      return clarification(
        send,
        "I couldn’t find a match at " +
          cart.restaurant +
          " with ₹" +
          remaining +
          " left. Say “clear cart” to browse other restaurants. Which dish should I look for here?",
      );
    send({ action: "refuse" });
    return (
      "I couldn’t find " +
      (more ? "more " : "") +
      (search.cuisine ?? "food") +
      " options within ₹" +
      remaining +
      " in " +
      p.city +
      " that match your preferences. Try another cuisine or adjust your limits."
    );
  }
  state.browse = { kind, options, snapshot, search, filters: active };
  const choices = options.map((o, i) => ({
    label: i + 1 + " · " + o.name,
    message: "option " + (i + 1),
  }));
  send({ action: "browse", kind, max_total: limit, options, choices });
  const lines = options.map(
    (o, i) =>
      i +
      1 +
      ". " +
      o.name +
      (cuisineList
        ? " · from ₹" + o.min_price
        : " · ₹" + o.price + " · " + o.eta_minutes + " min · " + o.restaurant),
  );
  const heading = cuisineList
    ? "Available cuisines in " + p.city
    : search.cuisine
      ? search.cuisine + " options"
      : "Savoury options";
  const budget = cart.total
    ? " with ₹" + remaining + " left in your ₹" + limit + " budget"
    : " within ₹" + limit;
  const prompt = cuisineList
    ? "Which cuisine should I show? Reply with a name or number."
    : "Which dish should I add? Reply with a number, or ask for cuisines.";
  const intro =
    preference === "exclude" ? "Got it, I’ll leave out sweets. " : "";
  return [intro + heading + budget, ...lines, prompt].join("\n");
}
