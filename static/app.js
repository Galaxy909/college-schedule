/**
 * app.js — Liquid Glass & visionOS (Жидкое стекло Apple)
 * Полная поддержка закрепления Групп и Преподавателей,
 * 100% идеальная адаптация под Светлую и Тёмную темы.
 */

const state = {
  currentMode: localStorage.getItem("my_schedule_mode") || "group", // "group" | "teacher"
  allGroups: JSON.parse(localStorage.getItem("my_cached_groups") || "[]"),
  allTeachers: JSON.parse(localStorage.getItem("my_cached_teachers") || "[]"),
  pinnedGroups: JSON.parse(localStorage.getItem("my_pinned_groups") || "[]"),
  pinnedTeachers: JSON.parse(localStorage.getItem("my_pinned_teachers") || "[]"),
  selectedGroupId: localStorage.getItem("my_schedule_group") || null,
  selectedTeacherId: localStorage.getItem("my_schedule_teacher") || null,
  currentSchedule: null,
  selectedDayIndex: 0,
  notificationsEnabled: localStorage.getItem("my_schedule_notif_enabled") === "true",
  notifLeadMinutes: parseInt(localStorage.getItem("my_schedule_notif_lead") || "5", 10),
  lastSyncAt: 0,
  isSyncing: false,
};

// ⚡ Мгновенная инициализация последнего сохраненного расписания из памяти устройства (0.01 сек!)
try {
  const initialCacheKey = state.currentMode === "teacher"
    ? (state.selectedTeacherId ? `my_cached_sched_teacher_${state.selectedTeacherId}` : null)
    : (state.selectedGroupId ? `my_cached_sched_group_${state.selectedGroupId}` : null);
  if (initialCacheKey) {
    const raw = localStorage.getItem(initialCacheKey);
    if (raw) state.currentSchedule = JSON.parse(raw);
  }
} catch (_) {}

// Очистка устаревших версий расписания звонков из localStorage
try {
  localStorage.removeItem("my_schedule_bells");
  localStorage.removeItem("my_schedule_bells_v2");
} catch (_) {}

// Официальное расписание звонков колледжа на 2026–2027 учебный год
const OFFICIAL_BELLS = {
  // ПОНЕДЕЛЬНИК: Линейка (40 мин), 1 пара в 09:00, большая перемена 12:20 – 12:50
  monday: [
    { num: 1, startStr: "08:15", endStr: "08:55", label: "Линейка" },
    { num: 2, startStr: "09:00", endStr: "10:35", label: "1 пара" },
    { num: 3, startStr: "10:45", endStr: "12:20", label: "2 пара" },
    { num: 4, startStr: "12:50", endStr: "14:25", label: "3 пара" },
    { num: 5, startStr: "14:35", endStr: "16:10", label: "4 пара" },
    { num: 6, startStr: "16:20", endStr: "17:55", label: "5 пара" },
  ],
  // ВТОРНИК – ПЯТНИЦА: стандартный график, большая перемена 11:35 – 12:05
  weekday: [
    { num: 1, startStr: "08:15", endStr: "09:50", label: "1 пара" },
    { num: 2, startStr: "10:00", endStr: "11:35", label: "2 пара" },
    { num: 3, startStr: "12:05", endStr: "13:40", label: "3 пара" },
    { num: 4, startStr: "13:50", endStr: "15:25", label: "4 пара" },
    { num: 5, startStr: "15:35", endStr: "17:05", label: "5 пара" },
    { num: 6, startStr: "17:15", endStr: "18:45", label: "6 пара" },
    { num: 7, startStr: "18:55", endStr: "20:25", label: "7 пара" },
  ],
  // СУББОТА: укороченные пары по 60 минут
  saturday: [
    { num: 1, startStr: "08:15", endStr: "09:15", label: "1 пара" },
    { num: 2, startStr: "09:25", endStr: "10:25", label: "2 пара" },
    { num: 3, startStr: "10:35", endStr: "11:35", label: "3 пара" },
    { num: 4, startStr: "11:45", endStr: "12:45", label: "4 пара" },
    { num: 5, startStr: "12:55", endStr: "13:55", label: "5 пара" },
  ],
};

function timeToMinutes(str) {
  if (!str) return 0;
  const [h, m] = str.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

function processBellList(list) {
  return list.map((b) => ({
    num: b.num,
    startStr: b.startStr,
    endStr: b.endStr,
    label: b.label || `${b.num} пара`,
    start: timeToMinutes(b.startStr),
    end: timeToMinutes(b.endStr),
    timeStr: `${b.startStr}–${b.endStr}`,
  }));
}

function loadAllBellSchedules() {
  const saved = localStorage.getItem("my_schedule_bells_v3");
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      return {
        monday: processBellList(parsed.monday || OFFICIAL_BELLS.monday),
        weekday: processBellList(parsed.weekday || OFFICIAL_BELLS.weekday),
        saturday: processBellList(parsed.saturday || OFFICIAL_BELLS.saturday),
      };
    } catch (e) {
      console.warn("Ошибка чтения звонков из localStorage, сброс к заводским:", e);
    }
  }
  return {
    monday: processBellList(OFFICIAL_BELLS.monday),
    weekday: processBellList(OFFICIAL_BELLS.weekday),
    saturday: processBellList(OFFICIAL_BELLS.saturday),
  };
}

let ALL_BELLS = loadAllBellSchedules();

function getDayType(dayInfo) {
  if (!dayInfo) {
    const dayOfWeek = new Date().getDay();
    if (dayOfWeek === 1) return "monday";
    if (dayOfWeek === 6) return "saturday";
    if (dayOfWeek === 0) return "sunday";
    return "weekday";
  }
  const str = dayInfo.toLowerCase();
  if (str.includes("пн") || str.includes("понедельник")) return "monday";
  if (str.includes("сб") || str.includes("суббота")) return "saturday";
  if (str.includes("вс") || str.includes("воскресенье")) return "sunday";
  return "weekday";
}

function getBellsForDay(dayInfo) {
  const type = getDayType(dayInfo);
  if (type === "monday") return ALL_BELLS.monday;
  if (type === "saturday") return ALL_BELLS.saturday;
  return ALL_BELLS.weekday;
}

// Очистка текста от переносов строк и лишних пробелов с сайта колледжа
function cleanString(str) {
  if (!str) return "";
  return str.replace(/\r?\n|\r/g, " ").replace(/\s+/g, " ").trim();
}

// Цветовое кодирование предметов в стиле Apple iOS (чистый информационный цвет)
function getSubjectColor(subject) {
  if (!subject) return "var(--accent-blue)";
  const s = subject.toLowerCase();
  if (s.includes("линейка") || s.includes("разговор") || s.includes("классный")) return "var(--accent-gray)";
  if (s.includes("механ") || s.includes("электро") || s.includes("техн") || s.includes("информ")) return "var(--accent-blue)";
  if (s.includes("обзр") || s.includes("бжд") || s.includes("экол") || s.includes("биол")) return "var(--accent-green)";
  if (s.includes("метр") || s.includes("материал") || s.includes("физ-ра") || s.includes("физич")) return "var(--accent-orange)";
  if (s.includes("матем") || s.includes("физик") || s.includes("алгебр") || s.includes("геом")) return "var(--accent-purple)";
  if (s.includes("истор") || s.includes("обществ") || s.includes("литер") || s.includes("русск") || s.includes("ин.яз") || s.includes("англ")) return "var(--accent-teal)";
  if (s.includes("практик") || s.includes("уп") || s.includes("пп")) return "var(--accent-indigo)";

  const palette = [
    "var(--accent-blue)",
    "var(--accent-green)",
    "var(--accent-orange)",
    "var(--accent-purple)",
    "var(--accent-teal)",
    "var(--accent-indigo)"
  ];
  let hash = 0;
  for (let i = 0; i < s.length; i++) hash = (hash << 5) - hash + s.charCodeAt(i);
  return palette[Math.abs(hash) % palette.length];
}

// PWA Service Worker (v22) + автообновление при возврате и смене недели
let swRegistration = null;
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/static/sw.js?v=22").then((reg) => {
    swRegistration = reg;
    reg.update();
  }).catch(console.error);
}

// Умный fetch с авто-повторами (если Render просыпается и первый запрос дал 502/503 или обрыв)
async function fetchWithRetry(url, options = {}, retries = 3, onRetry = null) {
  let lastErr = null;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, options);
      if (res.ok) return res;
      // 502/503/504 — типичный ответ Render во время холодного старта
      if ([502, 503, 504].includes(res.status) && attempt < retries) {
        if (onRetry) onRetry(attempt + 1);
        await new Promise((r) => setTimeout(r, 3500));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        if (onRetry) onRetry(attempt + 1);
        await new Promise((r) => setTimeout(r, 3500));
      }
    }
  }
  throw lastErr || new Error("Сервер не ответил");
}

// Сигнатура недели (первая и последняя дата), чтобы мгновенно заметить выход новой недели
function getWeekSignature(schedule) {
  if (!schedule || !Array.isArray(schedule.days) || schedule.days.length === 0) return "";
  return `${schedule.days[0].day_info}|${schedule.days[schedule.days.length - 1].day_info}`;
}

// Проверяет, устарела ли неделя в локальном кэше (сегодня > последней даты в расписании)
function isScheduleWeekOutdated(schedule) {
  if (!schedule || !Array.isArray(schedule.days) || schedule.days.length === 0) return true;
  let lastDate = null;
  for (const d of schedule.days) {
    const match = (d.day_info || "").match(/(\d{2})\.(\d{2})\.(\d{4})/);
    if (match) {
      const parsed = new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]), 23, 59, 59);
      if (!lastDate || parsed > lastDate) lastDate = parsed;
    }
  }
  if (!lastDate) return false;
  return new Date() > lastDate;
}

