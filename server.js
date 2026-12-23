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
import { exclusions, priceLimit, dietRequest } from "./restrictions.js";
import { interpret } from "./model.js";
import { chat } from "./genie.js";
if (!process.env.PUBLIC_ORIGIN && process.env.RAILWAY_PUBLIC_DOMAIN)
  process.env.PUBLIC_ORIGIN = "https://" + process.env.RAILWAY_PUBLIC_DOMAIN;
const derive = promisify(scrypt);
const app = express();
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
function issue(res, id) {
  const token = secret();
  run(
    "INSERT INTO sessions VALUES(?,?,?)",
    hash(token),
    id,
    Date.now() + 7 * 86400000,
  );
  res.json({ token });
}
app.get("/healthz", (req, res) =>
  res.json({ ok: one("SELECT 1 AS ok").ok === 1 }),
);
const limit = rateLimit({ windowMs: 60000, limit: 120 });
app.post("/api/eval/token", limit, (req, res) => {
  const p = profileSchema.parse(req.body);
  issue(
    res,
    run("INSERT INTO users(profile) VALUES(?)", JSON.stringify(p))
      .lastInsertRowid,
  );
});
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
      return issue(res, result.lastInsertRowid);
    }
    check(
      row &&
        timingSafeEqual(digest, Buffer.from(row.password.split(".")[1], "hex")),
      "Invalid credentials",
    );
    issue(res, row.id);
  },
);
app.use((req, res, next) => {
  const token = req.headers.authorization?.match(
    /^Bearer ([a-f0-9]{64})$/i,
  )?.[1];
  const session =
    token &&
    one(
      "SELECT user FROM sessions WHERE hash=? AND expires>?",
      hash(token),
      Date.now(),
    );
  if (!session)
    return res
      .status(401)
      .set("WWW-Authenticate", "Bearer")
      .json({ error: "Sign in required" });
  req.user = session.user;
  req.token = token;
  next();
});
app.post("/api/logout", (req, res) => {
  chatState.delete(hash(req.token));
  run("DELETE FROM sessions WHERE hash=?", hash(req.token));
  res.json({ ok: true });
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
app.post("/api/tools/:name", (req, res) =>
  res.json(invoke(req.user, req.params.name, req.body || {})),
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
          const data = invoke(req.user, name, args);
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
app.post("/api/chat", async (req, res) => {
  const message = z.string().trim().min(1).max(600).parse(req.body.message);
  const id = req.user;
  check(!busy.has(id), "Wait for Genie to finish");
  busy.add(id);
  const state = chatState.get(hash(req.token)) || {};
  chatState.set(hash(req.token), state);
  res.set("Content-Type", "application/x-ndjson");
  res.flushHeaders();
  const send = (data) => res.write(JSON.stringify(data) + "\n");
  try {
    const tags = exclusions(message);
    const diet = dietRequest(message);
    const personal =
      /\b(?:i am|i['’]m|i follow|my diet is|i eat only|i only eat)\s+(?:(?:a|an|strict|pure|now|strictly)\s+)*(?:veg(?:etarian)?|jain|eggetarian)\b/i.test(
        message,
      );
    const max_total = priceLimit(message);
    let safety = restrict(id, tags, { diet, personal, max_total });
    if (safety.changed || tags.length) delete state.pending;
    let plan;
    if (
      process.env.GROQ_API_KEY &&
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
  res.set("Content-Type", "text/event-stream");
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
    const cart = invoke(req.user, "view_cart", {});
    const data = JSON.stringify(cart);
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
