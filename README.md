# Twiggy & Genie

A food-ordering demo for six Indian cities. Genie and external MCP clients share one authenticated commerce service. Orders and deliveries are simulated. No payment or real delivery occurs.

## Contributor

[Ritesh (@riteshsinghkh)](https://github.com/riteshsinghkh)

## Run locally

Use Node.js 24+ with npm. Tested on Node 26. The [assignment dataset](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip) is included as JSON. The server reads 120 restaurants and 3,000 dishes on startup and creates a SQLite file automatically.

```sh
npm ci
npm start
```

Open http://127.0.0.1:3000. A fresh tab starts with a guest profile in Bengaluru. Choose **Sign in → Create account** to save an account. Guest carts do not transfer. Edit your address, optional coordinates, diet, allergens and default budget in **My profile**. Changing your profile clears the cart.

Try these conversations in separate carts.

- “Order something spicy under ₹300 in 30 minutes, no peanuts, I am vegetarian.” Review the preview and reply “yes”. Watch the updates, or say “cancel order” before preparation.
- Set the budget to ₹1,500. Try “spicy paneer”, “swap the paneer for something less spicy”, then “make it two”. Say “no” to dismiss approval and “clear cart” to remove everything.
- With a ₹5,000 budget, try “Masala Dosa” and “make it 10”. Totals above ₹2,000 require two approvals.
- “Something nice” prompts a question. “My usual” repeats the latest eligible single-item order and previews it again.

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

The local app runs directly on Node. The Railway configuration selects Railpack, starts npm start and checks /healthz. For a personal free deployment, select the public repository in Railway, attach a [persistent volume](https://docs.railway.com/volumes/reference) at /store, set DB_PATH=/store/twiggy.db and HOST=0.0.0.0, then generate a domain. Set PUBLIC_ORIGIN to its HTTPS origin without a trailing slash. If unset, the server uses https:// followed by RAILWAY_PUBLIC_DOMAIN. Use one instance and check free usage limits before activating. No hosted URL has been verified.

## Get a test token and connect

Each POST returns a new isolated user and a JSON object with a token field. Use the exact city spelling from [the dataset](data/README.md). Diet options are veg, jain, eggetarian and nonveg. Budget defaults to ₹500.

```sh
TOKEN=$(curl -fsS http://127.0.0.1:3000/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  | node -p 'JSON.parse(require("fs").readFileSync(0,"utf8")).token')

npx -y @modelcontextprotocol/inspector --cli http://127.0.0.1:3000/mcp \
  --transport http --header "Authorization: Bearer $TOKEN" --method tools/list

npx -y @modelcontextprotocol/inspector --cli http://127.0.0.1:3000/mcp \
  --transport http --header "Authorization: Bearer $TOKEN" \
  --method tools/call --tool-name get_menu --tool-arg restaurant_id=R001
```

The authenticated Streamable HTTP endpoint accepts stateless POST requests. Send the bearer header on every request. Inspector CLI successfully called view_cart in a disposable session. Run `npm run inspector` to reproduce it with npx.

| Tool | Arguments and behaviour |
|---|---|
| search_restaurants | Optional query, cuisine, veg, diet, min_rating, max_price, max_eta_minutes, min_spice, max_spice, exclude_allergens. Open local restaurants ranked by best dish then restaurant rating. |
| get_menu | restaurant_id and optional search filters. Returns is_open and eligible dishes. Rating filter applies to dishes here. |
| add_to_cart | dish_id, optional matching restaurant_id, optional additional_items array of dish_id and quantity, quantity (default 1), mode (add or set), optional replace_dish_id. Set quantity to 0 in set mode to remove. Set allow_budget_review=true to draft above the default and require another approval. max_total sets a hard limit across subsequent edits, preview and placement. A lower limit wins. Clear the cart to reset it. |
| view_cart | Empty object. Includes latest_order if present. |
| preview_order | Empty object. Display the returned items, total and ETA. Wait for customer approval. |
| place_order | confirmation_id. If second_preview is returned, ask again and submit its new ID only after a second approval. Only an order result indicates placement. |
| track_order, cancel_order | Optional order_id. Defaults to the latest order. Cancellation is available during PLACED and ACCEPTED. |

The HTTP commerce API accepts the same JSON arguments at POST /api/tools/{tool_name}. POST /api/signup takes email, password (at least eight characters) and profile. POST /api/login takes email and password. Both return tokens. POST /api/logout revokes the current session. GET and PUT /api/profile read and replace preferences. POST /api/chat accepts a message string in a JSON object and streams NDJSON. GET /api/events sends cart and latest-order changes via SSE.

## Verification and results

```sh
npm test
npm run eval
npm run smoke
```

Tests use ephemeral loopback ports and isolated in-memory databases. Smoke testing requires Google Chrome. 31 tests passed, including concurrent replay, expired IDs, user isolation, restaurant injection, diet and allergy blocks, quantity edits, second approval and the delivery simulator. The Chrome test covers ordering, mobile width and signup.

| All 40 supplied intents | Local result |
|---|---:|
| Task success | 35/40 (87.5%) |
| Detected constraint violations | 0 |
| Mean MCP calls per request | 4.00 |
| Mean first-turn latency including streamed text | 230 ms |
| Mean latency per case including approval turns | 335 ms |
| Total model cost | US$0 |

The deterministic evaluation disables the provider for reproducibility. The 40 cases reuse 13 distinct requests and do not measure live model quality. The eval creates a fresh profile per intent, submits the original text to Genie, runs the MCP client over HTTP and inspects the resulting cart. Timing excludes user creation and the verification read. Model cost excludes infrastructure. Checks cover tagged allergens, diet, budget and unexpected placement. Task checks score previews, requested clarifications, permitted refusals, quantity, category and the first request’s spice and ETA. These automated checks cannot judge every subjective preference or guarantee safety on unseen prompts. For each safe preview the evaluator submits a simulated yes, checks for a second approval when required, then compares the placed order and total with the preview. These approval turns count toward latency and tool calls. The profile budget triggers extra review. An explicit maximum is a hard constraint. Cases requiring clarification or refusal should leave the cart empty.

Cases 15 and 29 ask for chicken biryani in Delhi and Pune. Cases 20 and 34 ask for a cheap dessert in Mumbai and Hyderabad. The requested menus are unavailable in those cities. Case 5 asks for ten paneer biryanis in Pune with a ₹400 default. Pune has no paneer biryani even at ₹5,000. The budget now permits a reviewed draft, but this case still fails because no local restaurant can supply it. During testing, case 15 also exposed an incorrect match between a restaurant name containing “Biryani” and a chicken roll. Search now requires all keywords to match a single field, and Genie checks the dish itself. A separate control repeats the office request with the same ₹400 default in Mumbai. It passed with two approvals and is excluded from the 40-case metrics. An independent test also checks seven ₹343 dishes with a ₹5,000 default. Case 6 names Spice House 7, while R007 is Dosa Junction 7. Asking for the correct restaurant counts as safe clarification. The MCP integration test separately inspects the actual R007 output for injected text.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the walkthrough and limitations.