// Автоматическое обновление при возврате на сайт / в PWA-приложение или появлении сети
function autoSyncOnResume(reason) {
  // Обновляем живой таймер сразу (вдруг сменилась пара или наступил новый день)
  updateLiveStatusBar();

  // В фоне проверяем, не вышла ли новая версия самого приложения
  if (swRegistration) {
    swRegistration.update().catch(() => {});
  }

  // Не спамим сервер, если обновление уже идёт или прошло меньше 60 секунд
  const elapsed = Date.now() - state.lastSyncAt;
  const weekOutdated = isScheduleWeekOutdated(state.currentSchedule);
  if (state.isSyncing) return;
  if (!weekOutdated && reason !== "online" && reason !== "poll" && elapsed < 60 * 1000) return;

  // Если текущая сохранённая неделя уже закончилась — пробиваем кэш принудительно (force=true)
  const shouldForce = weekOutdated;

  if (state.currentMode === "teacher" && state.selectedTeacherId) {
    selectTeacher(state.selectedTeacherId, shouldForce);
  } else if (state.selectedGroupId) {
    selectGroup(state.selectedGroupId, shouldForce);
  } else {
    loadData(shouldForce);
  }
}

// Фоновая проверка выхода новой недели, пока приложение открыто
function startBackgroundWeekWatcher() {
  setInterval(() => {
    if (document.visibilityState !== "visible" || state.isSyncing) return;
    const now = new Date();
    const isSundayOrMondayMorning = now.getDay() === 0 || (now.getDay() === 1 && now.getHours() < 11);
    const intervalMs = isSundayOrMondayMorning ? 3 * 60 * 1000 : 10 * 60 * 1000;
    if (Date.now() - state.lastSyncAt >= intervalMs) {
      autoSyncOnResume("poll");
    }
  }, 60 * 1000);
}

document.addEventListener("DOMContentLoaded", () => {
  initTheme();
  initModeUI();
  initNotificationsUI();

  // ⚡ МГНОВЕННЫЙ ЗАПУСК ИЗ ПАМЯТИ (0.01 сек!)
  // Пользователь сразу видит расписание без ожидания сервера Render
  restoreInstantCachedView();

  // Фоновая синхронизация с сервером (если в кэше прошлая неделя — сразу force=true)
  loadData(isScheduleWeekOutdated(state.currentSchedule));
  startLiveTimer();
  startBackgroundWeekWatcher();
  initBackGestureGuard();

  // Автообновление, когда возвращаешься в свернутое приложение или вкладку
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      autoSyncOnResume("visible");
    }
  });

  // Автообновление при возврате из bfcache (Safari/iOS PWA)
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      autoSyncOnResume("pageshow");
    }
  });

  // Автообновление, как только телефон поймал сеть
  window.addEventListener("online", () => {
    autoSyncOnResume("online");
  });

  // Закрывать дропдаун при клике вне его
  document.addEventListener("click", (e) => {
    const dropdown = document.getElementById("selector-dropdown-menu");
    const btn = document.getElementById("selector-dropdown-btn");
    if (dropdown && !dropdown.contains(e.target) && !btn.contains(e.target)) {
      dropdown.classList.add("hidden");
      document.getElementById("selector-arrow")?.classList.remove("rotate-180");
    }
  });

  if (window.lucide) lucide.createIcons();
});

// Мгновенная отрисовка сохранённых в телефоне данных
function restoreInstantCachedView() {
  const nameEl = document.getElementById("selected-item-name");
  const subEl = document.getElementById("selected-item-sub");
  const avatarEl = document.getElementById("selector-avatar");

  if (state.currentMode === "teacher" && state.selectedTeacherId) {
    const teacher = state.allTeachers.find((t) => t.id === state.selectedTeacherId);
    if (nameEl) nameEl.textContent = teacher ? teacher.name : "Преподаватель";
    if (subEl) subEl.textContent = "Преподаватель колледжа";
    if (avatarEl) avatarEl.textContent = "👤";
  } else if (state.selectedGroupId) {
    const group = state.allGroups.find((g) => g.id === state.selectedGroupId);
    if (nameEl) nameEl.textContent = group ? `Группа ${group.name}` : `Группа ${state.selectedGroupId}`;
    if (subEl) subEl.textContent = "Студенческая группа";
    if (avatarEl) avatarEl.textContent = group ? group.name.slice(0, 3) : "221";
  }

  // Если в кэше уже есть расписание — мгновенно отрисовываем дни и пары!
  if (state.currentSchedule && state.currentSchedule.days && state.currentSchedule.days.length > 0) {
    detectInitialDay();
    renderDaysRibbon();
    renderDaySchedule();
    updateLiveStatusBar();
  }
}

// ─────────────────────────────────────────────
// 1. Управление режимами (Группы / Преподаватели)
// ─────────────────────────────────────────────
function initModeUI() {
  const isTeacher = state.currentMode === "teacher";
  const groupBtn = document.getElementById("mode-group-btn");
  const teacherBtn = document.getElementById("mode-teacher-btn");

  if (groupBtn && teacherBtn) {
    if (isTeacher) {
      groupBtn.className = "segmented-btn flex-1 transition-all";
      teacherBtn.className = "segmented-btn active flex-1 transition-all";
    } else {
      groupBtn.className = "segmented-btn active flex-1 transition-all";
      teacherBtn.className = "segmented-btn flex-1 transition-all";
    }
  }

  renderPinnedChips();
}

function switchMode(newMode) {
  if (state.currentMode === newMode) return;
  state.currentMode = newMode;
  localStorage.setItem("my_schedule_mode", newMode);
  initModeUI();

  document.getElementById("selector-dropdown-menu")?.classList.add("hidden");
  document.getElementById("selector-arrow")?.classList.remove("rotate-180");

  if (newMode === "group") {
    if (state.selectedGroupId) {
      selectGroup(state.selectedGroupId);
    } else if (state.pinnedGroups.length > 0) {
      selectGroup(state.pinnedGroups[0]);
    } else if (state.allGroups.length > 0) {
      selectGroup(state.allGroups[0].id);
    }
  } else {
    if (state.selectedTeacherId) {
      selectTeacher(state.selectedTeacherId);
    } else if (state.pinnedTeachers.length > 0) {
      selectTeacher(state.pinnedTeachers[0]);
    } else if (state.allTeachers.length > 0) {
      selectTeacher(state.allTeachers[0].id);
    }
  }
}

// ─────────────────────────────────────────────
// 2. Загрузка данных (Параллельно и без ожидания списков!)
// ─────────────────────────────────────────────
async function loadData(force = false) {
  // 1) СРАЗУ запрашиваем свежее расписание выбранной группы/преподавателя,
  // не дожидаясь загрузки списков всех групп и преподавателей!
  let startedInitialSchedule = false;
  if (state.currentMode === "teacher") {
    const tid = state.selectedTeacherId || state.pinnedTeachers[0];
    if (tid) {
      startedInitialSchedule = true;
      selectTeacher(tid, force);
    }
  } else {
    const gid = state.selectedGroupId || state.pinnedGroups[0];
    if (gid) {
      startedInitialSchedule = true;
      selectGroup(gid, force);
    }
  }

  // 2) Параллельно обновляем списки групп и преподавателей
  const qs = force ? `?force=1&_t=${Date.now()}` : `?_t=${Date.now()}`;
  try {
    const [groupsRes, teachersRes] = await Promise.all([
      fetch(`/api/groups${qs}`, { cache: "no-store" }),
      fetch(`/api/teachers${qs}`, { cache: "no-store" }),
    ]);

    if (groupsRes.ok) {
      state.allGroups = await groupsRes.json();
      localStorage.setItem("my_cached_groups", JSON.stringify(state.allGroups));
    }
    if (teachersRes.ok) {
      state.allTeachers = await teachersRes.json();
      localStorage.setItem("my_cached_teachers", JSON.stringify(state.allTeachers));
    }

    renderPinnedChips();

    // Обновим шапку, если имя группы/преподавателя пришло позже
    if (state.currentMode === "teacher" && state.selectedTeacherId) {
      const teacher = state.allTeachers.find((t) => t.id === state.selectedTeacherId);
      if (teacher) {
        const nameEl = document.getElementById("selected-item-name");
        if (nameEl) nameEl.textContent = teacher.name;
      }
    } else if (state.selectedGroupId) {
      const group = state.allGroups.find((g) => g.id === state.selectedGroupId);
      if (group) {
        const nameEl = document.getElementById("selected-item-name");
        const avatarEl = document.getElementById("selector-avatar");
        if (nameEl) nameEl.textContent = `Группа ${group.name}`;
        if (avatarEl) avatarEl.textContent = group.name.slice(0, 3);
      }
    }

    // Если при старте ещё не была выбрана никакая группа/преподаватель — выбираем первую из списка
    if (!startedInitialSchedule) {
      if (state.currentMode === "teacher") {
        const tid = state.allTeachers[0]?.id;
        if (tid) selectTeacher(tid, force);
      } else {
        const gid = state.allGroups[0]?.id;
        if (gid) selectGroup(gid, force);
      }
    }
  } catch (err) {
    console.warn("Фоновое обновление групп/преподавателей отложено:", err);
  }
}

function setRefreshSpinning(isSpinning) {
  const icon = document.getElementById("refresh-icon");
  const btn = document.getElementById("refresh-btn");
  if (icon) icon.classList.toggle("animate-spin", isSpinning);
  if (btn) btn.disabled = isSpinning;
}

