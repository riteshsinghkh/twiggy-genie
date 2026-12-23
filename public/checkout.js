const money = (value) => "₹" + value.toLocaleString("en-IN");

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function summary(card, review) {
  const heading = element("div", "checkout-heading");
  heading.append(
    element("b", "", review.restaurant),
    element("span", "checkout-eta", review.eta_minutes + " min"),
  );
  const items = element("ul", "checkout-items");
  for (const item of review.items) {
    const line = element("li", "checkout-line");
    line.append(
      element("span", "", item.quantity + " × " + item.name),
      element("span", "", money(item.quantity * item.price)),
    );
    items.append(line);
  }
  const total = element("div", "checkout-line checkout-total");
  total.append(
    element("b", "", "Total"),
    element("b", "", money(review.total)),
  );
  const destination = [review.address, review.city].filter(Boolean).join(", ");
  card.append(
    heading,
    items,
    total,
    element("div", "checkout-address", "Deliver to " + destination),
    element("div", "checkout-address", "Pay on delivery · Demo"),
  );
}

export function renderCheckout(
  container,
  { review, confirm, decline, busy, compact },
) {
  const card = element(
    "div",
    compact ? "checkout checkout--compact" : "checkout checkout--review",
  );
  card.setAttribute("role", "group");
  card.setAttribute(
    "aria-label",
    review.second ? "Final confirmation" : "Order review",
  );
  if (!compact) summary(card, review);

  if (review.requires_second_confirmation || review.second) {
    const limit =
      review.total > review.budget
        ? "your " + money(review.budget) + " default budget"
        : "₹2,000";
    const step = review.second
      ? "Confirm again to place this order."
      : "We’ll ask you to confirm twice.";
    card.append(
      element("div", "checkout-warning", "Above " + limit + ". " + step),
    );
  }

  const actions = element("div", "checkout-actions");
  function action(className, text, handler) {
    const button = element("button", className, text);
    button.type = "button";
    button.disabled = Boolean(busy);
    button.onclick = () => handler(review);
    actions.append(button);
  }
  const label = review.second ? "Confirm again" : "Place order";
  action("checkout-confirm", label + " · " + money(review.total), confirm);
  action("checkout-decline", "Not now", decline);
  card.append(actions);
  if (!compact) {
    const expiry = new Date(review.expires_at).toLocaleTimeString("en-IN", {
      hour: "numeric",
      minute: "2-digit",
      second: "2-digit",
    });
    card.append(
      element(
        "div",
        "checkout-hint",
        "Or reply “yes” in chat. Review expires at " + expiry + ".",
      ),
    );
  }
  container.append(card);
  return card;
}
