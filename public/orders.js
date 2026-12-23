const stages = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];
const labels = [
  "Placed",
  "Accepted",
  "Preparing",
  "Out for delivery",
  "Delivered",
];
const date = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
});
const money = (value) => "₹" + value.toLocaleString("en-IN");
const canCancel = (status) => status === "PLACED" || status === "ACCEPTED";
function node(tag, cls, text = "") {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  return el;
}
function action(cls, text, handler) {
  const btn = node("button", cls, text);
  btn.type = "button";
  btn.onclick = handler;
  return btn;
}
function badge(status) {
  const el = node(
    "b",
    "order-status",
    labels[stages.indexOf(status)] ?? "Cancelled",
  );
  el.dataset.status = status;
  return el;
}

export function setupOrders({ button, track, load, cancel }) {
  const dialog = node("dialog", "orders");
  dialog.id = "ordersDialog";
  dialog.setAttribute("aria-labelledby", "ordersHeading");
  const heading = node("h2", "", "My orders");
  heading.id = "ordersHeading";
  const bar = node("div", "orders-bar");
  const close = action("orders-close", "Close", () => dialog.close());
  bar.append(heading, close);
  const notice = node("div", "orders-notice");
  notice.setAttribute("role", "status");
  const list = node("div", "orders-list");
  dialog.append(bar, notice, list);
  document.body.append(dialog);
  button.setAttribute("aria-haspopup", "dialog");
  button.setAttribute("aria-controls", dialog.id);
  button.onclick = open;
  const details = action("order-details", "View details", open);
  const cards = new Map();
  let latest,
    session = 0,
    timer;

  function addCard(order) {
    const card = node("div", "order-card");
    card.dataset.orderId = order.order_id;
    const title = node("div", "order-line");
    title.append(node("h3", "", order.restaurant), badge(order.status));
    card.append(
      title,
      node(
        "p",
        "order-meta",
        date.format(order.created_at) + " · #" + order.order_id,
      ),
    );
    for (const item of order.items) {
      const row = node("div", "order-line");
      row.append(
        node("span", "", item.quantity + " × " + item.name),
        node("span", "", money(item.quantity * item.price)),
      );
      card.append(row);
    }
    const total = node("div", "order-line order-total");
    total.append(
      node("span", "", "Total"),
      node("span", "", money(order.total)),
    );
    const controls = node("div", "order-controls");
    const error = node("div", "order-error");
    error.setAttribute("role", "alert");
    card.append(total);
    if (order.delivery_address)
      card.append(
        node("p", "order-meta", "Delivery address · " + order.delivery_address),
      );
    if (order.payment) card.append(node("p", "order-meta", order.payment));
    card.append(controls, error);

    function reset() {
      controls.replaceChildren(
        action("order-cancel", "Cancel order", () => {
          error.textContent = "";
          const keep = action("order-keep", "Keep order", () => {
            reset();
            controls.firstChild.focus();
          });
          controls.replaceChildren(
            node("span", "", "Cancel this order?"),
            keep,
            action("order-confirm-cancel", "Yes, cancel", async () => {
              const current = session;
              for (const btn of controls.querySelectorAll("button"))
                btn.disabled = true;
              try {
                const result = await cancel(order.order_id);
                if (current !== session) return;
                if (latest?.order_id === result.order_id) update(result);
                else updateCard(result);
              } catch (e) {
                if (current !== session) return;
                error.textContent = e.message;
                if (
                  canCancel(card.querySelector(".order-status").dataset.status)
                )
                  reset();
                refresh(current);
              }
            }),
          );
          keep.focus();
        }),
      );
    }
    if (canCancel(order.status)) reset();
    cards.set(order.order_id, card);
    return card;
  }

  function updateCard(order) {
    const card = cards.get(order.order_id);
    if (!card) return;
    const old = card.querySelector(".order-status");
    // A slow history request can arrive after a newer SSE event or cancellation.
    if (
      old.dataset.status === "CANCELLED" ||
      (order.status !== "CANCELLED" &&
        stages.indexOf(order.status) <= stages.indexOf(old.dataset.status))
    )
      return;
    old.replaceWith(badge(order.status));
    if (!canCancel(order.status)) {
      const controls = card.querySelector(".order-controls");
      const focused = controls.contains(document.activeElement);
      controls.replaceChildren();
      if (focused) close.focus();
    }
    notice.textContent =
      order.restaurant +
      " · " +
      card.querySelector(".order-status").textContent;
  }

  async function refresh(current) {
    clearTimeout(timer);
    try {
      const orders = await load();
      if (current !== session || !dialog.open) return;
      if (!cards.size)
        notice.textContent = orders.length
          ? ""
          : "No orders yet. Confirm a cart in Genie to place your first order.";
      for (const order of orders) {
        if (cards.has(order.order_id)) updateCard(order);
        else list.append(addCard(order));
      }
      // The cart stream only covers the latest order.
      if (
        orders
          .slice(1)
          .some((o) => !["CANCELLED", "DELIVERED"].includes(o.status))
      )
        timer = setTimeout(() => refresh(current), 5000);
    } catch (e) {
      if (current === session && dialog.open)
        notice.replaceChildren(
          node("span", "", e.message),
          action("orders-retry", "Retry", () => refresh(current)),
        );
    }
  }
  function clear() {
    session++;
    clearTimeout(timer);
    cards.clear();
    list.replaceChildren();
    notice.textContent = "";
  }
  function open() {
    if (dialog.open) return;
    clear();
    notice.textContent = "Loading orders…";
    dialog.showModal();
    refresh(session);
  }
  dialog.onclose = () => {
    if (!dialog.open) clear();
  };
  function update(order) {
    if (!order) {
      if (latest) {
        dialog.close();
        clear();
        track.replaceChildren();
        latest = null;
      }
      return;
    }
    if (dialog.open) {
      if (cards.has(order.order_id)) updateCard(order);
      else {
        notice.textContent = "";
        list.prepend(addCard(order));
      }
    }
    if (
      latest?.order_id === order.order_id &&
      (latest.status === order.status || latest.status === "CANCELLED")
    )
      return;
    latest = order;
    const top = node("div", "order-line");
    top.append(node("h2", "", "Latest order"), badge(order.status));
    const line = node("div", "order-line");
    line.append(
      node("span", "", order.restaurant + " · " + money(order.total)),
      details,
    );
    track.replaceChildren(top);
    if (order.status !== "CANCELLED") {
      const progress = node("div", "order-progress");
      progress.setAttribute("aria-hidden", "true");
      stages.forEach((_, i) =>
        progress.append(
          node("span", i <= stages.indexOf(order.status) ? "done" : ""),
        ),
      );
      track.append(progress);
    }
    track.append(line);
  }
  return update;
}
