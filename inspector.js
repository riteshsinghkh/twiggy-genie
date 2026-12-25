import { execFile } from "node:child_process";
import { promisify } from "node:util";
const local = process.argv[2] ? null : await import("./harness.js");
const base = local?.base ?? new URL(process.argv[2]).origin;
if (!local && !base.startsWith("https://"))
  throw Error("Use HTTPS for a remote endpoint");
const profile = { diet: "veg", city: "Bengaluru", budget: 500, allergens: [] };
let token;
try {
  if (local) token = await local.fresh(profile);
  else {
    const res = await fetch(base + "/api/eval/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(profile),
      redirect: "error",
    });
    if (!res.ok) throw Error("Could not provision a test user");
    token = (await res.json()).token;
  }
  const { stdout } = await promisify(execFile)("npx", [
    "-y",
    "@modelcontextprotocol/inspector",
    "--cli",
    base + "/mcp",
    "--transport",
    "http",
    "--header",
    "Authorization: Bearer " + token,
    "--method",
    "tools/call",
    "--tool-name",
    "view_cart",
  ]).catch(() => {
    throw Error("MCP Inspector could not call view_cart");
  });
  console.log(stdout);
} finally {
  if (local) local.server.close();
  else if (token)
    await fetch(base + "/api/logout", {
      method: "POST",
      headers: { Authorization: "Bearer " + token },
      redirect: "error",
    });
}