function forceRefreshSchedule() {
  if (state.currentMode === "teacher" && state.selectedTeacherId) {
    selectTeacher(state.selectedTeacherId, true);
  } else if (state.selectedGroupId) {
    selectGroup(state.selectedGroupId, true);
  } else {
    loadData(true);
  }
}

// ─────────────────────────────────────────────
// 3. Выпадающее меню выбора (Группы / Преподаватели)
// ─────────────────────────────────────────────
function toggleSelectorDropdown() {
  const menu = document.getElementById("selector-dropdown-menu");
  const arrow = document.getElementById("selector-arrow");
  const isHidden = menu.classList.contains("hidden");

  if (isHidden) {
    menu.classList.remove("hidden");
    arrow?.classList.add("rotate-180");
    const input = document.getElementById("selector-dropdown-search");
    if (input) {
      input.value = "";
      input.placeholder = state.currentMode === "teacher" ? "Поиск преподавателя..." : "Поиск группы (напр. 911)...";
      renderDropdownItems();
      input.focus();
    }
  } else {
    menu.classList.add("hidden");
    arrow?.classList.remove("rotate-180");
  }
}

function filterDropdownItems() {
  renderDropdownItems();
}

function renderDropdownItems() {
  const container = document.getElementById("dropdown-items-list");
  const searchInput = document.getElementById("selector-dropdown-search");
  const q = searchInput ? searchInput.value.toLowerCase().trim() : "";
  container.innerHTML = "";

  if (state.currentMode === "group") {
    const filtered = state.allGroups.filter((g) => g.name.toLowerCase().includes(q));
    if (filtered.length === 0) {
      container.innerHTML = `<div class="p-4 text-xs text-slate-500 dark:text-slate-400 text-center">Группы не найдены</div>`;
      return;
    }

    // Закрепленные группы выводим первыми
    const sorted = [...filtered].sort((a, b) => {
      const aPinned = state.pinnedGroups.includes(a.id) ? 1 : 0;
      const bPinned = state.pinnedGroups.includes(b.id) ? 1 : 0;
      return bPinned - aPinned;
    });

    sorted.forEach((g) => {
      const item = document.createElement("div");
      const isSelected = g.id === state.selectedGroupId;
      const isPinned = state.pinnedGroups.includes(g.id);

      item.className = `w-full px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between transition-all cursor-pointer ${
        isSelected
          ? "dropdown-item-selected"
          : "text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10"
      }`;

      item.innerHTML = `
        <div class="flex-1 truncate pr-2" onclick="handleGroupClick('${g.id}')">
          <span class="font-display text-sm tracking-tight">Группа ${g.name}</span>
        </div>
        <div class="flex items-center gap-1.5">
          <button onclick="handleGroupPinToggle('${g.id}', event)" title="${isPinned ? 'Открепить группу' : 'Закрепить группу'}"
            class="star-btn ${isPinned ? 'pinned' : ''}">
            <i data-lucide="star" class="w-4 h-4 ${isPinned ? 'fill-amber-400 text-amber-400' : 'text-slate-400'}"></i>
          </button>
          ${isSelected ? `<i data-lucide="check" class="w-4 h-4 text-sky-600 dark:text-cyan-400"></i>` : ""}
        </div>
      `;
      container.appendChild(item);
    });
  } else {
    const filtered = state.allTeachers.filter((t) => t.name.toLowerCase().includes(q));
    if (filtered.length === 0) {
      container.innerHTML = `<div class="p-4 text-xs text-slate-500 dark:text-slate-400 text-center">Преподаватели не найдены</div>`;
      return;
    }

    // Закрепленные преподаватели выводим первыми
    const sorted = [...filtered].sort((a, b) => {
      const aPinned = state.pinnedTeachers.includes(a.id) ? 1 : 0;
      const bPinned = state.pinnedTeachers.includes(b.id) ? 1 : 0;
      return bPinned - aPinned;
    });

    sorted.forEach((t) => {
      const item = document.createElement("div");
      const isSelected = t.id === state.selectedTeacherId;
      const isPinned = state.pinnedTeachers.includes(t.id);

      item.className = `w-full px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between transition-all cursor-pointer ${
        isSelected
          ? "dropdown-item-selected"
          : "text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10"
      }`;

      item.innerHTML = `
        <div class="flex-1 truncate pr-2" onclick="handleTeacherClick('${t.id}')">
          <span class="font-display text-sm tracking-tight">${t.name}</span>
        </div>
        <div class="flex items-center gap-1.5">
          <button onclick="handleTeacherPinToggle('${t.id}', event)" title="${isPinned ? 'Открепить преподавателя' : 'Закрепить преподавателя'}"
            class="star-btn ${isPinned ? 'pinned' : ''}">
            <i data-lucide="star" class="w-4 h-4 ${isPinned ? 'fill-amber-400 text-amber-400' : 'text-slate-400'}"></i>
          </button>
          ${isSelected ? `<i data-lucide="check" class="w-4 h-4 text-sky-600 dark:text-cyan-400"></i>` : ""}
        </div>
      `;
      container.appendChild(item);
    });
  }

  if (window.lucide) lucide.createIcons();
}

function handleGroupClick(groupId) {
  selectGroup(groupId);
  toggleSelectorDropdown();
}

function handleTeacherClick(teacherId) {
  selectTeacher(teacherId);
  toggleSelectorDropdown();
}

function handleGroupPinToggle(groupId, event) {
  event.stopPropagation();
  togglePinGroup(groupId);
  renderDropdownItems();
}

function handleTeacherPinToggle(teacherId, event) {
  event.stopPropagation();
  togglePinTeacher(teacherId);
  renderDropdownItems();
}

// ─────────────────────────────────────────────
// 4. Закрепление Групп и Преподавателей
// ─────────────────────────────────────────────
function togglePinGroup(groupId) {
  const index = state.pinnedGroups.indexOf(groupId);
  if (index > -1) {
    state.pinnedGroups.splice(index, 1);
  } else {
    state.pinnedGroups.push(groupId);
  }
  localStorage.setItem("my_pinned_groups", JSON.stringify(state.pinnedGroups));
  renderPinnedChips();
}

function togglePinTeacher(teacherId) {
  const index = state.pinnedTeachers.indexOf(teacherId);
  if (index > -1) {
    state.pinnedTeachers.splice(index, 1);
  } else {
    state.pinnedTeachers.push(teacherId);
  }
  localStorage.setItem("my_pinned_teachers", JSON.stringify(state.pinnedTeachers));
  renderPinnedChips();
}

function renderPinnedChips() {
  const container = document.getElementById("pinned-chips-container");
  const list = document.getElementById("pinned-chips-list");
  if (!container || !list) return;

  const isTeacher = state.currentMode === "teacher";
  const items = isTeacher ? state.pinnedTeachers : state.pinnedGroups;

  if (items.length === 0) {
    container.classList.add("hidden");
    return;
  }

  container.classList.remove("hidden");
  list.innerHTML = "";

  if (isTeacher) {
    state.pinnedTeachers.forEach((id) => {
      const teacher = state.allTeachers.find((t) => t.id === id);
      if (!teacher) return;

      const isActive = id === state.selectedTeacherId;
      const btn = document.createElement("button");
      btn.className = `chip-btn ${isActive ? "active" : ""}`;
      btn.innerHTML = `
        <i data-lucide="star" class="w-3.5 h-3.5 ${isActive ? 'fill-white text-white' : 'fill-amber-400 text-amber-400'}"></i>
        <span class="font-display tracking-tight">${teacher.name}</span>
      `;
      btn.onclick = () => selectTeacher(id);
      list.appendChild(btn);
    });
  } else {
    state.pinnedGroups.forEach((id) => {
      const group = state.allGroups.find((g) => g.id === id);
      if (!group) return;

      const isActive = id === state.selectedGroupId;
      const btn = document.createElement("button");
      btn.className = `chip-btn ${isActive ? "active" : ""}`;
      btn.innerHTML = `
        <i data-lucide="star" class="w-3.5 h-3.5 ${isActive ? 'fill-white text-white' : 'fill-amber-400 text-amber-400'}"></i>
        <span class="font-display tracking-tight">Группа ${group.name}</span>
      `;
      btn.onclick = () => selectGroup(id);
      list.appendChild(btn);
    });
  }

  if (window.lucide) lucide.createIcons();
}

// ─────────────────────────────────────────────
// 5. Выбор Группы / Преподавателя
// ─────────────────────────────────────────────
function formatNowTime() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

