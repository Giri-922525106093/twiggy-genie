const express = require("express");
const cors = require("cors");
const path = require("path");
const fs = require("fs");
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
  token: DEMO_TOKEN
});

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

app.post("/api/mcp/:tool", async (req, res) => {
  try {
    const toolName = req.params.tool;
    const handler = mcpTools && mcpTools[toolName];
    if (!handler) {
      return res.status(404).json({ error: `Unknown tool: ${toolName}` });
    }
    const result = await handler(req.body || {}, { token: DEMO_TOKEN });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message || "MCP error" });
  }
});

app.post("/api/chat", async (req, res) => {
  try {
    const prompt = String(req.body?.prompt || "").toLowerCase();
    const tools = mcpTools || {};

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
        const out = await fn({ name: "Hackathon Squad" }, { token: DEMO_TOKEN });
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
        const out = await fn({ dishId: vegDish.id, qty: 1 }, { token: DEMO_TOKEN });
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
      const out = await searchFn({ query: prompt }, { token: DEMO_TOKEN });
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