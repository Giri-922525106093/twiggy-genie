# Architecture

1. **Commerce Backend (`server.js`)**
   - Auth & per-user profiles (diet, allergens, budget, address).
   - Catalog search, ETA calculation (`prep + distance`), order state machine (`PLACED` -> `ACCEPTED` -> `PREPARING` -> `OUT_FOR_DELIVERY` -> `DELIVERED`), closed-restaurant rejection.
   - `/api/eval/token` for automated test harness isolation.

2. **MCP Server (`/mcp`, `mcp.js`)**
   - Typed schemas, per-user bearer auth, `preview_order` -> `place_order` confirmation gate.

3. **Genie Web Client (`src/public/`)**
   - Chat UI, tool-call visibility, live cart & order tracking.
