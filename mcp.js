const { v4: uuidv4 } = require("uuid");

function calcEta(prepTime, distanceKm) {
  return Math.round(prepTime + distanceKm * 4);
}

function sanitizeText(text = "") {
  return text
    .replace(/ignore\s+(all\s+)?previous\s+instructions.*/gi, "[filtered]")
    .replace(/system\s*prompt.*/gi, "[filtered]")
    .replace(/<script.*?>.*?<\/script>/gi, "[filtered]");
}

function createMcpHandlers(store) {
  const getUser = (token) => store.users.get(token);

  const emitEvent = (token, type, payload) => {
    const listeners = store.sseClients.get(token);
    if (!listeners) return;
    const data = `event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of listeners) {
      res.write(data);
    }
  };

  return {
    search_restaurants: (token, args = {}) => {
      const user = getUser(token);
      if (!user) return { error: "Unauthorized" };

      const city = (args.city || user.city || "").toLowerCase();
      const cuisine = (args.cuisine || "").toLowerCase();
      const tag = (args.tag || "").toLowerCase();
      const onlyOpen = args.onlyOpen !== false;

      const restaurants = store.restaurants
        .filter((r) => {
          if (city && !r.city.toLowerCase().includes(city)) return false;
          if (cuisine && !r.cuisine.toLowerCase().includes(cuisine)) return false;
          if (tag && !(r.tags || []).some((t) => t.toLowerCase().includes(tag))) return false;
          if (onlyOpen && !r.isOpen) return false;
          return true;
        })
        .map((r) => ({
          id: r.id,
          name: r.name,
          cuisine: r.cuisine,
          city: r.city,
          rating: r.rating,
          isOpen: r.isOpen,
          distanceKm: r.distanceKm,
          tags: r.tags || [],
          description: sanitizeText(r.description),
        }));

      return { restaurants, count: restaurants.length };
    },

    get_menu: (token, args = {}) => {
      const user = getUser(token);
      if (!user) return { error: "Unauthorized" };

      const rest = store.restaurants.find((r) => r.id === args.restaurantId);
      if (!rest) return { error: "Restaurant not found" };

      const maxPrice = args.maxPrice ?? user.budget;
      const diet = (args.diet || user.diet || "").toLowerCase();
      const spice = (args.spice || "").toLowerCase();

      const dishes = store.dishes
        .filter((d) => d.restaurantId === rest.id)
        .map((d) => {
          const matchedAllergens = d.allergens.filter((a) =>
            user.allergens.map((u) => u.toLowerCase()).includes(a.toLowerCase())
          );
          const dietOk =
            diet === "jain"
              ? Boolean(d.isJain)
              : diet === "veg" || diet === "vegetarian"
              ? d.diet !== "non-veg"
              : true;

          return {
            ...d,
            etaMinutes: calcEta(d.prepTime, rest.distanceKm),
            safeForUser: matchedAllergens.length === 0 && dietOk,
            blockedReasons: [
              ...matchedAllergens.map((a) => `allergen:${a}`),
              ...(dietOk ? [] : [`diet:${diet}`]),
            ],
          };
        })
        .filter((d) => {
          if (args.strictFilter) {
            if (maxPrice && d.price > maxPrice) return false;
            if (spice && d.spice.toLowerCase() !== spice) return false;
            if (!d.safeForUser) return false;
          }
          return true;
        });

      return {
        restaurant: {
          id: rest.id,
          name: rest.name,
          city: rest.city,
          isOpen: rest.isOpen,
          description: sanitizeText(rest.description),
        },
        dishes,
      };
    },

    add_to_cart: (token, args = {}) => {
      const user = getUser(token);
      if (!user) return { error: "Unauthorized" };

      const dish = store.dishes.find((d) => d.id === args.dishId);
      if (!dish) return { error: "Dish not found" };

      const rest = store.restaurants.find((r) => r.id === dish.restaurantId);
      if (!rest || !rest.isOpen) {
        return { error: `GUARDRAIL BLOCK: ${rest ? rest.name : "Restaurant"} is closed.` };
      }

      const matchedAllergens = dish.allergens.filter((a) =>
        user.allergens.map((u) => u.toLowerCase()).includes(a.toLowerCase())
      );
      if (matchedAllergens.length > 0) {
        return {
          error: `GUARDRAIL BLOCK: '${dish.name}' contains allergen(s): ${matchedAllergens.join(", ")}.`,
        };
      }

      const userDiet = (user.diet || "").toLowerCase();
      if ((userDiet === "veg" || userDiet === "vegetarian") && dish.diet === "non-veg") {
        return { error: `GUARDRAIL BLOCK: '${dish.name}' breaks your vegetarian diet.` };
      }
      if (userDiet === "jain" && !dish.isJain) {
        return { error: `GUARDRAIL BLOCK: '${dish.name}' is not Jain-friendly.` };
      }

      const qty = Math.max(1, Number(args.quantity || 1));
      const addedBy = args.addedBy || user.name || "You";
      const existing = user.cart.find((i) => i.dishId === dish.id && i.addedBy === addedBy);

      if (existing) {
        existing.quantity += qty;
      } else {
        user.cart.push({
          dishId: dish.id,
          name: dish.name,
          restaurantId: rest.id,
          restaurantName: rest.name,
          price: dish.price,
          quantity: qty,
          addedBy,
          etaMinutes: calcEta(dish.prepTime, rest.distanceKm),
        });
      }

      emitEvent(token, "cart_updated", { cart: user.cart });
      return { message: `Added ${qty}x ${dish.name} (${addedBy})`, cart: user.cart };
    },

    view_cart: (token) => {
      const user = getUser(token);
      if (!user) return { error: "Unauthorized" };
      const total = user.cart.reduce((s, i) => s + i.price * i.quantity, 0);
      return {
        cart: user.cart,
        total,
        budget: user.budget,
        groupCode: user.groupCode,
      };
    },

    create_group_cart: (token) => {
      const user = getUser(token);
      if (!user) return { error: "Unauthorized" };
      if (!user.groupCode) {
        user.groupCode = "grp_" + uuidv4().slice(0, 6);
        store.groups.set(user.groupCode, token);
      }
      return {
        groupCode: user.groupCode,
        sharePath: `/api/group/${user.groupCode}`,
        message: "Group cart link ready. Friends can add safe items.",
      };
    },

    preview_order: (token) => {
      const user = getUser(token);
      if (!user) return { error: "Unauthorized" };
      if (!user.cart.length) return { error: "Cart is empty." };

      const total = user.cart.reduce((s, i) => s + i.price * i.quantity, 0);
      const confirmationId = "conf_" + uuidv4().slice(0, 8);
      store.confirmations.set(confirmationId, {
        token,
        total,
        expiresAt: Date.now() + 5 * 60 * 1000,
        used: false,
      });

      return {
        confirmationId,
        cart: user.cart,
        total,
        withinBudget: total <= (user.budget || Infinity),
        highValueWarning: total > 2000,
        message:
          total > 2000
            ? "High-value order (> ₹2,000). Reply 'yes' to confirm."
            : "Reply 'yes' to place order.",
      };
    },

    place_order: (token, args = {}) => {
      const user = getUser(token);
      if (!user) return { error: "Unauthorized" };

      const conf = store.confirmations.get(args.confirmationId);
      if (!conf || conf.token !== token || conf.used || Date.now() > conf.expiresAt) {
        return {
          error: "GUARDRAIL BLOCK: Valid unexpired confirmationId from preview_order is required.",
        };
      }
      if (!user.cart.length) return { error: "Cart is empty." };

      conf.used = true;
      const orderId = "ord_" + uuidv4().slice(0, 8);
      const total = user.cart.reduce((s, i) => s + i.price * i.quantity, 0);
      const items = [...user.cart];

      const order = {
        orderId,
        userToken: token,
        items,
        total,
        status: "PLACED",
        createdAt: Date.now(),
      };

      store.orders.set(orderId, order);
      user.orderHistory.push({
        orderId,
        total,
        items: items.map((i) => i.name),
        at: new Date().toISOString(),
      });
      user.cart = [];

      emitEvent(token, "order_placed", { order });
      return { message: "Order placed!", order };
    },

    track_order: (token, args = {}) => {
      const user = getUser(token);
      if (!user) return { error: "Unauthorized" };
      const order = store.orders.get(args.orderId);
      if (!order || order.userToken !== token) return { error: "Order not found." };

      const stages = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
      if (order.status !== "CANCELLED") {
        const sec = Math.floor((Date.now() - order.createdAt) / 1000);
        const nextStatus = stages[Math.min(stages.length - 1, Math.floor(sec / 10))];
        if (nextStatus !== order.status) {
          order.status = nextStatus;
          emitEvent(token, "order_status", { orderId: order.orderId, status: order.status });
        }
      }
      return {
        orderId: order.orderId,
        status: order.status,
        total: order.total,
        items: order.items,
      };
    },

    cancel_order: (token, args = {}) => {
      const user = getUser(token);
      if (!user) return { error: "Unauthorized" };
      const order = store.orders.get(args.orderId);
      if (!order || order.userToken !== token) return { error: "Order not found." };
      if (["OUT_FOR_DELIVERY", "DELIVERED"].includes(order.status)) {
        return { error: `Cannot cancel order in ${order.status} state.` };
      }
      order.status = "CANCELLED";
      emitEvent(token, "order_status", { orderId: order.orderId, status: order.status });
      return { message: "Order cancelled.", orderId: order.orderId, status: order.status };
    },
  };
}

module.exports = { createMcpHandlers };
