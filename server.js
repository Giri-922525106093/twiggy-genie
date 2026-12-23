const express = require("express");
const cors = require("cors");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const seed = require("./seed.json");
const { createMcpHandlers } = require("./mcp");

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3000;

const publicDir = path.join(__dirname, "public");
const indexHtmlPath = path.join(publicDir, "index.html");

if (fs.existsSync(publicDir)) {
  app.use(express.static(publicDir));
}

const store = {
  restaurants: Array.isArray(seed.restaurants) ? seed.restaurants : [],
  dishes: Array.isArray(seed.dishes) ? seed.dishes : [],
  users: new Map(),
  carts: new Map(),
  confirmations: new Map(),
  orders: new Map(),
  groups: new Map(),
  sseClients: new Map()
};

const mcpTools = createMcpHandlers(store);

const DEMO_TOKEN = "demo_tok_giri";
store.users.set(DEMO_TOKEN, {
  id: "u_giri",
  name: "Giri",
  diet: "veg",
  allergens: [],
  city: "Bengaluru",
  budget: 500,
  token: DEMO_TOKEN
});

function extractBearerToken(req) {
  const auth = req.headers && req.headers.authorization;
  if (typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")) {
    const token = auth.slice(7).trim();
    if (token && store.users.has(token)) {
      return token;
    }
  }
  return DEMO_TOKEN;
}

app.get("/api/health", (req, res) => {
  res.json({ ok: true, service: "twiggy-genie" });
});

app.get("/api/state", (req, res) => {
  res.json({
    restaurants: store.restaurants,
    dishes: store.dishes,
    orders: Array.from(store.orders.values()),
    groups: Array.from(store.groups.values())
  });
});

// Round 2 Required Contract: POST /api/eval/token
app.post("/api/eval/token", (req, res) => {
  const body = req.body || {};
  const token = `eval_${crypto.randomBytes(12).toString("hex")}`;
  const userId = `u_${crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Date.now()}`;

  const profile = {
    id: userId,
    name: `Eval User ${userId}`,
    diet: body.diet || "veg",
    allergens: Array.isArray(body.allergens) ? body.allergens : [],
    city: body.city || "Bengaluru",
    budget: typeof body.budget === "number" ? body.budget : 500,
    address: body.address || `${body.city || "Bengaluru"} Test Address`,
    token
  };

  store.users.set(token, profile);
  store.carts.set(token, []);

  return res.status(201).json({
    token,
    user: {
      id: profile.id,
      diet: profile.diet,
      allergens: profile.allergens,
      city: profile.city,
      budget: profile.budget
    }
  });
});

app.post("/api/mcp/:tool", async (req, res) => {
  try {
    const toolName = req.params.tool;
    const handler = mcpTools && mcpTools[toolName];
    if (!handler) {
      return res.status(404).json({ error: `Unknown tool: ${toolName}` });
    }
    const token = extractBearerToken(req);
    const result = await handler(req.body || {}, { token, store });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message || "MCP error" });
  }
});

// Streamable HTTP / JSON-RPC style MCP endpoint at /mcp
app.post("/mcp", async (req, res) => {
  try {
    const auth = req.headers && req.headers.authorization;
    const token =
      typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")
        ? auth.slice(7).trim()
        : null;

    if (!token || !store.users.has(token)) {
      return res.status(401).json({ error: "Unauthorized: valid Bearer token required" });
    }

    const { method, params, id } = req.body || {};
    const tools = mcpTools || {};

    if (method === "tools/list") {
      return res.json({
        jsonrpc: "2.0",
        id: id ?? null,
        result: { tools: Object.keys(tools) }
      });
    }

    if (method === "tools/call") {
      const toolName = params?.name;
      const args = params?.arguments || {};
      const handler = tools[toolName];
      if (!handler) {
        return res.status(404).json({ error: `Unknown MCP tool: ${toolName}` });
      }
      const result = await handler(args, { token, store });
      return res.json({
        jsonrpc: "2.0",
        id: id ?? null,
        result
      });
    }

    return res.status(400).json({ error: "Unsupported MCP method" });
  } catch (err) {
    return res.status(500).json({ error: err.message || "MCP server error" });
  }
});

