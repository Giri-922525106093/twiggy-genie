const els = {
  form: document.getElementById("chat-form"),
  input: document.getElementById("prompt-inp"),
  messages: document.getElementById("messages"),
  statusPill: document.getElementById("status-pill"),
  wallet: document.getElementById("wallet-balance"),
  eventsCount: document.getElementById("events-count"),
  profileSummary: document.getElementById("profile-summary"),
  profileRaw: document.getElementById("profile-raw"),
  eventsList: document.getElementById("events-list"),
  toastContainer: document.getElementById("toast-container"),
  clearChat: document.getElementById("clear-chat"),
  refreshState: document.getElementById("refresh-state"),
  toggleRaw: document.getElementById("toggle-raw"),
};

function showToast(message) {
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.textContent = message;
  els.toastContainer?.appendChild(toast);
  setTimeout(() => toast.remove(), 3500);
}

function addMessage(text, role = "bot") {
  if (!els.messages) return;
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  div.textContent = text;
  els.messages.appendChild(div);
  els.messages.scrollTop = els.messages.scrollHeight;
}

function renderState(state = {}) {
  const profile = state.profile || {};
  const events = Array.isArray(state.events) ? state.events : [];

  if (els.wallet) {
    const balance = profile.walletBalance ?? profile.balance ?? "₹0";
    els.wallet.textContent = typeof balance === "number" ? `₹${balance}` : balance;
  }

  if (els.eventsCount) {
    els.eventsCount.textContent = String(events.length);
  }

  if (els.profileSummary) {
    const items = [
      ["Name", profile.name || "Guest"],
      ["City", profile.city || "—"],
      ["Plan", profile.plan || "Standard"],
      ["Prefs", Array.isArray(profile.preferences) ? profile.preferences.join(", ") : "—"],
    ];
    els.profileSummary.innerHTML = items
      .map(
        ([k, v]) =>
          `<div class="metric-chip"><span class="metric-label">${k}:</span><strong>${v}</strong></div>`
      )
      .join("");
  }

  if (els.profileRaw) {
    els.profileRaw.textContent = JSON.stringify(profile, null, 2);
  }

  if (els.eventsList) {
    if (!events.length) {
      els.eventsList.innerHTML = `<li>No events yet.</li>`;
    } else {
      els.eventsList.innerHTML = events
        .slice()
        .reverse()
        .map((ev) => {
          const title = ev.title || ev.type || "Event";
          const detail = ev.summary || ev.detail || JSON.stringify(ev);
          return `<li><strong>${title}</strong><div>${detail}</div></li>`;
        })
        .join("");
    }
  }
}

async function fetchState() {
  try {
    const res = await fetch("/api/state");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    renderState(data);
    if (els.statusPill) {
      els.statusPill.innerHTML = `<span class="dot"></span><span>Connected</span>`;
    }
  } catch {
    if (els.statusPill) {
      els.statusPill.innerHTML = `<span class="dot"></span><span>Offline / Demo</span>`;
    }
  }
}

els.form?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const prompt = els.input?.value.trim();
  if (!prompt) return;

  addMessage(prompt, "user");
  els.input.value = "";

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: prompt }),
    });
    const data = await res.json();
    addMessage(data.reply || data.message || JSON.stringify(data, null, 2), "bot");
    if (data.state) renderState(data.state);
    else fetchState();
  } catch (err) {
    addMessage(`Error talking to server: ${err.message}`, "bot");
    showToast("Server request failed");
  }
});

document.querySelectorAll(".chip[data-prompt]").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (!els.input) return;
    els.input.value = btn.dataset.prompt || "";
    els.form?.requestSubmit();
  });
});

els.clearChat?.addEventListener("click", () => {
  if (!els.messages) return;
  els.messages.querySelectorAll(".msg").forEach((m) => m.remove());
  showToast("Chat cleared");
});

els.refreshState?.addEventListener("click", () => {
  fetchState();
  showToast("Refreshing state...");
});

els.toggleRaw?.addEventListener("click", () => {
  if (!els.profileRaw) return;
  const hidden = els.profileRaw.hasAttribute("hidden");
  if (hidden) {
    els.profileRaw.removeAttribute("hidden");
    els.toggleRaw.textContent = "Hide";
  } else {
    els.profileRaw.setAttribute("hidden", "");
    els.toggleRaw.textContent = "Show";
  }
});

fetchState();