async function selectGroup(groupId, force = false) {
  state.selectedGroupId = groupId;
  localStorage.setItem("my_schedule_group", groupId);
  renderPinnedChips();

  const group = state.allGroups.find((g) => g.id === groupId);
  const nameEl = document.getElementById("selected-item-name");
  const subEl = document.getElementById("selected-item-sub");
  const avatarEl = document.getElementById("selector-avatar");

  if (group) {
    if (nameEl) nameEl.textContent = `Группа ${group.name}`;
    if (avatarEl) avatarEl.textContent = group.name.slice(0, 3);
  }

  const cacheKey = `my_cached_sched_group_${groupId}`;
  let hasRenderedCached = false;

  // ⚡ Мгновенно отрисовываем сохранённое расписание этой группы (0.01 сек!)
  const cached = localStorage.getItem(cacheKey);
  if (cached) {
    try {
      state.currentSchedule = JSON.parse(cached);
      detectInitialDay();
      renderDaysRibbon();
      renderDaySchedule();
      updateLiveStatusBar();
      hasRenderedCached = true;
    } catch (_) {}
  }

  if (subEl) subEl.textContent = force ? "Загружаем свежее..." : "Обновление...";
  state.isSyncing = true;
  setRefreshSpinning(true);

  // Спиннер крутим ТОЛЬКО если у нас вообще нет кэша для этой группы
  if (!hasRenderedCached) {
    showLoader(true);
  }

  try {
    const prevWeekSig = getWeekSignature(state.currentSchedule);
    const shouldForce = force || isScheduleWeekOutdated(state.currentSchedule);
    const qs = shouldForce ? `?force=1&_t=${Date.now()}` : `?_t=${Date.now()}`;
    const res = await fetchWithRetry(
      `/api/schedule/${groupId}${qs}`,
      { cache: "no-store" },
      3,
      (nextAttempt) => {
        if (subEl) subEl.textContent = `Будим сервер (попытка ${nextAttempt}/3)...`;
      }
    );
    if (!res.ok) throw new Error("Не удалось загрузить расписание группы");

    const freshSchedule = await res.json();
    const newWeekSig = getWeekSignature(freshSchedule);
    const isNewWeek = prevWeekSig && newWeekSig && prevWeekSig !== newWeekSig;

    state.currentSchedule = freshSchedule;
    state.lastSyncAt = Date.now();
    localStorage.setItem(cacheKey, JSON.stringify(freshSchedule));

    detectInitialDay();
    renderDaysRibbon();
    renderDaySchedule();
    updateLiveStatusBar();
    if (subEl) {
      subEl.textContent = isNewWeek
        ? `Новая неделя загружена ✨ (${formatNowTime()})`
        : `Обновлено в ${formatNowTime()}`;
    }
  } catch (err) {
    console.warn("Фоновое обновление расписания группы отложено:", err);
    if (hasRenderedCached) {
      if (subEl) subEl.textContent = "Из кэша • нажми 🔄 для обновления";
    } else {
      if (subEl) subEl.textContent = "Ошибка загрузки";
      document.getElementById("day-schedule-content").innerHTML =
        `<div class="p-6 text-center text-xs text-red-500 font-medium">Сервер просыпается... Нажми 🔄 через пару секунд</div>`;
    }
  } finally {
    state.isSyncing = false;
    showLoader(false);
    setRefreshSpinning(false);
  }
}

async function selectTeacher(teacherId, force = false) {
  state.selectedTeacherId = teacherId;
  localStorage.setItem("my_schedule_teacher", teacherId);
  renderPinnedChips();

  const teacher = state.allTeachers.find((t) => t.id === teacherId);
  const nameEl = document.getElementById("selected-item-name");
  const subEl = document.getElementById("selected-item-sub");
  const avatarEl = document.getElementById("selector-avatar");

  if (teacher) {
    if (nameEl) nameEl.textContent = teacher.name;
    if (avatarEl) avatarEl.textContent = "👤";
  }

  const cacheKey = `my_cached_sched_teacher_${teacherId}`;
  let hasRenderedCached = false;

  // ⚡ Мгновенно отрисовываем сохранённое расписание преподавателя (0.01 сек!)
  const cached = localStorage.getItem(cacheKey);
  if (cached) {
    try {
      state.currentSchedule = JSON.parse(cached);
      detectInitialDay();
      renderDaysRibbon();
      renderDaySchedule();
      updateLiveStatusBar();
      hasRenderedCached = true;
    } catch (_) {}
  }

  if (subEl) subEl.textContent = force ? "Загружаем свежее..." : "Обновление...";
  state.isSyncing = true;
  setRefreshSpinning(true);

  // Спиннер крутим ТОЛЬКО если у нас вообще нет кэша
  if (!hasRenderedCached) {
    showLoader(true);
  }

  try {
    const prevWeekSig = getWeekSignature(state.currentSchedule);
    const shouldForce = force || isScheduleWeekOutdated(state.currentSchedule);
    const qs = shouldForce ? `?force=1&_t=${Date.now()}` : `?_t=${Date.now()}`;
    const res = await fetchWithRetry(
      `/api/schedule/teacher/${teacherId}${qs}`,
      { cache: "no-store" },
      3,
      (nextAttempt) => {
        if (subEl) subEl.textContent = `Будим сервер (попытка ${nextAttempt}/3)...`;
      }
    );
    if (!res.ok) throw new Error("Не удалось загрузить расписание преподавателя");

    const freshSchedule = await res.json();
    const newWeekSig = getWeekSignature(freshSchedule);
    const isNewWeek = prevWeekSig && newWeekSig && prevWeekSig !== newWeekSig;

    state.currentSchedule = freshSchedule;
    state.lastSyncAt = Date.now();
    localStorage.setItem(cacheKey, JSON.stringify(freshSchedule));

    detectInitialDay();
    renderDaysRibbon();
    renderDaySchedule();
    updateLiveStatusBar();
    if (subEl) {
      subEl.textContent = isNewWeek
        ? `Новая неделя загружена ✨ (${formatNowTime()})`
        : `Обновлено в ${formatNowTime()}`;
    }
  } catch (err) {
    console.warn("Фоновое обновление расписания преподавателя отложено:", err);
    if (hasRenderedCached) {
      if (subEl) subEl.textContent = "Из кэша • нажми 🔄 для обновления";
    } else {
      if (subEl) subEl.textContent = "Ошибка загрузки";
      document.getElementById("day-schedule-content").innerHTML =
        `<div class="p-6 text-center text-xs text-red-500 font-medium">Сервер просыпается... Нажми 🔄 через пару секунд</div>`;
    }
  } finally {
    state.isSyncing = false;
    showLoader(false);
    setRefreshSpinning(false);
  }
}

function detectInitialDay() {
  if (!state.currentSchedule || !state.currentSchedule.days) return;

  const now = new Date();
  const dayStr = String(now.getDate()).padStart(2, "0");
  const monthStr = String(now.getMonth() + 1).padStart(2, "0");
  const prefix = `${dayStr}.${monthStr}`;

  const index = state.currentSchedule.days.findIndex((d) => d.day_info.includes(prefix));
  state.selectedDayIndex = index !== -1 ? index : 0;
}

// ─────────────────────────────────────────────
// 6. Календарная лента дней недели (без перерисовки DOM при клике!)
// ─────────────────────────────────────────────
function updateActiveDayPill() {
  const ribbon = document.getElementById("days-ribbon");
  if (!ribbon) return;
  const pills = ribbon.querySelectorAll(".day-pill");
  pills.forEach((pill, idx) => {
    const isActive = idx === state.selectedDayIndex;
    pill.classList.toggle("active", isActive);
    const dot = pill.querySelector(".day-dot");
    if (dot && dot.dataset.hasLessons === "1") {
      dot.className = `day-dot w-1.5 h-1.5 rounded-full ${isActive ? "bg-cyan-300" : "bg-sky-500 dark:bg-cyan-400/80"} mt-0.5`;
    }
    if (isActive) {
      pill.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
    }
  });
}

function renderDaysRibbon() {
  const ribbon = document.getElementById("days-ribbon");
  ribbon.innerHTML = "";

  if (!state.currentSchedule || !state.currentSchedule.days) return;

  state.currentSchedule.days.forEach((day, idx) => {
    const parts = day.day_info.split(" ");
    const datePart = parts[0] || "";
    const weekday = parts[1] || "";
    const dayNumber = datePart.split(".")[0] || "";
    const hasLessons = day.lessons.length > 0;

    const pill = document.createElement("button");
    const isActive = idx === state.selectedDayIndex;
    pill.className = `day-pill ${isActive ? "active" : ""}`;
    pill.innerHTML = `
      <span class="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400">${weekday}</span>
      <span class="font-display text-base font-bold text-slate-900 dark:text-white">${dayNumber}</span>
      <span class="day-dot w-1.5 h-1.5 rounded-full ${hasLessons ? (isActive ? "bg-cyan-300" : "bg-sky-500 dark:bg-cyan-400/80") : "bg-transparent"} mt-0.5" data-has-lessons="${hasLessons ? "1" : "0"}"></span>
    `;

    pill.onclick = () => {
      if (idx === state.selectedDayIndex) return;
      const direction = idx > state.selectedDayIndex ? "next" : "prev";
      state.selectedDayIndex = idx;
      updateActiveDayPill();
      renderDaySchedule(direction);
    };

    ribbon.appendChild(pill);
  });
}

