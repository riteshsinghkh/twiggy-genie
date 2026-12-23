import { repeatIntent, repeatOrder } from "./memory.js";
import { browse, offerAlternatives } from "./browse.js";
import {
  exclusions,
  priceLimit,
  dietRequest,
  etaLimit,
  dessertPreference,
} from "./restrictions.js";
import { safe, secret } from "./commerce.js";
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
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  do: 2,
  ek: 1,
};
function constraints(text) {
  const eta = etaLimit(text);
  const out = {};
  const cap = priceLimit(text);
  if (cap !== undefined) out.max_price = cap;
  if (eta) out.max_eta_minutes = eta;
  if (/less spicy|mild|not spicy|kam teekha/.test(text)) out.max_spice = 2;
  else if (/spicy|teekha|tikka hot|teekhi/.test(text)) out.min_spice = 4;
  const diet = dietRequest(text);
  if (diet) out.diet = diet;
  out.exclude_allergens = exclusions(text);
  return out;
}
function dishQuery(text) {
  return (
    dishNames.find((n) => text.includes(n)) ||
    text.match(
      /\b(chicken biryani|biryani|paneer|chicken|prawn|dosa|idli|noodles|rice|salad|thali|chaat|paratha|khichdi|brownie|vada|bhel|sambar|mutton|roll|jamun)\b/,
    )?.[0]
  );
}
function portions(text) {
  const value = text
    .trim()
    .toLowerCase()
    .replace(/^(?:make it |just |only )/, "")
    .replace(/(?: portions?| servings?| please)+$/, "");
  if (/^\d+$/.test(value)) return Number(value);
  if (Object.hasOwn(words, value)) return words[value];
}
function quantity(t) {
  // Never use a price, time or ceiling as a serving count.
  t = t.replace(
    /\b(?:up to|limit(?: is)?|budget(?: is)?|at most|no more than|under|below|within|less than|maximum|max)\s*(?:rs\.?|₹|inr)?\s*\d+/g,
    "",
  );
  const m =
    t.match(
      /^(?:make|set|change|update|increase|reduce)\b.*?\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|ek|do)\b(?!\s*(?:min|max|rs|rupees|budget|tak))/,
    ) ||
    t.match(
      /(?:^|\bfor |\bmake (?:it |that )?|\b(?:order|add|get me|want|to) )(\d+|one|two|three|four|five|six|seven|eight|nine|ten|ek|do)\b(?!\s*(?:min|max|rs|rupees|budget|tak))/,
    );
  return m ? words[m[1]] || Number(m[1]) : 1;
}
// Require all identifying words to match the same line. A shared name
// (e.g. "biryani") is insufficient when several candidates remain.
function editTarget(text, items) {
  const target = text.split(/\b(?:for|with|instead of)\b/)[0];
  const tokens = target.toLowerCase().match(/[a-z0-9]+/g) || [];
  const ignore = new Set(
    "please can you would could i like want remove delete drop take out from my cart order the a an this that it dish item one two three four five six seven eight nine ten portions serving servings quantity to of change set make update reduce increase double replace swap less more spicy instead and ek do".split(
      " ",
    ),
  );
  const terms = tokens.filter((w) => !ignore.has(w) && !/^\d+$/.test(w));
  if (!terms.length) return items.length === 1 ? items[0] : undefined;
  const matches = items.filter((item) => {
    const words = item.name.toLowerCase().match(/[a-z0-9]+/g);
    return terms.every((w) => words.includes(w) || item.id.toLowerCase() === w);
  });
  return matches.length === 1 ? matches[0] : undefined;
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
    send({ running: name });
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
export function isApproval(message) {
  return /^(ok|okay|sure|go ahead|yes|yes please|haan|ha|confirm|yes confirm|yes, please)$/i.test(
    message
      .trim()
      .replace(/[.!?]+$/, "")
      .trim(),
  );
}
async function turn(message, p, state, call, send, plan) {
  let t = message
    .toLowerCase()
    .replace(/[.!?]+$/, "")
    .replaceAll("’", "'")
    .replace(
      /\b(biryani|dosa|idli|roll|paratha|thali|salad|brownie|vada|jamun)s\b/g,
      "$1",
    )
    .replace(
      /^(?:actually[ ,]+|please |(?:can|could|would) you (?:please )?)+/,
      "",
    )
    .replace(
      /^(?:i(?:'d| would) like (?:to order )?|can i (?:have|get) |could i (?:have|get) |get me |give me )(?=\d+ |one |two |three |four |five |six |seven |eight |nine |ten )/,
      "",
    )
    .replace(/^make (?:it|that) (\w+) instead$/, "make it $1")
    .replace(/\b(?:milder|less hot)\b/g, "less spicy")
    .replace(/\b(?:spicier|hotter)\b/g, "more spicy")
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .trim();
  const repeat = repeatIntent(t);
  const cart = await call("view_cart", repeat ? { include_history: true } : {});
  if (!cart.items.length) state.filters = {};
  if (state.filters) delete state.filters.max_price;
  // Choices expire on the next command. Only a current, unmodified cart can
  // accept a response to a quantity or item clarification.
  if (
    /^(?:ok|okay|sure|go ahead|yes|haan|ha|confirm|no|stop|nah|nahi|preview|checkout|review|show (?:my )?cart|place order|clear|empty|track|status|cancel order)\b/.test(
      t,
    ) &&
    !/^no (?!$)/.test(t)
  )
    delete state.browse;
  const followup = state.edit;
  delete state.edit;
  if (
    followup?.quantityId &&
    followup.snapshot === JSON.stringify(cart.items) &&
    portions(t) !== undefined
  ) {
    t = followup.subtract
      ? "remove " + portions(t) + " " + followup.quantityId.toLowerCase()
      : "make " + followup.quantityId.toLowerCase() + " " + portions(t);
  } else if (
    followup &&
    !followup.quantityId &&
    JSON.stringify(cart.items) === followup.snapshot &&
    editTarget(t, cart.items) &&
    !/^(remove|swap|replace|make|clear|preview|yes|no|track|add|order)\b/.test(
      t,
    )
  ) {
    if (followup.action === "adjust") {
      const line = editTarget(t, cart.items);
      const n = line.quantity + followup.delta;
      if (n < 0 || n > 100)
        return refuse("That change would put the quantity outside 0–100.");
      t = "make " + line.id.toLowerCase() + " " + n;
    } else t = followup.action + " " + t + (followup.suffix || "");
  }
  function ask(question) {
    send({ action: "clarify" });
    return question;
  }
  function refuse(reason) {
    send({ action: "refuse" });
    return reason;
  }
  function show(c, second = false) {
    const { confirmation_id, ...details } = c;
    state.pending = confirmation_id;
    state.review = {
      ...details,
      second,
      address: p.address,
      city: p.city,
      review_id: secret(),
    };
    send({ action: "preview", total: c.total, review: state.review });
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
    if (state.checkoutStep) {
      const current = await call("view_cart");
      send({ action: "checkout_required", step: state.checkoutStep });
      return (
        describe(current) +
        (state.checkoutStep === "login"
          ? ". Sign in or create an account to review your order."
          : ". Add a delivery address to review your order.")
      );
    }
    return show(await call("preview_order"));
  }
  if (isApproval(message)) {
    if (!state.pending)
      return cart.items.length
        ? preview()
        : ask("Your cart is empty. What would you like to order?");
    if (/[?？]/.test(message))
      return ask(
        "I haven’t placed the order. Do you want to confirm the preview? Reply “yes” or “no”.",
      );
    const id = state.pending;
    delete state.pending;
    delete state.review;
    const result = await call("place_order", { confirmation_id: id });
    if (result.second_preview) return show(result.second_preview, true);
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
  delete state.review;
  if (/^(no|stop|nah|nahi)$/.test(t))
    return "Nothing ordered. Your cart is still here.";
  if (
    /^(?:track|status|where(?: is|'s)|how long|has my order|when will|when is)\b|\b(?:order status|status of (?:my |the )?order|delivery update)\b/.test(
      t,
    )
  ) {
    if (!cart.latest_order)
      return ask("You don’t have an order yet. What would you like to try?");
    const order = await call("track_order");
    return (
      "Order status · " +
      order.status.replaceAll("_", " ") +
      " · " +
      order.restaurant +
      " · ₹" +
      order.total
    );
  }
  if (
    /^cancel (?:my |the )?(?:last |latest )?order$/.test(t) &&
    !/[?？]/.test(message)
  ) {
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
    /^(?:please )?(?:no|avoid|without|skip) (?:any )?(?:non[ -]?veg(?:etarian)?|meat)(?: please)?$/.test(
      t,
    )
  )
    return ask("I’ll keep this cart vegetarian. Which cuisine would you like?");
  const filters = {
    ...(cart.items.length ? state.filters : {}),
    ...constraints(t),
  };
  if (cart.max_total != null) filters.max_price = cart.max_total;
  if (cart.exclude_desserts) filters.exclude_desserts = true;
  else delete filters.exclude_desserts;
  if (filters.max_price === 0)
    return refuse("No dish fits a ₹0 limit. Clear the cart to reset it.");
  if (repeat) {
    delete state.browse;
    if (
      /\b(?:don't|do not|not|never|except|instead|without|swap|replace|change)\b/.test(
        t,
      )
    )
      return ask("What would you like to order instead?");
    return repeatOrder({
      kind: repeat,
      t,
      cart,
      filters,
      call,
      preview,
      ask,
      refuse,
      send,
    });
  }
  if (
    !/^(?:(?:can|could|would) you |please )*(?:make it (?!spicy|mild|less spicy|not spicy|vegetarian|veg|jain)|set |update |change |increase |reduce |double |remove |delete |drop |swap |replace |reorder|my usual)/.test(
      t,
    )
  ) {
    const answer = await browse({
      t,
      p,
      state,
      cart,
      call,
      send,
      filters,
      preview,
    });
    if (answer !== null) return answer;
  }
  delete state.browse;
  if (
    /^(?:i am|i'm|my diet is|i follow|i only eat) (?:a |an |strict |pure |now )*(veg|vegetarian|jain|eggetarian)$/.test(
      t,
    )
  ) {
    return ask("What would you like to eat within that diet?");
  }
  if (
    exclusions(t).length &&
    !/\b(order|get|find|want|recommend|something|food|meal|lunch|dinner|breakfast|dessert|spicy|chinese|add|swap|remove|instead|seafood|healthy|indian)\b/.test(
      t,
    ) &&
    !dishNames.some((n) => t.includes(n)) &&
    !/\b(dosa|paneer|biryani|rice|noodles|salad|idli|thali|chaat|paratha)\b/.test(
      t,
    )
  ) {
    return ask("What would you like to order with those exclusions?");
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
  t = t
    .replace(/^(?:(?:can|could|would) you |please )+/, "")
    .replace(/^(delete|drop) /, "remove ");
  const relative = t.match(
    /^(?:(?:add|give me|i want|can i get) )?(?:(one|two|three|four|five|\d+) (more|less|fewer)|another one|another|one extra)(?: please)?$/,
  );
  if (relative) {
    const delta =
      (relative[2] && relative[2] !== "more" ? -1 : 1) *
      portions(relative[1] || "one");
    if (cart.items.length !== 1) {
      if (cart.items.length)
        state.edit = {
          action: "adjust",
          delta,
          snapshot: JSON.stringify(cart.items),
        };
      return ask(
        cart.items.length
          ? "Which dish should I adjust — " +
              cart.items.map((i) => i.name).join(" or ") +
              "?"
          : "Which dish would you like?",
      );
    }
    const n = cart.items[0].quantity + delta;
    if (n < 0 || n > 100)
      return refuse("That change would put the quantity outside 0–100.");
    t = "make it " + n;
  }
  const change =
    /^(make (?!me |a |an |some )|change |set |update |increase |reduce |double )/.test(
      t,
    ) && !/(less|more) spicy/.test(t);
  const swap =
    /^(?:swap|replace)\b/.test(t) ||
    (/\b(instead|less spicy|more spicy)\b/.test(t) && cart.items.length > 0);
  const remove = /^remove\b/.test(t);
  const old = editTarget(
    t.replace(
      /\b(?:under|below|within|budget|limit|at most|no more than|up to)\b.*$/,
      "",
    ),
    cart.items,
  );
  const qty = quantity(t);
  if (change || remove || swap) {
    const removal = t.match(
      /^remove (?:the )?(\d+|one|two|three|four|five|six|seven|eight|nine|ten|ek|do)\b/,
    );
    if (!old) {
      if (cart.items.length) {
        const suffix = swap
          ? t.match(/\s+(?:for|with)\s+.+$/)?.[0]
          : change
            ? /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|double|ek|do)\b/.test(
                t,
              )
              ? " to " + qty
              : ""
            : "";
        if (!swap || suffix)
          state.edit = {
            action: remove
              ? (removal?.[0] ?? "remove")
              : swap
                ? "swap"
                : "make",
            suffix,
            snapshot: JSON.stringify(cart.items),
          };
      }
      return ask(
        "Which dish would you like to " +
          (swap ? "swap" : remove ? "remove" : "change") +
          (cart.items.length
            ? " — " + cart.items.map((i) => i.name).join(" or ")
            : "") +
          "?",
      );
    }
    if (!swap) {
      if (
        change &&
        !/\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|double|ek|do)\b/.test(
          t,
        )
      ) {
        state.edit = {
          quantityId: old.id,
          snapshot: JSON.stringify(cart.items),
        };
        return ask("How many portions of " + old.name + " would you like?");
      }
      const subtract = removal ? portions(removal[1]) : old.quantity;
      if (remove && (subtract < 1 || subtract > old.quantity)) {
        state.edit = {
          quantityId: old.id,
          subtract: true,
          snapshot: JSON.stringify(cart.items),
        };
        return ask(
          "You have " + old.quantity + " portions. How many should I remove?",
        );
      }
      const n = remove
        ? old.quantity - subtract
        : t.startsWith("double ")
          ? old.quantity * 2
          : qty;
      if (
        n >= old.quantity &&
        n * old.price + cart.total - old.price * old.quantity >
          (cart.max_total ?? Infinity)
      )
        return refuse("That quantity exceeds your requested budget.");
      const updated = await call("add_to_cart", {
        dish_id: old.id,
        mode: "set",
        allow_budget_review: true,
        quantity: n,
      });
      if (updated.total > (updated.max_total ?? Infinity))
        return refuse(
          "Updated the cart. The total is still above your limit, so checkout is blocked.",
        );
      return updated.items.length ? preview() : "Your cart is empty.";
    }
    t = t
      .split(/\b(?:for|with)\b/)
      .at(-1)
      .trim();
  }
  if (swap) Object.assign(filters, constraints(t));
  if (plan?.max_total > 0)
    filters.max_price = Math.min(filters.max_price ?? Infinity, plan.max_total);
  const hard = cart.max_total ?? filters.max_price;
  if (hard !== undefined) filters.max_price = hard;
  if (!swap && cart.total > (hard ?? Infinity))
    return refuse(
      "Checkout is blocked by your ₹" +
        hard +
        " limit. Remove items or clear the cart.",
    );
  if (
    cart.items.length &&
    !swap &&
    priceLimit(t) !== undefined &&
    !/\b(?:order|add|get|find|want|recommend|dinner|lunch|breakfast)\b/.test(
      t,
    ) &&
    !dishNames.some((n) => t.includes(n)) &&
    !/\b(dosa|paneer|biryani|rice|noodles|salad|idli|thali|chaat|paratha)\b/.test(
      t,
    )
  ) {
    return preview();
  }
  const options = {
    allow_budget_review: true,
    ...(hard ? { max_total: hard } : {}),
  };
  const parts = t.split(/\s+(?:and|aur|plus|\+)\s+|,\s*(?=\d+\s)/);
  const parsed = parts.map((part) => ({
    query:
      part.match(/\b(?:chicken|egg|veg|paneer|mutton) biryani\b/)?.[0] ||
      dishQuery(part),
    quantity: quantity(part),
  }));
  if (
    !swap &&
    parsed.length > 1 &&
    parsed.some((i) => i.query) &&
    parsed.some((i) => !i.query) &&
    !plan?.items?.length &&
    parts.some(
      (part, i) =>
        !parsed[i].query &&
        !/(?:\d+\s*min|under|within|budget|no |allerg|without|free|spicy|mild|veg|jain|avoid|less than|limit|only have|half an hour)/.test(
          part,
        ),
    )
  )
    return ask(
      "I couldn’t identify every item. Which dishes and quantities should I add together?",
    );
  const multi =
    parsed.length > 1 && parsed.every((i) => i.query) ? parsed : plan?.items;
  if (!swap && multi?.length > 1) {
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
  const count = swap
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
  const search = {
    ...filters,
    max_price: Math.max(1, Math.floor(remaining / count)),
  };
  const spiceSwap = swap && /less spicy|more spicy/.test(t);
  if (
    spiceSwap &&
    restaurants.find((r) => r.id === old.restaurant_id)?.cuisine !== "Desserts"
  )
    search.exclude_desserts = true;
  if (swap && /less spicy/.test(t)) {
    delete search.min_spice;
    delete filters.min_spice;
    search.max_spice = filters.max_spice = old.spice_level - 1;
  }
  if (swap && /more spicy/.test(t)) {
    delete search.max_spice;
    delete filters.max_spice;
    search.min_spice = filters.min_spice = old.spice_level + 1;
  }
  if (/\b(light|healthy)\b/.test(t)) search.max_spice ??= 2;
  const from = t
    .match(/\bfrom (.+?)(?=,| under | within | below | please|$)/)?.[1]
    .trim();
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
  if (dessertPreference(t) === "only") search.cuisine = "Desserts";
  const query = dishQuery(t) || plan?.items[0]?.query;
  if (
    !query &&
    !search.cuisine &&
    !named &&
    dessertPreference(t) !== "only" &&
    /\b(?:food|meal|lunch|dinner|breakfast|savoury|savory)\b/.test(t)
  )
    search.exclude_desserts = true;
  if (
    swap &&
    !query &&
    !search.cuisine &&
    !/(less spicy|more spicy|mild|teekha|spicy)/.test(t)
  )
    return ask("What should I replace " + old.name + " with?");
  if (
    query &&
    !(swap && /less spicy|more spicy/.test(t) && !/ for | with /.test(message))
  )
    search.query = query;
  if (
    !named &&
    !query &&
    !search.cuisine &&
    priceLimit(t) === undefined &&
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
  // Prefer the same dish at a different spice level before broadening a swap.
  if (spiceSwap && !search.query && !search.cuisine && !named) {
    const base = old.name.split(" (")[0];
    const similar = await call("search_restaurants", {
      ...search,
      query: base,
    });
    if (
      similar.restaurants.some(
        (r) =>
          (cart.items.length === 1 || r.id === old.restaurant_id) &&
          r.best_match.name.split(" (")[0] === base,
      )
    )
      search.query = base;
  }
  let results = await call("search_restaurants", {
    ...search,
    max_price: search.max_price,
  });
  if (
    hard === undefined &&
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
      (!cart.items.length ||
        (swap && cart.items.length === 1) ||
        r.id === cart.items[0].restaurant_id),
  );
  if (
    !rest &&
    !cart.items.length &&
    !swap &&
    !named &&
    (query || search.cuisine)
  ) {
    const suggestions = await offerAlternatives({
      p,
      cart,
      state,
      filters,
      count,
      query,
      call,
      send,
    });
    if (suggestions) return suggestions;
  }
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
