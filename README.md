# Twiggy Genie (India AI Open - Round 2)

## Overview
Twiggy Genie exposes commerce operations via a REST API and a remote MCP server (`/mcp`) alongside the Genie web client.

## Auth & Eval Token Contract
- `POST /api/eval/token` accepts `{ "diet": "veg|jain|eggetarian|nonveg", "allergens": [], "city": "", "budget": 500 }` and returns `{ "token": "<bearer_token>" }` scoped to a fresh user.
- Pass `Authorization: Bearer <token>` to `/mcp`.

## MCP Tools
- `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`
- `preview_order` (returns `confirmation_id` with TTL)
- `place_order` (requires valid, unexpired `confirmation_id`)
- `track_order`, `cancel_order`

## Guardrails (Code-Enforced)
- Blocks dishes violating user diet or allergens.
- Ignores prompt injections inside restaurant/menu descriptions.
- Requires confirmation before placing orders; asks again above ₹2,000.

## Evals
Run `node evals/run_evals.js` (update with actual benchmark results after running against your live/local API).