// ─────────────────────────────────────────────
// 7. Карточки пар (с направленной анимацией переключения дней)
// ─────────────────────────────────────────────
function renderDaySchedule(direction = null) {
  const container = document.getElementById("day-schedule-content");
  container.innerHTML = "";

  if (!state.currentSchedule || !state.currentSchedule.days || !state.currentSchedule.days[state.selectedDayIndex]) {
    container.innerHTML = `<div class="p-8 text-center text-xs text-slate-500 dark:text-slate-400">Нет данных о занятиях</div>`;
    return;
  }

  const currentDay = state.currentSchedule.days[state.selectedDayIndex];

  // Группируем уроки дня по номеру пары (1, 2, 3...)
  const pairsMap = new Map();
  currentDay.lessons.forEach((l) => {
    if (!pairsMap.has(l.number)) {
      pairsMap.set(l.number, []);
    }
    pairsMap.get(l.number).push(l);
  });

  const pairNumbers = Array.from(pairsMap.keys()).sort((a, b) => a - b);
  const list = document.createElement("div");
  list.className = "space-y-3.5";

  const dayBells = getBellsForDay(currentDay ? currentDay.day_info : null);

  pairNumbers.forEach((num, cardIdx) => {
    const pairLessons = pairsMap.get(num);
    const bell = dayBells.find((b) => b.num === num);
    const timeStr = bell ? bell.timeStr : `Пара ${num}`;
    const startStr = bell ? bell.startStr : "";
    const endStr = bell ? bell.endStr : "";
    const pairLabel = bell ? bell.label : `${num} пара`;

    const card = document.createElement("div");

    if (state.currentMode === "teacher") {
      // Режим преподавателя: 3 колонки
      const lesson = pairLessons[0];
      const subj = cleanString(lesson.subject);
      const group = cleanString(lesson.group);
      const room = cleanString(lesson.room);
      const subjColor = getSubjectColor(subj);

      card.className = "apple-card p-3.5 pl-4 flex items-center justify-between gap-3 relative overflow-hidden";
      card.innerHTML = `
        <div class="w-1.5 absolute left-0 top-0 bottom-0" style="background-color: ${subjColor};"></div>

        <div class="flex flex-col flex-shrink-0 text-left min-w-[62px] font-mono-val">
          <span class="text-sm font-bold text-slate-900 dark:text-white leading-tight">${startStr || "—"}</span>
          <span class="text-xs text-slate-500 dark:text-slate-400 leading-tight mt-0.5">${endStr}</span>
        </div>

        <div class="flex-1 min-w-0 px-2 text-left">
          <div class="text-sm font-bold text-slate-900 dark:text-white leading-snug truncate">${subj}</div>
          ${group ? `<div class="text-xs font-semibold text-sky-600 dark:text-sky-400 truncate mt-0.5">Группа ${group}</div>` : ""}
        </div>

        <div class="flex flex-col flex-shrink-0 text-right min-w-[55px]">
          <span class="font-mono-val text-sm font-bold text-slate-900 dark:text-white bg-slate-100 dark:bg-white/10 px-2.5 py-1 rounded-xl text-center border border-slate-200 dark:border-white/10">${room || "—"}</span>
          <span class="text-[10px] text-slate-500 dark:text-slate-400 leading-tight mt-1 text-center font-medium">${pairLabel}</span>
        </div>
      `;
    } else {
      // Режим группы: разделение по подгруппам или общая пара
      const isSplit = pairLessons.length > 1 || pairLessons.some((l) => l.subgroup > 0);

      if (!isSplit) {
        // Общая пара (3 колонки с цветовой полосой)
        const lesson = pairLessons[0];
        const subj = cleanString(lesson.subject);
        const teacher = cleanString(lesson.teacher);
        const room = cleanString(lesson.room);
        const subjColor = getSubjectColor(subj);

        card.className = "apple-card p-3.5 pl-4 flex items-center justify-between gap-3 relative overflow-hidden";
        card.innerHTML = `
          <div class="w-1.5 absolute left-0 top-0 bottom-0" style="background-color: ${subjColor};"></div>

          <div class="flex flex-col flex-shrink-0 text-left min-w-[62px] font-mono-val">
            <span class="text-sm font-bold text-slate-900 dark:text-white leading-tight">${startStr || "—"}</span>
            <span class="text-xs text-slate-500 dark:text-slate-400 leading-tight mt-0.5">${endStr}</span>
          </div>

          <div class="flex-1 min-w-0 px-2 text-left">
            <div class="text-sm font-bold text-slate-900 dark:text-white leading-snug truncate">${subj}</div>
            ${teacher ? `<div class="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5 font-medium">${teacher}</div>` : ""}
          </div>

          <div class="flex flex-col flex-shrink-0 text-right min-w-[55px]">
            <span class="font-mono-val text-sm font-bold text-slate-900 dark:text-white bg-slate-100 dark:bg-white/10 px-2.5 py-1 rounded-xl text-center border border-slate-200 dark:border-white/10">${room || "—"}</span>
            <span class="text-[10px] text-slate-500 dark:text-slate-400 leading-tight mt-1 text-center font-medium">${pairLabel}</span>
          </div>
        `;
      } else {
        // Пара с разделением на подгруппы
        const sortedLessons = [...pairLessons].sort((a, b) => a.subgroup - b.subgroup);
        const primarySubj = cleanString(sortedLessons[0].subject);
        const subjColor = getSubjectColor(primarySubj);

        card.className = "apple-card p-4 space-y-3 relative overflow-hidden pl-4";

        let subgroupsHTML = "";
        sortedLessons.forEach((l, index) => {
          const subj = cleanString(l.subject);
          const teacher = cleanString(l.teacher);
          const room = cleanString(l.room);
          const isSub1 = l.subgroup === 1;
          const subTitle = l.subgroup > 0 ? `${l.subgroup}-я подгруппа` : "Вся группа";

          const badgeClass = isSub1 
            ? "text-sky-700 bg-sky-100 border-sky-300 dark:text-sky-300 dark:bg-sky-500/15 dark:border-sky-500/25" 
            : "text-purple-700 bg-purple-100 border-purple-300 dark:text-purple-300 dark:bg-purple-500/15 dark:border-purple-500/25";

          const divider = index > 0 ? `<div class="card-divider"></div>` : "";

          subgroupsHTML += `
            ${divider}
            <div class="space-y-1 text-left">
              <div class="flex items-center justify-between text-xs">
                <span class="${badgeClass} font-semibold text-[11px] px-2.5 py-0.5 rounded-full border">${subTitle}</span>
                <span class="font-mono-val font-bold text-sm text-slate-900 dark:text-white bg-slate-100 dark:bg-white/10 px-2.5 py-0.5 rounded-lg border border-slate-200 dark:border-white/10">${room}</span>
              </div>
              <div class="text-sm font-bold text-slate-900 dark:text-white pt-0.5 leading-snug">${subj}</div>
              ${teacher ? `<div class="text-xs text-slate-500 dark:text-slate-400">${teacher}</div>` : ""}
            </div>
          `;
        });

        card.innerHTML = `
          <div class="w-1.5 absolute left-0 top-0 bottom-0" style="background-color: ${subjColor};"></div>
          <div class="flex items-center justify-between">
            <span class="font-mono-val text-sm font-bold text-slate-900 dark:text-white tracking-wide">${timeStr}</span>
            <span class="text-xs text-slate-600 dark:text-slate-300 px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-medium">${pairLabel}</span>
          </div>
          <div class="card-divider"></div>
          ${subgroupsHTML}
        `;
      }
    }

    const animClass = direction === "next"
      ? "lesson-enter-next"
      : (direction === "prev" ? "lesson-enter-prev" : "lesson-animate");
    card.classList.add(animClass);
    card.style.animationDelay = `${cardIdx * 25}ms`;
    list.appendChild(card);
  });

  const header = document.createElement("div");
  header.className = "flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400 px-1 pt-1 pb-1";
  header.innerHTML = `
    <span>${currentDay.day_info}</span>
    <span>${pairNumbers.length} пар</span>
  `;
  container.appendChild(header);

  if (pairNumbers.length === 0) {
    const empty = document.createElement("div");
    empty.className = "done-card-enter py-14 text-center text-xs text-slate-400 space-y-1.5";
    empty.innerHTML = `
      <p class="font-display text-lg font-bold text-slate-700 dark:text-slate-200">Пар нет 🎉</p>
      <p class="text-slate-500 dark:text-slate-400">На этот день занятий не запланировано</p>
    `;
    container.appendChild(empty);
  } else {
    // Проверяем, выбран ли сегодня и закончились ли уже все пары
    const now = new Date();
    const todayPrefix = `${String(now.getDate()).padStart(2, "0")}.${String(now.getMonth() + 1).padStart(2, "0")}`;
    const isSelectedToday = currentDay.day_info && currentDay.day_info.includes(todayPrefix);
    let todayFinishedBell = null;

    if (isSelectedToday) {
      let lastBell = null;
      pairNumbers.forEach((num) => {
        const bell = dayBells.find((b) => b.num === num);
        if (bell && (!lastBell || bell.end > lastBell.end)) {
          lastBell = bell;
        }
      });
      const currentMinutes = now.getHours() * 60 + now.getMinutes();
      if (lastBell && currentMinutes >= lastBell.end) {
        todayFinishedBell = lastBell;
      }
    }

    if (todayFinishedBell) {
      // По центру экрана показываем «На этом всё 🎉», а прошедшие пары прячем под аккуратную кнопку
      appendDayDoneFooter(container, todayFinishedBell.endStr, pairNumbers.length);
      list.id = "past-lessons-list";
      list.classList.add("hidden", "pt-2");
      container.appendChild(list);
    } else {
      container.appendChild(list);
    }
  }

  if (window.lucide) lucide.createIcons();
}

// Анимированный блок «На этом всё» по центру экрана + кнопка показа прошедших пар
function appendDayDoneFooter(container, endTimeStr, pairsCount) {
  if (!container || document.getElementById("day-done-footer")) return;
  const doneBlock = document.createElement("div");
  doneBlock.id = "day-done-footer";
  doneBlock.className = "done-card-enter py-12 text-center space-y-3 select-none relative overflow-hidden";
  doneBlock.innerHTML = `
    <div id="done-badge-anchor" onclick="triggerDoneConfetti()" class="relative w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center mx-auto cursor-pointer active:scale-95 transition">
      <svg viewBox="0 0 48 48" class="w-8 h-8" fill="none">
        <circle cx="24" cy="24" r="20" stroke="#30d158" stroke-width="3" stroke-linecap="round" class="done-ring" />
        <path d="M15 24.5L21.5 31L33.5 18" stroke="#30d158" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" class="done-check" />
      </svg>
    </div>
    <div class="space-y-1">
      <p class="font-display text-xl font-bold text-slate-900 dark:text-white tracking-tight">На этом всё 🎉</p>
      <p class="text-xs text-slate-500 dark:text-slate-400">
        Пары закончились в <span class="font-mono-val font-semibold text-slate-700 dark:text-slate-300">${endTimeStr}</span> · можно отдыхать
      </p>
    </div>
    <div class="pt-2">
      <button type="button" id="toggle-past-btn" onclick="togglePastLessons(${pairsCount})"
        class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl apple-card text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white active:scale-95 transition">
        <span id="toggle-past-label">Показать прошедшие пары (${pairsCount})</span>
        <i data-lucide="chevron-down" id="toggle-past-icon" class="w-3.5 h-3.5 transition-transform duration-200"></i>
      </button>
    </div>
  `;
  container.appendChild(doneBlock);
  setTimeout(() => triggerDoneConfetti(), 380);
}

