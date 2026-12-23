import { setupAuth } from "./auth.js";
import { renderCart } from "./cart.js";
import { setupDiscover } from "./discover.js";
import { renderCheckout } from "./checkout.js";
import { setupOrders } from "./orders.js";
const $ = (id) => document.getElementById(id);
const el = (tag, text, cls) =>
  Object.assign(document.createElement(tag), {
    textContent: text,
    className: cls || "",
  });
let token = sessionStorage.token,
  p,
  guest = true,
  stream,
  busy = false;
const defaults = {
  city: "Bengaluru",
  address: "City centre",
  diet: "veg",
  allergens: [],
  budget: 500,
};
async function api(path, body, method = body ? "POST" : "GET", signal) {
  const res = await fetch("/api/" + path, {
    method,
    signal,
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw Error((await res.json()).error);
  return ["chat", "events"].includes(path) ? res : res.json();
}
async function read(res, cb) {
  let buffer = "";
  for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const line of lines)
      if (line && !line.startsWith(":"))
        cb(JSON.parse(line.replace(/^data: /, "")));
  }
}
function bubble(text, cls = "reply") {
  $("welcome").hidden = true;
  const b = el("div", text, cls);
  $("thread").append(b);
  scrollDown();
  return b;
}
function scrollDown() {
  $("thread").scrollTop = $("thread").scrollHeight;
}
const { update: updateOrders, progress } = setupOrders({
  button: $("orders"),
  track: $("track"),
  load: async () => (await api("orders")).orders,
  cancel: (order_id) => api("tools/cancel_order", { order_id }),
});
let activeReview, reviewCard;
function checkoutActions(review) {
  const act = (message, label) => {
    if (activeReview?.review_id !== review.review_id || busy) return;
    submit(message, false, label, review.review_id);
  };
  return {
    review,
    confirm: () =>
      act(
        "yes",
        (review.second ? "Confirm again" : "Place order") +
          " · ₹" +
          review.total.toLocaleString("en-IN"),
      ),
    decline: () => act("no", "Not now"),
  };
}
function displayReview(review) {
  if (review?.review_id === activeReview?.review_id) return;
  if (activeReview) {
    reviewCard.replaceWith(
      el(
        "div",
        activeReview.items.map((i) => i.quantity + " × " + i.name).join(", ") +
          " · ₹" +
          activeReview.total,
        "reply",
      ),
    );
  }
  activeReview = review;
  if (review) {
    $("welcome").hidden = true;
    reviewCard = renderCheckout($("thread"), checkoutActions(review));
    scrollDown();
  }
}
function render(c) {
  if (busy) return;
  displayReview(c.review);
  const box = $("cart");
  box.replaceChildren();
  $("count").textContent = c.items.reduce((s, i) => s + i.quantity, 0);
  $("mobile-cart").hidden = !c.items.length;
  $("mobile-cart").textContent =
    "View cart (" +
    $("count").textContent +
    ") · ₹" +
    c.total.toLocaleString("en-IN");
  $("clear").hidden =
    !c.items.length &&
    c.max_total == null &&
    !c.cart_diet &&
    !c.exclude_desserts;
  if (!c.items.length) {
    box.innerHTML =
      '<div class="empty"><svg width="84" height="80" viewBox="0 0 84 80"><circle cx="42" cy="40" r="39" fill="#fff2e7"/><g fill="#ffdfbd" stroke="#b75b29" stroke-width="2.2" stroke-linejoin="round"><path d="M24 28h36l4 35H20z"/><path d="M33 33V24a9 9 0 0 1 18 0v9M34 45q8 11 16 0" fill="none"/></g></svg><b>Your cart is empty</b><p>Ask Genie for a recommendation<br>to get started.</p></div>';
  } else {
    renderCart(box, {
      cart: c,
      profile: p,
      guest,
      busy,
      review: activeReview,
      checkoutActions,
      login,
      edit: editAddress,
      preview: reviewCart,
      change: (item, quantity) =>
        updateCart({ dish_id: item.id, mode: "set", quantity }).catch((e) =>
          bubble(e.message),
        ),
    });
  }
  const step =
    c.items.length &&
    c.total <= (c.max_total ?? Infinity) &&
    (guest ? "login" : needsAddress() ? "address" : null);
  const previous = $("next-step");
  if (previous && previous.dataset.step !== step) previous.remove();
  if (step && !$("next-step") && $("welcome").hidden) {
    const button = el(
      "button",
      step === "login" ? "Sign in to checkout" : "Add delivery address",
      "checkout-confirm",
    );
    button.id = "next-step";
    button.dataset.step = step;
    button.onclick = step === "login" ? login : editAddress;
    $("thread").append(button);
    scrollDown();
  }
  $("budget").replaceChildren(
    el(
      "span",
      (c.exclude_desserts ? "Savoury · " : "") +
        (c.cart_diet ? c.cart_diet + " · " : "") +
        (c.max_total != null ? "Cart limit" : "Default budget"),
    ),
    el("b", "₹" + (c.max_total ?? c.budget)),
  );
  updateOrders(c.latest_order);
}
let seenDeliveries = new Map();
function handleStream(c) {
  const next = new Map();
  for (const order of c.deliveries || []) {
    const previous = seenDeliveries.get(order.order_id);
    if (previous && previous !== order.status)
      bubble(
        order.restaurant +
          " · #" +
          order.order_id.slice(-6) +
          " · " +
          order.status.replaceAll("_", " "),
        "update",
      );
    next.set(order.order_id, order.status);
    progress(order);
  }
  seenDeliveries = next;
  render(c);
}
$("mobile-cart").onclick = () =>
  $("cart").parentElement.scrollIntoView({ block: "center" });
