/* =========================================================
   VALOR DE MERCADO — Higher or Lower
   Lógica del juego en JavaScript puro (sin frameworks)
   ========================================================= */

(() => {
  "use strict";

  /* ---------------------------------------------------------
     CONFIGURACIÓN Y CONSTANTES
  --------------------------------------------------------- */
  const STORAGE_KEYS = {
    STATS: "hol_stats_v1",
    SETTINGS: "hol_settings_v1",
    TOP10: "hol_top10_v1",
    ACHIEVEMENTS: "hol_achievements_v1"
  };

  const COUNTRY_INFO = {
    "portugal":   { nombre: "Portugal",        bandera: "🇵🇹" },
    "colombia":   { nombre: "Colombia",        bandera: "🇨🇴" },
    "dr-congo":   { nombre: "R.D. Congo",      bandera: "🇨🇩" },
    "uzbekistan": { nombre: "Uzbekistán",      bandera: "🇺🇿" }
  };

  const ROUND_TIME_MS = 10000; // 10 segundos modo contrarreloj
  const REVEAL_DELAY_MS = 2000; // espera tras revelar resultado
  const PLAYERS_JSON_PATH = "./data/players.json";

  const ACHIEVEMENT_DEFS = [
    { id: "first_correct", name: "Primer acierto", check: s => s.totalCorrect >= 1 },
    { id: "streak_5",      name: "Racha de 5",      check: (s, r) => r.streak >= 5 },
    { id: "streak_10",     name: "Racha de 10",     check: (s, r) => r.streak >= 10 },
    { id: "streak_20",     name: "Racha de 20",     check: (s, r) => r.streak >= 20 },
    { id: "score_10",      name: "10 puntos",       check: (s, r) => r.score >= 10 },
    { id: "score_25",      name: "25 puntos",       check: (s, r) => r.score >= 25 },
    { id: "score_50",      name: "50 puntos",       check: (s, r) => r.score >= 50 },
    { id: "score_100",     name: "100 puntos",      check: (s, r) => r.score >= 100 },
    { id: "new_record",    name: "Nuevo récord",    check: (s, r) => r.brokeRecord === true },
    { id: "comps_100",     name: "100 comparaciones", check: s => s.totalComparisons >= 100 },
    { id: "comps_500",     name: "500 comparaciones", check: s => s.totalComparisons >= 500 }
  ];

  const CONFETTI_MILESTONES = [10, 25, 50, 100];

  /* ---------------------------------------------------------
     ESTADO GLOBAL
  --------------------------------------------------------- */
  let players = [];            // lista completa cargada de players.json
  let settings = loadSettings();
  let stats = loadStats();
  let achievementsUnlocked = loadAchievements();

  let round = {
    leftPlayer: null,
    rightPlayer: null,
    score: 0,
    streak: 0,
    locked: false,             // evita doble clic mientras se revela
    sessionStartTime: 0,
    timerInterval: null,
    timerRemaining: ROUND_TIME_MS,
    confettiShown: new Set()
  };

  let pendingRestartAction = null; // callback para el modal de confirmación

  /* ---------------------------------------------------------
     UTILIDADES
  --------------------------------------------------------- */
  const $ = id => document.getElementById(id);

  function formatCurrency(value) {
    // Formato: €75.000.000
    const rounded = Math.round(value);
    const withDots = rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    return "€" + withDots;
  }

  function formatDate(ts) {
    const d = new Date(ts);
    return d.toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit", year: "numeric" });
  }

  function randomInt(max) {
    return Math.floor(Math.random() * max);
  }

  function pickRandomPlayer(excludeIds = []) {
    const pool = players.filter(p => !excludeIds.includes(p.id));
    if (pool.length === 0) return players[randomInt(players.length)];
    return pool[randomInt(pool.length)];
  }

  /* ---------------------------------------------------------
     PERSISTENCIA — localStorage
  --------------------------------------------------------- */
  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.SETTINGS);
      if (raw) return { ...defaultSettings(), ...JSON.parse(raw) };
    } catch (e) { /* ignorar */ }
    return defaultSettings();
  }

  function defaultSettings() {
    return {
      sounds: true,
      music: false,
      animations: true,
      timerMode: false,
      confirmRestart: true
    };
  }

  function saveSettings() {
    try { localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings)); } catch (e) {}
  }

  function defaultStats() {
    return {
      gamesPlayed: 0,
      totalComparisons: 0,
      totalCorrect: 0,
      totalWrong: 0,
      bestScore: 0,
      bestStreak: 0,
      timePlayedMs: 0,
      playerAppearances: {},   // id -> count
      countryAppearances: {},  // pais -> count
      countryCorrect: {},      // pais -> aciertos cuando ese pais estaba involucrado
      countryTotal: {}         // pais -> total de veces evaluado
    };
  }

  function loadStats() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.STATS);
      if (raw) return { ...defaultStats(), ...JSON.parse(raw) };
    } catch (e) {}
    return defaultStats();
  }

  function saveStats() {
    try { localStorage.setItem(STORAGE_KEYS.STATS, JSON.stringify(stats)); } catch (e) {}
  }

  function loadTop10() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.TOP10);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return [];
  }

  function saveTop10(list) {
    try { localStorage.setItem(STORAGE_KEYS.TOP10, JSON.stringify(list)); } catch (e) {}
  }

  function loadAchievements() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.ACHIEVEMENTS);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return [];
  }

  function saveAchievements() {
    try { localStorage.setItem(STORAGE_KEYS.ACHIEVEMENTS, JSON.stringify(achievementsUnlocked)); } catch (e) {}
  }

  function addTop10Entry(score) {
    const list = loadTop10();
    list.push({ score, date: Date.now() });
    list.sort((a, b) => b.score - a.score);
    const top = list.slice(0, 10);
    saveTop10(top);
    return top;
  }

  /* ---------------------------------------------------------
     SONIDO
  --------------------------------------------------------- */
  const soundCache = {};
  function playSound(name) {
    if (!settings.sounds) return;
    try {
      let audio = soundCache[name];
      if (!audio) {
        audio = new Audio(`sounds/${name}.mp3`);
        soundCache[name] = audio;
      }
      const instance = audio.cloneNode();
      instance.volume = 0.6;
      instance.play().catch(() => {});
    } catch (e) { /* silencioso: si falta el archivo, no interrumpe el juego */ }
  }

  /* ---------------------------------------------------------
     NAVEGACIÓN ENTRE PANTALLAS
  --------------------------------------------------------- */
  function showScreen(id) {
    document.querySelectorAll(".screen").forEach(s => s.classList.remove("active"));
    $(id).classList.add("active");
  }

  /* ---------------------------------------------------------
     CARGA INICIAL
  --------------------------------------------------------- */
  async function init() {
    applySettingsToUI();
    animateLoadingBar();

    try {
      players = await loadPlayers();
    } catch (err) {
      console.error(`Error cargando jugadores desde ${PLAYERS_JSON_PATH}:`, err);
      $("loadingText").textContent = window.location.protocol === "file:"
        ? "No se puede cargar el JSON abriendo el HTML directamente. Usa Live Server."
        : "Error al cargar los jugadores. Revisa data/players.json y la consola.";
      return;
    }

    $("playerCount").textContent = `${players.length} jugadores disponibles`;

    setTimeout(() => {
      showScreen("screen-menu");
    }, 900);

    bindEvents();
  }

  async function loadPlayers() {
    if (window.location.protocol === "file:") {
      throw new Error("Fetch no puede leer archivos JSON locales con file://. Abre el proyecto con Live Server o con un servidor local.");
    }

    const playersUrl = new URL(PLAYERS_JSON_PATH, window.location.href);
    const res = await fetch(playersUrl.href, { cache: "no-store" });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText} al cargar ${playersUrl.pathname}`);
    }

    let data;
    try {
      data = await res.json();
    } catch (jsonError) {
      throw new Error(`El archivo ${playersUrl.pathname} no es un JSON valido: ${jsonError.message}`);
    }

    if (!Array.isArray(data)) {
      throw new Error("players.json debe contener un array de jugadores.");
    }

    const invalidPlayer = data.find(player =>
      !player ||
      player.id === undefined ||
      !player.nombre ||
      !player.pais ||
      typeof player.valor !== "number" ||
      !player.imagen
    );

    if (invalidPlayer) {
      throw new Error(`Jugador invalido en players.json: ${JSON.stringify(invalidPlayer)}`);
    }

    return data;
  }

  function animateLoadingBar() {
    const fill = $("loadingBarFill");
    let pct = 0;
    const interval = setInterval(() => {
      pct += 10 + randomInt(15);
      if (pct >= 100) { pct = 100; clearInterval(interval); }
      fill.style.width = pct + "%";
    }, 90);
  }

  function applySettingsToUI() {
    $("toggleSounds").checked = settings.sounds;
    $("toggleMusic").checked = settings.music;
    $("toggleAnimations").checked = settings.animations;
    $("toggleTimer").checked = settings.timerMode;
    $("toggleConfirmRestart").checked = settings.confirmRestart;
    document.body.classList.toggle("no-anim", !settings.animations);
  }

  /* ---------------------------------------------------------
     EVENTOS
  --------------------------------------------------------- */
  function bindEvents() {
    $("btnPlay").addEventListener("click", () => { playSound("click"); startNewGame(); });
    $("btnStats").addEventListener("click", () => { playSound("click"); openStats(); });
    $("btnTop10").addEventListener("click", () => { playSound("click"); openTop10(); });
    $("btnSettings").addEventListener("click", () => { playSound("click"); showScreen("screen-settings"); });
    $("btnCredits").addEventListener("click", () => { playSound("click"); showScreen("screen-credits"); });

    $("btnBackFromStats").addEventListener("click", () => { playSound("click"); showScreen("screen-menu"); });
    $("btnBackFromTop10").addEventListener("click", () => { playSound("click"); showScreen("screen-menu"); });
    $("btnBackFromSettings").addEventListener("click", () => { playSound("click"); showScreen("screen-menu"); });
    $("btnBackFromCredits").addEventListener("click", () => { playSound("click"); showScreen("screen-menu"); });

    $("btnHomeFromGame").addEventListener("click", () => {
      playSound("click");
      confirmAction("¿Salir al menú principal? Perderás tu partida actual.", () => {
        stopTimer();
        showScreen("screen-menu");
      });
    });

    $("btnRestartGame").addEventListener("click", () => {
      playSound("click");
      confirmAction("¿Seguro que quieres reiniciar la partida?", () => startNewGame());
    });

    $("btnRetry").addEventListener("click", () => { playSound("click"); startNewGame(); });
    $("btnGoHome").addEventListener("click", () => { playSound("click"); showScreen("screen-menu"); });
    $("btnGoStats").addEventListener("click", () => { playSound("click"); openStats(); });

    $("btnResetStats").addEventListener("click", () => {
      confirmAction("Esto borrará todas tus estadísticas, el Top 10 y los logros. ¿Continuar?", () => {
        stats = defaultStats();
        saveStats();
        saveTop10([]);
        achievementsUnlocked = [];
        saveAchievements();
        openStats();
      });
    });

    $("cardLeft").addEventListener("click", () => handleChoice("left"));
    $("cardRight").addEventListener("click", () => handleChoice("right"));

    $("toggleSounds").addEventListener("change", e => { settings.sounds = e.target.checked; saveSettings(); });
    $("toggleMusic").addEventListener("change", e => { settings.music = e.target.checked; saveSettings(); });
    $("toggleAnimations").addEventListener("change", e => {
      settings.animations = e.target.checked; saveSettings();
      document.body.classList.toggle("no-anim", !settings.animations);
    });
    $("toggleTimer").addEventListener("change", e => { settings.timerMode = e.target.checked; saveSettings(); });
    $("toggleConfirmRestart").addEventListener("change", e => { settings.confirmRestart = e.target.checked; saveSettings(); });

    $("confirmYes").addEventListener("click", () => {
      $("confirmOverlay").classList.add("hidden");
      if (pendingRestartAction) pendingRestartAction();
      pendingRestartAction = null;
    });
    $("confirmNo").addEventListener("click", () => {
      $("confirmOverlay").classList.add("hidden");
      pendingRestartAction = null;
    });
  }

  function confirmAction(text, action) {
    if (!settings.confirmRestart) { action(); return; }
    $("confirmText").textContent = text;
    pendingRestartAction = action;
    $("confirmOverlay").classList.remove("hidden");
  }

  /* ---------------------------------------------------------
     ESTADÍSTICAS: PANTALLA
  --------------------------------------------------------- */
  function openStats() {
    const accuracy = stats.totalComparisons > 0
      ? Math.round((stats.totalCorrect / stats.totalComparisons) * 100)
      : 0;

    const topPlayerId = topKey(stats.playerAppearances);
    const topPlayerName = topPlayerId ? (players.find(p => p.id == topPlayerId)?.nombre || "—") : "—";

    const topCountryKey = topKey(stats.countryAppearances);
    const topCountryName = topCountryKey ? (COUNTRY_INFO[topCountryKey]?.nombre || topCountryKey) : "—";

    let bestAccCountry = "—";
    let bestAccValue = -1;
    Object.keys(stats.countryTotal).forEach(pais => {
      const total = stats.countryTotal[pais] || 0;
      if (total < 3) return; // evitar muestras muy pequeñas
      const correct = stats.countryCorrect[pais] || 0;
      const pct = (correct / total) * 100;
      if (pct > bestAccValue) { bestAccValue = pct; bestAccCountry = COUNTRY_INFO[pais]?.nombre || pais; }
    });

    const timeMinutes = Math.floor(stats.timePlayedMs / 60000);
    const timeSeconds = Math.floor((stats.timePlayedMs % 60000) / 1000);

    const items = [
      ["Partidas jugadas", stats.gamesPlayed],
      ["Comparaciones jugadas", stats.totalComparisons],
      ["Aciertos", stats.totalCorrect],
      ["Errores", stats.totalWrong],
      ["Precisión", accuracy + "%"],
      ["Mejor puntaje", stats.bestScore],
      ["Mayor racha", stats.bestStreak],
      ["Tiempo jugado", `${timeMinutes}m ${timeSeconds}s`],
      ["Jugador más frecuente", topPlayerName],
      ["País más frecuente", topCountryName],
      ["País con mejor precisión", bestAccValue >= 0 ? `${bestAccCountry} (${Math.round(bestAccValue)}%)` : "—"]
    ];

    $("statsGrid").innerHTML = items.map(([label, val]) => `
      <div class="stat-box">
        <span class="s-val">${val}</span>
        <span class="s-label">${label}</span>
      </div>
    `).join("");

    showScreen("screen-stats");
  }

  function topKey(obj) {
    let best = null, bestCount = -1;
    Object.keys(obj).forEach(k => { if (obj[k] > bestCount) { bestCount = obj[k]; best = k; } });
    return best;
  }

  /* ---------------------------------------------------------
     TOP 10: PANTALLA
  --------------------------------------------------------- */
  function openTop10() {
    const list = loadTop10();
    if (list.length === 0) {
      $("top10List").innerHTML = `<li class="top10-empty">Todavía no hay puntajes registrados. ¡Juega una partida!</li>`;
    } else {
      $("top10List").innerHTML = list.map((entry, i) => `
        <li class="top10-item">
          <span class="top10-pos">#${i + 1}</span>
          <span class="top10-score">${entry.score} pts</span>
          <span class="top10-date">${formatDate(entry.date)}</span>
        </li>
      `).join("");
    }
    showScreen("screen-top10");
  }

  /* ---------------------------------------------------------
     LÓGICA PRINCIPAL DEL JUEGO
  --------------------------------------------------------- */
  function startNewGame() {
    stopTimer();
    round.score = 0;
    round.streak = 0;
    round.locked = false;
    round.sessionStartTime = Date.now();
    round.confettiShown = new Set();

    round.leftPlayer = pickRandomPlayer();
    round.rightPlayer = pickRandomPlayer([round.leftPlayer.id]);

    updateHud();
    renderRound(true);
    clearFeedback();

    if (settings.timerMode) startTimer();

    showScreen("screen-game");
  }

  function renderRound(bothAreNew) {
    fillCard("left", round.leftPlayer);
    fillCard("right", round.rightPlayer);
    hideValue("left");
    hideValue("right");
    clearCardStates();
  }

  function fillCard(side, player) {
    const info = COUNTRY_INFO[player.pais] || { nombre: player.pais, bandera: "🏳" };
    $(`photo${cap(side)}`).src = player.imagen;
    $(`photo${cap(side)}`).alt = player.nombre;
    $(`name${cap(side)}`).textContent = player.nombre;
    $(`flag${cap(side)}`).textContent = info.bandera;
    $(`country${cap(side)}`).textContent = info.nombre;
    $(`flagBg${cap(side)}`).textContent = info.bandera;
    $(`flagBg${cap(side)}`).style.fontSize = "220px";
  }

  function hideValue(side) {
    const el = $(`value${cap(side)}`);
    el.classList.add("hidden");
    el.textContent = "€0";
  }

  function clearCardStates() {
    ["Left", "Right"].forEach(s => {
      $(`card${s}`).classList.remove("correct", "wrong", "locked");
      $(`tag${s}`).textContent = "";
    });
  }

  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  function clearFeedback() {
    const fb = $("feedbackMsg");
    fb.textContent = "";
    fb.classList.remove("show", "correct", "wrong");
  }

  function handleChoice(side) {
    if (round.locked) return;
    round.locked = true;
    playSound("click");

    const chosen = side === "left" ? round.leftPlayer : round.rightPlayer;
    const other = side === "left" ? round.rightPlayer : round.leftPlayer;
    const otherSide = side === "left" ? "right" : "left";

    const isCorrect = chosen.valor >= other.valor;

    // Revelar valores
    revealValue("left", round.leftPlayer.valor);
    revealValue("right", round.rightPlayer.valor);

    $(`card${cap(side)}`).classList.add(isCorrect ? "correct" : "wrong");
    $(`card${cap(otherSide)}`).classList.add(isCorrect ? "wrong" : "correct");
    $(`tag${cap(side)}`).textContent = isCorrect ? "GANADOR" : "PERDEDOR";
    $(`tag${cap(otherSide)}`).textContent = isCorrect ? "PERDEDOR" : "GANADOR";

    $("cardLeft").classList.add("locked");
    $("cardRight").classList.add("locked");

    // Registrar estadísticas de la comparación
    registerComparison(chosen, other, isCorrect);

    const fb = $("feedbackMsg");
    if (isCorrect) {
      fb.textContent = "✔ ¡Correcto!";
      fb.classList.add("show", "correct");
      playSound("correct");
      round.score += 1;
      round.streak += 1;
    } else {
      fb.textContent = "❌ Incorrecto";
      fb.classList.add("show", "wrong");
      playSound("wrong");
    }

    updateHud(true);

    if (isCorrect) {
      checkConfettiMilestone(round.score);
      const brokeRecord = round.score > stats.bestScore;
      checkAchievements({ score: round.score, streak: round.streak, brokeRecord });

      stopTimer();
      setTimeout(() => {
        // el ganador permanece en su lado, el otro cambia
        const winnerPlayer = chosen;
        const winnerSide = side;
        const loserSide = otherSide;
        const excludeIds = [round.leftPlayer.id, round.rightPlayer.id];
        const newPlayer = pickRandomPlayer(excludeIds);

        if (winnerSide === "left") {
          round.leftPlayer = winnerPlayer;
          round.rightPlayer = newPlayer;
        } else {
          round.rightPlayer = winnerPlayer;
          round.leftPlayer = newPlayer;
        }

        clearFeedback();
        round.locked = false;
        renderRound();
        if (settings.timerMode) startTimer();
      }, REVEAL_DELAY_MS);
    } else {
      stopTimer();
      setTimeout(() => endGame(), REVEAL_DELAY_MS);
    }
  }

  function revealValue(side, value) {
    const el = $(`value${cap(side)}`);
    el.textContent = formatCurrency(value);
    el.classList.remove("hidden");
  }

  function updateHud(bump) {
    $("hudScore").textContent = round.score;
    $("hudRecord").textContent = Math.max(stats.bestScore, round.score);
    $("hudStreak").textContent = round.streak;
    if (bump) {
      const el = $("hudScore");
      el.classList.add("bump");
      setTimeout(() => el.classList.remove("bump"), 220);
    }
  }

  /* ---------------------------------------------------------
     CONTRARRELOJ
  --------------------------------------------------------- */
  function startTimer() {
    $("timerWrap").classList.remove("hidden");
    round.timerRemaining = ROUND_TIME_MS;
    const fill = $("timerBarFill");
    fill.style.width = "100%";
    fill.classList.remove("low");

    const tickMs = 100;
    round.timerInterval = setInterval(() => {
      round.timerRemaining -= tickMs;
      const pct = Math.max(0, (round.timerRemaining / ROUND_TIME_MS) * 100);
      fill.style.width = pct + "%";
      if (pct < 25) fill.classList.add("low");

      if (round.timerRemaining <= 0) {
        stopTimer();
        if (!round.locked) {
          round.locked = true;
          // Tiempo agotado: se trata como fallo
          revealValue("left", round.leftPlayer.valor);
          revealValue("right", round.rightPlayer.valor);
          registerComparison(round.leftPlayer, round.rightPlayer, false, true);
          playSound("wrong");
          const fb = $("feedbackMsg");
          fb.textContent = "⏱ ¡Tiempo agotado!";
          fb.classList.add("show", "wrong");
          setTimeout(() => endGame(), REVEAL_DELAY_MS);
        }
      }
    }, tickMs);
  }

  function stopTimer() {
    if (round.timerInterval) clearInterval(round.timerInterval);
    round.timerInterval = null;
    $("timerWrap").classList.add("hidden");
  }

  /* ---------------------------------------------------------
     REGISTRO DE ESTADÍSTICAS POR COMPARACIÓN
  --------------------------------------------------------- */
  function registerComparison(chosenOrLeft, otherOrRight, isCorrect, isTimeout) {
    stats.totalComparisons += 1;
    if (isCorrect) stats.totalCorrect += 1; else stats.totalWrong += 1;

    [round.leftPlayer, round.rightPlayer].forEach(p => {
      stats.playerAppearances[p.id] = (stats.playerAppearances[p.id] || 0) + 1;
      stats.countryAppearances[p.pais] = (stats.countryAppearances[p.pais] || 0) + 1;
      stats.countryTotal[p.pais] = (stats.countryTotal[p.pais] || 0) + 1;
      if (isCorrect) stats.countryCorrect[p.pais] = (stats.countryCorrect[p.pais] || 0) + 1;
    });

    saveStats();
  }

  /* ---------------------------------------------------------
     FIN DE PARTIDA
  --------------------------------------------------------- */
  function endGame() {
    stopTimer();
    stats.gamesPlayed += 1;
    stats.timePlayedMs += Date.now() - round.sessionStartTime;

    const brokeRecord = round.score > stats.bestScore;
    if (brokeRecord) stats.bestScore = round.score;
    if (round.streak > stats.bestStreak) stats.bestStreak = round.streak;
    saveStats();

    addTop10Entry(round.score);

    const accuracy = stats.totalComparisons > 0
      ? Math.round((stats.totalCorrect / stats.totalComparisons) * 100)
      : 0;

    $("goScore").textContent = round.score;
    $("goRecord").textContent = stats.bestScore;
    $("goStreak").textContent = round.streak;
    $("goAccuracy").textContent = accuracy + "%";
    $("goNewRecord").classList.toggle("hidden", !brokeRecord);

    if (brokeRecord) {
      playSound("record");
      checkAchievements({ score: round.score, streak: round.streak, brokeRecord: true });
      triggerRecordEffect();
    } else {
      playSound("gameover");
    }

    if (navigator.vibrate) { try { navigator.vibrate(180); } catch (e) {} }

    showScreen("screen-gameover");
  }

  /* ---------------------------------------------------------
     LOGROS
  --------------------------------------------------------- */
  function checkAchievements(roundInfo) {
    ACHIEVEMENT_DEFS.forEach(def => {
      if (achievementsUnlocked.includes(def.id)) return;
      if (def.check(stats, roundInfo)) {
        achievementsUnlocked.push(def.id);
        showAchievementToast(def.name);
      }
    });
    saveAchievements();
  }

  let toastTimeout = null;
  function showAchievementToast(name) {
    const toast = $("achievementToast");
    $("achievementName").textContent = name;
    toast.classList.add("show");
    if (toastTimeout) clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => toast.classList.remove("show"), 3200);
  }

  /* ---------------------------------------------------------
     CONFETI (canvas simple, sin librerías)
  --------------------------------------------------------- */
  const confettiCanvas = document.getElementById("confettiCanvas");
  const ctx = confettiCanvas ? confettiCanvas.getContext("2d") : null;
  let confettiParticles = [];
  let confettiRunning = false;

  function resizeConfettiCanvas() {
    if (!confettiCanvas) return;
    confettiCanvas.width = window.innerWidth;
    confettiCanvas.height = window.innerHeight;
  }
  window.addEventListener("resize", resizeConfettiCanvas);
  resizeConfettiCanvas();

  function checkConfettiMilestone(score) {
    if (!settings.animations) return;
    if (CONFETTI_MILESTONES.includes(score) && !round.confettiShown.has(score)) {
      round.confettiShown.add(score);
      launchConfetti();
    }
  }

  function launchConfetti() {
    if (!ctx) return;
    const colors = ["#e8b84b", "#3ddc84", "#ff5468", "#4d8dff", "#ffffff"];
    for (let i = 0; i < 90; i++) {
      confettiParticles.push({
        x: Math.random() * confettiCanvas.width,
        y: -20 - Math.random() * 200,
        vx: (Math.random() - 0.5) * 4,
        vy: 2 + Math.random() * 4,
        size: 4 + Math.random() * 5,
        color: colors[randomInt(colors.length)],
        rot: Math.random() * 360,
        vr: (Math.random() - 0.5) * 10
      });
    }
    if (!confettiRunning) { confettiRunning = true; requestAnimationFrame(animateConfetti); }
  }

  function animateConfetti() {
    ctx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
    confettiParticles.forEach(p => {
      p.x += p.vx; p.y += p.vy; p.rot += p.vr;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate((p.rot * Math.PI) / 180);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
      ctx.restore();
    });
    confettiParticles = confettiParticles.filter(p => p.y < confettiCanvas.height + 30);
    if (confettiParticles.length > 0) {
      requestAnimationFrame(animateConfetti);
    } else {
      confettiRunning = false;
      ctx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
    }
  }

  function triggerRecordEffect() {
    if (!settings.animations) return;
    launchConfetti();
    setTimeout(launchConfetti, 300);
  }

  /* ---------------------------------------------------------
     ARRANQUE
  --------------------------------------------------------- */
  document.addEventListener("DOMContentLoaded", init);
})();
