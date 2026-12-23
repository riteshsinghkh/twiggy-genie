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

## Browser checkout

The browser starts with a restricted guest bearer at `/api/guest`. The server checks the guest role in SQLite on both HTTP and MCP calls. Guests can search and edit their carts. Genie directs them to sign in before checkout. Evaluation tokens have a separate purpose and can complete simulated orders without registering. This publicly accessible test endpoint would need isolation before enabling real transactions.

After successful authentication, the server checks the guest bearer and replays the guest items through commerce validation in a SQLite savepoint. It preserves stricter cart constraints and never overwrites a nonempty account cart. The browser shows any transfer notice and requests a fresh review. An address edit revokes approval while keeping the items. Order receipts store the original address and simulated payment method for the account history. MCP order responses retain their original schemas.

## Why confirmation belongs in code

An external assistant can skip any conversational instruction. Both HTTP and MCP therefore call the same synchronous transaction. Cart lines store IDs and quantities. The backend looks up price, restaurant, diet, allergens and ETA again. It enforces one open local restaurant, a default budget with a guarded over-budget review option and quantities of 1–100 per dish. Cart edits invalidate approval. Saving the profile form clears the cart. Chat safety updates remove incompatible lines and revoke pending approvals.

A preview issues a fresh 256-bit random ID. SQLite keeps its digest, a five-minute expiry, approval stage and a digest binding the profile and full server-computed cart snapshot. Each replacement supersedes the old ID. Placement validates all fields inside BEGIN IMMEDIATE. Above ₹2,000 or above the default budget the first valid submission rotates the ID and returns a second preview. A valid final approval inserts the order and clears both cart and confirmation atomically. Racing requests cannot place the same cart twice. The server verifies possession of the confirmation ID. External clients must still show the preview and collect human consent. The protocol alone cannot prove a human spoke.

### Browser approval

Genie keeps the MCP `confirmation_id` in the server’s chat session. The streamed review contains a separate `review_id` for the active checkout buttons in chat and the cart. **Place order** and **Confirm again** submit “yes” through `POST /api/chat`. **Not now** submits “no” and leaves the items in the cart. The server checks a supplied review ID against the current session’s preview before processing the reply. A fresh review gets a new ID, so a repeated click on the first approval cannot authorize the second. Typed approval uses the same placement path.

## When Genie asks or acts

Before planning, restrictions.js identifies exclusions in the message. commerce.restrict atomically saves new exclusions, removes affected lines and invalidates old confirmations. The optional Groq adapter receives only user text and returns a validated food request. It has no tool credentials and cannot produce approval, payment or cancellation actions. Its additional exclusions pass through the same enforcement. The local code checks affirmative messages independently. Provider failures fall back to the local parser.

genie.js reads the cart first. browse.js handles recommendations and cuisine lists with search_restaurants and get_menu. Genie numbers the current options and sends matching buttons to the browser. It checks that the selected option still belongs to the same cart and profile and rechecks the live menu before adding anything. The website sends the selection text through the same chat endpoint as keyboard input. Display names, amounts and prices from the browser never determine a checkout total.

An explicit rejection of sweets sets exclude_desserts for this cart and removes existing dessert lines. The backend applies that preference to menu filters, cart updates and checkout. This rule uses the restaurant cuisine field. It is separate from the profile allergy list.

Vague prompts, unresolved restaurant names and edits with no target produce one question. Recognized dish or meal requests become structured filters. Genie divides the remaining budget by the requested quantity, searches, reads a menu, edits the cart and previews. If no affordable match exists, Genie can draft a higher total for extra review unless the user named a hard limit. Multi-item requests use a single atomic add with additional lines. A swap replaces one item in one transaction. A separate affirmative turn is necessary for placement. Any other turn drops the chat's pending ID. A failed search leaves the cart unchanged. Session-local conversation state is in memory. Restarting requires a fresh preview and loses temporary language preferences. Profile rules including saved chat allergies survive a restart. SQLite stores explicit price ceilings and temporary diet requests in users.limits. The first startup with an older database adds this column with an empty default. Recognized personal diet declarations can tighten saved preferences. A meal-specific request only tightens the cart. The backend enforces the strictest applicable restriction at search, edit, preview and placement. A lower ceiling blocks checkout while allowing reductions. Setting max_total on a successful MCP add binds subsequent edits too. Clearing the cart, saving the profile form or placing an order resets cart limits.

For edits Genie matches all identifying words against one cart line. When several items share a name, Genie asks for the target and keeps the proposed action for one turn. A changed cart invalidates this follow-up. The checkout ID is separate from the clarification state.

## Preference memory

For repeat requests Genie calls `view_cart` with `include_history`. The service reads the current user’s 30 most recent non-cancelled orders and keeps only baskets in the current city. The optional field exposes restaurant names, restaurant and dish IDs, and quantities. It omits addresses and payment information. A usual meal is a complete combination of dish IDs and quantities, ranked by frequency with recency breaking ties. An explicit restaurant narrows the candidates. “Same as last time” only considers the newest match. A nonempty cart prevents automatic merging.

Genie rechecks the live menu for every line. It skips unavailable or incompatible combinations and can repeat at most ten distinct lines in one atomic add. Prices come from the current menu. The cart and checkout still enforce the active profile, restrictions and double confirmation. No previous approval can authorize a new order.

When a search fails, Genie can present clearly labelled alternatives priced for the requested quantity. Choosing one rechecks the cart and menu. It never silently substitutes a different dish.

## Delivery and operational limits

Travel time is straight-line distance using a local planar approximation at 24 km/h, rounded up to minutes. The address uses supplied latitude and longitude or the city centre. Street text is not geocoded. Dish ETA adds preparation time. Concurrent items use the slowest ETA. The supplied is_open flag is authoritative. Prices have no extra fees.

Status advances every 15 seconds from PLACED through ACCEPTED, PREPARING and OUT_FOR_DELIVERY to DELIVERED. It is computed from creation time on reads so restarts preserve progress. Cancellation is terminal. SSE checks for changes every 1.5 seconds. This accelerated clock is independent of estimated delivery minutes.

The **Latest order** card uses the cart stream. **My orders** loads the current user’s snapshots from `GET /api/orders` in reverse chronological order. The stream also sends the order ID, restaurant and status for each order created in the last two minutes, including its terminal transition. The browser compares statuses by order ID and updates both chat and open history cards. The NDJSON chat stream includes a pending tool name followed by the result summary and elapsed time. The placement credential is withheld. The dialog asks for confirmation before submitting a cancellation for a specific order. The commerce service checks ownership and permits cancellation only during PLACED and ACCEPTED.

The app uses one Node process and SQLite for a small demo. Public production use would require stronger abuse controls on guest creation, session cleanup, durable shared conversation state, monitoring and a verified ingredient feed. Allergy checks use dataset labels plus a few explicit ingredient aliases. Unknown profile allergens block matches. Cross-contact and unlisted ingredients cannot be verified. The app is a simulation.
