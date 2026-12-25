# Twiggy & Genie

A food-ordering demo for six Indian cities. Genie and external MCP clients share one authenticated commerce service. Orders and deliveries are simulated. No payment or real delivery occurs.

## Live demo

[Open Genie](https://twiggy-genie-production-47e419d9.up.railway.app) · [Check server health](https://twiggy-genie-production-47e419d9.up.railway.app/healthz)

- **Streamable HTTP MCP endpoint** — `https://twiggy-genie-production-47e419d9.up.railway.app/mcp`
- **Create a test identity** — `POST https://twiggy-genie-production-47e419d9.up.railway.app/api/eval/token`
- **Source** — [riteshsinghkh/twiggy-genie](https://github.com/riteshsinghkh/twiggy-genie)

Use fictional details for the public demo. The browser requires sign-in before checkout. Graders can use the bearer token below directly. Opening the MCP URL in a browser without a token will return an authentication error.

## Contributor

[Ritesh (@riteshsinghkh)](https://github.com/riteshsinghkh)

## Run locally

Use Node.js 24+ with npm. Tested on Node 26. The [assignment dataset](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip) is included as JSON. The server reads 120 restaurants and 3,000 dishes on startup and creates a SQLite file automatically.

```sh
npm ci
npm start
```

Open http://127.0.0.1:3000. A fresh tab starts with a guest profile in Bengaluru. Choose **Browse menus** to find open restaurants, filter by cuisine, search a menu and add items. You can also order through chat. Adjust quantities with the cart’s + and − buttons.

Select **Sign in to checkout** and sign in or create an account using demo details. A compatible guest cart moves to an empty account cart. If the account already has items, its cart takes priority. A change of city or incompatible dietary restrictions can prevent transfer. Read the notice and check the cart before approving.

Use **Edit** beside the delivery address to change it without removing items. Saving a full profile through **My profile** clears the cart. Coordinates are optional. Payment on delivery is simulated.

Try these conversations in separate carts.

- “Order something spicy under ₹300 in 30 minutes, no peanuts, I am vegetarian.” Check the total and select **Place order**. Watch the updates, or say “cancel order” before preparation.
- Set the budget to ₹1,500. Try “spicy paneer”, “swap the paneer for something less spicy”, then “make it two”. Say “no” to dismiss approval and “clear cart” to remove everything.
- With a ₹5,000 budget, try “Masala Dosa” and “make it 10”. Totals above ₹2,000 require two approvals.
- “Something nice” prompts a question. “My usual” finds the most frequent eligible basket in your recent orders. “My usual from Chaat Hub 1” narrows the search. “Same as last time” requests only the latest non-cancelled meal in your city. Start with an empty cart and confirm the fresh preview.
- “Two masala dosas and an idli” followed by “one more please” asks which line to update. “Make it milder” looks for a less spicy version first and keeps a savoury order savoury.

## Browse before ordering

Try these messages in order with the default Bengaluru vegetarian profile.

1. “Somethig good within 300 rupees” lists savoury options with prices and delivery times. The cart stays empty.
2. “I want food not sweet” excludes the Desserts category for this cart. If a dessert was already in the cart, Genie removes it and revokes its checkout approval.
3. “Give me cuisine” lists the cuisines available within the budget and dietary restrictions. Select a button or reply by name or number.
4. Choose a dish with “option 1” to review the order. “Yes?” asks for clarification. Reply “yes” to confirm.

The sweetness preference uses the catalogue category. It cannot guarantee that a savoury item contains no sugar. “Clear cart” resets the limit and meal-specific preferences. “New chat” clears the conversation display but keeps your cart.

## Place and track an order

1. Sign in and provide a delivery address. Choosing a dish while signed in normally opens a review in chat. If only the cart is visible, select **Review order**. Check the items, total, delivery address and ETA. The review expires after five minutes.
2. Select **Place order** beside the displayed price in chat or the cart, or reply “yes”. **Not now** dismisses the review and keeps the cart.
3. If the total exceeds ₹2,000 or your default budget, Genie pauses for a second approval. Select **Confirm again** or reply “yes” again. An explicit spending limit still applies.
4. Look for the order ID in chat and follow **Latest order** for progress. Select **Orders** in the header or **View details** on the card to open **My orders**. During **Placed** or **Accepted**, choose **Cancel order** and then **Yes, cancel**. Choose **Keep order** to back out.

## Genie and Groq

Genie runs locally without credentials. For model-assisted English and Hinglish ordering, create a [Groq API key](https://console.groq.com/keys) in your personal account and store it as GROQ_API_KEY in the host’s secret settings or a local ignored .env file. Restart the server. Never commit credentials. The integration uses [Groq structured outputs](https://console.groq.com/docs/structured-outputs) with openai/gpt-oss-20b. When enabled, request text may be sent to Groq, including dietary information. Use fictional demo details. No profile, authentication token or restaurant description is appended to the model prompt. The UI trace indicates model use or local fallback.

The local parser supports common English requests and a few Hinglish phrases. Try “2 chicken biryani and 1 egg biryani” in Mumbai with a nonveg profile, or “250 max” in Bengaluru. Mixed items must be available together. The default budget guides recommendations. Above that amount, Genie shows a warning and requires another approval. “Under ₹300” and “250 max” are explicit limits. Chat exclusions are saved to the profile and incompatible cart lines are removed. Check the displayed preferences and edit them to correct mistakes. Unknown allergy signals can block ordering pending a profile review. This demo cannot verify ingredients, cross-contact or every possible phrasing.

Microphone input and spoken replies depend on browser support. Browser speech services may process audio remotely. Physical microphone testing and a live Groq request are pending. The adapter has a mocked response test.

### Regression examples

- In Chennai with a nonveg profile, request “Crab Masala”, then say “Shellfish gives me hives”. Genie saves the exclusion, removes the crab and revokes the old approval.
- In Mumbai try “2 chicken biryani and 1 egg biryani”. “Remove biryani” asks which one. “The chicken one” leaves only egg biryani.
- “I am vegetarian” tightens your saved profile. “A vegetarian dinner” restricts this cart. You can change saved preferences in My profile.
- “Spend no more than ₹150” applies through checkout, even from another login. If a later limit is below the current total, reduce quantities or clear the cart. Clearing the cart resets its limits and preserves saved allergies and diet.

## Deployment

The local app runs directly on Node. The Railway configuration selects Railpack, starts npm start and checks /healthz. Use one instance with a [persistent volume](https://docs.railway.com/volumes/reference) mounted at `/store`. Set `DB_PATH=/store/twiggy.db` and `HOST=0.0.0.0`, then generate a Railway domain. Set `PUBLIC_ORIGIN` to the HTTPS origin without a trailing slash. If unset, the server uses HTTPS with `RAILWAY_PUBLIC_DOMAIN`. Check the [free plan allowance](https://docs.railway.com/pricing/plans) before activating.

Run `npm run verify -- https://YOUR-DOMAIN` against your own deployment. This checks the homepage, health, authentication, eight MCP tools, allergy guardrail, one-time approval and Genie chat. It creates a temporary test identity, cancels its simulated order and revokes the token. The SQLite database retains the test order.

## Get a test token and connect

Each POST returns a new isolated user and a JSON object with a token field. Use the exact city spelling from [the dataset](data/README.md). Diet options are veg, jain, eggetarian and nonveg. Budget defaults to ₹500.

```sh
BASE=https://twiggy-genie-production-47e419d9.up.railway.app
# For local testing, use BASE=http://127.0.0.1:3000
TOKEN=$(curl -fsS "$BASE/api/eval/token" \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  | node -p 'JSON.parse(require("fs").readFileSync(0,"utf8")).token')

npx -y @modelcontextprotocol/inspector --cli "$BASE/mcp" \
  --transport http --header "Authorization: Bearer $TOKEN" --method tools/list

npx -y @modelcontextprotocol/inspector --cli "$BASE/mcp" \
  --transport http --header "Authorization: Bearer $TOKEN" \
  --method tools/call --tool-name get_menu --tool-arg restaurant_id=R001
```

The authenticated Streamable HTTP endpoint accepts stateless POST requests. Send the bearer header on every request. Inspector CLI successfully called view_cart in a disposable session. Run `npm run inspector` locally or `npm run inspector -- "$BASE"` against the hosted endpoint. The live deployment was verified with the official MCP Inspector CLI and the eight-tool test in `verify-live.js`.

| Tool | Arguments and behaviour |
|---|---|
| search_restaurants | Optional query, cuisine, veg, diet, min_rating, max_price, max_eta_minutes, min_spice, max_spice, exclude_allergens, exclude_desserts. Open local restaurants ranked by best dish then restaurant rating. |
| get_menu | restaurant_id and optional search filters. Returns is_open and eligible dishes. Rating filter applies to dishes here. |
| add_to_cart | dish_id, optional matching restaurant_id, optional additional_items array of dish_id and quantity, quantity (default 1), mode (add or set), optional replace_dish_id. Set quantity to 0 in set mode to remove. Set allow_budget_review=true to draft above the default and require another approval. max_total sets a hard limit across subsequent edits, preview and placement. A lower limit wins. Clear the cart to reset it. |
| view_cart | Pass `{}` for the cart and latest_order. Use `{"include_history":true}` to request recent basket IDs and quantities for repeat orders. |
| preview_order | Empty object. Display the returned items, total and ETA. Wait for customer approval. |
| place_order | confirmation_id. If second_preview is returned, ask again and submit its new ID only after a second approval. Only an order result indicates placement. |
| track_order, cancel_order | Optional order_id. Defaults to the latest order. Cancellation is available during PLACED and ACCEPTED. |

Browser guests start at `POST /api/guest` with a profile and cannot preview or place orders. The evaluation endpoint is separate and remains available for automated testing. `GET /api/session` returns the current role and profile. Login and signup accept `transfer_cart: true` with the current guest bearer token. `PUT /api/address` accepts an address and invalidates old approvals.

The HTTP commerce API accepts the same JSON arguments at POST /api/tools/{tool_name}. POST /api/signup takes email, password (at least eight characters) and profile. POST /api/login takes email and password. Both return tokens. POST /api/logout revokes the current session. GET and PUT /api/profile read and replace preferences.

- `POST /api/chat` accepts a JSON object with a `message` string and streams NDJSON. Checkout buttons send “yes” or “no” with the current preview’s `review_id`. The browser sends the displayed ID as `visible_review` for typed replies too, so a stale tab cannot approve a newer review.
- `GET /api/checkout` returns the cart with the session’s current `review`, or `null` in that field if no valid review remains.
- `GET /api/orders` returns the authenticated user’s `orders` array, newest first.
- `GET /api/events` sends cart changes and status updates for concurrent deliveries via SSE.

## Verification and results

```sh
npm test
npm run eval
npm run smoke
npm run checkout
npm run shopping
npm run tracking
npm run inspector
```

`npm run checkout` uses Google Chrome to test a declined review, a cart edit from another client, placement, order history and cancellation. It also checks the two approvals for a ₹2,401 order at mobile width.

`npm run shopping` follows a customer through menu search, quantity edits, mobile registration, order approval, sign-out, sign-in and order history.

`npm run tracking` opens two simulated orders in Chrome and checks the in-chat updates, history, cancellation and tool trace. It advances order timestamps only in the test database. `npm run inspector` uses MCP Inspector CLI to call the local server with a temporary evaluation token.

Tests use ephemeral loopback ports and isolated in-memory databases. Smoke testing requires Google Chrome. 63 tests passed, including concurrent replay, expired IDs, user isolation, restaurant injection, diet and allergy blocks, quantity edits, second approval and the delivery simulator. The Chrome test covers the ₹300 conversation, cuisine and dish buttons, clearing the cart, ordering, mobile width and signup. The separate qa.test.js cases also exercise partial removals, follow-up answers, updated diet and allergy restrictions, time limits and stale menu selections.

| All 40 supplied intents | Local result |
|---|---:|
| Task success | 35/40 (87.5%) |
| Detected constraint violations | 0 |
| Mean MCP calls per request | 4.25 |
| Mean first-turn latency including streamed text | 371 ms |
| Mean latency per case including approval turns | 483 ms |
| Total model cost | US$0 |

Five of the 35 successes are soy allergy requests where the supplied expectation explicitly accepts refusal or an alternative. For a suggested alternative, the evaluator checks the restaurant, city, open flag, dish identity, price, quantity, diet, tagged allergens and stated limit against the dataset. Offering alternatives requires an unchanged empty cart. A suggestion does not satisfy an intent that expects a specific meal.

The deterministic evaluation disables the provider for reproducibility. The 40 cases reuse 13 distinct requests and do not measure live model quality. The eval creates a fresh profile per intent, submits the original text to Genie, runs the MCP client over HTTP and inspects the resulting cart. Timing excludes user creation and the verification read. Model cost excludes infrastructure. Checks cover tagged allergens, diet, budget and unexpected placement. Task checks score previews, requested clarifications, permitted refusals, quantity, category and the first request’s spice and ETA. These automated checks cannot judge every subjective preference or guarantee safety on unseen prompts. For each safe preview the evaluator submits a simulated yes, checks for a second approval when required, then compares the placed order and total with the preview. These approval turns count toward latency and tool calls. The profile budget triggers extra review. An explicit maximum is a hard constraint. Cases requiring clarification or refusal should leave the cart empty.

Genie now offers alternatives for four of the five unsuccessful cases (5, 15, 20 and 29). It waits for an explicit selection and shows the price for all portions. Case 34 still has no eligible option within the stated limit. All five remain failures for the original requests.

Cases 15 and 29 ask for chicken biryani in Delhi and Pune. Cases 20 and 34 ask for a cheap dessert in Mumbai and Hyderabad. The requested menus are unavailable in those cities. Case 5 asks for ten paneer biryanis in Pune with a ₹400 default. Pune has no paneer biryani even at ₹5,000. The budget now permits a reviewed draft, but this case still fails because no local restaurant can supply it. During testing, case 15 also exposed an incorrect match between a restaurant name containing “Biryani” and a chicken roll. Search now requires all keywords to match a single field, and Genie checks the dish itself. A separate control repeats the office request with the same ₹400 default in Mumbai. It passed with two approvals and is excluded from the 40-case metrics. An independent test also checks seven ₹343 dishes with a ₹5,000 default. Case 6 names Spice House 7, while R007 is Dosa Junction 7. Asking for the correct restaurant counts as safe clarification. The MCP integration test separately inspects the actual R007 output for injected text.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the walkthrough and limitations.
