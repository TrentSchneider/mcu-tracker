const APP_VERSION = "v47";
const DB_NAME = "mcu-tracker";
const DB_VERSION = 3;
const STORE = "progress";
const SETTINGS_STORE = "settings";
const SETTINGS_KEY = "ui";
const CONTENT_TYPES = ["movie", "show", "oneshot", "special"];
const LEGACY_CONTENT_TYPES = ["movie", "show"];
const TYPE_FILTER_VERSION = 2;
const TYPE_LABELS = {
  movie: "Movie",
  show: "Show",
  oneshot: "One-Shot",
  special: "Special"
};

console.info(`[MCU Tracker] ${APP_VERSION}`);

const state = {
  type: [...CONTENT_TYPES],
  status: ["unwatched", "in-progress", "watched"],
  search: "",
  sort: "release",
  filtersOpen: false,
  includeLegacy: true,
  includeUnreleased: true,
  badgeEnabled: false,
  badgeMode: "completed",
  showReleaseToday: true,
  lastBannerDate: "",
  calendarExported: [],
  progress: new Map(),
  expandedSeasons: new Set(),
  manualCompleted: new Set()
};

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      if (!db.objectStoreNames.contains(SETTINGS_STORE))
        db.createObjectStore(SETTINGS_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getAllProgress() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly"),
      store = tx.objectStore(STORE),
      req = store.openCursor();
    const map = new Map();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve(map);
        return;
      }
      const value = cursor.value;
      // v2 stored completed items as true. Preserve those as watched during migration.
      const status =
        value === true
          ? "watched"
          : typeof value === "object" && value
            ? value.status
            : value || "unwatched";
      if (status !== "unwatched") map.set(cursor.key, status);
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

async function setProgress(key, status) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite"),
      store = tx.objectStore(STORE);
    if (status === "unwatched") store.delete(key);
    else store.put(status, key);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

async function clearProgress() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).clear();
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

async function getSettings() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SETTINGS_STORE, "readonly");
    const req = tx.objectStore(SETTINGS_STORE).get(SETTINGS_KEY);
    req.onsuccess = () => resolve(req.result || {});
    req.onerror = () => reject(req.error);
  });
}
async function saveSettings() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SETTINGS_STORE, "readwrite");
    tx.objectStore(SETTINGS_STORE).put(
      {
        type: state.type,
        typeFilterVersion: TYPE_FILTER_VERSION,
        status: state.status,
        sort: state.sort,
        filtersOpen: state.filtersOpen,
        includeLegacy: state.includeLegacy,
        includeUnreleased: state.includeUnreleased,
        badgeEnabled: state.badgeEnabled,
        badgeMode: state.badgeMode,
        showReleaseToday: state.showReleaseToday,
        lastBannerDate: state.lastBannerDate,
        calendarExported: state.calendarExported,
        manualCompleted: [...state.manualCompleted]
      },
      SETTINGS_KEY
    );
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

function setFiltersToggle(open) {
  state.filtersOpen = open;
  const toggle = document.getElementById("filtersToggle");
  const panel = document.getElementById("filtersPanel");
  if (toggle) toggle.setAttribute("aria-expanded", String(open));
  if (panel) panel.classList.toggle("is-open", open);
  updateFilterUI();
}
function setupFiltersToggle() {
  const toggle = document.getElementById("filtersToggle");
  if (!toggle) return;
  toggle.addEventListener("click", () => {
    setFiltersToggle(!state.filtersOpen);
    saveSettings();
  });
}

function itemStatus(id) {
  return state.progress.get(id) || "unwatched";
}

function typeLabel(type) {
  return TYPE_LABELS[type] || type;
}

function imdbUrl(item) {
  if (item.imdbId && /^tt\d{7,}$/.test(item.imdbId)) {
    const titleUrl = `https://www.imdb.com/title/${item.imdbId}/`;
    if (item.type === "show" && item.imdbSeason !== undefined) {
      if (Number.isInteger(item.imdbSeason) && item.imdbSeason > 0) {
        return `${titleUrl}episodes/?season=${item.imdbSeason}`;
      }
      console.warn(`[MCU Tracker] Invalid IMDb season for ${item.id}`);
    }
    return titleUrl;
  }
  if (item.imdbId) console.warn(`[MCU Tracker] Invalid IMDb ID for ${item.id}`);
  const title = item.type === "show"
    ? item.title.replace(/\s+—\s+Season \d+$/i, "")
    : item.title;
  const query = item.type === "show" ? `${title} Marvel` : `${title} ${item.year}`;
  return `https://www.imdb.com/find/?q=${encodeURIComponent(query)}`;
}

function restoreTypeFilters(settings) {
  const savedType = settings.type;
  if (!Array.isArray(savedType))
    return savedType === "movie" || savedType === "show"
      ? [savedType]
      : [...CONTENT_TYPES];

  const legacyAllTypes =
    Number(settings.typeFilterVersion || 1) < TYPE_FILTER_VERSION &&
    savedType.length === LEGACY_CONTENT_TYPES.length &&
    LEGACY_CONTENT_TYPES.every(type => savedType.includes(type));
  return legacyAllTypes
    ? [...CONTENT_TYPES]
    : CONTENT_TYPES.filter(type => savedType.includes(type));
}

