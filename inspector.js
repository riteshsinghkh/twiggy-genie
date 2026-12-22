import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fresh, base, server } from "./harness.js";
try {
  const token = await fresh({
    diet: "veg",
    city: "Bengaluru",
    budget: 500,
    allergens: [],
  });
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
  ]);
  console.log(stdout);
} finally {
  server.close();
}
