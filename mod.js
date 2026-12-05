/* Happy Endings mod panel - press F2 / Insert / the MOD tab to show or hide.
   Local single-player helper. It never touches customersServed or anything
   the online leaderboard publishes.

   TO EDIT THE MENU: change the MENU list near the top of this file.
   Each line is one button or one checkbox. After editing, run update-mod.bat. */
(function () {
  "use strict";
  try {
  var MAX_SAFE = 9007199254740991;
  var MAX_INT32 = 2147483647;      /* legacy points are stored as 32-bit by the game */
  var CASH_CAP = 1e21;       /* above this the game/JSON can behave oddly */
  var REFILL_TO = 1e18;
  var mult = 1;
  var modLegacyBump = false;              /* income multiplier, set by the slider */
  var refillTimer = null;

  /* ---------- helpers ---------- */
  function st() { try { return typeof getState === "function" ? getState() : null; } catch (e) { return null; } }
  function persist(kind) {
    try { if (typeof notify === "function") notify(kind || "cash"); } catch (e) {}
    try { if (typeof scheduleSave === "function") scheduleSave(); } catch (e) {}
  }
  function fmt(n) {
    n = Number(n) || 0;
    var u = ["", "K", "M", "B", "T", "Qa", "Qi", "Sx", "Sp"], i = 0;
    while (n >= 1000 && i < u.length - 1) { n /= 1000; i++; }
    return (i ? n.toFixed(2) : String(Math.round(n))) + u[i];
  }
  function addCash(x) { var s = st(); if (!s) return; s.cash = Math.min(CASH_CAP, Math.max(0, Math.round((Number(s.cash) || 0) + x))); persist("cash"); }
  function setCash(x) { var s = st(); if (!s) return; s.cash = Math.min(CASH_CAP, Math.max(0, Math.round(x))); persist("cash"); }
  function addPages(x) { var s = st(); if (!s) return; s.pages = Math.min(CASH_CAP, Math.max(0, (Number(s.pages) || 0) + x)); persist("pages"); }
  function addLegacy(x) {
    var s = st(); if (!s) return;
    s.rebirth = s.rebirth || { count: 0, legacyPoints: 0, legacyPurchases: {} };
    s.rebirth.legacyPoints = Math.min(MAX_INT32, Math.max(0, (s.rebirth.legacyPoints | 0) + x));
    modLegacyBump = true;
    persist("legacy");
  }
  function setSetting(key, val) { var s = st(); if (!s) return; s.settings = s.settings || {}; s.settings[key] = val; persist("settings"); }
  function getSetting(key) { var s = st(); return !!(s && s.settings && s.settings[key]); }

  /* raise every stat upgrade by n levels (respects each stat's own max if it has one) */
  function levelAllStats(n) {
    var s = st(); if (!s || !s.stats) return;
    Object.keys(s.stats).forEach(function (k) {
      var cap = Infinity;
      try { if (typeof upgradeMaxLevel === "function") { var m = upgradeMaxLevel(k); if (isFinite(m)) cap = m; } } catch (e) {}
      s.stats[k] = Math.min(cap, (s.stats[k] | 0) + n);
    });
    persist("upgrade");
  }
  /* open every room the current parlor tier allows */
  function fillRooms() {
    var s = st(); if (!s) return;
    var cap = 99;
    try { if (typeof roomCapacityForState === "function") cap = roomCapacityForState(s); } catch (e) {}
    s.rooms.owned = Math.max(s.rooms.owned | 0, cap);
    persist("rooms");
  }
  /* make lifetime cash high enough that the Rebirth button becomes available */
  function rebirthReady() {
    var s = st(); if (!s) return;
    var need = 5e13;
    try { if (typeof nextRebirthCost === "function") need = nextRebirthCost(s); } catch (e) {}
    s.parlor = s.parlor || {};
    s.parlor.lifetimeCash = Math.max(Number(s.parlor.lifetimeCash) || 0, need);
    persist("cash");
  }

  /* ---------- auto play (perfect massage) ---------- */
  var flags = { perfect: false, accept: false };
  var apOpenAt = 0, apClosing = false;
  function ui() { try { return typeof UI !== "undefined" ? UI : null; } catch (e) { return null; } }
  function autoPlayTick() {
    try {
      var U = ui(); if (!U || !U.massage) return;
      var m = U.massage;
      /* accept booking popups */
      if (flags.accept && m.popupOpen && !m.accepting && !m.open) {
        var b = document.getElementById("pop-accept");
        if (b && !b.disabled) b.click();
        return;
      }
      if (!flags.perfect) { apOpenAt = 0; apClosing = false; return; }
      if (!m.open) { apOpenAt = 0; apClosing = false; return; }
      if (m.reviewPreview || m.coachReturn) return;
      if (typeof isGameplayPausedByUi === "function" && isGameplayPausedByUi()) return;
      if (!apOpenAt) apOpenAt = Date.now();
      if (apClosing) return;
      var total = m.total | 0, hits = m.hits | 0;
      if (hits >= total && total > 0) {
        apClosing = true;
        setTimeout(function () { try { if (m.open) closeMassageMinigame(m.hits); } catch (e) {} }, 450);
        return;
      }
      /* hit the next dot in chain order */
      var list = (m.hotspots || []).filter(function (h) { return h && typeof h.hit === "function" && !h.__hit && !(h.dot && h.dot.__hit); })
        .sort(function (a, b) { return (a.chainNum || 9999) - (b.chainNum || 9999); });
      if (list.length) { list[0].hit(); return; }
      /* nothing clickable for this technique: after a moment, finish as a full-score session */
      if (Date.now() - apOpenAt > 2500) {
        apClosing = true;
        try { closeMassageMinigame(total); } catch (e) {}
      }
    } catch (e) {}
  }
  setInterval(autoPlayTick, 150);
  function unlockAutoMassage() { var s = st(); if (s) { s.unlocks = s.unlocks || {}; s.unlocks.autoMassage = true; persist("unlocks"); } }

  /* ---------- THE MENU: edit here ---------- */
  /* {t:"btn",  label:"...", run:function(){...}}     a button
     {t:"chk",  label:"...", setting:"autoMassage"}   a checkbox bound to a game setting
     {t:"refill"}                                      the keep-cash-topped-up checkbox
     {t:"head", label:"..."}                           a section title
     {t:"info", id:"hm-cash", label:"Cash", get:fn}   a live readout                          */
  var MENU = [
    { t: "head", label: "Income multiplier" },
    { t: "mult" },

    { t: "head", label: "Cash" },
    { t: "info", label: "Cash", get: function (s) { return fmt(s.cash); } },
    { t: "btn", label: "+1M",  run: function () { addCash(1e6); } },
    { t: "btn", label: "+1B",  run: function () { addCash(1e9); } },
    { t: "btn", label: "+1T",  run: function () { addCash(1e12); } },
    { t: "btn", label: "+1Qa", run: function () { addCash(1e15); } },
    { t: "btn", label: "+1Qi", run: function () { addCash(1e18); } },
    { t: "btn", label: "SET MAX", run: function () { setCash(CASH_CAP); } },
    { t: "refill" },

    { t: "head", label: "Pages" },
    { t: "info", label: "Pages", get: function (s) { return fmt(s.pages); } },
    { t: "btn", label: "+100",  run: function () { addPages(100); } },
    { t: "btn", label: "+1K",   run: function () { addPages(1e3); } },
    { t: "btn", label: "+100K", run: function () { addPages(1e5); } },
    { t: "btn", label: "+1M",   run: function () { addPages(1e6); } },

    { t: "head", label: "Legacy points" },
    { t: "info", label: "Legacy", get: function (s) { return String((s.rebirth && s.rebirth.legacyPoints) | 0); } },
    { t: "btn", label: "+1",    run: function () { addLegacy(1); } },
    { t: "btn", label: "+10",   run: function () { addLegacy(10); } },
    { t: "btn", label: "+100",  run: function () { addLegacy(100); } },
    { t: "btn", label: "+1000", run: function () { addLegacy(1000); } },
    { t: "info", label: "Rebirths", get: function (s) { return String((s.rebirth && s.rebirth.count) | 0); } },
    { t: "btn", label: "Make Rebirth available", run: rebirthReady },

    { t: "head", label: "Upgrades & rooms" },
    { t: "btn", label: "All stats +1",   run: function () { levelAllStats(1); } },
    { t: "btn", label: "All stats +10",  run: function () { levelAllStats(10); } },
    { t: "btn", label: "All stats +100", run: function () { levelAllStats(100); } },
    { t: "btn", label: "Fill all rooms", run: fillRooms },

    { t: "head", label: "Other" },
    { t: "btn", label: "Bribe meter 0", run: function () { var s = st(); if (s) { s.bribeMeter = 0; persist("scam"); } } },
    { t: "btn", label: "Clear complaints", run: function () { var s = st(); if (s && s.scams) { s.scams.complaints = 0; persist("scam"); } } },

    { t: "head", label: "Auto play" },
    { t: "flag", label: "PERFECT massage (auto hit all, finish)", key: "perfect" },
    { t: "flag", label: "Auto-accept bookings", key: "accept" },
    { t: "btn", label: "Unlock game's auto massage", run: unlockAutoMassage },

    { t: "head", label: "Automation" },
    { t: "chk", label: "Auto massage",        setting: "autoMassage" },
    { t: "chk", label: "Front desk autopilot", setting: "frontDeskAutopilot" },
    { t: "chk", label: "Auto bribe",          setting: "autoBribe" },
    { t: "chk", label: "Shift manager auto",  setting: "shiftManagerAuto" },
    { t: "chk", label: "Untimed massage",     setting: "untimedMassage" }
  ];

  /* ---------- UI (no need to edit below) ---------- */
  var root = document.createElement("div");
  root.id = "he-mod-panel";
  root.style.cssText = "position:fixed;top:12px;right:12px;z-index:2147483647;width:280px;max-height:92vh;overflow-y:auto;" +
    "background:linear-gradient(180deg,rgba(26,2,6,.96),rgba(8,0,2,.96));color:#ffd6da;" +
    "font:12px/1.4 Consolas,'Cascadia Mono','Courier New',monospace;letter-spacing:.4px;" +
    "border:1px solid #ff2a3d;box-shadow:0 0 14px rgba(255,30,60,.55),inset 0 0 24px rgba(255,30,60,.12);" +
    "clip-path:polygon(0 0,calc(100% - 14px) 0,100% 14px,100% 100%,14px 100%,0 calc(100% - 14px));" +
    "padding:12px;display:none;user-select:none;";
  var css = document.createElement("style");
  css.textContent =
    "#he-mod-panel::-webkit-scrollbar{width:6px}#he-mod-panel::-webkit-scrollbar-thumb{background:#ff2a3d}" +
    "#he-mod-panel button{background:linear-gradient(180deg,#3a0610,#1c0208);color:#ff6b7a;border:1px solid #ff2a3d;" +
    "border-radius:0;padding:4px 8px;margin:2px;cursor:pointer;font:inherit;text-transform:uppercase;" +
    "clip-path:polygon(0 0,calc(100% - 6px) 0,100% 6px,100% 100%,6px 100%,0 calc(100% - 6px))}" +
    "#he-mod-panel button:hover{background:#ff2a3d;color:#000;box-shadow:0 0 10px #ff2a3d}" +
    "#he-mod-panel h4{margin:0 0 8px;font-size:14px;display:flex;justify-content:space-between;color:#ff2a3d;" +
    "text-transform:uppercase;letter-spacing:3px;text-shadow:0 0 8px #ff2a3d}" +
    "#he-mod-panel h5{margin:12px 0 4px;font-size:11px;color:#ff2a3d;letter-spacing:2px;text-transform:uppercase;" +
    "border-bottom:1px solid #7a1220;padding-bottom:2px}" +
    "#he-mod-panel h5:before{content:'// ';opacity:.7}" +
    "#he-mod-panel b{color:#fff;text-shadow:0 0 6px #ff2a3d}" +
    "#he-mod-panel label{display:block;margin:3px 0;cursor:pointer}" +
    "#he-mod-panel input[type=checkbox]{accent-color:#ff2a3d}" +
    "#he-mod-panel .dim{opacity:.55;font-size:10px;margin-top:8px}";
  document.head.appendChild(css);

  var runs = [], infos = [];
  var title = document.createElement("h4");
  title.innerHTML = '<span>&#9650; C3 HAPPY ENDINGS</span><span class="dim" style="margin:0">F2 hide</span>';
  root.appendChild(title);

  MENU.forEach(function (it) {
    var el;
    if (it.t === "head") { el = document.createElement("h5"); el.textContent = it.label; }
    else if (it.t === "info") {
      el = document.createElement("div");
      el.innerHTML = it.label + ": <b></b>";
      infos.push({ node: el.querySelector("b"), get: it.get });
    }
    else if (it.t === "btn") {
      el = document.createElement("button"); el.textContent = it.label;
      el.addEventListener("click", function () { try { it.run(); } catch (e) { console.error(e); } refreshUi(); });
    }
    else if (it.t === "chk") {
      el = document.createElement("label");
      el.innerHTML = '<input type="checkbox"> ' + it.label;
      var cb = el.querySelector("input");
      cb.addEventListener("change", function () { setSetting(it.setting, cb.checked); });
      runs.push(function () { if (document.activeElement !== cb) cb.checked = getSetting(it.setting); });
    }
    else if (it.t === "flag") {
      el = document.createElement("label");
      el.innerHTML = '<input type="checkbox"> ' + it.label;
      var fc = el.querySelector("input");
      fc.addEventListener("change", function () { flags[it.key] = fc.checked; });
    }
    else if (it.t === "mult") {
      el = document.createElement("div");
      el.innerHTML = 'All income: <b>x1</b><br><input type="range" min="1" max="100" step="1" value="1" style="width:100%;accent-color:#ff2a3d">';
      var mb = el.querySelector("b"), mr = el.querySelector("input");
      mr.addEventListener("input", function () { mult = Number(mr.value) || 1; mb.textContent = "x" + mult; });
    }
    else if (it.t === "refill") {
      el = document.createElement("label");
      el.innerHTML = '<input type="checkbox"> Keep cash topped up (1Qi)';
      var rf = el.querySelector("input");
      rf.addEventListener("change", function () {
        if (refillTimer) { clearInterval(refillTimer); refillTimer = null; }
        if (rf.checked) refillTimer = setInterval(function () {
          var s = st(); if (s && (Number(s.cash) || 0) < REFILL_TO) setCash(REFILL_TO);
        }, 500);
      });
    }
    if (el) root.appendChild(el);
  });
  var note = document.createElement("div");
  note.className = "dim";
  note.textContent = "Customer count and leaderboard are never changed.";
  root.appendChild(note);
  document.body.appendChild(root);

  function refreshUi() {
    var s = st();
    infos.forEach(function (i) { try { i.node.textContent = s ? i.get(s) : "-"; } catch (e) { i.node.textContent = "?"; } });
    runs.forEach(function (f) { try { f(); } catch (e) {} });
  }
  ["keydown", "keyup", "mousedown"].forEach(function (n) {
    root.addEventListener(n, function (e) { e.stopPropagation(); });
  });

  /* cap values so they never overflow into Infinity/NaN */
  setInterval(function () {
    var s = st(); if (!s) return;
    if (!(Number(s.cash) <= CASH_CAP)) s.cash = CASH_CAP;
    if (!(Number(s.pages) <= CASH_CAP)) s.pages = CASH_CAP;
    if (s.parlor && !(Number(s.parlor.lifetimeCash) <= CASH_CAP)) s.parlor.lifetimeCash = CASH_CAP;
  }, 250);

  /* income multiplier: wrap the game's own earn functions, and watch legacy points for gains */
  try {
    var origAddCash = window.addCash, origAddPages = window.addPages;
    if (typeof origAddCash === "function") window.addCash = function (e, t) { return origAddCash.call(this, (e > 0 && mult > 1) ? e * mult : e, t); };
    if (typeof origAddPages === "function") window.addPages = function (e) { return origAddPages.call(this, (e > 0 && mult > 1) ? e * mult : e); };
  } catch (e) {}
  var lastLegacy = null;
  setInterval(function () {
    var s = st(); if (!s || !s.rebirth) return;
    var now = s.rebirth.legacyPoints | 0;
    if (lastLegacy !== null && mult > 1 && now > lastLegacy && !modLegacyBump) {
      s.rebirth.legacyPoints = Math.min(MAX_INT32, lastLegacy + (now - lastLegacy) * mult);
      now = s.rebirth.legacyPoints; persist("legacy");
    }
    lastLegacy = now; modLegacyBump = false;
  }, 200);

  var uiTimer = null;
  function toggle() {
    var show = root.style.display === "none";
    root.style.display = show ? "block" : "none";
    if (show) { refreshUi(); uiTimer = setInterval(refreshUi, 500); }
    else if (uiTimer) { clearInterval(uiTimer); uiTimer = null; }
  }
  window.addEventListener("keydown", function (e) {
    if (e.key === "F2" || e.code === "F2" || e.key === "Insert") { e.preventDefault(); toggle(); }
  }, true);

  var tab = document.createElement("button");
  tab.textContent = "C3";
  tab.style.cssText = "position:fixed;left:8px;bottom:8px;z-index:2147483647;opacity:.6;background:#1c0208;color:#ff2a3d;" +
    "border:1px solid #ff2a3d;border-radius:0;padding:4px 8px;font:12px Consolas,monospace;cursor:pointer;box-shadow:0 0 8px #ff2a3d";
  tab.addEventListener("click", toggle);
  document.body.appendChild(tab);

  var toast = document.createElement("div");
  toast.textContent = "C3 HAPPY ENDINGS LOADED (F2, Insert, or the C3 tab)";
  toast.style.cssText = "position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:2147483647;" +
    "background:#1c0208;color:#ff2a3d;border:1px solid #ff2a3d;box-shadow:0 0 12px #ff2a3d;padding:6px 12px;font:12px Consolas,monospace";
  document.body.appendChild(toast);
  setTimeout(function () { toast.remove(); }, 5000);
  } catch (err) {
    var d = document.createElement("div");
    d.textContent = "MOD ERROR: " + (err && err.message);
    d.style.cssText = "position:fixed;left:8px;top:8px;z-index:2147483647;background:#8a1c1c;color:#fff;padding:6px 10px;font:12px system-ui,sans-serif";
    (document.body || document.documentElement).appendChild(d);
  }
})();
