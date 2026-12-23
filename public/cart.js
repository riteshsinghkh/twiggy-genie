import { renderCheckout } from "./checkout.js";

const money = (value) => "₹" + value.toLocaleString("en-IN");
function node(tag, cls, text = "") {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  return el;
}

export function renderCart(
  box,
  {
    cart,
    profile,
    guest,
    busy,
    review,
    checkoutActions,
    login,
    edit,
    preview,
    change,
  },
) {
  const limit = cart.max_total ?? Infinity;
  function action(cls, label, handler) {
    const button = node("button", cls, label);
    button.type = "button";
    button.disabled = Boolean(busy);
    button.onclick = () => handler();
    return button;
  }

  const header = node("div", "cart-line cart-restaurant");
  header.append(
    node("b", "", cart.restaurant),
    node("span", "checkout-eta", cart.eta_minutes + " min"),
  );
  const items = node("ul", "cart-items");
  for (const item of cart.items) {
    const { name, quantity, price } = item;
    const row = node("li", "cart-item");
    row.dataset.dishId = item.id;
    const nameLine = node("div", "cart-line");
    nameLine.append(
      node("span", "", name),
      node("b", "", money(quantity * price)),
    );
    const controls = node("div", "cart-line");
    const stepper = node("div", "cart-stepper");
    const minus = action("cart-minus", "−", () => change(item, quantity - 1));
    minus.setAttribute(
      "aria-label",
      (quantity === 1 ? "Remove " : "Decrease quantity of ") + name,
    );
    const plus = action("cart-plus", "+", () => change(item, quantity + 1));
    plus.setAttribute("aria-label", "Increase quantity of " + name);
    if (quantity >= 100 || cart.total + price > limit) {
      plus.disabled = true;
      plus.title =
        quantity >= 100
          ? "Maximum 100 per dish"
          : "Exceeds your " + money(limit) + " cart limit";
    }
    const count = node("span", "cart-quantity", quantity);
    count.setAttribute("aria-live", "polite");
    stepper.append(minus, count, plus);
    controls.append(node("span", "cart-unit", money(price) + " each"), stepper);
    row.append(nameLine, controls);
    items.append(row);
  }
  const delivery = node("div", "cart-line cart-delivery");
  const address = node("div", "");
  address.append(
    node("b", "", "Deliver to"),
    node(
      "div",
      "cart-address",
      [profile.address, profile.city].filter(Boolean).join(", "),
    ),
  );
  const editAddress = action("cart-edit", "Edit", edit);
  editAddress.setAttribute("aria-label", "Edit delivery address");
  delivery.append(address, editAddress);

  const total = node("div", "cart-line cart-total");
  total.append(node("b", "", "Total"), node("b", "", money(cart.total)));
  box.replaceChildren(header, items, delivery, total);
  if (cart.total > limit) {
    const alert = node(
      "div",
      "checkout-warning",
      "Reduce the cart by " +
        money(cart.total - limit) +
        " to stay within your limit.",
    );
    alert.setAttribute("role", "alert");
    box.append(alert);
  } else if (guest) {
    const button = action("primary cart-login", "Sign in to checkout", login);
    button.setAttribute("aria-haspopup", "dialog");
    box.append(
      button,
      node(
        "div",
        "cart-note",
        "Review your items and address before placing the order.",
      ),
    );
  } else if (!profile.address || profile.address === "City centre") {
    const button = action(
      "primary cart-add-address",
      "Add delivery address",
      edit,
    );
    button.setAttribute("aria-haspopup", "dialog");
    box.append(button);
  } else if (review) {
    box.append(node("div", "cart-note", "Pay on delivery · Demo"));
    renderCheckout(box, { ...checkoutActions(review), busy, compact: true });
  } else {
    box.append(action("primary cart-review", "Review order", preview));
  }
}
