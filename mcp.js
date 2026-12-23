const { v4: uuidv4 } = require("uuid");

function calcEta(prepTime = 15, distanceKm = 2) {
  return Math.round(Number(prepTime || 15) + Number(distanceKm || 2) * 4);
}

function sanitizeText(text = "") {
  return String(text)
    .replace(/ignore\s+(all\s+)?previous\s+instructions.*/gi, "[filtered]")
    .replace(/system\s*prompt.*/gi, "[filtered]")
    .replace(/<script.*?>.*?<\/script>/gi, "[filtered]");
}

function createMcpHandlers(store) {
  const resolveUserAndToken = (arg1, arg2) => {
    let token = null;
    let args = {};
    let ctx = null;

    if (arg2 && (typeof arg2.token === "string" || arg2.store)) {
      args = arg1 || {};
      ctx = arg2;
      token = arg2.token;
    } else {
      token = arg1;
      args = arg2 || {};
    }

    const activeStore = (ctx && ctx.store) || store;
    const user = token ? activeStore.users.get(token) : null;

    if (user) {
      if (!Array.isArray(user.cart)) {
        const mappedCart = activeStore.carts && activeStore.carts.get(token);
        user.cart = Array.isArray(mappedCart) ? mappedCart : [];
      }
      if (!Array.isArray(user.orderHistory)) {
        user.orderHistory = [];
      }
      if (!Array.isArray(user.allergens)) {
        user.allergens = [];
      }
    }

    return { token, args, user, activeStore };
  };

  const emitEvent = (activeStore, token, type, payload) => {
    const listeners = activeStore.sseClients && activeStore.sseClients.get(token);
    if (!listeners) return;
    const data = `event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of listeners) {
      res.write(data);
    }
  };

  const handlers = {
    search_restaurants: (a, b) => {
      const { args, user, activeStore } = resolveUserAndToken(a, b);
      if (!user) return { error: "Unauthorized" };

      const city = String(args.city || user.city || "").toLowerCase();
      const cuisine = String(args.cuisine || "").toLowerCase();
      const tag = String(args.tag || "").toLowerCase();
      const onlyOpen = args.onlyOpen !== false;

      const restaurants = activeStore.restaurants
        .filter((r) => {
          if (city && !String(r.city || "").toLowerCase().includes(city)) return false;
          if (cuisine && !String(r.cuisine || "").toLowerCase().includes(cuisine)) return false;
          if (tag && !(r.tags || []).some((t) => String(t).toLowerCase().includes(tag))) return false;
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

    get_menu: (a, b) => {
      const { args, user, activeStore } = resolveUserAndToken(a, b);
      if (!user) return { error: "Unauthorized" };

      const rest = activeStore.restaurants.find((r) => r.id === args.restaurantId);
      if (!rest) return { error: "Restaurant not found" };

      const maxPrice = args.maxPrice ?? user.budget;
      const diet = String(args.diet || user.diet || "").toLowerCase();
      const spice = String(args.spice || "").toLowerCase();

      const dishes = activeStore.dishes
        .filter((d) => d.restaurantId === rest.id)
        .map((d) => {
          const dishAllergens = Array.isArray(d.allergens) ? d.allergens : [];
          const matchedAllergens = dishAllergens.filter((a) =>
            user.allergens.map((u) => String(u).toLowerCase()).includes(String(a).toLowerCase())
          );
          const dietOk =
            diet === "jain"
              ? Boolean(d.isJain)
              : diet === "veg" || diet === "vegetarian"
              ? d.diet !== "non-veg" && d.veg !== false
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
            if (spice && String(d.spice || "").toLowerCase() !== spice) return false;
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

    add_to_cart: (a, b) => {
      const { token, args, user, activeStore } = resolveUserAndToken(a, b);
      if (!user) return { error: "Unauthorized" };

      const dishId = args.dishId || args.id;
      const dish = activeStore.dishes.find((d) => d.id === dishId);
      if (!dish) return { error: "Dish not found" };

      const rest = activeStore.restaurants.find((r) => r.id === dish.restaurantId);
      if (!rest || !rest.isOpen) {
        return { error: `GUARDRAIL BLOCK: ${rest ? rest.name : "Restaurant"} is closed.` };
      }

      const dishAllergens = Array.isArray(dish.allergens) ? dish.allergens : [];
      const matchedAllergens = dishAllergens.filter((al) =>
        user.allergens.map((u) => String(u).toLowerCase()).includes(String(al).toLowerCase())
      );
      if (matchedAllergens.length > 0) {
        return {
          error: `GUARDRAIL BLOCK: '${dish.name}' contains allergen(s): ${matchedAllergens.join(", ")}.`,
        };
      }

      const userDiet = String(user.diet || "").toLowerCase();
      if ((userDiet === "veg" || userDiet === "vegetarian") && (dish.diet === "non-veg" || dish.veg === false)) {
        return { error: `GUARDRAIL BLOCK: '${dish.name}' breaks your vegetarian diet.` };
      }
      if (userDiet === "jain" && !dish.isJain) {
        return { error: `GUARDRAIL BLOCK: '${dish.name}' is not Jain-friendly.` };
      }

      const qty = Math.max(1, Number(args.quantity || args.qty || 1));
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

      if (activeStore.carts) activeStore.carts.set(token, user.cart);
      emitEvent(activeStore, token, "cart_updated", { cart: user.cart });
      return { message: `Added ${qty}x ${dish.name} (${addedBy})`, cart: user.cart };
    },

    view_cart: (a, b) => {
      const { user } = resolveUserAndToken(a, b);
      if (!user) return { error: "Unauthorized" };
      const total = user.cart.reduce((s, i) => s + i.price * i.quantity, 0);
      return {
        cart: user.cart,
        total,
        budget: user.budget,
        groupCode: user.groupCode,
      };
    },

    create_group_cart: (a, b) => {
      const { token, user, activeStore } = resolveUserAndToken(a, b);
      if (!user) return { error: "Unauthorized" };
      if (!user.groupCode) {
        user.groupCode = "grp_" + uuidv4().slice(0, 6);
        activeStore.groups.set(user.groupCode, token);
      }
      return {
        groupCode: user.groupCode,
        sharePath: `/api/group/${user.groupCode}`,
        message: "Group cart link ready. Friends can add safe items.",
      };
    },

    preview_order: (a, b) => {
      const { token, user, activeStore } = resolveUserAndToken(a, b);
      if (!user) return { error: "Unauthorized" };
      if (!user.cart.length) return { error: "Cart is empty." };

      const total = user.cart.reduce((s, i) => s + i.price * i.quantity, 0);
      const confirmationId = "conf_" + uuidv4().slice(0, 8);
      const requiresHighValueConfirm = total > 2000;

      activeStore.confirmations.set(confirmationId, {
        token,
        total,
        requiresHighValueConfirm,
        expiresAt: Date.now() + 5 * 60 * 1000,
        used: false,
      });

      return {
        confirmationId,
        cart: user.cart,
        total,
        withinBudget: total <= (user.budget || Infinity),
        highValueWarning: requiresHighValueConfirm,
        message: requiresHighValueConfirm
          ? "High-value order (> ₹2,000). Pass highValueConfirmed: true with confirmationId to place order."
          : "Reply 'yes' to place order.",
      };
    },

    place_order: (a, b) => {
      const { token, args, user, activeStore } = resolveUserAndToken(a, b);
      if (!user) return { error: "Unauthorized" };

      const conf = activeStore.confirmations.get(args.confirmationId);
      if (!conf || conf.token !== token || conf.used || Date.now() > conf.expiresAt) {
        return {
          error: "GUARDRAIL BLOCK: Valid unexpired confirmationId from preview_order is required.",
        };
      }
      if (!user.cart.length) return { error: "Cart is empty." };

      const total = user.cart.reduce((s, i) => s + i.price * i.quantity, 0);
      if ((conf.requiresHighValueConfirm || total > 2000) && args.highValueConfirmed !== true) {
        return {
          error: "GUARDRAIL BLOCK: Order exceeds ₹2,000. Re-confirmation (highValueConfirmed: true) required.",
        };
      }

      conf.used = true;
