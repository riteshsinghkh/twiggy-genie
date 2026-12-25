import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  one,
  orderHistory,
  deliveryUpdates,
  transferGuest,
  run,
  tools,
  invoke,
  prefs,
  restrict,
  clearEmptyLimits,
  profileSchema,
  secret,
  hash,
  check,
} from "./commerce.js";
import {
  exclusions,
  priceLimit,
  dietRequest,
  dessertPreference,
} from "./restrictions.js";
import { interpret } from "./model.js";
import { chat, isApproval } from "./genie.js";
if (!process.env.PUBLIC_ORIGIN && process.env.RAILWAY_PUBLIC_DOMAIN)
  process.env.PUBLIC_ORIGIN = "https://" + process.env.RAILWAY_PUBLIC_DOMAIN;
const derive = promisify(scrypt);
const app = express();
// Railway terminates TLS at its edge. Trust only the immediate proxy.
if (process.env.RAILWAY_ENVIRONMENT) app.set("trust proxy", 1);
app.use(helmet(), express.json({ limit: "32kb" }), express.static("public"));
app.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (
    req.headers.origin &&
    req.headers.origin !== process.env.PUBLIC_ORIGIN &&
    req.headers.origin !== req.protocol + "://" + req.headers.host
  )
    return res.sendStatus(403);
  next();
});
// Only browser guests are restricted. Evaluation tokens remain independent MCP identities.
run(
  "CREATE TABLE IF NOT EXISTS web_guests(user INTEGER PRIMARY KEY REFERENCES users(id))",
);
function issue(res, id, notice) {
  const token = secret();
  run(
    "INSERT INTO sessions VALUES(?,?,?)",
    hash(token),
    id,
    Date.now() + 7 * 86400000,
  );
  res.json({ token, notice });
}
app.get("/healthz", (req, res) =>
  res.json({ ok: one("SELECT 1 AS ok").ok === 1 }),
);
const limit = rateLimit({ windowMs: 60000, limit: 120 });
app.post(["/api/guest", "/api/eval/token"], limit, (req, res) => {
  const p = profileSchema.parse(req.body);
  const id = run(
    "INSERT INTO users(profile) VALUES(?)",
    JSON.stringify(p),
  ).lastInsertRowid;
  if (req.path === "/api/guest") {
    run("INSERT INTO web_guests(user) VALUES(?)", id);
    const legacy = sessionFor(req);
    if (legacy && !legacy.email && !legacy.guest)
      run(
        "UPDATE users SET (profile,cart,limits)=(SELECT profile,cart,limits FROM users WHERE id=?) WHERE id=?",
        legacy.user,
        id,
      );
  }
  issue(res, id);
});
function sessionFor(req) {
  const token = req.headers.authorization?.match(
    /^Bearer ([a-f0-9]{64})$/i,
  )?.[1];
  if (!token) return;
  const session = one(
    "SELECT s.user, g.user AS guest, u.email FROM sessions s JOIN users u ON u.id=s.user LEFT JOIN web_guests g ON g.user=s.user WHERE s.hash=? AND s.expires>?",
    hash(token),
    Date.now(),
  );
  if (session) return { ...session, token };
}
function signedIn(req, res, user) {
  const source = req.body.transfer_cart === true && sessionFor(req);
  let notice;
  if (source?.guest) {
    notice = transferGuest(source.user, user);
    chatState.delete(hash(source.token));
    run("DELETE FROM sessions WHERE hash=?", hash(source.token));
  }
  issue(res, user, notice);
}
app.post(
  ["/api/signup", "/api/login"],
  rateLimit({ windowMs: 60000, limit: 20 }),
  async (req, res) => {
    const { email, password } = z
      .object({
        email: z.string().trim().email().toLowerCase(),
        password: z.string().min(8).max(128),
      })
      .parse(req.body);
    const row = one("SELECT * FROM users WHERE email=?", email);
    const salt = row?.password.split(".")[0] || secret();
    const digest = await derive(password, salt, 64);
    if (req.path.endsWith("signup")) {
      const p = profileSchema.parse(req.body.profile);
      const result = run(
        "INSERT OR IGNORE INTO users(email,password,profile) VALUES(?,?,?)",
        email,
        salt + "." + digest.toString("hex"),
        JSON.stringify(p),
      );
      check(result.changes, "Account already exists");
      return signedIn(req, res, result.lastInsertRowid);
    }
    check(
      row &&
        timingSafeEqual(digest, Buffer.from(row.password.split(".")[1], "hex")),
      "Invalid credentials",
    );
    signedIn(req, res, row.id);
  },
);
app.use((req, res, next) => {
  const session = sessionFor(req);
  if (!session)
    return res
      .status(401)
      .set("WWW-Authenticate", "Bearer")
      .json({ error: "Sign in required" });
  req.user = session.user;
  req.token = session.token;
  req.guest = Boolean(session.guest);
  req.account = Boolean(session.email);
  next();
});
app.post("/api/logout", (req, res) => {
  chatState.delete(hash(req.token));
  run("DELETE FROM sessions WHERE hash=?", hash(req.token));
  res.json({ ok: true });
});
app.get("/api/session", (req, res) =>
  res.json({
    account: req.account,
    guest: req.guest,
    profile: prefs(req.user),
  }),
);
app.put("/api/address", (req, res) => {
  const address = z
    .string()
    .trim()
    .min(3)
    .max(250)
    .refine((v) => !/^city centre$/i.test(v), "Enter your delivery address")
    .parse(req.body.address);
  const profile = { ...prefs(req.user), address };
  run(
    "UPDATE users SET profile=?,confirmation=NULL WHERE id=?",
    JSON.stringify(profile),
    req.user,
  );
  chatState.delete(hash(req.token));
  res.json(profile);
});
app.get("/api/profile", (req, res) => res.json(prefs(req.user)));
app.put("/api/profile", (req, res) => {
  const p = profileSchema.parse(req.body);
  run(
    "UPDATE users SET profile=?,cart='{}',limits='{}',confirmation=NULL WHERE id=?",
    JSON.stringify(p),
    req.user,
  );
  chatState.delete(hash(req.token));
  res.json(p);
});
function callTool(req, name, args) {
  if (req.guest && ["preview_order", "place_order"].includes(name))
    throw Error("Sign in to checkout");
  return invoke(req.user, name, args);
}
app.post("/api/tools/:name", (req, res) =>
  res.json(callTool(req, req.params.name, req.body || {})),
);
app.post("/mcp", async (req, res) => {
  const server = new McpServer({ name: "twiggy", version: "1.0.0" });
  for (const [name, [description, input, outputSchema]] of Object.entries(
    tools,
  )) {
    server.registerTool(
      name,
      { description, inputSchema: z.strictObject(input), outputSchema },
      async (args) => {
        try {
          const data = callTool(req, name, args);
          return {
            content: [{ type: "text", text: JSON.stringify(data) }],
            structuredContent: data,
          };
        } catch (e) {
          return {
            isError: true,
            content: [{ type: "text", text: e.message }],
          };
        }
      },
    );
  }
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on("close", () => server.close());
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});
app.all("/mcp", (req, res) => res.set("Allow", "POST").sendStatus(405));
const chatState = new Map(),
  busy = new Set();
