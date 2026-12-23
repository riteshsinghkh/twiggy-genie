const node = (tag, cls, text = "") =>
  Object.assign(document.createElement(tag), {
    className: cls,
    textContent: text,
  });
function action(cls, text, onclick) {
  return Object.assign(node("button", "discover-" + cls, text), {
    type: "button",
    onclick,
  });
}

export function setupDiscover({ button, api, add }) {
  const dialog = node("dialog", "discover");
  dialog.id = "discoverDialog";
  dialog.setAttribute("aria-labelledby", "discoverTitle");
  button.setAttribute("aria-haspopup", "dialog");
  button.setAttribute("aria-controls", dialog.id);
  const header = node("div", "discover-header");
  const title = node("h2", "", "Browse restaurants");
  title.id = "discoverTitle";
  const close = action("close", "✕", () => dialog.close());
  close.setAttribute("aria-label", "Close browse");
  const back = action("back", "←", () => {
    restaurant = null;
    search.value = query;
    load();
    search.focus();
  });
  back.setAttribute("aria-label", "Back to restaurants");
  header.append(back, title, close);

  const search = Object.assign(node("input", "discover-search"), {
    id: "discoverSearch",
    type: "search",
    maxLength: 120,
    autofocus: true,
  });
  search.setAttribute("aria-label", "Search restaurants, cuisines or dishes");
  const filters = node("div", "discover-filters");
  const status = node("div", "discover-status");
  status.setAttribute("role", "status");
  const list = node("div", "discover-list");
  const footer = node("div", "discover-footer");
  const note = node("span", "discover-note");
  note.setAttribute("role", "status");
  const view = action("cart", "View cart", () => {
    dialog.close();
    document.getElementById("cart").scrollIntoView({ block: "center" });
  });
  footer.append(note, view);
  dialog.append(header, search, filters, status, list, footer);
  document.body.append(dialog);

  let restaurant,
    query,
    cuisine,
    timer,
    version = 0,
    adding = false;
  const dietary = { veg: "Veg", nonveg: "Non-veg", egg: "Egg" };
  function menuItem(d) {
    const row = node("div", "discover-item");
    const info = node("div", "discover-info");
    const diet = node(
      "span",
      "discover-diet",
      d.jain_friendly ? "Jain-friendly" : dietary[d.veg_type],
    );
    diet.dataset.type = d.veg_type;
    info.append(
      diet,
      node("b", "", d.name),
      node(
        "span",
        "discover-meta",
        `₹${d.price} · ★ ${d.rating} · ${d.eta_minutes} min · Spice ${d.spice_level}/5`,
      ),
    );
    if (d.allergens.length)
      info.append(
        node(
          "span",
          "discover-allergens",
          "Contains " + d.allergens.join(", ").replaceAll("_", " "),
        ),
      );
    const buy = action("add", "Add +", async () => {
      if (adding) return;
      adding = true;
      toggleAdd();
      note.textContent = "Adding…";
      try {
        await add(d);
        note.textContent = "Added " + d.name;
      } catch (e) {
        note.textContent = e.message;
      } finally {
        adding = false;
        toggleAdd();
      }
    });
    buy.dataset.id = d.id;
    buy.disabled = adding;
    buy.setAttribute("aria-label", "Add " + d.name);
    row.append(info, buy);
    return row;
  }
  function toggleAdd() {
    list
      .querySelectorAll(".discover-add")
      .forEach((btn) => (btn.disabled = adding));
  }
  function card(r) {
    const row = action("restaurant", "", () => {
      query = search.value;
      restaurant = r;
      load();
      back.focus();
    });
    row.dataset.id = r.id;
    row.append(
      node("span", "discover-cuisine-name", r.cuisine),
      node("b", "", r.name),
      node(
        "span",
        "discover-meta",
        `★ ${r.rating} · From ₹${r.min_price} · ${r.eta_minutes} min`,
      ),
      node(
        "span",
        "discover-pick",
        r.best_match.name + " · ₹" + r.best_match.price,
      ),
    );
    return row;
  }
  function filterByCuisine(results) {
    const names = new Set(results.map((r) => r.cuisine));
    if (cuisine) names.add(cuisine);
    filters.replaceChildren(
      ...["", ...Array.from(names).sort()].map((name) => {
        const btn = action("cuisine", name || "All", () => {
          cuisine = name;
          filterByCuisine(results);
          filters.querySelector('[aria-pressed="true"]').focus();
          showRestaurants(results);
        });
        btn.setAttribute("aria-pressed", String(name === cuisine));
        return btn;
      }),
    );
  }
  function showRestaurants(results) {
    const rows = results.filter((r) => !cuisine || cuisine === r.cuisine);
    status.textContent = rows.length
      ? rows.length + " open nearby · Filtered by your preferences"
      : "No restaurants match. Try another search or cuisine.";
    list.replaceChildren(...rows.map(card));
    list.scrollTop = 0;
  }
  async function load(delay = 0) {
    const current = ++version;
    clearTimeout(timer);
    back.hidden = !restaurant;
    title.textContent = restaurant?.name || "Browse restaurants";
    search.placeholder = restaurant
      ? "Search this menu"
      : "Search dishes, cuisines or restaurants";
    list.classList.toggle("discover-grid", !restaurant);
    list.replaceChildren();
    filters.replaceChildren();
    status.textContent = "Finding matches…";
    timer = setTimeout(async () => {
      const query = search.value.trim();
      try {
        if (restaurant) {
          const { dishes } = await api("tools/get_menu", {
            restaurant_id: restaurant.id,
            query,
          });
          if (version !== current) return;
          status.textContent = dishes.length
            ? "Menu · " + restaurant.cuisine + " · ★ " + restaurant.rating
            : "No dishes match. Try another search.";
          list.replaceChildren(...dishes.map(menuItem));
          list.scrollTop = 0;
        } else {
          const { restaurants } = await api("tools/search_restaurants", {
            query,
          });
          if (version !== current) return;
          filterByCuisine(restaurants);
          showRestaurants(restaurants);
        }
      } catch (e) {
        if (version === current) status.textContent = e.message;
      }
    }, delay);
  }
  search.oninput = () => {
    if (!restaurant) cuisine = "";
    load(180);
  };
  dialog.onclose = () => {
    version++;
    clearTimeout(timer);
  };
  button.onclick = () => {
    restaurant = null;
    cuisine = query = search.value = "";
    note.textContent = "One restaurant per cart";
    load();
    dialog.showModal();
  };
}
