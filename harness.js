delete process.env.GROQ_API_KEY;
import { once } from "node:events";
process.env.DB_PATH = ":memory:";
process.env.PORT = "0";
export const { server } = await import("./server.js");
if (!server.listening) await once(server, "listening");
export const base = "http://127.0.0.1:" + server.address().port;
export async function api(path, body, token, method = body ? "POST" : "GET") {
  const response = await fetch(base + "/api/" + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error((await response.json()).error);
  if (path === "chat")
    return (await response.text())
      .trim()
      .split("\n")
      .map((s) => JSON.parse(s));
  return response.json();
}
export const fresh = async (profile) =>
  (await api("eval/token", profile)).token;
export const tool = (token, name, args = {}) =>
  api("tools/" + name, args, token);
export const chat = (token, message) => api("chat", { message }, token);
