const $ = (id) => document.getElementById(id);

export function setupAuth({ api, getProfile, defaults }) {
  const form = $("settings"),
    dialog = form.parentElement,
    fields = form.elements;
  const credentials = $("credentials"),
    details = $("details");
  const save = $("save"),
    toggle = $("switch"),
    close = $("close"),
    error = $("error");
  const account = "Create account",
    login = "Sign in",
    address = "Delivery address",
    edit = "Save profile";
  let mode,
    checkout,
    submitting = false;

  dialog.classList.add("auth-dialog");
  dialog.setAttribute("aria-labelledby", "heading");
  dialog.setAttribute("aria-describedby", "auth-context");
  const context = document.createElement("p");
  context.id = "auth-context";
  credentials.before(context);
  error.setAttribute("role", "alert");
  close.setAttribute("aria-label", "Close");
  fields.email.autocomplete = "username";
  fields.password.maxLength = 128;
  fields.address.autocomplete = "street-address";
  fields.address.placeholder = "House or flat, street and area";
  fields.address.oninput = () => fields.address.setCustomValidity("");
  const passwordHelp = document.createElement("small");
  passwordHelp.id = "password-help";
  passwordHelp.textContent = "Use 8 to 128 characters.";
  fields.password.setAttribute("aria-describedby", passwordHelp.id);
  credentials.append(passwordHelp);

  const advanced = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = "Delivery coordinates (optional)";
  advanced.append(summary, fields.lat.closest(".row"));
  details.append(advanced);
  const note = details.querySelector("small");
  advanced.append(note);
  note.textContent =
    "ETA uses the city centre unless you supply both coordinates.";
  fields.lat.min = -90;
  fields.lat.max = 90;
  fields.lng.min = -180;
  fields.lng.max = 180;
  for (const field of [fields.lat, fields.lng]) {
    field.oninvalid = () => {
      advanced.open = true;
    };
    field.oninput = () => {
      fields.lat.required = Boolean(fields.lng.value);
      fields.lng.required = Boolean(fields.lat.value);
    };
  }
  const back = document.createElement("button");
  back.type = "button";
  back.textContent = "Back to cart";
  back.className = "auth-back";
  form.append(back);

  function showMode(type) {
    mode = type;
    error.textContent = "";
    credentials.hidden = credentials.disabled =
      mode === edit || mode === address;
    details.hidden = details.disabled = mode === login;
    advanced.hidden = mode === address;
    for (const input of details.elements) {
      input.disabled = input !== fields.address && mode === address;
      input.closest("label").hidden = input.disabled;
    }
    fields.password.autocomplete =
      mode === account ? "new-password" : "current-password";
    passwordHelp.hidden = mode !== account;
    $("heading").textContent = mode === edit ? "Delivery & preferences" : mode;
    save.textContent = mode === address ? "Save address" : mode;
    toggle.hidden = credentials.hidden;
    toggle.textContent = mode === login ? account : login;
    back.hidden = !checkout;
    context.textContent =
      mode === address
        ? "Where should we deliver in " +
          fields.city.value +
          "? Your cart will stay the same."
        : mode === edit
          ? "Saving preferences clears your cart."
          : checkout
            ? "Continue to checkout. You’ll review the delivery address and total before placing your order."
            : mode === account
              ? "Save your delivery details and food preferences."
              : "Access your saved preferences and order history.";
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    (mode === address
      ? fields.address
      : mode === edit
        ? fields.city
        : fields.email
    ).focus({ preventScroll: true });
  }

  function openForm(type, forCheckout = false) {
    if (submitting) return;
    checkout = forCheckout;
    form.reset();
    const profile = getProfile() || defaults;
    for (const [key, value] of Object.entries(profile)) {
      if (details.contains(fields.namedItem(key)))
        fields.namedItem(key).value = Array.isArray(value)
          ? value.join(", ")
          : value;
    }
    fields.lat.oninput();
    fields.address.minLength = checkout || type === address ? 3 : 1;
    fields.address.setCustomValidity("");
    if (
      (checkout || type === address) &&
      /^city centre$/i.test(fields.address.value.trim())
    )
      fields.address.value = "";
    advanced.open = profile.lat != null;
    showMode(type);
  }

  $("location").onclick =
    $("edit").onclick =
    $("profile").onclick =
      () => openForm(edit);
  back.onclick = close.onclick = () => dialog.close();
  dialog.oncancel = (e) => {
    if (submitting) e.preventDefault();
  };
  dialog.onclose = () => {
    fields.password.value = "";
  };
  toggle.onclick = () => {
    fields.password.value = "";
    showMode(mode === login ? account : login);
  };
  $("auth").onclick = async () => {
    if (!sessionStorage.account) return openForm(login);
    try {
      await api("logout", {});
    } finally {
      for (const key of ["token", "account", "resumeCheckout", "notice"])
        sessionStorage.removeItem(key);
      location.reload();
    }
  };

  form.onsubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    const { email, password, ...profile } = Object.fromEntries(
      new FormData(form),
    );
    if (profile.address !== undefined) {
      profile.address = profile.address.trim();
      if (
        !profile.address ||
        ((checkout || mode === address) &&
          /^city centre$/i.test(profile.address))
      ) {
        fields.address.setCustomValidity("Enter your delivery address.");
        fields.address.reportValidity();
        return;
      }
    }
    if (profile.city) {
      profile.budget = Number(profile.budget);
      profile.allergens = profile.allergens
        .split(",")
        .map((a) => a.trim())
        .filter(Boolean);
      for (const key of ["lat", "lng"]) {
        if (profile[key]) profile[key] = Number(profile[key]);
        else delete profile[key];
      }
    }
    submitting = true;
    error.textContent = "";
    save.textContent =
      mode === login
        ? "Signing in…"
        : mode === account
          ? "Creating account…"
          : "Saving…";
    for (const btn of [save, close, toggle, back]) btn.disabled = true;
    try {
      if (mode === edit) await api("profile", profile, "PUT");
      else if (mode === address) {
        await api("address", { address: profile.address }, "PUT");
        if (checkout) sessionStorage.resumeCheckout = "yes";
      } else {
        const result = await api(mode === login ? "login" : "signup", {
          email: email.trim(),
          password,
          profile,
          transfer_cart: true,
        });
        sessionStorage.token = result.token;
        sessionStorage.account = "yes";
        if (result.notice) sessionStorage.notice = result.notice;
        else sessionStorage.removeItem("notice");
        if (checkout) sessionStorage.resumeCheckout = "yes";
        else sessionStorage.removeItem("resumeCheckout");
      }
      location.reload();
    } catch (err) {
      error.textContent = err.message;
      error.scrollIntoView({ block: "nearest" });
      submitting = false;
      save.textContent = mode === address ? "Save address" : mode;
      for (const btn of [save, close, toggle, back]) btn.disabled = false;
    }
  };
  return openForm;
}
