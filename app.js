// ====== CONFIG ======
const API_URL = "https://script.google.com/macros/s/AKfycbxOlOgi-xm7r1VXnPG2SHply1_56aRzv3OerONq_OHtfCZ6Zn4K5HqKlSRR909llmA_LQ/exec?path=data"; 
// Example:
// const API_URL = "https://script.google.com/macros/s/XXXX/exec?path=data";

// Refresh interval for live ETA updates
const REFRESH_MS = 15000;

// ====== STATE ======
let DATA = null;
let selectedPersonId = null;
let refreshTimer = null;

// ====== DOM ======
const searchEl = document.getElementById("search");
const resultsEl = document.getElementById("results");
const profileEl = document.getElementById("profile");
const profileNameEl = document.getElementById("profileName");
const updatedAtEl = document.getElementById("updatedAt");
const slotsListEl = document.getElementById("slotsList");
const statusLineEl = document.getElementById("statusLine");
const clearBtn = document.getElementById("clearBtn");
const refreshBtn = document.getElementById("refreshBtn");

// ====== HELPERS ======
function nowHHMM() {
  const d = new Date();
  return d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

function normalize(str) {
  return String(str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // remove accents
    .trim();
}

function setStatus(msg) {
  statusLineEl.textContent = msg;
}

function badgeClass(status) {
  const s = (status || "").toUpperCase();
  if (s === "DONE") return "ok";
  if (s === "NOW") return "warn";
  if (s === "SKIP") return "danger";
  if (s === "REPLAN") return "warn";
  return "";
}

function statusLabel(status) {
  const s = (status || "").toUpperCase();
  if (s === "DONE") return "Fait";
  if (s === "NOW") return "En cours";
  if (s === "SKIP") return "Sauté";
  if (s === "REPLAN") return "Replanifié";
  return "À venir";
}

// Build maps for fast lookup
function buildIndex(data) {
  const groupsById = new Map();
  data.groups.forEach(g => groupsById.set(g.group_id, g));

  const slotsById = new Map();
  data.slots.forEach(s => slotsById.set(s.slot_id, s));

  return { groupsById, slotsById };
}

function personGroups(person, groupsById) {
  const ids = String(person.group_ids || "")
    .split(";")
    .map(s => s.trim())
    .filter(Boolean);

  const groups = ids
    .map(id => groupsById.get(id))
    .filter(Boolean);

  return groups;
}

function personSlots(person, index) {
  const groups = personGroups(person, index.groupsById);

  const slots = groups.map(g => {
    const slot = index.slotsById.get(g.slot_id);
    return {
      group_name: g.group_name,
      slot_id: g.slot_id,
      eta: slot ? slot.eta : "",
      location: slot ? slot.location : "",
      status: slot ? slot.status : "",
      notes: slot ? slot.notes : ""
    };
  });

  // Sort by eta when possible (lexicographic "HH:MM" works)
  slots.sort((a,b) => (a.eta || "99:99").localeCompare(b.eta || "99:99"));
  return slots;
}

// ====== RENDER ======
function renderResults(query) {
  resultsEl.innerHTML = "";

  const q = normalize(query);
  if (!q || q.length < 2) {
    resultsEl.style.display = "none";
    return;
  }

  resultsEl.style.display = "block";

  const index = buildIndex(DATA);

  const matches = DATA.people
    .map(p => {
      const st = normalize(p.search_text || p.display_name);
      return { p, score: st.includes(q) ? st.indexOf(q) : -1 };
    })
    .filter(x => x.score >= 0)
    .sort((a,b) => a.score - b.score)
    .slice(0, 12);

  if (matches.length === 0) {
    resultsEl.innerHTML = `<div class="resultItem"><div class="resultName">Aucun résultat</div><div class="resultGroups"></div></div>`;
    return;
  }

  for (const m of matches) {
    const p = m.p;
    const groups = personGroups(p, index.groupsById).map(g => g.group_name).slice(0, 2);
    const groupsText = groups.length ? groups.join(" • ") : "";

    const div = document.createElement("div");
    div.className = "resultItem";
    div.innerHTML = `
      <div>
        <div class="resultName">${escapeHtml(p.display_name)}</div>
      </div>
      <div class="resultGroups">${escapeHtml(groupsText)}</div>
    `;
    div.addEventListener("click", () => {
      selectedPersonId = p.person_id;
      searchEl.value = p.display_name;
      resultsEl.style.display = "none";
      renderProfile();
    });
    resultsEl.appendChild(div);
  }
}

function renderProfile() {
  if (!DATA || !selectedPersonId) return;

  const person = DATA.people.find(p => String(p.person_id) === String(selectedPersonId));
  if (!person) return;

  const index = buildIndex(DATA);
  const slots = personSlots(person, index);

  profileNameEl.textContent = person.display_name;
  updatedAtEl.textContent = `Mis à jour : ${nowHHMM()}`;

  slotsListEl.innerHTML = "";
  for (const s of slots) {
    const card = document.createElement("div");
    card.className = "slot";

    const etaDisplay = s.eta ? s.eta : "--:--";
    const badge = statusLabel(s.status);
    const bClass = badgeClass(s.status);

    card.innerHTML = `
      <div class="slotTop">
        <div class="slotGroup">${escapeHtml(s.group_name)}</div>
        <div class="slotEta">${escapeHtml(etaDisplay)}</div>
      </div>
      <div class="badge ${bClass}">${escapeHtml(badge)}</div>
      <div class="slotLoc">📍 ${escapeHtml(s.location || "Lieu à confirmer")}<br/>⏱️ Sois là 5 min avant.</div>
      ${s.notes ? `<div class="slotLoc">📝 ${escapeHtml(s.notes)}</div>` : ""}
    `;
    slotsListEl.appendChild(card);
  }

  profileEl.classList.remove("hidden");
}

function escapeHtml(str) {
  return String(str || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

// ====== DATA FETCH ======
async function fetchData() {
  if (!API_URL || API_URL.includes("PASTE_YOUR_APPS_SCRIPT_URL_HERE")) {
    setStatus("⚠️ Configure l’API_URL dans app.js");
    return;
  }

  try {
    setStatus("🔄 Chargement des données…");
    const res = await fetch(API_URL, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    // Basic validation
    if (!data.people || !data.groups || !data.slots) {
      throw new Error("JSON incomplet: people/groups/slots manquants");
    }

    DATA = data;
    setStatus(`✅ Données OK (maj serveur: ${new Date(data.updated_at).toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"})})`);

    // Update UI
    renderResults(searchEl.value);
    renderProfile();
  } catch (err) {
    setStatus(`❌ Erreur: ${err.message || err}`);
  }
}

function startAutoRefresh() {
  stopAutoRefresh();
  refreshTimer = setInterval(fetchData, REFRESH_MS);
}

function stopAutoRefresh() {
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = null;
}

// ====== EVENTS ======
searchEl.addEventListener("input", (e) => {
  if (!DATA) return;
  renderResults(e.target.value);
});

clearBtn.addEventListener("click", () => {
  searchEl.value = "";
  resultsEl.innerHTML = "";
  resultsEl.style.display = "none";
  selectedPersonId = null;
  profileEl.classList.add("hidden");
  setStatus("Prêt.");
});

refreshBtn.addEventListener("click", () => {
  fetchData();
});

// Close results when tapping outside
document.addEventListener("click", (e) => {
  const within = e.target === searchEl || resultsEl.contains(e.target);
  if (!within) resultsEl.style.display = "none";
});

// ====== INIT ======
(async function init() {
  await fetchData();
  startAutoRefresh();
})();