// Reclaim abandoned drafts, including those from anonymous sessions.
setInterval(() => {
  for (const [key, state] of chatState) {
    if (state.review?.expires_at <= Date.now()) {
      delete state.review;
      delete state.pending;
    }
    if (state.lastActive < Date.now() - 24 * 60 * 60 * 1000)
      chatState.delete(key);
  }
}, 60000).unref();
app.get("/api/orders", (req, res) =>
  res.json({ orders: orderHistory(req.user) }),
);

// A browser review is a reference to a session draft, never an MCP credential.
function currentReview(user, state) {
  if (!state?.pending || !state.review || state.review.expires_at <= Date.now())
    return null;
  const stored = JSON.parse(
    one("SELECT confirmation FROM users WHERE id=?", user).confirmation,
  );
  return stored?.digest === hash(state.pending) ? state.review : null;
}
function checkout(req) {
  return {
    ...invoke(req.user, "view_cart", {}),
    review: currentReview(req.user, chatState.get(hash(req.token))),
  };
}
app.get("/api/checkout", (req, res) => res.json(checkout(req)));
app.post("/api/chat", async (req, res) => {
  const message = z.string().trim().min(1).max(600).parse(req.body.message);
  const id = req.user;
  check(!busy.has(id), "Wait for Genie to finish");
  const state = chatState.get(hash(req.token)) || {};
  const stale = "This review has changed or expired. Review your cart again.";
  if (isApproval(message) && req.body.visible_review !== undefined) {
    check(
      (currentReview(id, state)?.review_id ?? null) === req.body.visible_review,
      stale,
    );
  }
  if (req.body.review_id !== undefined) {
    check(
      ["yes", "no"].includes(message) &&
        typeof req.body.review_id === "string" &&
        currentReview(id, state)?.review_id === req.body.review_id,
      stale,
    );
  }
  busy.add(id);
  state.lastActive = Date.now();
  chatState.set(hash(req.token), state);
  res.set({
    "Content-Type": "application/x-ndjson",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  const send = (data) => res.write(JSON.stringify(data) + "\n");
  try {
    if (
      /^(no|stop|nah|nahi)[.!?]*$/i.test(message) &&
      currentReview(id, state)
    ) {
      run(
        "UPDATE users SET confirmation=NULL WHERE id=? AND json_extract(confirmation,'$.digest')=?",
        id,
        hash(state.pending),
      );
      delete state.review;
      delete state.pending;
    }
    const tags = exclusions(message);
    const diet = dietRequest(message);
    const personal =
      /\b(?:i am|i['’]m|i follow|my diet is|i eat only|i only eat)\s+(?:(?:a|an|strict|pure|now|strictly)\s+)*(?:veg(?:etarian)?|jain|eggetarian)\b/i.test(
        message,
      );
    const max_total = priceLimit(message);
    let safety = restrict(id, tags, {
      diet,
      personal,
      max_total,
      desserts: dessertPreference(message),
    });
    if (safety.changed || tags.length) delete state.pending;
    let plan;
    if (
      process.env.GROQ_API_KEY &&
      !/\bcuisines?\b|^(?:option\s*)?\d+$/i.test(message) &&
      !/^(yes|ok|sure|go ahead|confirm|haan|no|preview|track|cancel|clear|make it|swap|remove|replace|my usual|reorder)\b/i.test(
        message,
      )
    ) {
      try {
        plan = await interpret(message);
        if (plan.allergens.length || plan.max_total > 0) {
          const update = restrict(id, plan.allergens, {
            max_total:
              plan.max_total > 0 ? Math.min(plan.max_total, 100000) : undefined,
          });
          safety = {
            profile: update.profile,
            removed: safety.removed + update.removed,
          };
          delete state.pending;
        }
        send({ model: "Groq" });
      } catch {
        send({ model: "local fallback" });
      }
    }
    if (personal && diet)
      send({
        profile: safety.profile,
        text: "Saved diet preference: " + safety.profile.diet + ". ",
      });
    if (safety.removed)
      send({
        text: "Removed conflicting cart items and cancelled the previous preview. ",
      });
    if (tags.length || plan?.allergens.length) {
      send({ profile: safety.profile });
      send({
        text: "Saved exclusions: " + safety.profile.allergens.join(", ") + ". ",
      });
    }
    if (safety.profile.allergens.includes("unidentified")) {
      send({
        action: "clarify",
        text: "I can’t identify a safe match. Could you review the allergy list in My profile?",
      });
      return;
    }
    state.checkoutStep = req.guest
      ? "login"
      : req.account && /^city centre$/i.test(prefs(id).address)
        ? "address"
        : null;
    const answer = await chat(
      message,
      prefs(id),
      state,
      req.token,
      "http://127.0.0.1:" + server.address().port + "/mcp",
      send,
      plan,
    );
    if (/^(clear|empty) (?:my )?cart[.!?]*$/i.test(message))
      clearEmptyLimits(id);
    for (const word of answer.match(/\S+\s*/g) || []) {
      send({ text: word });
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  } catch (e) {
    send({ text: e.message });
  } finally {
    busy.delete(id);
    res.end();
  }
});
app.get("/api/events", (req, res) => {
  res.set({ "Content-Type": "text/event-stream", "X-Accel-Buffering": "no" });
  res.flushHeaders();
  let prev;
  const tick = () => {
    if (
      !one(
        "SELECT user FROM sessions WHERE hash=? AND expires>?",
        hash(req.token),
        Date.now(),
      )
    )
      return res.end();
    const cart = checkout(req);
    const data = JSON.stringify({
      ...cart,
      deliveries: deliveryUpdates(req.user),
    });
    if (data !== prev) res.write("data: " + data + "\n\n");
    else res.write(": alive\n\n");
    prev = data;
  };
  tick();
  const timer = setInterval(tick, 1500);
  res.on("close", () => clearInterval(timer));
});
app.use((e, req, res, next) => {
  if (res.headersSent) return next(e);
  res.status(400).json({ error: e.issues?.[0]?.message || e.message });
});
export const server = app.listen(
  Number(process.env.PORT ?? 3000),
  process.env.HOST ||
    (process.env.RAILWAY_ENVIRONMENT ? "0.0.0.0" : "127.0.0.1"),
  (err) => {
    if (err) throw err;
    console.log("Twiggy on port " + server.address().port);
  },
);