const openForm = setupAuth({ api, getProfile: () => p, defaults });
const login = () => openForm("Sign in", true);
const editAddress = () => openForm("Delivery address", !guest);
const needsAddress = () => /^city centre$/i.test(p.address);
const reviewCart = () => submit("Preview", false, "Review order");
async function updateCart(args) {
  if (busy) throw Error("Wait for the cart to finish updating.");
  busy = true;
  $("cart").inert = true;
  try {
    await api("tools/add_to_cart", { ...args, allow_budget_review: true });
    $("thread").querySelector(".choices")?.remove();
  } finally {
    busy = false;
    $("cart").inert = false;
    render(await api("checkout"));
  }
}
setupDiscover({
  button: $("browse"),
  api,
  add: (dish) => updateCart({ dish_id: dish.id, quantity: 1 }),
});
async function init() {
  if (!token)
    sessionStorage.token = token = (await api("guest", defaults)).token;
  const session = await api("session");
  guest = !session.account;
  if (guest) {
    sessionStorage.removeItem("account");
    $("orders").onclick = () => openForm("Sign in");
    // Older demos issued eval tokens to the browser. Upgrade only that tab,
    // leaving the independent MCP test identity untouched.
    if (!session.guest)
      sessionStorage.token = token = (await api("guest", session.profile))
        .token;
  } else sessionStorage.account = "yes";
  showProfile(session.profile);
  const resume = sessionStorage.resumeCheckout;
  const notice = sessionStorage.notice;
  sessionStorage.removeItem("resumeCheckout");
  sessionStorage.removeItem("notice");
  if (notice) bubble(notice, "update");
  const cart = await api("checkout");
  render(cart);
  if (resume && !guest && cart.items.length) {
    if (needsAddress()) editAddress();
    else await reviewCart();
  }
  await watchCart();
}
function showProfile(profile) {
  p = profile;
  $("city").textContent = p.city;
  $("auth").textContent = sessionStorage.account ? "Sign out" : "Sign in";
  $("tags").replaceChildren(
    ...[
      {
        veg: "Vegetarian",
        nonveg: "Non-veg",
        jain: "Jain",
        eggetarian: "Eggetarian",
      }[p.diet],
      ...p.allergens.map((a) => "No " + a),
    ].map((v) => el("span", v)),
  );
  $("address").textContent = p.address + ", " + p.city;
}
async function watchCart() {
  stream?.abort();
  stream = new AbortController();
  const signal = stream.signal;
  while (!signal.aborted) {
    try {
      await read(await api("events", undefined, "GET", signal), handleStream);
    } catch {
      if (signal.aborted) return;
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
}
const labels = {
  view_cart: "Checking your cart",
  search_restaurants: "Finding restaurants",
  get_menu: "Checking the menu",
  add_to_cart: "Updating your cart",
  preview_order: "Reviewing the total",
  place_order: "Submitting your approval",
  track_order: "Tracking your order",
  cancel_order: "Cancelling your order",
};
async function submit(message, voice = false, label = message, review_id) {
  if (busy || !message.trim()) return;
  busy = true;
  $("send").disabled = true;
  $("prompt").value = "";
  $("thread").querySelector(".choices")?.remove();
  $("next-step")?.remove();
  const visible_review = activeReview?.review_id ?? null;
  displayReview(null);
  $("cart")
    .querySelectorAll("button")
    .forEach((b) => (b.disabled = true));
  bubble(label, "me");
  const trace = document.createElement("details"),
    summary = el("summary", "Checking your cart…");
  trace.append(summary);
  $("thread").append(trace);
  let reply,
    choices,
    previewText,
    count = 0;
  try {
    await read(
      await api("chat", { message, review_id, visible_review }),
      (event) => {
        if (event.running)
          summary.textContent = (labels[event.running] || event.running) + "…";
        if (event.review) previewText = "";
        if (event.choices) choices = event.choices;
        if (event.profile) showProfile(event.profile);
        if (event.model) trace.append(el("div", event.model));
        if (event.tool) {
          summary.textContent =
            "✦  " + ++count + " tool call" + (count === 1 ? "" : "s");
          trace.append(
            el(
              "div",
              event.tool.replaceAll("_", " ") +
                " · " +
                event.summary +
                " · " +
                event.ms +
                " ms",
            ),
          );
        }
        if (event.text && !count && !event.running)
          summary.textContent = "Genie";
        if (event.text && previewText !== undefined) previewText += event.text;
        else if (event.text) {
          reply ??= bubble("");
          reply.textContent += event.text;
        }
        scrollDown();
      },
    );
    if (choices?.length) {
      const group = el("div", "", "choices");
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", "Choose a suggestion");
      for (const choice of choices) {
        const btn = el("button", choice.label);
        btn.type = "button";
        btn.onclick = () => submit(choice.message, false, choice.label);
        group.append(btn);
      }
      $("thread").append(group);
      scrollDown();
    }
    if (voice && (reply || previewText))
      speechSynthesis.speak(
        new SpeechSynthesisUtterance(
          (reply?.textContent || "") + (previewText || ""),
        ),
      );
  } catch (e) {
    if (!count) trace.remove();
    bubble(e.message);
  } finally {
    let cart;
    try {
      cart = await api("checkout");
    } catch {
      bubble("Couldn’t refresh your cart. Check Orders before retrying.");
    }
    busy = false;
    if (cart) render(cart);
    $("send").disabled = false;
    if (!activeReview && matchMedia("(pointer:fine)").matches)
      $("prompt").focus({ preventScroll: true });
  }
}
$("composer").onsubmit = (e) => {
  e.preventDefault();
  submit($("prompt").value);
};
document
  .querySelectorAll("[data-q]")
  .forEach((b) => (b.onclick = () => submit(b.dataset.q)));
$("clear").onclick = () => submit("Clear cart");
$("reset").onclick = async () => {
  if (!busy) {
    busy = true;
    try {
      await api("chat", { message: "no" }).then((r) => r.text());
      displayReview(null);
      $("thread").replaceChildren($("welcome"));
      $("welcome").hidden = false;
    } catch (e) {
      bubble(e.message);
    } finally {
      busy = false;
    }
    render(await api("checkout"));
  }
};
const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
if (!Speech) $("mic").hidden = true;
else
  $("mic").onclick = () => {
    const rec = new Speech();
    rec.lang = "en-IN";
    rec.onresult = (e) => submit(e.results[0][0].transcript, true);
    rec.onstart = () => ($("prompt").placeholder = "Listening…");
    rec.onend = () =>
      ($("prompt").placeholder = "Ask Genie for anything delicious…");
    rec.start();
  };
init().catch((e) => {
  if (e.message === "Sign in required") {
    sessionStorage.clear();
    location.reload();
  } else bubble(e.message);
});
