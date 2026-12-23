const $ = (id) => document.getElementById(id);
const el = (tag, text, cls) =>
  Object.assign(document.createElement(tag), {
    textContent: text,
    className: cls || "",
  });
let token = sessionStorage.token,
  p,
  mode,
  stream,
  busy = false,
  lastStatus;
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
function render(c) {
  const box = $("cart");
  box.replaceChildren();
  $("count").textContent = c.items.reduce((s, i) => s + i.quantity, 0);
  $("clear").hidden = !c.items.length && c.max_total == null && !c.cart_diet;
  if (!c.items.length) {
    box.innerHTML =
      '<div class="empty"><svg width="84" height="80" viewBox="0 0 84 80"><circle cx="42" cy="40" r="39" fill="#fff2e7"/><g fill="#ffdfbd" stroke="#b75b29" stroke-width="2.2" stroke-linejoin="round"><path d="M24 28h36l4 35H20z"/><path d="M33 33V24a9 9 0 0 1 18 0v9M34 45q8 11 16 0" fill="none"/></g></svg><b>Your cart is empty</b><p>Ask Genie for a recommendation<br>to get started.</p></div>';
  } else {
    box.append(el("b", c.restaurant));
    for (const i of c.items)
      box.append(
        el("p", i.quantity + " × " + i.name + " · ₹" + i.quantity * i.price),
      );
    box.append(el("p", "Total ₹" + c.total + " · " + c.eta_minutes + " min"));
    const btn = el("button", "Review order", "primary");
    if (c.max_total != null && c.total > c.max_total) {
      btn.disabled = true;
      btn.textContent = "Over limit — remove items";
    }
    btn.onclick = () => submit("Preview");
    box.append(btn);
  }
  $("budget").replaceChildren(
    el(
      "span",
      (c.cart_diet ? c.cart_diet + " · " : "") +
        (c.max_total != null ? "Cart limit" : "Default budget"),
    ),
    el("b", "₹" + (c.max_total ?? c.budget)),
  );
  const o = c.latest_order;
  $("track").replaceChildren();
  if (o) {
    const status = o.status.replaceAll("_", " ");
    $("track").append(
      el("b", status),
      el("p", o.restaurant + " · ₹" + o.total),
    );
    if (lastStatus && lastStatus !== o.status)
      bubble("Order update · " + status, "update");
    lastStatus = o.status;
  }
}
async function init() {
  if (!token)
    sessionStorage.token = token = (await api("eval/token", defaults)).token;
  p = await api("profile");
  showProfile(p);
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
      await read(await api("events", undefined, "GET", signal), render);
    } catch {
      if (signal.aborted) return;
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
}
function openForm(type) {
  mode = type;
  $("heading").textContent = $("save").textContent = type;
  $("error").textContent = "";
  $("credentials").hidden = $("credentials").disabled = type === "Save profile";
  $("details").hidden = $("details").disabled = type === "Sign in";
  $("switch").textContent =
    type === "Sign in"
      ? "Create account"
      : type === "Create account"
        ? "Sign in"
        : "";
  for (const [key, value] of Object.entries(p || defaults))
    $("settings").elements[key].value = value;
  $("settings").parentElement.showModal();
}
$("location").onclick =
  $("edit").onclick =
  $("profile").onclick =
    () => openForm("Save profile");
$("close").onclick = () => $("settings").parentElement.close();
$("switch").onclick = () => openForm($("switch").textContent);
$("auth").onclick = async () => {
  if (!sessionStorage.account) return openForm("Sign in");
  await api("logout", {});
  sessionStorage.clear();
  location.reload();
};
$("settings").onsubmit = async (e) => {
  e.preventDefault();
  const { email, password, ...profile } = Object.fromEntries(
    new FormData(e.target),
  );
  if (profile.city) {
    profile.budget = +profile.budget;
    profile.allergens = profile.allergens
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const k of ["lat", "lng"])
      if (profile[k]) profile[k] = +profile[k];
      else delete profile[k];
  }
  try {
    if (mode === "Save profile") await api("profile", profile, "PUT");
    else {
      sessionStorage.token = (
        await api(mode === "Sign in" ? "login" : "signup", {
          email,
          password,
          profile,
        })
      ).token;
      sessionStorage.account = "yes";
    }
    location.reload();
  } catch (err) {
    $("error").textContent = err.message;
  }
};
async function submit(message, voice = false) {
  if (busy || !message.trim()) return;
  busy = true;
  $("send").disabled = true;
  $("prompt").value = "";
  bubble(message, "me");
  const trace = document.createElement("details"),
    summary = el("summary", "Checking your cart…");
  trace.append(summary);
  $("thread").append(trace);
  let reply,
    count = 0;
  try {
    await read(await api("chat", { message }), (event) => {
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
      if (event.text) {
        reply ??= bubble("");
        reply.textContent += event.text;
      }
      scrollDown();
    });
    if (voice && reply)
      speechSynthesis.speak(new SpeechSynthesisUtterance(reply.textContent));
    render(await api("tools/view_cart", {}));
  } catch (e) {
    bubble(e.message);
  } finally {
    busy = false;
    $("send").disabled = false;
    $("prompt").focus();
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
    await api("chat", { message: "no" }).then((r) => r.text());
    $("thread").replaceChildren($("welcome"));
    $("welcome").hidden = false;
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