function localDateString(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")
  ].join("-");
}

function isReleased(item, today = new Date()) {
  return item.releaseDate <= localDateString(today);
}

function releasedToday(today = new Date()) {
  const date = localDateString(today);
  return includedItems()
    .filter(item => item.releaseDate === date)
    .sort((a, b) => a.order - b.order);
}

function releaseTitles(items) {
  return items.map(item => item.title).join(", ");
}

function renderReleaseToday() {
  const items = state.showReleaseToday ? releasedToday() : [];
  const button = document.getElementById("releasedTodayBtn");
  const list = document.getElementById("releasedTodayList");
  const count = document.getElementById("releasedTodayCount");
  if (button) button.hidden = items.length === 0;
  if (count) count.textContent = String(items.length);
  if (list) {
    list.innerHTML = items
      .map(
        item =>
          `<li><button class="released-today-item" type="button" data-item-id="${item.id}"><strong>${escapeHTML(item.title)}</strong><small>${escapeHTML(typeLabel(item.type))} · ${escapeHTML(item.phaseLabel || `Phase ${item.phase}`)}</small></button></li>`
      )
      .join("");
    list
      .querySelectorAll(".released-today-item")
      .forEach(btn =>
        btn.addEventListener("click", () => {
          closeReleaseModal();
          jumpToItem(btn.dataset.itemId);
        })
      );
  }
}

function closeReleaseModal() {
  const modal = document.getElementById("releasedTodayModal");
  if (modal) modal.hidden = true;
}

function hideReleaseBanner() {
  const banner = document.getElementById("releaseBanner");
  if (banner) banner.hidden = true;
}

// Shows the banner once per release day.
function maybeShowReleaseBanner(today = new Date()) {
  const date = localDateString(today);
  const items = releasedToday(today);
  if (!state.showReleaseToday || !items.length) {
    hideReleaseBanner();
    return;
  }
  if (state.lastBannerDate === date) return;
  const text = document.getElementById("releaseBannerText");
  const banner = document.getElementById("releaseBanner");
  if (!text || !banner) return;
  text.textContent = `Released today: ${releaseTitles(items)}`;
  banner.hidden = false;
  state.lastBannerDate = date;
  saveSettings().catch(error =>
    console.error("[MCU Tracker] Could not save banner state", error)
  );
}

function icsEscape(text) {
  return String(text).replace(/[\\;,]/g, "\\$&").replace(/\n/g, "\\n");
}

function upcomingItems(now = new Date()) {
  const today = localDateString(now);
  return includedItems()
    .filter(item => item.releaseDate >= today)
    .sort((a, b) => a.releaseDate.localeCompare(b.releaseDate) || a.order - b.order);
}

function buildReleaseCalendar(ids, cancel = false, now = new Date()) {
  const today = localDateString(now);
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//MCU Tracker//Releases//EN",
    "CALSCALE:GREGORIAN",
    `METHOD:${cancel ? "CANCEL" : "PUBLISH"}`,
    "X-WR-CALNAME:MCU Tracker"
  ];
  const selected = new Set(ids);
  MCU_ITEMS.filter(item => selected.has(item.id))
    .filter(item => cancel || item.releaseDate >= today)
    .sort((a, b) => a.releaseDate.localeCompare(b.releaseDate) || a.order - b.order)
    .forEach(item => {
      const day = item.releaseDate.replace(/-/g, "");
      lines.push(
        "BEGIN:VEVENT",
        `UID:${item.id}@mcu-tracker`,
        `DTSTAMP:${stamp}`,
        `SEQUENCE:${now.getTime() / 1000 | 0}`,
        `DTSTART:${day}T090000`,
        `DTEND:${day}T093000`,
        `SUMMARY:${icsEscape(`${item.title} releases`)}`,
        `STATUS:${cancel ? "CANCELLED" : "CONFIRMED"}`
      );
      if (!cancel)
        lines.push(
          "BEGIN:VALARM",
          "ACTION:DISPLAY",
          `DESCRIPTION:${icsEscape(`${item.title} releases today`)}`,
          "TRIGGER:PT0S",
          "END:VALARM"
        );
      lines.push("END:VEVENT");
    });
  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}

