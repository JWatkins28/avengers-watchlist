(() => {
  "use strict";

  const PHASE_COLORS = { 1: "#4a90d9", 2: "#2ecc71", 3: "#f5c518", 4: "#9b59b6", 5: "#ed1d24", 6: "#1abc9c" };
  const STONES = [
    { key: "space", phase: 1, cls: "stone-space" },
    { key: "mind", phase: 2, cls: "stone-mind" },
    { key: "reality", phase: 3, cls: "stone-reality" },
    { key: "power", phase: 4, cls: "stone-power" },
    { key: "time", phase: 5, cls: "stone-time" },
    { key: "soul", phase: 6, cls: "stone-soul" },
  ];

  // ---------- Persistence layer ----------
  // Tier 1: localStorage — always on, per-browser.
  // Tier 2: Export/Import a JSON file — manual, zero-setup cross-device.
  // Tier 3: Optional GitHub Gist sync — automatic cross-device, needs a personal token.
  const LS_STATE_KEY = "avengers-watchlist:state:v1";
  const LS_GH_TOKEN_KEY = "avengers-watchlist:gh-token";
  const LS_GH_GIST_KEY = "avengers-watchlist:gh-gist-id";
  const GIST_FILENAME = "avengers-watchlist-state.json";
  const GIST_DESCRIPTION = "Avengers Watchlist state (managed by the Avengers Watchlist app — safe to ignore)";

  function loadLocalState() {
    try {
      const raw = localStorage.getItem(LS_STATE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function saveLocalState(state) {
    try {
      localStorage.setItem(LS_STATE_KEY, JSON.stringify(state));
      return true;
    } catch (e) {
      showToast("⚠️ Couldn't save locally — your browser may be blocking storage.");
      return false;
    }
  }

  function stateFromMovies() {
    const state = {};
    movies.forEach(m => { state[m.id] = !!m.watched; });
    return state;
  }

  function applyStateToMovies(state) {
    movies.forEach(m => { m.watched = !!state[m.id]; });
  }

  // ---------- GitHub Gist sync ----------
  const gh = {
    token: localStorage.getItem(LS_GH_TOKEN_KEY) || "",
    gistId: localStorage.getItem(LS_GH_GIST_KEY) || "",
    lastSyncedAt: null,
    pushTimer: null,
    pollTimer: null,
  };

  function ghConnected() { return !!(gh.token && gh.gistId); }

  async function ghApi(path, opts = {}) {
    const res = await fetch(`https://api.github.com${path}`, {
      ...opts,
      headers: {
        "Authorization": `Bearer ${gh.token}`,
        "Accept": "application/vnd.github+json",
        ...(opts.headers || {}),
      },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`GitHub API ${res.status}: ${body.slice(0, 200)}`);
    }
    return res.json();
  }

  async function ghFindExistingGist() {
    const gists = await ghApi("/gists?per_page=100");
    return gists.find(g => g.description === GIST_DESCRIPTION && g.files[GIST_FILENAME]) || null;
  }

  async function ghCreateGist(state) {
    return ghApi("/gists", {
      method: "POST",
      body: JSON.stringify({
        description: GIST_DESCRIPTION,
        public: false,
        files: { [GIST_FILENAME]: { content: JSON.stringify(state, null, 2) } },
      }),
    });
  }

  async function ghPushState(state) {
    if (!ghConnected()) return;
    return ghApi(`/gists/${gh.gistId}`, {
      method: "PATCH",
      body: JSON.stringify({
        files: { [GIST_FILENAME]: { content: JSON.stringify(state, null, 2) } },
      }),
    });
  }

  async function ghPullState() {
    const gist = await ghApi(`/gists/${gh.gistId}`);
    const file = gist.files[GIST_FILENAME];
    if (!file) return null;
    const content = file.truncated ? await (await fetch(file.raw_url)).text() : file.content;
    return JSON.parse(content);
  }

  function schedulePush() {
    if (!ghConnected()) return;
    clearTimeout(gh.pushTimer);
    gh.pushTimer = setTimeout(async () => {
      try {
        await ghPushState(stateFromMovies());
        gh.lastSyncedAt = new Date();
        updateSyncStatus();
      } catch (e) {
        showToast("⚠️ GitHub sync failed — check your token in Settings.");
      }
    }, 1200);
  }

  async function connectGithub(token) {
    if (!token) return;
    gh.token = token;
    try {
      let existing = await ghFindExistingGist();
      if (existing) {
        gh.gistId = existing.id;
        localStorage.setItem(LS_GH_GIST_KEY, gh.gistId);
        localStorage.setItem(LS_GH_TOKEN_KEY, gh.token);
        const remoteState = await ghPullState();
        if (remoteState) {
          applyStateToMovies(remoteState);
          saveLocalState(remoteState);
          render();
        }
        showToast("🔗 Connected — restored your watched list from GitHub.");
      } else {
        const created = await ghCreateGist(stateFromMovies());
        gh.gistId = created.id;
        localStorage.setItem(LS_GH_GIST_KEY, gh.gistId);
        localStorage.setItem(LS_GH_TOKEN_KEY, gh.token);
        showToast("🔗 Connected — created a private Gist to sync your progress.");
      }
      gh.lastSyncedAt = new Date();
      startPolling();
      updateSyncStatus();
    } catch (e) {
      gh.token = "";
      showToast("⚠️ Couldn't connect — double check your token has the 'gist' scope.");
      updateSyncStatus();
    }
  }

  function disconnectGithub() {
    gh.token = "";
    gh.gistId = "";
    localStorage.removeItem(LS_GH_TOKEN_KEY);
    localStorage.removeItem(LS_GH_GIST_KEY);
    clearInterval(gh.pollTimer);
    updateSyncStatus();
    showToast("Disconnected from GitHub sync (your Gist still exists on github.com/gists).");
  }

  function startPolling() {
    clearInterval(gh.pollTimer);
    if (!ghConnected()) return;
    gh.pollTimer = setInterval(async () => {
      try {
        const remoteState = await ghPullState();
        if (!remoteState) return;
        let changed = false;
        movies.forEach(m => {
          const remoteWatched = !!remoteState[m.id];
          if (m.watched !== remoteWatched) {
            changed = true;
            if (remoteWatched && !m.watched) showToast(`✅ Marked watched: ${m.title}`);
            m.watched = remoteWatched;
            patchCard(m);
          }
        });
        if (changed) {
          saveLocalState(stateFromMovies());
          updateStones();
          updateProgress();
        }
        gh.lastSyncedAt = new Date();
        updateSyncStatus();
      } catch (e) { /* transient network errors: ignore */ }
    }, 15000);
  }

  // ---------- Export / Import ----------
  function exportState() {
    const blob = new Blob([JSON.stringify(stateFromMovies(), null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "avengers-watchlist-state.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast("⬇️ Exported your watched list.");
  }

  function importStateFromFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const state = JSON.parse(reader.result);
        applyStateToMovies(state);
        saveLocalState(stateFromMovies());
        schedulePush();
        render();
        showToast("⬆️ Imported watched list.");
      } catch (e) {
        showToast("⚠️ That file didn't look like a valid export.");
      }
    };
    reader.readAsText(file);
  }

  // ---------- App state ----------
  let movies = MOVIE_CATALOG.map(m => ({ ...m, watched: false }));
  applyStateToMovies(loadLocalState());

  let sortMode = "release";
  let phaseMode = "all";
  let mediaMode = "all";
  let upNextOnly = false;
  let query = "";
  let hasSnapped = false;
  let toastTimer = null;

  const grid = document.getElementById("movieGrid");
  const statsText = document.getElementById("statsText");
  const snapFill = document.getElementById("snapFill");
  const stonesRow = document.getElementById("stonesRow");
  const toast = document.getElementById("toast");
  const searchBox = document.getElementById("searchBox");
  const sortToggle = document.getElementById("sortToggle");
  const phaseFilter = document.getElementById("phaseFilter");
  const mediaFilter = document.getElementById("mediaFilter");
  const upNextBtn = document.getElementById("upNextBtn");
  const snapOverlay = document.getElementById("snapOverlay");
  const settingsBtn = document.getElementById("settingsBtn");
  const settingsModal = document.getElementById("settingsModal");
  const closeSettingsBtn = document.getElementById("closeSettingsBtn");
  const ghTokenInput = document.getElementById("ghTokenInput");
  const ghConnectBtn = document.getElementById("ghConnectBtn");
  const ghDisconnectBtn = document.getElementById("ghDisconnectBtn");
  const syncStatus = document.getElementById("syncStatus");
  const exportBtn = document.getElementById("exportBtn");
  const importInput = document.getElementById("importInput");

  function posterGradient(id) {
    let hash = 0;
    for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
    const h1 = hash % 360;
    const h2 = (h1 + 55) % 360;
    return `linear-gradient(135deg, hsl(${h1} 55% 22%), hsl(${h2} 60% 12%))`;
  }

  function fmtDate(iso) {
    const d = new Date(iso + "T00:00:00");
    return d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  }

  function buildStones() {
    stonesRow.innerHTML = STONES.map(s =>
      `<div class="stone ${s.cls}" data-phase="${s.phase}" title="Phase ${s.phase}"></div>`
    ).join("");
  }

  function updateStones() {
    STONES.forEach(s => {
      const inPhase = movies.filter(m => m.phase === s.phase);
      const watchable = inPhase.filter(m => !m.upcoming);
      const done = watchable.length > 0 && watchable.every(m => m.watched);
      const el = stonesRow.querySelector(`.stone[data-phase="${s.phase}"]`);
      if (el) el.classList.toggle("lit", done);
    });
  }

  function updateProgress() {
    const watchable = movies.filter(m => !m.upcoming);
    const watched = watchable.filter(m => m.watched).length;
    const pct = watchable.length ? Math.round((watched / watchable.length) * 100) : 0;
    snapFill.style.width = pct + "%";
    statsText.textContent = `${watched} / ${watchable.length} watched • ${pct}% of the saga complete`;
    if (pct === 100 && !hasSnapped) {
      hasSnapped = true;
      triggerSnap();
    }
    if (pct < 100) hasSnapped = false;
  }

  function triggerSnap() {
    snapOverlay.classList.add("show");
    burstConfetti(window.innerWidth / 2, window.innerHeight / 2, 140);
    setTimeout(() => snapOverlay.classList.remove("show"), 2600);
  }

  function showToast(msg) {
    toast.textContent = msg;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 3400);
  }

  function updateSyncStatus() {
    if (ghConnected()) {
      const when = gh.lastSyncedAt ? gh.lastSyncedAt.toLocaleTimeString() : "just now";
      syncStatus.textContent = `🔗 Connected — last synced ${when}`;
      syncStatus.classList.add("connected");
      ghDisconnectBtn.style.display = "";
      ghConnectBtn.style.display = "none";
      ghTokenInput.style.display = "none";
    } else {
      syncStatus.textContent = "Not connected — progress is only saved in this browser.";
      syncStatus.classList.remove("connected");
      ghDisconnectBtn.style.display = "none";
      ghConnectBtn.style.display = "";
      ghTokenInput.style.display = "";
    }
  }

  function matchesFilters(m) {
    if (phaseMode !== "all" && String(m.phase) !== phaseMode) return false;
    if (mediaMode !== "all" && m.type !== mediaMode) return false;
    if (upNextOnly && m.watched) return false;
    if (query && !m.title.toLowerCase().includes(query)) return false;
    return true;
  }

  function watchLabelFor(m) {
    if (m.upcoming) return "Not released yet";
    return m.watched ? "Watched" : "Mark as watched";
  }

  function ratingBadge(m) {
    if (!m.rating) return "";
    return `<span class="rating">⭐ ${m.rating.toFixed(1)}</span>`;
  }

  function render() {
    const sorted = [...movies].sort((a, b) =>
      sortMode === "release" ? a.releaseOrder - b.releaseOrder : a.chronoOrder - b.chronoOrder
    );
    const visible = sorted.filter(matchesFilters);

    grid.innerHTML = visible.map((m, i) => {
      const color = PHASE_COLORS[m.phase];
      const orderBadge = sortMode === "release"
        ? `<span class="badge">🎬 #${m.releaseOrder}</span>`
        : `<span class="badge">⏳ #${m.chronoOrder}</span>`;
      const crossBadge = sortMode === "release"
        ? `<span class="badge chrono">Timeline #${m.chronoOrder}</span>`
        : `<span class="badge chrono">Release #${m.releaseOrder}</span>`;
      const isSeries = m.type === "series";
      return `
      <div class="card ${m.watched ? "watched" : ""} ${m.upcoming ? "upcoming" : ""} ${isSeries ? "is-series" : ""}" style="--phase-color:${color}; animation-delay:${Math.min(i * 25, 400)}ms" data-id="${m.id}">
        <div class="poster" style="--poster-bg:${posterGradient(m.id)}">
          <span class="poster-fallback">${m.icon}</span>
          ${m.poster ? `<img class="poster-img" src="${m.poster}" alt="${m.title} poster" loading="lazy" onerror="this.remove()">` : ""}
          ${isSeries ? '<span class="series-ribbon">📺 SERIES</span>' : ""}
          <span class="watched-stamp">WATCHED</span>
        </div>
        <div class="badge-row">
          <span class="badge phase">Phase ${m.phase}</span>
          ${orderBadge}
          ${crossBadge}
          ${m.upcoming ? '<span class="badge upcoming-badge">🔒 Upcoming</span>' : ""}
        </div>
        <p class="title">${m.title}${isSeries ? ` <span class="season-label">${m.seasonLabel}</span>` : ""}</p>
        <p class="year">${fmtDate(m.releaseDate)}${isSeries && m.episodes ? ` • ${m.episodes} episodes` : ""} ${ratingBadge(m)}</p>
        ${m.note ? `<p class="note">${m.note}</p>` : ""}
        <div class="watch-row">
          <input type="checkbox" class="checkbox" ${m.watched ? "checked" : ""} ${m.upcoming ? "disabled" : ""} data-id="${m.id}">
          <span class="watch-label">${watchLabelFor(m)}</span>
        </div>
      </div>`;
    }).join("");

    grid.querySelectorAll(".checkbox").forEach(cb => {
      cb.addEventListener("change", onToggle);
    });

    updateStones();
    updateProgress();
  }

  // Lightweight in-place update for a single card — avoids rebuilding the
  // whole grid (which would replay every card's entrance animation) just
  // because one checkbox changed.
  function patchCard(movie) {
    const card = grid.querySelector(`.card[data-id="${movie.id}"]`);
    if (!card) return; // not currently visible under the active filter/search

    // If this change means the card no longer belongs under the active
    // filters (e.g. "Up Next" hides it the moment it's checked off),
    // fade it out and remove it instead of just updating its state.
    if (!matchesFilters(movie)) {
      card.style.transition = "opacity .25s ease, transform .25s ease";
      card.style.opacity = "0";
      card.style.transform = "scale(.92)";
      setTimeout(() => card.remove(), 250);
      return;
    }

    card.classList.toggle("watched", movie.watched);
    const label = card.querySelector(".watch-label");
    if (label) label.textContent = watchLabelFor(movie);
    const checkbox = card.querySelector(".checkbox");
    if (checkbox) checkbox.checked = movie.watched;
  }

  function onToggle(e) {
    const id = e.target.dataset.id;
    const movie = movies.find(m => m.id === id);
    if (!movie) return;
    movie.watched = e.target.checked;
    patchCard(movie);
    updateStones();
    updateProgress();
    saveLocalState(stateFromMovies());
    schedulePush();
    if (movie.watched) {
      const posterEl = grid.querySelector(`.card[data-id="${id}"] .poster`);
      if (posterEl) {
        const rect = posterEl.getBoundingClientRect();
        burstConfetti(rect.left + rect.width / 2, rect.top + rect.height / 2, 40);
      }
    }
  }

  // ---------- Controls ----------
  searchBox.addEventListener("input", () => {
    query = searchBox.value.trim().toLowerCase();
    render();
  });

  sortToggle.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-sort]");
    if (!btn) return;
    sortToggle.querySelectorAll("button").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    sortMode = btn.dataset.sort;
    render();
  });

  phaseFilter.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-phase]");
    if (!btn) return;
    phaseFilter.querySelectorAll("button").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    phaseMode = btn.dataset.phase;
    render();
  });

  mediaFilter.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-media]");
    if (!btn) return;
    mediaFilter.querySelectorAll("button").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    mediaMode = btn.dataset.media;
    render();
  });

  upNextBtn.addEventListener("click", () => {
    upNextOnly = !upNextOnly;
    upNextBtn.classList.toggle("active", upNextOnly);
    upNextBtn.textContent = upNextOnly ? "✅ Showing Up Next" : "🎯 Up Next";
    render();
  });

  settingsBtn.addEventListener("click", () => settingsModal.classList.add("show"));
  closeSettingsBtn.addEventListener("click", () => settingsModal.classList.remove("show"));
  settingsModal.addEventListener("click", (e) => { if (e.target === settingsModal) settingsModal.classList.remove("show"); });

  ghConnectBtn.addEventListener("click", () => {
    const token = ghTokenInput.value.trim();
    if (!token) { showToast("Paste a GitHub token first."); return; }
    connectGithub(token);
    ghTokenInput.value = "";
  });
  ghDisconnectBtn.addEventListener("click", disconnectGithub);

  exportBtn.addEventListener("click", exportState);
  importInput.addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (file) importStateFromFile(file);
    importInput.value = "";
  });

  // ---------- Comic-cover CSS background + confetti canvas ----------
  // The warm gradient / sunburst / halftone backdrop is pure CSS on #starfield
  // (see style.css) — this canvas is now used only for the confetti bursts.
  const canvas = document.getElementById("starfield");
  const ctx = canvas.getContext("2d");
  let particles = [];
  const CONFETTI_COLORS = ["#ed1d24", "#f5c518", "#2b4b8f", "#ffffff"];

  function resizeCanvas() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }

  function burstConfetti(x, y, count) {
    for (let i = 0; i < count; i++) {
      particles.push({
        x, y,
        vx: (Math.random() - 0.5) * 9,
        vy: (Math.random() - 0.9) * 9,
        size: 2 + Math.random() * 3,
        color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
        life: 60 + Math.random() * 30,
      });
    }
  }

  function frame() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (particles.length) {
      particles.forEach(p => {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.18;
        p.life -= 1;
        if (p.life <= 0) return;
        ctx.globalAlpha = Math.max(p.life / 90, 0);
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x, p.y, p.size, p.size);
      });
      particles = particles.filter(p => p.life > 0);
    }

    ctx.globalAlpha = 1;
    requestAnimationFrame(frame);
  }
  window.addEventListener("resize", resizeCanvas);

  // ---------- Init ----------
  buildStones();
  resizeCanvas();
  requestAnimationFrame(frame);
  render();
  updateSyncStatus();
  if (ghConnected()) startPolling();
})();