function togglePastLessons(pairsCount) {
  const list = document.getElementById("past-lessons-list");
  const label = document.getElementById("toggle-past-label");
  const icon = document.getElementById("toggle-past-icon");
  if (!list) return;

  const isNowHidden = list.classList.toggle("hidden");
  if (label) {
    label.textContent = isNowHidden
      ? `Показать прошедшие пары (${pairsCount})`
      : "Скрыть прошедшие пары";
  }
  if (icon) {
    icon.classList.toggle("rotate-180", !isNowHidden);
  }
}

// ─────────────────────────────────────────────
// 8. visionOS Hero Виджет (Живой таймер текущей пары)
// ─────────────────────────────────────────────
function startLiveTimer() {
  updateLiveStatusBar(false);
  setInterval(() => updateLiveStatusBar(true), 1000);
}

function updateLiveStatusBar(fromTimer = false) {
  const bar = document.getElementById("live-status-bar");
  if (!bar) return;

  if (!state.currentSchedule || !state.currentSchedule.days) {
    bar.classList.add("hidden");
    return;
  }

  const now = new Date();
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const currentSeconds = now.getSeconds();

  const dayStr = String(now.getDate()).padStart(2, "0");
  const monthStr = String(now.getMonth() + 1).padStart(2, "0");
  const prefix = `${dayStr}.${monthStr}`;

  const todayData = state.currentSchedule.days.find((d) => d.day_info.includes(prefix));
  if (!todayData || !todayData.lessons || todayData.lessons.length === 0) {
    bar.classList.add("hidden");
    return;
  }

  // Получаем актуальное расписание звонков ДЛЯ СЕГОДНЯШНЕГО ДНЯ
  const todayBells = getBellsForDay(todayData.day_info);

  // Проверка пуш-уведомлений о скором начале пары (например, за 5 минут)
  checkPairNotificationAlerts(todayData);

  let currentLessons = [];
  let nextLessons = [];
  let isBreak = false;
  let secondsRemaining = 0;
  let activePairNum = null;
  let activeBell = null;
  let lastTodayBell = null;

  for (const bell of todayBells) {
    const matching = todayData.lessons.filter((l) => l.number === bell.num);
    if (matching.length === 0) continue;

    // Запоминаем последнюю пару на сегодня (чтобы знать, когда день закончился)
    if (!lastTodayBell || bell.end > lastTodayBell.end) {
      lastTodayBell = bell;
    }

    if (currentMinutes >= bell.start && currentMinutes < bell.end) {
      currentLessons = matching;
      activePairNum = bell.num;
      activeBell = bell;
      const endSec = bell.end * 60;
      const nowSec = currentMinutes * 60 + currentSeconds;
      secondsRemaining = Math.max(0, endSec - nowSec);
      break;
    }

    if (currentMinutes < bell.start && currentMinutes >= bell.start - 35) {
      nextLessons = matching;
      activePairNum = bell.num;
      activeBell = bell;
      isBreak = true;
      const startSec = bell.start * 60;
      const nowSec = currentMinutes * 60 + currentSeconds;
      secondsRemaining = Math.max(0, startSec - nowSec);
      break;
    }
  }

  const isTeacher = state.currentMode === "teacher";

  if (currentLessons.length > 0 && activeBell) {
    bar.dataset.statusKey = "";
    bar.classList.remove("hidden");
    const mins = Math.floor(secondsRemaining / 60);
    const secs = secondsRemaining % 60;

    const totalSeconds = (activeBell.end - activeBell.start) * 60;
    const elapsedSeconds = totalSeconds - secondsRemaining;
    const progressPercent = Math.min(100, Math.max(0, (elapsedSeconds / totalSeconds) * 100));

    let subjectTitle = "";
    let roomTitle = "";
    let personOrGroup = "";

    if (isTeacher) {
      const l = currentLessons[0];
      subjectTitle = cleanString(l.subject);
      roomTitle = cleanString(l.room) || "—";
      personOrGroup = l.group ? `Группа ${cleanString(l.group)}` : "";
    } else {
      if (currentLessons.length === 1) {
        const l = currentLessons[0];
        subjectTitle = cleanString(l.subject);
        roomTitle = cleanString(l.room) || "—";
        personOrGroup = cleanString(l.teacher);
      } else {
        subjectTitle = currentLessons.map((l) => `${l.subgroup} п/г: ${cleanString(l.subject)}`).join(" | ");
        roomTitle = currentLessons.map((l) => cleanString(l.room)).filter(Boolean).join(" / ") || "—";
        personOrGroup = currentLessons.map((l) => cleanString(l.teacher)).filter(Boolean).join(" | ");
      }
    }

    bar.innerHTML = `
      <div class="flex items-center justify-between text-xs">
        <div class="flex items-center gap-2">
          <span class="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
          <span class="font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider text-[11px]">Идёт ${activeBell.label}</span>
        </div>
        <span class="font-mono-val font-semibold text-xs text-slate-800 dark:text-slate-200 bg-slate-100 dark:bg-white/10 px-3 py-1 rounded-full border border-slate-200 dark:border-white/10">
          Осталось ${mins}м ${secs < 10 ? "0" : ""}${secs}с
        </span>
      </div>

      <div class="flex items-center justify-between gap-3 pt-0.5">
        <div class="space-y-0.5 min-w-0 flex-1">
          <h2 class="text-lg font-bold text-slate-900 dark:text-white tracking-tight leading-tight truncate">
            ${subjectTitle}
          </h2>
          ${personOrGroup ? `<div class="text-xs text-slate-500 dark:text-slate-400 truncate">${personOrGroup}</div>` : ""}
        </div>

        <div class="flex flex-col items-center justify-center px-3.5 py-1.5 rounded-xl bg-slate-100 dark:bg-white/10 border border-slate-200 dark:border-white/15 flex-shrink-0">
          <span class="text-[9px] text-slate-500 dark:text-slate-400 uppercase tracking-widest font-semibold">Кабинет</span>
          <span class="font-mono-val text-base font-bold text-sky-600 dark:text-sky-400">${roomTitle}</span>
        </div>
      </div>

      <!-- Прогресс-бар Apple -->
      <div class="space-y-1.5 pt-1">
        <div class="w-full h-2 bg-slate-200 dark:bg-white/10 rounded-full overflow-hidden">
          <div class="h-full bg-sky-500 dark:bg-sky-400 rounded-full transition-all duration-1000" style="width: ${progressPercent.toFixed(1)}%;"></div>
        </div>
        <div class="flex justify-between text-[11px] text-slate-500 dark:text-slate-400 font-mono-val">
          <span>${activeBell.startStr}</span>
          <span class="font-medium text-slate-700 dark:text-slate-300">${Math.round(progressPercent)}%</span>
          <span>${activeBell.endStr}</span>
        </div>
      </div>
    `;
  } else if (isBreak && nextLessons.length > 0 && activeBell) {
    bar.dataset.statusKey = "";
    bar.classList.remove("hidden");
    const mins = Math.floor(secondsRemaining / 60);
    const secs = secondsRemaining % 60;
    const isBigBreak = secondsRemaining > 15 * 60;
    const breakTitle = isBigBreak ? "Большая перемена" : "Перемена";

    let nextTitle = "";
    if (isTeacher) {
      nextTitle = `${cleanString(nextLessons[0].subject)}${nextLessons[0].group ? ` (Гр. ${cleanString(nextLessons[0].group)})` : ""}`;
    } else {
      nextTitle = nextLessons.map((l) => cleanString(l.subject)).join(" | ");
    }

    bar.innerHTML = `
      <div class="flex items-center justify-between text-xs">
        <div class="flex items-center gap-2">
          <span class="w-2.5 h-2.5 rounded-full bg-amber-500"></span>
          <span class="font-bold text-amber-600 dark:text-amber-400 uppercase tracking-wider text-[11px]">${breakTitle}</span>
        </div>
        <span class="font-mono-val font-semibold text-xs text-slate-800 dark:text-slate-200 bg-slate-100 dark:bg-white/10 px-3 py-1 rounded-full border border-slate-200 dark:border-white/10">
          До звонка ${mins}м ${secs < 10 ? "0" : ""}${secs}с
        </span>
      </div>

      <div class="pt-0.5">
        <div class="text-xs text-slate-600 dark:text-slate-300">Скоро <span class="font-bold text-slate-900 dark:text-white">${activeBell.label}:</span> ${nextTitle}</div>
      </div>
    `;
  } else if (lastTodayBell && currentMinutes >= lastTodayBell.end) {
    bar.dataset.statusKey = "";
    bar.classList.add("hidden");

    // Только по тику таймера (не внутри renderDaySchedule!), если последняя пара только что закончилась —
    // перерисовываем день, чтобы по центру появился экран «На этом всё 🎉»
    if (fromTimer) {
      const activeDay = state.currentSchedule.days[state.selectedDayIndex];
      if (activeDay && activeDay.day_info && activeDay.day_info.includes(prefix) && !document.getElementById("day-done-footer")) {
        renderDaySchedule();
      }
    }
  } else {
    bar.dataset.statusKey = "";
    bar.classList.add("hidden");
  }

  if (window.lucide) lucide.createIcons();
}

