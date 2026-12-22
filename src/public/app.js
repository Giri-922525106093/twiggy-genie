const API_BASE =
  window.location.hostname === "localhost" ||
  window.location.hostname === "127.0.0.1"
    ? ""
    : "https://twiggy-genie-t2bb.onrender.com";

const form = document.getElementById("chat-form");
const input = document.getElementById("prompt-input");
const messagesEl = document.getElementById("messages");
const eventsEl = document.getElementById("events-list");
const profileView = document.getElementById("profile-view");
const profileSummary = document.getElementById("profile-summary");
const statusEl = document.getElementById("status");
const toastContainer = document.getElementById("toast-container");

function addEvent(text) {
  const li = document.createElement("li");
  li.textContent = `${new Date().toLocaleTimeString()} — ${text}`;
  eventsEl.prepend(li);
}

function showToast(text) {
  const div = document.createElement("div");
  div.className = "toast";
  div.textContent = text;
  toastContainer.appendChild(div);
  setTimeout(() => div.remove(), 3000);
}

function addMessage(text, sender = "bot") {
  const div = document.createElement("div");
  div.className = `msg ${sender}`;
  div.textContent = text;
  messagesEl.appendChild(div);
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function setStatus(label) {
  const span = statusEl.querySelector("span:last-child");
  if (span) span.textContent = label;
}

async function loadState() {
  try {
    const res = await fetch(`${API_BASE}/api/state`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    profileView.textContent = JSON.stringify(data, null, 2);

    const diet = data?.profile?.diet || "Veg";
    const budget = data?.profile?.budget ?? 300;
    document.getElementById("diet-badge").textContent = diet;
    document.getElementById("budget-badge").textContent = `₹${budget}`;

    const cartCount = Array.isArray(data?.cart) ? data.cart.length : 0;
    profileSummary.innerHTML = `
      <div class="metric-chip"><span class="metric-label">Cart</span><strong>${cartCount}</strong></div>
      <div class="metric-chip"><span class="metric-label">Orders</span><strong>${Array.isArray(data?.orders) ? data.orders.length : 0}</strong></div>
    `;
    addEvent("Synced state from /api/state");
  } catch (err) {
    profileView.textContent = `State endpoint not ready yet (${err.message})`;
    addEvent(`State fetch failed: ${err.message}`);
  }
}

async function sendPrompt(promptText) {
  addMessage(promptText, "user");
  setStatus("Thinking...");
  addEvent(`Prompt: ${promptText}`);

  try {
    const res = await fetch(`${API_BASE}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: promptText }),
    });
    const data = await res.json();
    const reply = data?.reply || data?.message || JSON.stringify(data);
    addMessage(reply, "bot");
    setStatus("Ready");
    showToast("Genie responded");
    await loadState();
  } catch (err) {
    addMessage(`Error: ${err.message}`, "bot");
    setStatus("Error");
    addEvent(`Chat error: ${err.message}`);
  }
}

form?.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  sendPrompt(text);
});

document.querySelectorAll(".chip[data-prompt]").forEach((btn) => {
  btn.addEventListener("click", () => sendPrompt(btn.dataset.prompt));
});

document.getElementById("clear-chat-btn")?.addEventListener("click", () => {
  messagesEl.innerHTML = "";
  addEvent("Cleared chat");
});

document.getElementById("clear-events-btn")?.addEventListener("click", () => {
  eventsEl.innerHTML = "";
});

loadState();