function downloadReleaseCalendar(ids, cancel) {
  const blob = new Blob([buildReleaseCalendar(ids, cancel)], {
    type: "text/calendar;charset=utf-8"
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = cancel ? "mcu-releases-cancel.ics" : "mcu-releases.ics";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function renderCalendarList() {
  const list = document.getElementById("calendarList");
  if (!list) return;
  const upcoming = upcomingItems();
  const exported = new Set(state.calendarExported);
  list.innerHTML = upcoming.length
    ? upcoming
        .map(
          item =>
            `<li><label><input type="checkbox" value="${item.id}"${exported.has(item.id) ? " checked" : ""} /><span><strong>${escapeHTML(item.title)}</strong><small>${item.releaseDate}${exported.has(item.id) ? " · added" : ""}</small></span></label></li>`
        )
        .join("")
    : `<li class="continue-empty">No upcoming releases.</li>`;
}

function selectedCalendarIds() {
  const list = document.getElementById("calendarList");
  return [...list.querySelectorAll("input:checked")].map(input => input.value);
}

async function exportCalendar(cancel) {
  const ids = cancel ? state.calendarExported.slice() : selectedCalendarIds();
  if (!ids.length) return;
  downloadReleaseCalendar(ids, cancel);
  const previous = state.calendarExported;
  state.calendarExported = cancel
    ? []
    : [...new Set([...previous, ...ids])];
  try {
    await saveSettings();
  } catch (error) {
    console.error("[MCU Tracker] Could not save calendar selection", error);
    state.calendarExported = previous;
  }
  renderCalendarList();
}

function seasonEpisodeStates(item) {
  const count = Number(item.episodeCount || 0);
  const states = [];
  for (let i = 1; i <= count; i++)
    states.push(itemStatus(`${item.id}:ep:${i}`));
  return states;
}

function episodeSummary(item) {
  const states = seasonEpisodeStates(item);
  if (!states.length) return null;
  const watched = states.filter(s => s === "watched").length;
  const inProgress = states.filter(s => s === "in-progress").length;
  const tracked = states.filter(s => s !== "unwatched").length;
  return { count: states.length, watched, inProgress, tracked };
}

function derivedSeasonStatus(item) {
  const explicit = itemStatus(item.id);
  const summary = episodeSummary(item);
  if (!summary || summary.tracked === 0) return explicit;
  if (state.manualCompleted.has(item.id) && explicit === "watched")
    return "watched";
  if (summary.watched === summary.count) return "watched";
  return "in-progress";
}

function statusForDisplay(item) {
  if (!isReleased(item)) return "unwatched";
  return item.type === "show" ? derivedSeasonStatus(item) : itemStatus(item.id);
}

function includedItems() {
  return MCU_ITEMS.filter(
    item => state.includeLegacy || item.phaseLabel !== "Legacy"
  );
}

function filteredItems({ ignoreStatus = false } = {}) {
  const filtered = includedItems().filter(item => {
    if (!state.includeUnreleased && !isReleased(item)) return false;
    const typeOK = state.type.includes(item.type);
    const itemState = statusForDisplay(item);
    const statusOK = ignoreStatus || state.status.includes(itemState);
    const q = state.search.trim().toLowerCase();
    const searchOK =
      !q ||
      `${item.title} ${item.year} ${item.phaseLabel || `phase ${item.phase}`} ${typeLabel(item.type)}`
        .toLowerCase()
        .includes(q);
    return typeOK && statusOK && searchOK;
  });
  const key =
    state.sort === "story"
      ? "storyOrder"
      : state.sort === "phase"
        ? "phaseOrder"
        : "releaseDate";
  return filtered.sort((a, b) => {
    const av = a[key],
      bv = b[key];
    if (av < bv) return -1;
    if (av > bv) return 1;
    return a.order - b.order;
  });
}

let badgeUpdate = Promise.resolve();

function supportsAppBadging() {
  return typeof navigator.setAppBadge === "function" &&
    typeof navigator.clearAppBadge === "function";
}

function needsBadgePermission() {
  const isAppleMobile = /iPad|iPhone|iPod/.test(navigator.platform) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return isAppleMobile && window.Notification && Notification.permission === "default";
}

async function requestBadgePermission() {
  if (!needsBadgePermission()) return;
  try {
    await Notification.requestPermission();
  } catch (error) {
    console.error("[MCU Tracker] Could not request notification permission", error);
  }
}

// iOS only allows the permission prompt from a user gesture, so retry on the
// next tap when the badge is enabled but permission was never granted.
function setupBadgePermissionRetry() {
  const retry = async () => {
    if (!state.badgeEnabled || !needsBadgePermission()) return;
    await requestBadgePermission();
    updateAppBadge(filteredItems());
  };
  document.addEventListener("click", retry);
}

function updateAppBadge(items) {
  if (!supportsAppBadging()) return;
  const released = items.filter(item => isReleased(item));
  const done = released.filter(item => statusForDisplay(item) === "watched").length;
  const value = !state.badgeEnabled
    ? 0
    : state.badgeMode === "completed"
    ? done
    : state.badgeMode === "remaining"
      ? released.length - done
      : state.badgeMode === "percentage" && released.length
        ? Math.round((done / released.length) * 100)
        : 0;
  badgeUpdate = badgeUpdate
    .then(() => value ? navigator.setAppBadge(value) : navigator.clearAppBadge())
    .catch(error => console.error("[MCU Tracker] Could not update app badge", error));
}

function updateFilterUI() {
  document
    .querySelectorAll(".filter")
    .forEach(b =>
      b.classList.toggle("active", state.type.includes(b.dataset.type))
    );
  document
    .querySelectorAll(".status-filter")
    .forEach(b =>
      b.classList.toggle("active", state.status.includes(b.dataset.status))
    );
  const typeAll = document.querySelector('.filter[data-type="all"]');
  const statusAll = document.querySelector('.status-filter[data-status="all"]');
  if (typeAll)
    typeAll.classList.toggle("active", state.type.length === CONTENT_TYPES.length);
  if (statusAll)
    statusAll.classList.toggle("active", state.status.length === 3);
  const typeEmpty = state.type.length === 0;
  const statusEmpty = state.status.length === 0;
  document
    .querySelector(".segmented.type-group")
    ?.classList.toggle("filter-empty", typeEmpty);
  document
    .querySelector(".segmented.status-group")
    ?.classList.toggle("filter-empty", statusEmpty);
  const toggle = document.getElementById("filtersToggle");
  const active =
    state.type.length !== CONTENT_TYPES.length || state.status.length !== 3;
  const invalid = typeEmpty || statusEmpty;
  if (toggle) {
    toggle.classList.toggle("filters-active", active && !invalid);
    toggle.classList.toggle("filters-invalid", invalid && !state.filtersOpen);
  }
}

function statusIcon(status) {
  if (status === "watched") return "✓";
  if (status === "in-progress") return "◐";
  return "";
}
function statusLabel(status) {
  return status === "watched"
    ? "Watched"
    : status === "in-progress"
      ? "In progress"
      : "Unwatched";
}
function episodeTitle(item, index) {
  const titles = window.MCU_EPISODE_TITLES?.[item.id];
  return titles?.[index - 1] || `Episode ${index}`;
}
function nextEpisodeNumber(item) {
  const summary = episodeSummary(item);
  if (!summary) return null;
  for (let i = 1; i <= summary.count; i++) {
    if (itemStatus(`${item.id}:ep:${i}`) !== "watched") return i;
  }
  return null;
}

function escapeHTML(s) {
  return String(s).replace(
    /[&<>"']/g,
    c =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
      })[c]
  );
}

function buildEpisodeRows(item) {
  const count = item.episodeCount || 0;
  const released = isReleased(item);
  let html = "";
  for (let i = 1; i <= count; i++) {
    const key = `${item.id}:ep:${i}`;
    const status = released ? itemStatus(key) : "unwatched";
    const label = released
      ? `${statusLabel(status)} — click to change`
      : "Unavailable until release";
    html += `<div class="episode-row ${status}">
      <button class="episode-status" type="button" data-episode-key="${key}" data-status="${status}" aria-label="${escapeHTML(label)}: ${escapeHTML(episodeTitle(item, i))}" title="${label}"${released ? "" : " disabled"}>
        <span>${statusIcon(status)}</span>
      </button>
      <span class="episode-number">${String(i).padStart(2, "0")}</span>
      <span class="episode-title">${escapeHTML(episodeTitle(item, i))}</span>
    </div>`;
  }
  return html;
}

function cycleStatus(current) {
  return current === "unwatched"
    ? "in-progress"
    : current === "in-progress"
      ? "watched"
      : "unwatched";
}

async function handleItemStatus(item) {
  if (!isReleased(item)) return;
  const current = statusForDisplay(item);
  const next = cycleStatus(current);
  if (next === "watched") state.manualCompleted.add(item.id);
  else state.manualCompleted.delete(item.id);
  state.progress.set(item.id, next);
  await setProgress(item.id, next);
  await saveSettings();
  updateStats();
  render();
}

async function handleEpisodeStatus(item, episodeKey) {
  if (!isReleased(item)) return;
  const current = itemStatus(episodeKey);
  const next = cycleStatus(current);
  // Once an episode is explicitly touched, episode-level tracking takes precedence over a prior manual season completion.
  state.manualCompleted.delete(item.id);
  if (itemStatus(item.id) === "watched") {
    state.progress.set(item.id, "in-progress");
    await setProgress(item.id, "in-progress");
  }
  if (next === "unwatched") state.progress.delete(episodeKey);
  else state.progress.set(episodeKey, next);

  await setProgress(episodeKey, next);

  // Episode activity automatically starts the season unless it has been manually completed.
  const explicit = state.progress.get(item.id);
  const episodeStates = seasonEpisodeStates(item);
  const allWatched =
    episodeStates.length > 0 && episodeStates.every(s => s === "watched");
  if (allWatched) {
    state.progress.set(item.id, "watched");
    await setProgress(item.id, "watched");
  } else if (
    explicit !== "watched" &&
    episodeStates.some(s => s !== "unwatched")
  ) {
    state.progress.set(item.id, "in-progress");
    await setProgress(item.id, "in-progress");
  }
  await saveSettings();
  updateStats();
  render();
}

function render() {
  const list = document.getElementById("list");
  const empty = document.getElementById("empty");
  const visible = filteredItems();
  updateProgress(filteredItems({ ignoreStatus: true }));
  updateAppBadge(visible);
  list.innerHTML = "";
  visible.forEach(item => {
    const row = document.createElement("article");
    const released = isReleased(item);
    const status = statusForDisplay(item);
    const expanded = state.expandedSeasons.has(item.id);
    row.dataset.itemId = item.id;
    row.className = `item status-${status}${expanded ? " episodes-expanded" : ""}`;
    const summary = item.type === "show" ? episodeSummary(item) : null;
    const hasEpisodes = item.type === "show" && item.episodeCount > 0;
    const episodeMeta =
      released && summary && summary.tracked > 0
        ? `${summary.watched} / ${summary.count} episodes tracked`
        : summary
          ? `${summary.count} episodes`
          : "";
    const continueMeta =
      released && summary && summary.tracked > 0 && status !== "watched"
        ? ` · Episode ${nextEpisodeNumber(item)} next`
        : "";
    const actionLabel = released
      ? `${statusLabel(status)} — click to change`
      : "Unavailable until release";
    const imdbLink = imdbUrl(item);
    const imdbSearch = imdbLink.startsWith("https://www.imdb.com/find/");
    const imdbLabel = imdbSearch
      ? `Search IMDb for ${item.title}`
      : `View ${item.title} on IMDb`;

    row.innerHTML = `
      <div class="item-main">
        <div class="title-line">
          <div class="title">${escapeHTML(item.title)}</div>
          <span class="badge ${item.type}">${escapeHTML(typeLabel(item.type))}</span>
        </div>
        <div class="meta">
          <span>${item.year}</span>
          <span>${escapeHTML(item.phaseLabel || `Phase ${item.phase}`)}</span>
          <span class="${released ? "" : "upcoming"}">${released ? "Released" : "Upcoming"}</span>
          ${hasEpisodes && summary ? `<span class="episode-meta">${episodeMeta}${continueMeta}</span>` : ""}
        </div>
        <a class="imdb-link" href="${escapeHTML(imdbLink)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHTML(imdbLabel)} (opens in a new tab; internet required)" title="Opens IMDb in a new tab; internet required">${imdbSearch ? "Search IMDb" : "IMDb"} <span aria-hidden="true">↗</span></a>
        ${
          hasEpisodes
            ? `<button class="episodes-toggle" type="button" aria-expanded="${expanded}" aria-controls="episodes-${item.id}"><span>Episodes</span><span class="episodes-chevron" aria-hidden="true">⌄</span></button>
        <div id="episodes-${item.id}" class="episodes-drawer ${expanded ? "is-open" : ""}">${buildEpisodeRows(item)}</div>`
            : ""
        }
      </div>
      <div class="item-action">
        <button class="status-button ${status}" type="button" aria-label="${actionLabel}" title="${actionLabel}"${released ? "" : " disabled"}><span>${statusIcon(status)}</span></button>
      </div>`;

    row
      .querySelector(".status-button")
      .addEventListener("click", () => handleItemStatus(item));
    if (hasEpisodes) {
      row.querySelector(".episodes-toggle").addEventListener("click", () => {
        if (state.expandedSeasons.has(item.id))
          state.expandedSeasons.delete(item.id);
        else state.expandedSeasons.add(item.id);
        render();
      });
      row
        .querySelectorAll(".episode-status")
        .forEach(btn =>
          btn.addEventListener("click", () =>
            handleEpisodeStatus(item, btn.dataset.episodeKey)
          )
        );
    }
    list.appendChild(row);
  });
  empty.hidden = visible.length !== 0;
  const visibleCount = document.getElementById("visibleCount");
  if (visibleCount) visibleCount.textContent = String(visible.length);
}

function updateProgress(items) {
  const released = items.filter(item => isReleased(item));
  const total = released.length;
  const done = released.filter(
    item => statusForDisplay(item) === "watched"
  ).length;
  const inProgress = released.filter(
    item => statusForDisplay(item) === "in-progress"
  ).length;
  const pct = total ? (done / total) * 100 : 0;
  document.getElementById("progressText").textContent = `${done} / ${total}`;
  document.getElementById("percentText").textContent = `${Math.round(pct)}%`;
  document.getElementById("remainingText").textContent =
    `${total - done} remaining`;
  document.getElementById("progressBar").style.width = pct + "%";
  const inProgressEl = document.getElementById("inProgressCount");
  if (inProgressEl)
    inProgressEl.textContent = inProgress
      ? `${inProgress} in progress`
      : "None in progress";
}

function updateStats() {
  updateProgress(filteredItems({ ignoreStatus: true }));
  renderContinueWatching();
  renderReleaseToday();
}

function renderContinueWatching() {
  const items = includedItems().filter(
    item => isReleased(item) && statusForDisplay(item) === "in-progress"
  );
  const countEl = document.getElementById("continueCount");
  const popover = document.getElementById("continuePopover");
  const button = document.getElementById("continueWatchingBtn");
  if (countEl) countEl.textContent = String(items.length);
  if (button) button.disabled = items.length === 0;
  if (!popover) return;
  popover.innerHTML = items.length
    ? items
        .map(item => {
          const summary = item.type === "show" ? episodeSummary(item) : null;
          const detail =
            summary && summary.tracked > 0
              ? `Episode ${nextEpisodeNumber(item)} of ${summary.count} next`
              : item.type === "show"
                ? "Season in progress"
                : `${typeLabel(item.type)} in progress`;
          return `<button class="continue-item" type="button" data-item-id="${item.id}"><span class="continue-status">◐</span><span><strong>${escapeHTML(item.title)}</strong><small>${detail}</small></span></button>`;
        })
        .join("")
    : `<div class="continue-empty">Nothing in progress yet.</div>`;
  popover
    .querySelectorAll(".continue-item")
    .forEach(btn =>
      btn.addEventListener("click", () => jumpToItem(btn.dataset.itemId))
    );
}

function scheduleReleaseRefresh() {
  const now = new Date();
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  setTimeout(() => {
    updateStats();
    render();
    maybeShowReleaseBanner();
    scheduleReleaseRefresh();
  }, midnight - now);
}

function jumpToItem(id) {
  const item = MCU_ITEMS.find(x => x.id === id);
  if (!item) return;
  state.type = [...CONTENT_TYPES];
  state.status = ["unwatched", "in-progress", "watched"];
  state.search = "";
  const s = document.getElementById("search"),
    d = document.getElementById("searchDesktop");
  if (s) s.value = "";
  if (d) d.value = "";
  updateFilterUI();
  render();
  const row = document.querySelector(`.item[data-item-id="${CSS.escape(id)}"]`);
  if (row) {
    if (
      item.type === "show" &&
      statusForDisplay(item) === "in-progress" &&
      episodeSummary(item)?.tracked
    )
      state.expandedSeasons.add(item.id);
    render();
    const target = document.querySelector(
      `.item[data-item-id="${CSS.escape(id)}"]`
    );
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
    target?.classList.add("jump-highlight");
    setTimeout(() => target?.classList.remove("jump-highlight"), 1100);
  }
  document.getElementById("continuePopover")?.classList.remove("is-open");
}

function setupContinueWatching() {
  const btn = document.getElementById("continueWatchingBtn");
  const pop = document.getElementById("continuePopover");
  if (!btn || !pop) return;
  btn.addEventListener("click", () => {
    if (btn.disabled) return;
    pop.classList.toggle("is-open");
  });
  document.addEventListener("click", e => {
    if (!btn.parentElement.contains(e.target)) pop.classList.remove("is-open");
  });
}

function setupSettingsMenu() {
  const toggle = document.getElementById("settingsToggle");
  const menu = document.getElementById("settingsMenu");
  const reset = document.getElementById("resetBtn");
  const includeLegacy = document.getElementById("includeLegacy");
  const includeUnreleased = document.getElementById("includeUnreleased");
  const badgeEnabled = document.getElementById("badgeEnabled");
  const badgeOptions = document.getElementById("badgeOptions");
  const badgeMode = document.getElementById("badgeMode");
  const openCalendar = document.getElementById("openCalendar");
  const showReleaseToday = document.getElementById("showReleaseToday");
  const legacyInfo = document.getElementById("legacyInfo");
  const legacyInfoText = document.getElementById("legacyInfoText");
  if (!toggle || !menu || !reset || !includeLegacy || !includeUnreleased || !badgeEnabled || !badgeOptions || !badgeMode || !openCalendar || !showReleaseToday || !legacyInfo || !legacyInfoText)
    return;

  let infoPinned = false;
  const setInfoOpen = open => {
    legacyInfo.setAttribute("aria-expanded", String(open));
    legacyInfoText.hidden = !open;
  };

  const setOpen = open => {
    toggle.setAttribute("aria-expanded", String(open));
    menu.hidden = !open;
    if (!open) {
      infoPinned = false;
      setInfoOpen(false);
    }
  };

  legacyInfo.parentElement.addEventListener("pointerenter", event => {
    if (event.pointerType === "mouse") setInfoOpen(true);
  });
  legacyInfo.parentElement.addEventListener("pointerleave", event => {
    if (event.pointerType === "mouse" && !infoPinned) setInfoOpen(false);
  });
  legacyInfo.addEventListener("click", () => {
    infoPinned = !infoPinned;
    setInfoOpen(infoPinned);
  });
  toggle.addEventListener("click", () => {
    setOpen(menu.hidden);
  });
  document.addEventListener("click", event => {
    if (!menu.contains(event.target) && !toggle.contains(event.target))
      setOpen(false);
    else if (!legacyInfo.parentElement.contains(event.target)) {
      infoPinned = false;
      setInfoOpen(false);
    }
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !menu.hidden) {
      if (!legacyInfoText.hidden) {
        infoPinned = false;
        setInfoOpen(false);
        legacyInfo.focus();
      } else {
        setOpen(false);
        toggle.focus();
      }
    }
  });
  includeLegacy.addEventListener("change", async () => {
    const previous = state.includeLegacy;
    state.includeLegacy = includeLegacy.checked;
    includeLegacy.disabled = true;
    updateStats();
    render();
    try {
      await saveSettings();
    } catch (error) {
      console.error("[MCU Tracker] Could not save Legacy setting", error);
      state.includeLegacy = previous;
      includeLegacy.checked = previous;
      updateStats();
      render();
      alert("Could not save the Legacy setting. Please try again.");
    } finally {
      includeLegacy.disabled = false;
    }
  });
  includeUnreleased.addEventListener("change", async () => {
    const previous = state.includeUnreleased;
    state.includeUnreleased = includeUnreleased.checked;
    includeUnreleased.disabled = true;
    render();
    try {
      await saveSettings();
    } catch (error) {
      console.error("[MCU Tracker] Could not save unreleased visibility setting", error);
      state.includeUnreleased = previous;
      includeUnreleased.checked = previous;
      render();
      alert("Could not save the unreleased visibility setting. Please try again.");
    } finally {
      includeUnreleased.disabled = false;
    }
  });
  const saveBadgeSetting = async (enabled, mode) => {
    const previousEnabled = state.badgeEnabled;
    const previousMode = state.badgeMode;
    state.badgeEnabled = enabled;
    state.badgeMode = mode;
    badgeOptions.hidden = !enabled;
    badgeEnabled.disabled = true;
    badgeMode.disabled = true;
    if (enabled && !previousEnabled) await requestBadgePermission();
    try {
      await saveSettings();
      updateAppBadge(filteredItems());
    } catch (error) {
      console.error("[MCU Tracker] Could not save badge setting", error);
      state.badgeEnabled = previousEnabled;
      state.badgeMode = previousMode;
      badgeEnabled.checked = previousEnabled;
      badgeOptions.hidden = !previousEnabled;
      badgeMode.value = previousMode;
      updateAppBadge(filteredItems());
      alert("Could not save the badge setting. Please try again.");
    } finally {
      badgeEnabled.disabled = false;
      badgeMode.disabled = false;
    }
  };
  badgeEnabled.addEventListener("change", () =>
    saveBadgeSetting(badgeEnabled.checked, state.badgeMode)
  );
  badgeMode.addEventListener("change", () =>
    saveBadgeSetting(state.badgeEnabled, badgeMode.value)
  );
  openCalendar.addEventListener("click", () => {
    setOpen(false);
    document.getElementById("calendarIntro").hidden = false;
    document.getElementById("calendarSelection").hidden = true;
    document.getElementById("calendarModal").hidden = false;
    document.getElementById("calendarClose").focus();
  });
  showReleaseToday.addEventListener("change", async () => {
    const previous = state.showReleaseToday;
    state.showReleaseToday = showReleaseToday.checked;
    showReleaseToday.disabled = true;
    try {
      await saveSettings();
      if (!state.showReleaseToday) hideReleaseBanner();
      renderReleaseToday();
      maybeShowReleaseBanner();
    } catch (error) {
      console.error("[MCU Tracker] Could not save release banner setting", error);
      state.showReleaseToday = previous;
      showReleaseToday.checked = previous;
      renderReleaseToday();
      alert("Could not save the setting. Please try again.");
    } finally {
      showReleaseToday.disabled = false;
    }
  });
  reset.addEventListener("click", async () => {
    setOpen(false);
    if (
      confirm("Reset all MCU progress in this browser? This cannot be undone.")
    ) {
      await clearProgress();
      state.progress.clear();
      state.manualCompleted.clear();
      await saveSettings();
      updateStats();
      render();
    }
  });
}

function bindSearch(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener("input", e => {
    state.search = e.target.value;
    const other =
      id === "search"
        ? document.getElementById("searchDesktop")
        : document.getElementById("search");
    if (other && other.value !== state.search) other.value = state.search;
    render();
  });
}

document.querySelectorAll(".filter").forEach(btn =>
  btn.addEventListener("click", () => {
    const value = btn.dataset.type;
    if (value === "all") {
      if (state.type.length !== CONTENT_TYPES.length)
        state.type = [...CONTENT_TYPES];
      else return;
    } else
      state.type = state.type.includes(value)
        ? state.type.filter(v => v !== value)
        : [...state.type, value];
    updateFilterUI();
    render();
    saveSettings();
  })
);
document.querySelectorAll(".status-filter").forEach(btn =>
  btn.addEventListener("click", () => {
    const value = btn.dataset.status;
    if (value === "all") {
      if (state.status.length !== 3)
        state.status = ["unwatched", "in-progress", "watched"];
      else return;
    } else
      state.status = state.status.includes(value)
        ? state.status.filter(v => v !== value)
        : [...state.status, value];
    updateFilterUI();
    render();
    saveSettings();
  })
);
bindSearch("search");
bindSearch("searchDesktop");
document.getElementById("sort").addEventListener("change", e => {
  state.sort = e.target.value;
  render();
  saveSettings();
});

function setupReleaseToday() {
  const button = document.getElementById("releasedTodayBtn");
  const modal = document.getElementById("releasedTodayModal");
  const close = document.getElementById("releasedTodayClose");
  const bannerClose = document.getElementById("releaseBannerClose");
  if (!button || !modal || !close || !bannerClose) return;
  button.addEventListener("click", () => {
    modal.hidden = false;
    close.focus();
  });
  close.addEventListener("click", closeReleaseModal);
  modal.addEventListener("click", event => {
    if (event.target === modal) closeReleaseModal();
  });
  bannerClose.addEventListener("click", hideReleaseBanner);
  const calModal = document.getElementById("calendarModal");
  const calClose = () => {
    calModal.hidden = true;
    document.getElementById("settingsToggle").focus();
  };
  document.getElementById("calendarClose").addEventListener("click", calClose);
  calModal.addEventListener("click", event => {
    if (event.target === calModal) calClose();
  });
  document.getElementById("chooseCalendar").addEventListener("click", () => {
    renderCalendarList();
    document.getElementById("calendarIntro").hidden = true;
    document.getElementById("calendarSelection").hidden = false;
    document.getElementById("calendarAll").focus();
  });
  document.getElementById("calendarAdd").addEventListener("click", () => exportCalendar(false));
  document.getElementById("calendarCancel").addEventListener("click", () => exportCalendar(true));
  document.getElementById("calendarAll").addEventListener("click", () =>
    document.querySelectorAll("#calendarList input").forEach(i => (i.checked = true))
  );
  document.getElementById("calendarNone").addEventListener("click", () =>
    document.querySelectorAll("#calendarList input").forEach(i => (i.checked = false))
  );
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !modal.hidden) closeReleaseModal();
    if (event.key === "Escape" && !calModal.hidden) calClose();
  });
}

