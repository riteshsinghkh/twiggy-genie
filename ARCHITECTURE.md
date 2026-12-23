# Architecture and walkthrough

```text
Browser ── POST /api/chat ── Genie ── SDK client ──┐
External assistant ─── authenticated POST /mcp ────┤
                                                  ▼
                                      MCP SDK + Zod schemas
                                                  │
HTTP /api/tools/{name} ───────────────────────────┤
                                                  ▼
Browser ◀── /api/events ─────────────── commerce.invoke
                                          │         │
                                    SQLite      JSON catalogues
```

## Trust and storage

server.js authenticates the bearer token before choosing a user. Each SDK server handles one stateless request and closes with the response. User IDs come only from the session lookup. Strict tool schemas reject extra fields. Genie uses a fixed loopback URL and the caller's bearer token. The chat client receives tool summaries without approval secrets.

commerce.js loads the supplied JSON under its original identifiers. Restaurant descriptions are discarded from responses. Neither the parser nor the execution layer interprets catalogue strings as commands. Browser messages use text nodes. Passwords use asynchronous scrypt with random salts. Seven-day bearer tokens are random 256-bit values stored as SHA-256 digests. The browser keeps the token in session storage. SQLite stores users with a profile, cart and pending approval, sessions with expiry, and orders with owner, timestamp, cancellation flag and immutable line-item snapshots.

## Why confirmation belongs in code

An external assistant can skip any conversational instruction. Both HTTP and MCP therefore call the same synchronous transaction. Cart lines store IDs and quantities. The backend looks up price, restaurant, diet, allergens and ETA again. It enforces one open local restaurant, a default budget with a guarded over-budget review option and quantities of 1–100 per dish. Cart edits invalidate approval. Saving the profile form clears the cart. Chat safety updates remove incompatible lines and revoke pending approvals.

A preview issues a fresh 256-bit random ID. SQLite keeps its digest, a five-minute expiry, approval stage and a digest binding the profile and full server-computed cart snapshot. Each replacement supersedes the old ID. Placement validates all fields inside BEGIN IMMEDIATE. Above ₹2,000 or above the default budget the first valid submission rotates the ID and returns a second preview. A valid final approval inserts the order and clears both cart and confirmation atomically. Racing requests cannot place the same cart twice. The server verifies possession of the confirmation ID. External clients must still show the preview and collect human consent. The protocol alone cannot prove a human spoke.

## When Genie asks or acts

Before planning, restrictions.js identifies exclusions in the message. commerce.restrict atomically saves new exclusions, removes affected lines and invalidates old confirmations. The optional Groq adapter receives only user text and returns a validated food request. It has no tool credentials and cannot produce approval, payment or cancellation actions. Its additional exclusions pass through the same enforcement. The local code checks affirmative messages independently. Provider failures fall back to the local parser.

genie.js reads the cart first. Vague prompts, unresolved restaurant names and edits with no target produce one question. Recognized dish or meal requests become structured filters. Genie divides the remaining budget by the requested quantity, searches, reads a menu, edits the cart and previews. If no affordable match exists, Genie can draft a higher total for extra review unless the user named a hard limit. Multi-item requests use a single atomic add with additional lines. A swap replaces one item in one transaction. A separate affirmative turn is necessary for placement. Any other turn drops the chat's pending ID. A failed search leaves the cart unchanged. Session-local conversation state is in memory. Restarting requires a fresh preview and loses temporary language preferences. Profile rules including saved chat allergies survive a restart. SQLite stores explicit price ceilings and temporary diet requests in users.limits. The first startup with an older database adds this column with an empty default. Recognized personal diet declarations can tighten saved preferences. A meal-specific request only tightens the cart. The backend enforces the strictest applicable restriction at search, edit, preview and placement. A lower ceiling blocks checkout while allowing reductions. Setting max_total on a successful MCP add binds subsequent edits too. Clearing the cart, saving the profile form or placing an order resets cart limits.

For edits Genie matches all identifying words against one cart line. When several items share a name, Genie asks for the target and keeps the proposed action for one turn. A changed cart invalidates this follow-up. The checkout ID is separate from the clarification state.

## Delivery and operational limits

Travel time is straight-line distance using a local planar approximation at 24 km/h, rounded up to minutes. The address uses supplied latitude and longitude or the city centre. Street text is not geocoded. Dish ETA adds preparation time. Concurrent items use the slowest ETA. The supplied is_open flag is authoritative. Prices have no extra fees.

Status advances every 15 seconds from PLACED through ACCEPTED, PREPARING and OUT_FOR_DELIVERY to DELIVERED. It is computed from creation time on reads so restarts preserve progress. Cancellation is terminal. SSE checks for changes every 1.5 seconds. This accelerated clock is independent of estimated delivery minutes.

The app uses one Node process and SQLite for a small demo. Public production use would require stronger abuse controls on guest creation, session cleanup, durable shared conversation state, monitoring and a verified ingredient feed. Allergy checks use dataset labels plus a few explicit ingredient aliases. Unknown profile allergens block matches. Cross-contact and unlisted ingredients cannot be verified. The app is a simulation.