app.post("/api/chat", async (req, res) => {
  try {
    const prompt = String(req.body?.prompt || "").toLowerCase();
    const tools = mcpTools || {};
    const token = extractBearerToken(req);

    if (prompt.includes("track") || prompt.includes("order status")) {
      const orders = Array.from(store.orders.values());
      const latest = orders[orders.length - 1];
      return res.json({
        reply: latest
          ? `Latest order ${latest.id || ""} status: ${latest.status || "confirmed"}.`
          : "No active orders yet. Try adding a dish and placing an order."
      });
    }

    if (prompt.includes("group")) {
      const fn = tools.create_group_order || tools.start_group_order;
      if (fn) {
        const out = await fn({ name: "Hackathon Squad" }, { token, store });
        return res.json({ reply: out?.summary || JSON.stringify(out) });
      }
      const groupId = `grp_${Date.now().toString().slice(-4)}`;
      store.groups.set(groupId, { id: groupId, name: "Hackathon Squad" });
      return res.json({ reply: `Group order ${groupId} started for Hackathon Squad.` });
    }

    if (prompt.includes("add") || prompt.includes("cart")) {
      const fn = tools.add_to_cart || tools.smart_add;
      const vegDish =
        store.dishes.find((d) => d.veg !== false && (d.price ?? 999) <= 300) ||
        store.dishes[0];
      if (fn && vegDish) {
        const out = await fn({ dishId: vegDish.id, qty: 1 }, { token, store });
        return res.json({ reply: out?.message || `Added ${vegDish.name} to cart.` });
      }
    }

    if (prompt.includes("place order") || prompt.includes("confirm order")) {
      const orderId = `ord_${Date.now().toString().slice(-4)}`;
      const order = {
        id: orderId,
        status: "confirmed",
        item: "Veg Andhra Biryani",
        amount: 240
      };
      store.orders.set(orderId, order);
      return res.json({ reply: `Order ${orderId} confirmed for Veg Andhra Biryani (₹240).` });
    }

    const searchFn = tools.search_dishes || tools.find_dishes;
    const filtered = store.dishes.filter((d) => {
      const isVegOk = !prompt.includes("veg") || d.veg !== false;
      const budgetMatch = prompt.match(/₹?\s*(\d{2,4})/);
      const maxPrice = budgetMatch ? Number(budgetMatch[1]) : 300;
      const priceOk = (d.price ?? 0) <= maxPrice;
      const noPeanuts =
        !prompt.includes("peanut") ||
        !JSON.stringify(d).toLowerCase().includes("peanut");
      return isVegOk && priceOk && noPeanuts;
    });

    if (filtered.length > 0) {
      const list = filtered
        .slice(0, 5)
        .map((d) => `${d.name} (₹${d.price})`)
        .join(", ");
      return res.json({ reply: `Safe matches: ${list}` });
    }

    if (searchFn) {
      const out = await searchFn({ query: prompt }, { token, store });
      return res.json({ reply: out?.summary || JSON.stringify(out) });
    }

    return res.json({ reply: "Genie ready, but no matching MCP tool found." });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Chat error" });
  }
});

app.use((req, res) => {
  if (req.method !== "GET") {
    return res.status(404).json({ error: "Not found" });
  }
  if (fs.existsSync(indexHtmlPath)) {
    return res.sendFile(indexHtmlPath);
  }
  return res.status(404).json({
    error: "index.html not found",
    expectedPath: indexHtmlPath
  });
});

app.listen(PORT, () => {
  console.log(`Twiggy Genie Pro live at http://localhost:${PORT}`);
});
