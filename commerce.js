import { stricterDiet } from "./restrictions.js";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, createHash } from "node:crypto";
import { z } from "zod";
import restaurants from "./data/restaurants.json" with { type: "json" };
import dishes from "./data/dishes.json" with { type: "json" };

export const db = new DatabaseSync(process.env.DB_PATH || "twiggy.db");
db.exec(`PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,email TEXT UNIQUE,password TEXT,profile TEXT NOT NULL,cart TEXT DEFAULT '{}',confirmation TEXT);
CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,user INTEGER REFERENCES users(id),expires INTEGER);
CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,user INTEGER REFERENCES users(id),snapshot TEXT,created INTEGER,cancelled INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS history ON orders(user,created);`);
// Existing local databases predate cart-level constraints.
if (
  !db
    .prepare("PRAGMA table_info(users)")
    .all()
    .some((c) => c.name === "limits")
) {
  db.exec("ALTER TABLE users ADD COLUMN limits TEXT NOT NULL DEFAULT '{}'");
}
export const run = (sql, ...args) => db.prepare(sql).run(...args);
export const one = (sql, ...args) => db.prepare(sql).get(...args);
export const secret = () => randomBytes(32).toString("hex");
export const hash = (s) => createHash("sha256").update(s).digest("hex");
class RuleError extends Error {}
export function check(condition, message) {
  if (!condition) throw new RuleError(message);
}
const cities = {
  Bengaluru: [12.9716, 77.5946],
  Mumbai: [19.076, 72.8777],
  Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867],
  Chennai: [13.0827, 80.2707],
  Pune: [18.5204, 73.8567],
};
const diet = z.enum(["veg", "jain", "eggetarian", "nonveg"]);
const money = z.number().int().min(1).max(100000);
const allergies = z.array(z.string().trim().min(1).max(40)).max(30);
export const profileSchema = z
  .strictObject({
    city: z.enum(Object.keys(cities)),
    diet,
    allergens: allergies.default([]),
    budget: money.default(500),
    address: z.string().trim().min(1).max(250).default("City centre"),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .refine(
    (p) => (p.lat == null) === (p.lng == null),
    "Supply both coordinates",
  );
export const prefs = (id) =>
  JSON.parse(one("SELECT profile FROM users WHERE id=?", id).profile);
const byId = new Map(dishes.map((d) => [d.id, d]));
const restaurantsById = new Map(restaurants.map((r) => [r.id, r]));
const menuFor = (r) => dishes.filter((d) => d.restaurant_id === r.id);
function travel(r, p) {
  const [lat, lng] = p.lat == null ? cities[p.city] : [p.lat, p.lng];
  const km =
    111.2 *
    Math.hypot(lat - r.lat, (lng - r.lng) * Math.cos((lat * Math.PI) / 180));
  return Math.ceil(km * 2.5);
}
export function normalize(a) {
  const k = a.toLowerCase().replace(/[ -]/g, "_").replace(/s$/, "");
  return (
    {
      shell_fish: "shellfish",
      crab: "shellfish",
      lobster: "shellfish",
      cashew: "tree_nut",
      almond: "tree_nut",
      walnut: "tree_nut",
      milk: "dairy",
      lactose: "dairy",
      groundnut: "peanut",
      soya: "soy",
      wheat: "gluten",
      prawn: "shellfish",
      shrimp: "shellfish",
      treenut: "tree_nut",
    }[k] || k
  );
}
export function safe(d, p) {
  if (p.diet === "jain" && !d.jain_friendly) return false;
  if (
    (["veg", "jain"].includes(p.diet) && d.veg_type !== "veg") ||
    (p.diet === "eggetarian" && d.veg_type === "nonveg")
  )
    return false;
  const tags = new Set(d.allergens.map(normalize));
  if (d.veg_type === "egg") tags.add("egg");
  if (/paneer|butter|rasmalai/i.test(d.name)) tags.add("dairy");
  if (/prawn|crab/i.test(d.name)) tags.add("shellfish");
  if (/peanut/i.test(d.name)) tags.add("peanut");
  return !p.allergens.some((a) => {
    const key = normalize(a);
    if (["nut", "all_nut"].includes(key))
      return tags.has("tree_nut") || tags.has("peanut");
    if (key === "seafood") return tags.has("shellfish") || /fish/i.test(d.name);
    if (key === "fish") return /fish/i.test(d.name);
    return (
      ![
        "tree_nut",
        "peanut",
        "soy",
        "egg",
        "shellfish",
        "gluten",
        "dairy",
      ].includes(key) || tags.has(key)
    );
  });
}
function cartLimits(user) {
  return JSON.parse(one("SELECT limits FROM users WHERE id=?", user).limits);
}
// Apply new restrictions and revoke stale approvals before any asynchronous planning.
export function restrict(
  user,
  tags,
  { diet, max_total, personal = false, desserts } = {},
) {
  const p = prefs(user),
    limits = cartLimits(user);
  const before = JSON.stringify([p, limits]);
  if (diet) {
    if (personal) p.diet = stricterDiet(p.diet, diet);
    else limits.diet = stricterDiet(limits.diet, diet);
  }
  if (max_total !== undefined)
    limits.max_total = Math.min(max_total, limits.max_total ?? Infinity);
  if (desserts === "exclude") limits.exclude_desserts = true;
  if (desserts === "only") delete limits.exclude_desserts;
  const extra = tags.filter((a) => !p.allergens.includes(a));
  p.allergens.push(...extra);
  if (p.allergens.length > 30)
    p.allergens = [...p.allergens.slice(0, 29), "unidentified"];
  const changed = before !== JSON.stringify([p, limits]);
  if (!changed) return { profile: p, removed: 0, changed };
  const lines = JSON.parse(one("SELECT cart FROM users WHERE id=?", user).cart);
  let removed = 0;
  for (const id of Object.keys(lines)) {
    if (
      (limits.exclude_desserts &&
        restaurantsById.get(byId.get(id).restaurant_id).cuisine ===
          "Desserts") ||
      !safe(byId.get(id), { ...p, diet: stricterDiet(p.diet, limits.diet) })
    ) {
      delete lines[id];
      removed++;
    }
  }
  run(
    "UPDATE users SET profile=?,limits=?,cart=?,confirmation=NULL WHERE id=?",
    JSON.stringify(p),
    JSON.stringify(limits),
    JSON.stringify(lines),
    user,
  );
  return { profile: p, removed, changed };
}
export function clearEmptyLimits(user) {
  run(
    "UPDATE users SET limits='{}',confirmation=NULL WHERE id=? AND cart='{}'",
    user,
  );
}

// The auth handler resolves both IDs from verified sessions. Move one whole
// cart or leave both untouched. Never transfer a guest's approval or address.
export function transferGuest(guestId, userId) {
  if (!guestId || guestId === userId) return "";
  db.exec("SAVEPOINT guest_cart");
  try {
    const guest = one(
      "SELECT cart,profile,limits FROM users WHERE id=? AND email IS NULL",
      guestId,
    );
    if (!guest || guest.cart === "{}") return "";
    const account = one(
      "SELECT cart,profile,limits FROM users WHERE id=? AND email IS NOT NULL",
      userId,
    );
    if (!account || account.cart !== "{}")
      return "Your saved cart already has items. We kept it and left out the guest items.";
    const source = JSON.parse(guest.profile);
    const target = JSON.parse(account.profile);
    if (source.city !== target.city)
      return "Guest items are unavailable in your saved delivery city. Choose dishes near your address.";

    const incoming = JSON.parse(guest.limits);
    const limits = JSON.parse(account.limits);
    if (incoming.max_total != null)
      limits.max_total = Math.min(
        incoming.max_total,
        limits.max_total ?? Infinity,
      );
    if (incoming.exclude_desserts) limits.exclude_desserts = true;
    const guestDiet = stricterDiet(source.diet, incoming.diet);
    if (stricterDiet(target.diet, guestDiet) !== target.diet)
      limits.diet = stricterDiet(limits.diet, guestDiet);
    const extra = source.allergens.filter((a) => !target.allergens.includes(a));
    if (extra.length)
      limits.allergens = [...new Set([...(limits.allergens || []), ...extra])];
    run("UPDATE users SET limits=? WHERE id=?", JSON.stringify(limits), userId);

    // Use the same validation as a normal add, including restaurant,
    // dietary and explicit spending constraints. Default budgets are soft.
    const [first, ...rest] = Object.entries(JSON.parse(guest.cart)).map(
      ([dish_id, quantity]) => ({ dish_id, quantity }),
    );
    execute(userId, "add_to_cart", {
      ...first,
      additional_items: rest,
      allow_budget_review: true,
    });
    run(
      "UPDATE users SET cart='{}',limits='{}',confirmation=NULL WHERE id=?",
      guestId,
    );
    return (
      "Your guest cart is ready for review." +
      (extra.length
        ? " Guest allergy exclusions still apply to this cart."
        : "")
    );
  } catch (err) {
    db.exec("ROLLBACK TO guest_cart");
    if (!(err instanceof RuleError)) throw err;
    return "We couldn’t bring over your guest cart. " + err.message;
  } finally {
    db.exec("RELEASE guest_cart");
  }
}
const rid = z.string().regex(/^R\d{3}$/),
  did = z.string().regex(/^D\d{4}$/);
const number = z.number(),
  quantity = number.int().min(0).max(100);
const dish = z.object({
  id: did,
  restaurant_id: rid,
  name: z.string(),
  veg_type: z.string(),
  jain_friendly: z.boolean(),
  spice_level: number,
  allergens: allergies,
  price: number,
  prep_minutes: number,
  rating: number,
  eta_minutes: number,
});
const restaurant = z.object({
  id: rid,
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  rating: number,
  is_open: z.boolean(),
  open_hours: z.string(),
  price_band: number,
  travel_minutes: number,
});
const cart = z.object({
  items: z.array(dish.extend({ quantity })),
  total: number,
  budget: number,
  max_total: number.optional(),
  cart_diet: diet.optional(),
  exclude_desserts: z.boolean().optional(),
  eta_minutes: number,
  restaurant: z.string().nullable(),
});
const preview = cart.extend({
  confirmation_id: z.string(),
  expires_at: number,
  requires_second_confirmation: z.boolean(),
  message: z.string(),
});
const states = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];
const order = cart.extend({
  order_id: z.string(),
  status: z.enum([...states, "CANCELLED"]),
  created_at: number,
});
const filters = {
  query: z.string().max(120).optional(),
  cuisine: z.string().max(50).optional(),
  veg: z.boolean().optional(),
  diet: diet.optional(),
  exclude_allergens: allergies.optional(),
  exclude_desserts: z.boolean().optional(),
  max_price: money.optional(),
  min_rating: number.min(0).max(5).optional(),
  max_eta_minutes: number.int().positive().optional(),
  min_spice: number.optional(),
  max_spice: number.optional(),
};
const orderInput = { order_id: z.string().optional() };
export const tools = {
  search_restaurants: [
    "Open restaurants in your city. Returns the best matching dish per restaurant. min_rating applies to restaurants. Prices in INR.",
    filters,
    z.object({
      restaurants: z.array(
        restaurant.extend({
          best_match: dish,
          min_price: number,
          eta_minutes: number,
        }),
      ),
    }),
  ],
  get_menu: [
    "Profile-safe dishes. Check is_open. min_rating applies to dishes.",
    { restaurant_id: rid, ...filters },
    z.object({ restaurant, dishes: z.array(dish) }),
  ],
  add_to_cart: [
    "Add quantity, or set absolute quantity (0 removes). replace_dish_id swaps one line atomically.",
    {
      dish_id: did,
      restaurant_id: rid.optional(),
      additional_items: z
        .array(
          z.strictObject({
            dish_id: did.describe("Additional dish ID"),
            quantity: quantity.positive().describe("Portions to add"),
          }),
        )
        .max(9)
        .optional(),
      allow_budget_review: z.boolean().default(false),
      max_total: money.optional(),
      quantity: quantity.default(1),
      mode: z.enum(["add", "set"]).default("add"),
      replace_dish_id: did.optional(),
    },
    cart,
  ],
  view_cart: [
    "View cart, total and latest order. Optionally include recent purchases for repeat orders.",
    { include_history: z.boolean().optional() },
    cart.extend({
      latest_order: order.nullable(),
      recent_orders: z
        .array(
          z.object({
            restaurant: z.string(),
            items: z.array(
              dish.pick({ id: true, restaurant_id: true }).extend({ quantity }),
            ),
          }),
        )
        .optional(),
    }),
  ],
  preview_order: [
    "Show this preview to the customer and wait for explicit approval. Valid for 5 minutes.",
    {},
    preview,
  ],
  place_order: [
    "Only after explicit approval. If a new confirmation_id is returned, ask again before resubmitting that id.",
    { confirmation_id: z.string().min(1) },
    z.object({ order: order.optional(), second_preview: preview.optional() }),
  ],
  track_order: ["Track an order, default latest.", orderInput, order],
  cancel_order: [
    "Cancel before preparation, default latest.",
    orderInput,
    order,
  ],
};
const descriptions = {
  query: "Dish or restaurant keywords, e.g. veg biryani",
  cuisine: "Cuisine name, e.g. South Indian",
  veg: "Require vegetarian dishes",
  diet: "Extra dietary restriction, never relaxes the profile",
  include_history:
    "Return up to 30 recent non-cancelled baskets in this city, newest first",
  exclude_allergens: "Additional allergens to exclude",
  exclude_desserts:
    "Only savoury menu categories. Cart-level exclusions still apply.",
  max_price: "Inclusive per-serving price in INR",
  min_rating: "Minimum rating out of five",
  max_eta_minutes: "Maximum preparation plus travel time in minutes",
  min_spice: "Minimum spice level (0–5)",
  max_spice: "Maximum spice level (0–5)",
  order_id: "Order ID, omit for latest",
  restaurant_id: "Restaurant ID such as R001, must match dish when supplied",
  dish_id: "Dish ID such as D0001",
  quantity: "Number of portions, 0 removes in set mode",
  mode: "Add to existing quantity or set it absolutely",
  replace_dish_id: "Existing dish ID to replace atomically",
  confirmation_id: "Latest unexpired preview ID approved by customer",
  allow_budget_review:
    "Allow a draft above the default budget, requiring an extra confirmation",
  max_total:
    "Hard INR ceiling for this cart through checkout. Clear cart to reset.",
  additional_items: "Extra lines at the same restaurant, added atomically",
};
for (const [, shape] of Object.values(tools))
  for (const k of Object.keys(shape))
    shape[k] = shape[k].describe(descriptions[k]);
function status(user, id) {
  const row =
    id === undefined
      ? one(
          "SELECT * FROM orders WHERE user=? ORDER BY created DESC,rowid DESC LIMIT 1",
          user,
        )
      : one("SELECT * FROM orders WHERE user=? AND id=?", user, id);
  return row ? orderDetails(row) : null;
}
export function orderHistory(user) {
  return db
    .prepare(
      "SELECT * FROM orders WHERE user=? ORDER BY created DESC,rowid DESC",
    )
    .all(user)
    .map(orderDetails);
}
// Keep recently completed deliveries long enough to emit the terminal transition.
export function deliveryUpdates(user) {
  return db
    .prepare(
      "SELECT * FROM orders WHERE user=? AND created>=? ORDER BY created DESC,rowid DESC",
    )
    .all(user, Date.now() - 120000)
    .map((row) => {
      const { order_id, restaurant, status } = orderDetails(row);
      return { order_id, restaurant, status };
    });
}
function orderDetails(row) {
  return {
    ...JSON.parse(row.snapshot),
    created_at: row.created,
    order_id: row.id,
    status: row.cancelled
      ? "CANCELLED"
      : states[Math.min(4, Math.floor((Date.now() - row.created) / 15000))],
  };
}
function execute(user, name, a) {
  const p = prefs(user);
  const limits = cartLimits(user);
  p.diet = stricterDiet(p.diet, limits.diet);
  if (limits.allergens) p.allergens.push(...limits.allergens);
  if (name === "add_to_cart" && a.max_total !== undefined)
    limits.max_total = Math.min(limits.max_total ?? Infinity, a.max_total);
  const info = ({ description, lat, lng, ...r }) => ({
    ...r,
    travel_minutes: travel({ lat, lng }, p),
  });
  function menu(r) {
    if (
      (limits.exclude_desserts || a.exclude_desserts) &&
      r.cuisine === "Desserts"
    )
      return [];
    const q = (a.query?.toLowerCase().trim() || "").split(/\s+/);
    return menuFor(r)
      .filter(
        (d) =>
          safe(d, p) &&
          safe(d, {
            diet: a.diet || "nonveg",
            allergens: a.exclude_allergens || [],
          }) &&
          (!a.veg || d.veg_type === "veg") &&
          d.price <=
            Math.min(a.max_price ?? p.budget, limits.max_total ?? Infinity) &&
          d.spice_level >= (a.min_spice ?? 0) &&
          d.spice_level <= (a.max_spice ?? 5) &&
          [
            d.name,
            ...(q.length === 1 || !q.some((w) => /^(veg|vegetarian)$/.test(w))
              ? [r.name, r.cuisine]
              : []),
          ].some((field) =>
            q.every((word) =>
              /^(veg|vegetarian)$/.test(word)
                ? d.veg_type === "veg"
                : field.toLowerCase().includes(word),
            ),
          ) &&
          (!a.cuisine ||
            r.cuisine.toLowerCase().includes(a.cuisine.toLowerCase())),
      )
      .map((d) => ({ ...d, eta_minutes: d.prep_minutes + travel(r, p) }))
      .filter((d) => d.eta_minutes <= (a.max_eta_minutes ?? Infinity))
      .sort((x, y) => y.rating - x.rating || x.price - y.price);
  }
  if (name === "search_restaurants") {
    const results = [];
    for (const r of restaurants.filter(
      (r) => r.city === p.city && r.is_open && r.rating >= (a.min_rating || 0),
    )) {
      const list = menu(r);
      if (list.length)
        results.push({
          ...info(r),
          best_match: list[0],
          min_price: Math.min(...list.map((d) => d.price)),
          eta_minutes: list[0].eta_minutes,
        });
    }
    return {
      restaurants: results.sort(
        (x, y) =>
          y.best_match.rating - x.best_match.rating || y.rating - x.rating,
      ),
    };
  }
  if (name === "get_menu") {
    const r = restaurantsById.get(a.restaurant_id);
    check(r && r.city === p.city, "Restaurant unavailable in your city");
    return {
      restaurant: info(r),
      dishes: menu(r).filter((d) => d.rating >= (a.min_rating || 0)),
    };
  }
  if (name === "track_order" || name === "cancel_order") {
    const o = status(user, a.order_id);
    check(o, "Order not found");
    if (name === "cancel_order") {
      check(
        ["PLACED", "ACCEPTED"].includes(o.status),
        "Cancellation window closed",
      );
      run(
        "UPDATE orders SET cancelled=1 WHERE id=? AND user=?",
        o.order_id,
        user,
      );
      o.status = "CANCELLED";
    }
    return o;
  }
  const row = one("SELECT cart,confirmation FROM users WHERE id=?", user);
  const lines = JSON.parse(row.cart);
  if (name === "add_to_cart") {
    check(byId.has(a.dish_id), "Unknown dish");
    check(
      !a.restaurant_id || byId.get(a.dish_id).restaurant_id === a.restaurant_id,
      "Restaurant does not match dish",
    );
    for (const item of a.additional_items || []) {
      check(byId.has(item.dish_id), "Unknown dish");
      lines[item.dish_id] = (lines[item.dish_id] || 0) + item.quantity;
      check(lines[item.dish_id] <= 100, "Maximum 100 per dish");
    }
    if (a.replace_dish_id) {
      check(
        lines[a.replace_dish_id] && a.quantity,
        "Choose an existing cart item to swap",
      );
      delete lines[a.replace_dish_id];
    }
    const qty = (a.mode === "set" ? 0 : lines[a.dish_id] || 0) + a.quantity;
    check(qty <= 100, "Maximum 100 per dish");
    if (qty) lines[a.dish_id] = qty;
    else delete lines[a.dish_id];
  }
  const items = Object.entries(lines).map(([id, quantity]) => {
    const d = byId.get(id),
      r = restaurantsById.get(d.restaurant_id);
    check(
      !limits.exclude_desserts || r.cuisine !== "Desserts",
      "Desserts are excluded from this cart.",
    );
    check(safe(d, p), "Blocked by your diet or allergy settings");
    check(
      r.city === p.city && r.is_open,
      "Restaurant closed or outside your city",
    );
    return { ...d, quantity, eta_minutes: d.prep_minutes + travel(r, p) };
  });
  check(
    new Set(items.map((i) => i.restaurant_id)).size <= 1,
    "Choose dishes from one restaurant per cart",
  );
  const total = items.reduce((v, i) => v + i.price * i.quantity, 0);
  const over = total > p.budget;
  const extra = over || total > 2000;
  if (name === "add_to_cart") {
    check(
      !over ||
        a.allow_budget_review ||
        (a.mode === "set" && a.quantity === 0 && !a.additional_items?.length),
      "Above default budget. Set allow_budget_review to request extra approval.",
    );
  }
  // Allow reductions even when a newly tightened limit blocks checkout.
  const reducing =
    name === "add_to_cart" &&
    a.mode === "set" &&
    !a.replace_dish_id &&
    !a.additional_items?.length &&
    a.quantity < (JSON.parse(row.cart)[a.dish_id] ?? 0);
  if (name !== "view_cart" && !reducing) {
    check(
      total <= (limits.max_total ?? Infinity),
      "Your cart exceeds the ₹" +
        limits.max_total +
        " limit. Remove items or clear the cart before checkout.",
    );
  }
  const snapshot = {
    max_total: limits.max_total,
    cart_diet: limits.diet,
    exclude_desserts: limits.exclude_desserts,
    items,
    total,
    budget: p.budget,
    eta_minutes: Math.max(0, ...items.map((i) => i.eta_minutes)),
    restaurant: restaurantsById.get(items[0]?.restaurant_id)?.name ?? null,
  };
  if (name === "view_cart") {
    const result = { ...snapshot, latest_order: status(user) };
    if (a.include_history) {
      const history = db
        .prepare(
          "SELECT snapshot FROM orders WHERE user=? AND cancelled=0 ORDER BY created DESC,rowid DESC LIMIT 30",
        )
        .all(user);
      result.recent_orders = history
        .map((row) => JSON.parse(row.snapshot))
        .filter(
          (o) =>
            restaurantsById.get(o.items[0]?.restaurant_id)?.city === p.city,
        );
    }
    return result;
  }
  if (name === "add_to_cart") {
    run(
      "UPDATE users SET cart=?,limits=?,confirmation=NULL WHERE id=?",
      JSON.stringify(lines),
      JSON.stringify(items.length ? limits : {}),
      user,
    );
    return snapshot;
  }
  check(items.length, "Your cart is empty");
  function issue(second) {
    const confirmation_id = secret(),
      expires_at = Date.now() + 300000;
    run(
      "UPDATE users SET confirmation=? WHERE id=?",
      JSON.stringify({
        digest: hash(confirmation_id),
        expires_at,
        second,
        binding: hash(JSON.stringify([p, snapshot])),
      }),
      user,
    );
    return {
      ...snapshot,
      confirmation_id,
      expires_at,
      requires_second_confirmation: extra && !second,
      message:
        (over ? "Above your ₹" + p.budget + " default budget. " : "") +
        (second
          ? (total > 2000 ? "Above ₹2,000. " : "") + "Confirm this total again?"
          : "Confirm this order?"),
    };
  }
  if (name === "preview_order") return issue(false);
  check(name === "place_order", "Unknown action");
  const c = JSON.parse(row.confirmation);
  check(
    c &&
      c.digest === hash(a.confirmation_id) &&
      c.expires_at > Date.now() &&
      c.binding === hash(JSON.stringify([p, snapshot])),
    "Invalid or expired confirmation. Preview again.",
  );
  if (extra && !c.second) return { second_preview: issue(true) };
  const id = secret().slice(0, 16);
  run(
    "INSERT INTO orders(id,user,snapshot,created) VALUES(?,?,?,?)",
    id,
    user,
    JSON.stringify({
      ...snapshot,
      delivery_address: p.address + ", " + p.city,
      payment: "Pay on delivery · Demo",
    }),
    Date.now(),
  );
  run(
    "UPDATE users SET cart='{}',limits='{}',confirmation=NULL WHERE id=?",
    user,
  );
  return { order: status(user, id) };
}
export function invoke(user, name, args) {
  check(Object.hasOwn(tools, name), "Unknown tool");
  const [, input, output] = tools[name];
  const parsed = z.strictObject(input).parse(args);
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = output.parse(execute(user, name, parsed));
    db.exec("COMMIT");
    return result;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