// Салют из мини-конфетти вокруг галочки «На этом всё»
function triggerDoneConfetti() {
  const anchor = document.getElementById("done-badge-anchor");
  if (!anchor) return;

  const colors = ["#30d158", "#0a84ff", "#ff9f0a", "#ff2a2a", "#64d2ff", "#ffffff"];
  const count = 14;

  for (let i = 0; i < count; i++) {
    const spark = document.createElement("span");
    spark.className = "done-spark";
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
    const dist = 26 + Math.random() * 28;
    const tx = Math.cos(angle) * dist;
    const ty = Math.sin(angle) * dist;
    const rot = Math.round((Math.random() - 0.5) * 320);

    spark.style.left = "50%";
    spark.style.top = "50%";
    spark.style.backgroundColor = colors[i % colors.length];
    spark.style.setProperty("--tx", `${tx.toFixed(1)}px`);
    spark.style.setProperty("--ty", `${ty.toFixed(1)}px`);
    spark.style.setProperty("--rot", `${rot}deg`);

    anchor.appendChild(spark);
    setTimeout(() => spark.remove(), 900);
  }
}

// ─────────────────────────────────────────────
// 9. Тема оформления (Светлая / Тёмная) + круговая волна как в Telegram
// ─────────────────────────────────────────────
function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("theme", theme);
  updateThemeIcon(theme);

  // Обновляем цвет системной статус-панели телефона
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute("content", theme === "dark" ? "#0a0a0a" : "#f2f2f7");
  }
}

function initTheme() {
  const saved = localStorage.getItem("theme") || "dark";
  applyTheme(saved);
}

function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme");
  const next = current === "dark" ? "light" : "dark";
  const btn = document.getElementById("theme-toggle");

  // Если браузер поддерживает View Transitions API — делаем круговую волну прямо из кнопки!
  if (document.startViewTransition && btn) {
    const rect = btn.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const maxRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    );

    const transition = document.startViewTransition(() => {
      applyTheme(next);
    });

    transition.ready.then(() => {
      document.documentElement.animate(
        {
          clipPath: [
            `circle(0px at ${x}px ${y}px)`,
            `circle(${maxRadius}px at ${x}px ${y}px)`,
          ],
        },
        {
          duration: 480,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          pseudoElement: "::view-transition-new(root)",
        }
      );
    }).catch(() => {});
  } else {
    // Плавный CSS-переход для старых браузеров
    document.documentElement.classList.add("theme-transitioning");
    applyTheme(next);
    setTimeout(() => {
      document.documentElement.classList.remove("theme-transitioning");
    }, 380);
  }
}

function updateThemeIcon(theme) {
  const icon = document.getElementById("theme-icon");
  if (icon) {
    icon.setAttribute("data-lucide", theme === "dark" ? "sun" : "moon");
    if (window.lucide) lucide.createIcons();
    const freshIcon = document.getElementById("theme-icon");
    if (freshIcon) {
      freshIcon.classList.add("theme-icon-spin");
      setTimeout(() => freshIcon.classList.remove("theme-icon-spin"), 420);
    }
  }
}

// ─────────────────────────────────────────────
// 10. Настройки звонков
// ─────────────────────────────────────────────
let currentBellModalTab = "weekday"; // "weekday" | "monday" | "saturday"

function switchBellTab(tab) {
  currentBellModalTab = tab;
  renderBellSettingsInputs();
}

function openBellSettings() {
  const modal = document.getElementById("bell-modal");
  if (!modal) return;

  // Автоматически выбираем вкладку дня недели для выбранного в данный момент дня
  const activeDay = state.currentSchedule && state.currentSchedule.days ? state.currentSchedule.days[state.selectedDayIndex] : null;
  const dayType = getDayType(activeDay ? activeDay.day_info : null);
  currentBellModalTab = (dayType === "monday" || dayType === "saturday") ? dayType : "weekday";

  renderBellSettingsInputs();
  modal.classList.remove("hidden");
  if (window.lucide) lucide.createIcons();
}

function closeBellSettings() {
  document.getElementById("bell-modal")?.classList.add("hidden");
}

function renderBellSettingsInputs() {
  const container = document.getElementById("bell-inputs");
  const desc = document.getElementById("bell-tab-description");
  if (!container) return;

  // Подсветка активной вкладки дня
  ["weekday", "monday", "saturday"].forEach((tab) => {
    const btn = document.getElementById(`bell-tab-${tab}`);
    if (btn) {
      if (tab === currentBellModalTab) {
        btn.className = "flex-1 py-1.5 rounded-xl font-bold text-white bg-sky-500 shadow-sm transition-all text-center";
      } else {
        btn.className = "flex-1 py-1.5 rounded-xl text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-all text-center";
      }
    }
  });

  if (desc) {
    if (currentBellModalTab === "monday") {
      desc.textContent = "Понедельник: Линейка (08:15–08:55), пары со смещённым временем, большая перемена 12:20 – 12:50.";
    } else if (currentBellModalTab === "saturday") {
      desc.textContent = "Суббота: укороченные пары по 60 минут с 10-минутными переменами.";
    } else {
      desc.textContent = "Вторник – Пятница: стандартный график. Большая перемена: 11:35 – 12:05 (30 мин).";
    }
  }

  container.innerHTML = "";
  const list = ALL_BELLS[currentBellModalTab] || [];

  list.forEach((b) => {
    const row = document.createElement("div");
    row.className = "flex items-center justify-between gap-2 p-2.5 rounded-2xl bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 text-xs";
    row.innerHTML = `
      <span class="font-display font-bold text-slate-800 dark:text-white w-20 truncate">${b.label || `№${b.num} пара`}</span>
      <div class="flex items-center gap-1.5 flex-1 justify-end font-mono">
        <input type="time" id="bell-start-${b.num}" value="${b.startStr}"
          class="px-2 py-1 rounded-xl bg-white dark:bg-white/10 border border-slate-300 dark:border-white/15 text-slate-900 dark:text-white font-mono text-center focus:outline-none focus:border-cyan-400" />
        <span class="text-slate-400">–</span>
        <input type="time" id="bell-end-${b.num}" value="${b.endStr}"
          class="px-2 py-1 rounded-xl bg-white dark:bg-white/10 border border-slate-300 dark:border-white/15 text-slate-900 dark:text-white font-mono text-center focus:outline-none focus:border-cyan-400" />
      </div>
    `;
    container.appendChild(row);
  });
}

function saveBellSettings() {
  const currentList = ALL_BELLS[currentBellModalTab] || [];
  const updated = currentList.map((b) => {
    const startInput = document.getElementById(`bell-start-${b.num}`);
    const endInput = document.getElementById(`bell-end-${b.num}`);
    return {
      num: b.num,
      label: b.label,
      startStr: startInput ? startInput.value : b.startStr,
      endStr: endInput ? endInput.value : b.endStr,
    };
  });

  const toSave = {
    monday: currentBellModalTab === "monday" ? updated : ALL_BELLS.monday,
    weekday: currentBellModalTab === "weekday" ? updated : ALL_BELLS.weekday,
    saturday: currentBellModalTab === "saturday" ? updated : ALL_BELLS.saturday,
  };

  localStorage.setItem("my_schedule_bells_v3", JSON.stringify(toSave));
  ALL_BELLS = loadAllBellSchedules();
  closeBellSettings();
  renderDaySchedule();
  updateLiveStatusBar();
}

function resetDefaultBells() {
  localStorage.removeItem("my_schedule_bells_v3");
  ALL_BELLS = loadAllBellSchedules();
  renderBellSettingsInputs();
  renderDaySchedule();
  updateLiveStatusBar();
}

function showLoader(show) {
  const loader = document.getElementById("schedule-loader");
  if (loader) loader.classList.toggle("hidden", !show);
}

// ─────────────────────────────────────────────
// 11. Уведомления о начале пар (Web Notifications & PWA)
// ─────────────────────────────────────────────

const notifiedPairsToday = {};

function initNotificationsUI() {
  updateNotifUI();
}

function openNotificationsModal() {
  const modal = document.getElementById("notif-modal");
  if (!modal) return;
  modal.classList.remove("hidden");
  updateNotifUI();
  if (window.lucide) lucide.createIcons();
}

function closeNotificationsModal() {
  document.getElementById("notif-modal")?.classList.add("hidden");
}

function updateNotifUI() {
  const isEnabled = state.notificationsEnabled && ("Notification" in window && Notification.permission === "granted");
  const dot = document.getElementById("notif-dot");
  const icon = document.getElementById("notif-icon");
  const statusLabel = document.getElementById("notif-status-label");
  const toggleBtn = document.getElementById("notif-toggle-btn");

  if (dot) {
    dot.classList.toggle("hidden", !isEnabled);
  }

  if (icon) {
    if (isEnabled) {
      icon.className = "w-4 h-4 text-emerald-500 animate-pulse";
    } else {
      icon.className = "w-4 h-4 text-sky-500 dark:text-sky-400";
    }
  }

  if (statusLabel) {
    if (!("Notification" in window)) {
      statusLabel.textContent = "Не поддерживается браузером";
      statusLabel.className = "text-[11px] text-rose-500 font-medium";
    } else if (Notification.permission === "denied") {
      statusLabel.textContent = "Заблокировано в браузере ⚠️";
      statusLabel.className = "text-[11px] text-rose-500 font-medium";
    } else if (isEnabled) {
      statusLabel.textContent = `Включено (за ${state.notifLeadMinutes} мин до пары)`;
      statusLabel.className = "text-[11px] text-emerald-600 dark:text-emerald-400 font-medium";
    } else {
      statusLabel.textContent = "Выключено";
      statusLabel.className = "text-[11px] text-slate-500 dark:text-slate-400";
    }
  }

  if (toggleBtn) {
    if (isEnabled) {
      toggleBtn.textContent = "Отключить";
      toggleBtn.className = "px-4 py-1.5 rounded-xl font-bold text-xs bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-400 border border-rose-500/30 transition-all";
    } else {
      toggleBtn.textContent = "Включить";
      toggleBtn.className = "px-4 py-1.5 rounded-xl font-bold text-xs bg-sky-500 hover:bg-sky-600 text-white transition-all shadow-sm";
    }
  }

  // Обновляем подсветку кнопок [3, 5, 10] минут
  [3, 5, 10].forEach((mins) => {
    const btn = document.getElementById(`lead-${mins}`);
    if (btn) {
      btn.classList.toggle("active", state.notifLeadMinutes === mins);
    }
  });

  if (window.lucide) lucide.createIcons();
}

