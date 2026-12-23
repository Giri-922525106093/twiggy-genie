const BASE_URL = process.env.API_BASE || "https://twiggy-genie-t2bb.onrender.com";

async function main() {
  const start = Date.now();
  const res = await fetch(`${BASE_URL}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      diet: "veg",
      allergens: ["peanuts"],
      city: "Bengaluru",
      budget: 500,
    }),
  });

  const elapsedMs = Date.now() - start;
  console.log("Eval token status:", res.status, "latencyMs:", elapsedMs);
  if (res.ok) {
    const data = await res.json();
    console.log("Token received:", Boolean(data.token));
  }
}

main().catch((err) => {
  console.error("Eval failed:", err.message);
  process.exit(1);
});