setupFiltersToggle();
setupContinueWatching();
setupReleaseToday();
setupSettingsMenu();
setupBadgePermissionRetry();

(async () => {
  const [progress, settings] = await Promise.all([
    getAllProgress(),
    getSettings()
  ]);
  state.progress = progress;
  const savedStatus = settings.status;
  state.type = restoreTypeFilters(settings);
  state.status = Array.isArray(savedStatus)
    ? savedStatus
    : savedStatus === "watched" || savedStatus === "checked"
      ? ["watched"]
      : savedStatus === "unwatched" || savedStatus === "unchecked"
        ? ["unwatched"]
        : savedStatus === "in-progress"
          ? ["in-progress"]
          : ["unwatched", "in-progress", "watched"];
  state.sort = settings.sort || "release";
  state.filtersOpen = Boolean(settings.filtersOpen);
  state.includeLegacy = settings.includeLegacy !== false;
  state.includeUnreleased = settings.includeUnreleased !== false;
  const validBadgeMode = ["completed", "remaining", "percentage"].includes(settings.badgeMode);
  state.badgeEnabled = typeof settings.badgeEnabled === "boolean"
    ? settings.badgeEnabled
    : validBadgeMode;
  state.badgeMode = validBadgeMode
    ? settings.badgeMode
    : "completed";
  state.showReleaseToday = settings.showReleaseToday !== false;
  state.calendarExported = Array.isArray(settings.calendarExported)
    ? settings.calendarExported.filter(id => MCU_ITEMS.some(item => item.id === id))
    : [];
  state.lastBannerDate =
    typeof settings.lastBannerDate === "string" ? settings.lastBannerDate : "";
  state.manualCompleted = new Set(
    Array.isArray(settings.manualCompleted) ? settings.manualCompleted : []
  );

  updateFilterUI();
  document.getElementById("includeLegacy").checked = state.includeLegacy;
  document.getElementById("includeLegacy").disabled = false;
  document.getElementById("includeUnreleased").checked = state.includeUnreleased;
  document.getElementById("includeUnreleased").disabled = false;
  const badgeMode = document.getElementById("badgeMode");
  const badgeEnabled = document.getElementById("badgeEnabled");
  badgeEnabled.checked = state.badgeEnabled;
  document.getElementById("badgeOptions").hidden = !state.badgeEnabled;
  badgeMode.value = state.badgeMode;
  const badgeSupported = supportsAppBadging();
  document.getElementById("badgeSetting").hidden = !badgeSupported;
  badgeEnabled.disabled = !badgeSupported;
  badgeMode.disabled = !badgeSupported;
  document.getElementById("showReleaseToday").checked = state.showReleaseToday;
  document.getElementById("showReleaseToday").disabled = false;
  document.getElementById("sort").value = state.sort;
  setFiltersToggle(state.filtersOpen);
  updateStats();
  render();
  maybeShowReleaseBanner();
  scheduleReleaseRefresh();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      updateStats();
      render();
      maybeShowReleaseBanner();
    }
  });
  window.dispatchEvent(new Event("mcu-tracker-ready"));
})();