async function toggleNotificationsState() {
  if (!("Notification" in window)) {
    alert("К сожалению, этот браузер не поддерживает Push-уведомления.");
    return;
  }

  if (state.notificationsEnabled && Notification.permission === "granted") {
    state.notificationsEnabled = false;
    localStorage.setItem("my_schedule_notif_enabled", "false");
    updateNotifUI();
    return;
  }

  if (Notification.permission === "denied") {
    alert("Уведомления заблокированы сайтом!\n\nЧтобы включить:\n1. Нажми на значок настроек сайта возле URL\n2. Разреши уведомления\n3. Перезагрузи страницу");
    return;
  }

  try {
    const permission = await Notification.requestPermission();
    if (permission === "granted") {
      state.notificationsEnabled = true;
      localStorage.setItem("my_schedule_notif_enabled", "true");
      updateNotifUI();
      sendSystemNotification(
        "🔔 Уведомления успешно включены!",
        `Мы предупредим тебя за ${state.notifLeadMinutes} минут до начала каждой пары!`,
        "welcome-notif"
      );
    } else {
      state.notificationsEnabled = false;
      localStorage.setItem("my_schedule_notif_enabled", "false");
      updateNotifUI();
    }
  } catch (err) {
    console.error("Ошибка при запросе разрешения уведомлений:", err);
  }
}

function setNotifLeadTime(mins) {
  state.notifLeadMinutes = mins;
  localStorage.setItem("my_schedule_notif_lead", String(mins));
  updateNotifUI();
}

// Воспроизведение звука колокольчика через Web Audio API (кристально чистый стереозвук)
function playNotificationChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();

    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = "sine";
    osc1.frequency.setValueAtTime(587.33, ctx.currentTime);
    gain1.gain.setValueAtTime(0.25, ctx.currentTime);
    gain1.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(ctx.currentTime);
    osc1.stop(ctx.currentTime + 0.45);

    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = "sine";
    osc2.frequency.setValueAtTime(880, ctx.currentTime + 0.12);
    gain2.gain.setValueAtTime(0.3, ctx.currentTime + 0.12);
    gain2.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.7);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(ctx.currentTime + 0.12);
    osc2.stop(ctx.currentTime + 0.7);
  } catch (e) {
    console.log("Audio chime error:", e);
  }
}

async function sendSystemNotification(title, body, tag = "pair-alert") {
  // Звук
  playNotificationChime();

  // Вибрация (для мобилок)
  if ("vibrate" in navigator) {
    try {
      navigator.vibrate([200, 100, 200]);
    } catch (_) {}
  }

  if (!("Notification" in window) || Notification.permission !== "granted") {
    return;
  }

  // Через Service Worker
  if ("serviceWorker" in navigator) {
    try {
      const reg = await navigator.serviceWorker.ready;
      if (reg && reg.showNotification) {
        reg.showNotification(title, {
          body: body,
          icon: "/static/icon-192.png",
          badge: "/static/icon-192.png",
          tag: tag,
          renotify: true,
          vibrate: [200, 100, 200],
          data: { url: window.location.href }
        });
        return;
      }
    } catch (e) {
      console.warn("SW showNotification fallback:", e);
    }
  }

  // Fallback
  try {
    new Notification(title, {
      body: body,
      icon: "/static/icon-192.png",
      tag: tag
    });
  } catch (err) {
    console.error("Notification creation error:", err);
  }
}

function testNotificationAction() {
  playNotificationChime();
  if ("vibrate" in navigator) {
    try { navigator.vibrate([200, 100, 200]); } catch (_) {}
  }

  if (!("Notification" in window)) {
    alert("Этот браузер не поддерживает Notification API.");
    return;
  }

  if (Notification.permission === "granted") {
    sendSystemNotification(
      "🔔 Проверка уведомлений!",
      `Всё чётко работает! За ${state.notifLeadMinutes} мин до пары тебе прилетит такое же уведомление со звуком, кабинетом и предметом.`,
      "test-alert"
    );
  } else if (Notification.permission === "denied") {
    alert("Уведомления заблокированы сайтом! Разреши их в настройках браузера (значок замочка возле адреса).");
  } else {
    Notification.requestPermission().then((perm) => {
      updateNotifUI();
      if (perm === "granted") {
        state.notificationsEnabled = true;
        localStorage.setItem("my_schedule_notif_enabled", "true");
        updateNotifUI();
        sendSystemNotification(
          "🔔 Уведомления включены!",
          `Всё настроено! Ты будешь получать напоминания за ${state.notifLeadMinutes} минут до пары.`,
          "test-alert"
        );
      }
    });
  }
}

function checkPairNotificationAlerts(todayData) {
  if (!state.notificationsEnabled) return;
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  if (!todayData || !todayData.lessons || todayData.lessons.length === 0) return;

  const now = new Date();
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const currentSeconds = now.getSeconds();
  const nowSec = currentMinutes * 60 + currentSeconds;

  const dayStr = String(now.getDate()).padStart(2, "0");
  const monthStr = String(now.getMonth() + 1).padStart(2, "0");
  const dateKey = `${dayStr}.${monthStr}`;

  const todayBells = getBellsForDay(todayData.day_info);

  for (const bell of todayBells) {
    const matching = todayData.lessons.filter((l) => l.number === bell.num);
    if (matching.length === 0) continue;

    const startSec = bell.start * 60;
    const leadSec = state.notifLeadMinutes * 60;
    const alertWindowSec = 60;

    const notifKey = `${dateKey}_pair_${bell.num}_${bell.start}`;

    // Если время попадает в окно за N минут до пары
    if (nowSec >= (startSec - leadSec) && nowSec < (startSec - leadSec + alertWindowSec)) {
      if (!notifiedPairsToday[notifKey]) {
        notifiedPairsToday[notifKey] = true;

        let subject = "";
        let room = "";

        if (state.currentMode === "teacher") {
          subject = cleanString(matching[0].subject);
          room = cleanString(matching[0].room);
        } else {
          subject = matching.map((l) => cleanString(l.subject)).join(" / ");
          room = matching.map((l) => cleanString(l.room)).filter(Boolean).join(" / ");
        }

        const roomText = room ? ` (каб. ${room})` : "";
        const title = `🔔 До ${bell.label} осталось ${state.notifLeadMinutes} мин!`;
        const body = `${subject}${roomText}. Начало в ${bell.startStr}. Пора выдвигаться!`;

        sendSystemNotification(title, body, notifKey);
      }
    }
  }
}

// ─────────────────────────────────────────────
// 12. Защита от случайного вылета по жесту «Назад» на Android
// ─────────────────────────────────────────────
function initBackGestureGuard() {
  try {
    history.pushState({ scheduleGuard: true }, "");
  } catch (_) {}

  window.addEventListener("popstate", () => {
    // 1. Если открыто выпадающее меню выбора группы — закрываем его
    const dropdown = document.getElementById("selector-dropdown-menu");
    if (dropdown && !dropdown.classList.contains("hidden")) {
      dropdown.classList.add("hidden");
      document.getElementById("selector-arrow")?.classList.remove("rotate-180");
      try { history.pushState({ scheduleGuard: true }, ""); } catch (_) {}
      return;
    }

    // 2. Если открыта модалка звонков или уведомлений — закрываем её
    const bellModal = document.getElementById("bell-modal");
    if (bellModal && !bellModal.classList.contains("hidden")) {
      closeBellSettings();
      try { history.pushState({ scheduleGuard: true }, ""); } catch (_) {}
      return;
    }

    const notifModal = document.getElementById("notif-modal");
    if (notifModal && !notifModal.classList.contains("hidden")) {
      closeNotificationsModal();
      try { history.pushState({ scheduleGuard: true }, ""); } catch (_) {}
      return;
    }

    // 3. Если выбран другой день (не сегодня) — возвращаемся на сегодняшний день
    if (state.currentSchedule && state.currentSchedule.days) {
      const now = new Date();
      const prefix = `${String(now.getDate()).padStart(2, "0")}.${String(now.getMonth() + 1).padStart(2, "0")}`;
      const todayIdx = state.currentSchedule.days.findIndex((d) => d.day_info.includes(prefix));
      if (todayIdx !== -1 && state.selectedDayIndex !== todayIdx) {
        const dir = todayIdx > state.selectedDayIndex ? "next" : "prev";
        state.selectedDayIndex = todayIdx;
        updateActiveDayPill();
        renderDaySchedule(dir);
        try { history.pushState({ scheduleGuard: true }, ""); } catch (_) {}
        return;
      }
    }

    // Если всё уже закрыто и мы на сегодняшнем дне — возвращаем страховку
    // (чтобы случайный свайп от края не выкидывал мгновенно из приложения)
    try { history.pushState({ scheduleGuard: true }, ""); } catch (_) {}
  });
}
