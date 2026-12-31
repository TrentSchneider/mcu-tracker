const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function createApp(items, options = {}) {
  const elements = new Map();
  const documentHandlers = {};
  const filterButtons = {};
  for (const [group, values] of Object.entries({
    ".filter": ["all", "movie", "show", "oneshot", "special"],
    ".status-filter": ["all", "unwatched", "in-progress", "watched"]
  })) {
    filterButtons[group] = values.map(value => ({
      dataset: group === ".filter" ? { type: value } : { status: value },
      classList: { toggle() {} },
      addEventListener(type, handler) { this[type] = handler; }
    }));
  }
  const infoWrapper = {
    handlers: {},
    addEventListener(type, handler) {
      this.handlers[type] = handler;
    },
    contains(target) {
      return target === this || target === elements.get("legacyInfo") ||
        target === elements.get("legacyInfoText");
    }
  };
  const document = {
    getElementById(id) {
      if (!elements.has(id)) {
        elements.set(id, {
          textContent: "",
          innerHTML: "",
          style: {},
          checked: true,
          disabled: false,
          hidden: true,
          attributes: {},
          classList: { toggle() {}, add() {}, remove() {} },
          parentElement: id === "legacyInfo" ? infoWrapper : null,
          setAttribute(name, value) {
            this.attributes[name] = value;
          },
          contains(target) {
            return target === this || (id === "settingsMenu" &&
              (infoWrapper.contains(target) || target === elements.get("includeLegacy") ||
                target === elements.get("includeUnreleased")));
          },
          focus() {
            document.activeElement = this;
          },
          addEventListener(type, handler) {
            this[type] = handler;
          },
          appendChild(child) {
            this.children = this.children || [];
            this.children.push(child);
          },
          querySelectorAll: () => []
        });
      }
      return elements.get(id);
    },
    addEventListener(type, handler) {
      documentHandlers[type] = handler;
    },
    querySelectorAll(selector) {
      return filterButtons[selector] || [];
    },
    querySelector() {
      return null;
    },
    createElement() {
      return {
        dataset: {},
        innerHTML: "",
        querySelector: () => ({ addEventListener() {} }),
        querySelectorAll: () => [],
      };
    }
  };
  const context = vm.createContext({
    document,
    console,
    window: {},
    navigator: options.navigator || {},
    Date: options.Date || Date,
    setTimeout: options.setTimeout || setTimeout
  });
  context.MCU_ITEMS = items || [
    ...Array.from({ length: 64 }, (_, i) => ({
      id: `regular-${i}`, type: "movie", releaseDate: "2000-01-01"
    })),
    ...Array.from({ length: 30 }, (_, i) => ({
      id: `legacy-${i}`,
      type: "movie",
      releaseDate: "2000-01-01",
      phaseLabel: "Legacy"
    }))
  ];
  const root = path.join(__dirname, "..");
  const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const bindings = source.indexOf(
    'document.querySelectorAll(".filter").forEach(btn =>\n  btn.addEventListener'
  );
  assert.notEqual(bindings, -1);
  const releaseSetupStart = source.indexOf("function setupReleaseToday()");
  const releaseSetupEnd = source.indexOf("\nsetupFiltersToggle();", releaseSetupStart);
  assert.notEqual(releaseSetupStart, -1);
  assert.notEqual(releaseSetupEnd, -1);
  vm.runInContext(
    source.slice(0, bindings) +
      "\n" + source.slice(releaseSetupStart, releaseSetupEnd) +
      "\nconst realRender = render; const realSaveSettings = saveSettings; render = () => {}; saveSettings = async () => {}; setupSettingsMenu();",
    context
  );
  if (options.bindFilters)
    vm.runInContext(source.slice(bindings, releaseSetupStart), context);
  return {
    element: id => document.getElementById(id),
    infoWrapper,
    document,
    documentHandlers,
    filterButtons,
    run: code => vm.runInContext(code, context)
  };
}

test("Legacy toggle updates the bar even when rounded percentages match", async () => {
  const app = createApp();
  app.run(`
    const regular = MCU_ITEMS.filter(item => item.phaseLabel !== "Legacy");
    const legacy = MCU_ITEMS.filter(item => item.phaseLabel === "Legacy");
    state.progress.set(regular[0].id, "watched");
    state.progress.set(regular[1].id, "watched");
    state.progress.set(legacy[0].id, "watched");
    updateStats();
  `);
  assert.equal(app.element("progressText").textContent, "3 / 94");
  assert.equal(app.element("percentText").textContent, "3%");
  assert.equal(parseFloat(app.element("progressBar").style.width), (3 / 94) * 100);

  app.element("includeLegacy").checked = false;
  await app.element("includeLegacy").change();
  assert.equal(app.element("progressText").textContent, "2 / 64");
  assert.equal(app.element("percentText").textContent, "3%");
  assert.equal(parseFloat(app.element("progressBar").style.width), (2 / 64) * 100);

  app.element("includeLegacy").checked = true;
  await app.element("includeLegacy").change();
  assert.equal(parseFloat(app.element("progressBar").style.width), (3 / 94) * 100);
});

test("IMDb links use verified titles, seasons, and encoded search fallbacks", () => {
  const app = createApp([]);
  assert.equal(
    app.run('imdbUrl({ id: "film", type: "movie", imdbId: "tt0371746" })'),
    "https://www.imdb.com/title/tt0371746/"
  );
  assert.equal(
    app.run('imdbUrl({ id: "season", type: "show", imdbId: "tt9140554", imdbSeason: 2 })'),
    "https://www.imdb.com/title/tt9140554/episodes/?season=2"
  );
  assert.equal(
    app.run('imdbUrl({ id: "show", type: "show", imdbId: "tt9140554" })'),
    "https://www.imdb.com/title/tt9140554/"
  );
  assert.equal(
    app.run('imdbUrl({ id: "unknown", type: "movie", title: "Ghost & Hero", year: 2028 })'),
    "https://www.imdb.com/find/?q=Ghost%20%26%20Hero%202028"
  );
  assert.equal(
    app.run('imdbUrl({ id: "unknown-show", type: "show", title: "Cloak & Dagger — Season 2" })'),
    "https://www.imdb.com/find/?q=Cloak%20%26%20Dagger%20Marvel"
  );
});

test("IMDb link renders safely without changing title progress", () => {
  const app = createApp([{
    id: "film", title: 'Hero & "Friend"', year: 2008, type: "movie",
    releaseDate: "2008-05-02", order: 1, imdbId: "tt0371746"
  }]);
  app.run('state.progress.set("film", "watched"); updateStats(); realRender()');
  const row = app.element("list").children[0].innerHTML;
  assert.match(row, /href="https:\/\/www\.imdb\.com\/title\/tt0371746\/"/);
  assert.match(row, /target="_blank" rel="noopener noreferrer"/);
  assert.match(row, /aria-label="View Hero &amp; &quot;Friend&quot; on IMDb/);
  assert.match(row, /internet required/);
  assert.match(row, /status-button watched/);
  assert.equal(app.element("progressText").textContent, "1 / 1");
});

test("unmatched titles clearly link to an IMDb search", () => {
  const app = createApp([{
    id: "unknown", title: "Future & Film", year: 2030, type: "movie",
    releaseDate: "2030-01-01", order: 1
  }]);
  app.run("realRender()");
  const row = app.element("list").children[0].innerHTML;
  assert.match(row, /href="https:\/\/www\.imdb\.com\/find\/\?q=Future%20%26%20Film%202030"/);
  assert.match(row, /aria-label="Search IMDb for Future &amp; Film/);
  assert.match(row, />Search IMDb /);
});

test("catalog IMDb mappings distinguish films and show seasons", () => {
  const data = { window: {} };
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, "..", "data.js"), "utf8"),
    data
  );
  const items = data.window.MCU_ITEMS;
  for (const item of items) {
    if (item.imdbId) assert.match(item.imdbId, /^tt\d{7,}$/, item.title);
    if (item.imdbSeason !== undefined) {
      assert.equal(item.type, "show", item.title);
      assert.ok(item.imdbId && Number.isInteger(item.imdbSeason) && item.imdbSeason > 0, item.title);
      const season = item.title.match(/ — Season (\d+)$/);
      if (season) assert.equal(item.imdbSeason, Number(season[1]), item.title);
    }
  }
  const app = createApp(items);
  assert.equal(app.run('imdbUrl(MCU_ITEMS.find(item => item.title === "Iron Man"))'),
    "https://www.imdb.com/title/tt0371746/");
  assert.equal(app.run('imdbUrl(MCU_ITEMS.find(item => item.title === "Loki — Season 2"))'),
    "https://www.imdb.com/title/tt9140554/episodes/?season=2");
});

test("previously unmapped catalog entries render direct IMDb links", () => {
  const data = { window: {} };
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, "..", "data.js"), "utf8"),
    data
  );
  const expected = new Map([
    ["movie-30", "https://www.imdb.com/title/tt9114286/"],
    ["series-05", "https://www.imdb.com/title/tt10160804/episodes/?season=1"],
    ["oneshot-04", "https://www.imdb.com/title/tt3067038/"],
    ["special-02", "https://www.imdb.com/title/tt13623136/"]
  ]);
  const items = data.window.MCU_ITEMS.filter(item => expected.has(item.id));
  assert.equal(items.length, expected.size);
  const app = createApp(items);
  app.run("realRender()");
  for (const row of app.element("list").children) {
    assert.ok(expected.has(row.dataset.itemId));
    assert.ok(row.innerHTML.includes(`href="${expected.get(row.dataset.itemId)}"`),
      row.dataset.itemId);
    assert.doesNotMatch(row.innerHTML, />Search IMDb /);
  }
});

test("hiding the only watched Legacy title empties the bar", async () => {
  const app = createApp();
  app.run(`
    state.progress.set(MCU_ITEMS.find(item => item.phaseLabel === "Legacy").id, "watched");
    updateStats();
  `);
  assert.ok(parseFloat(app.element("progressBar").style.width) > 0);
  app.element("includeLegacy").checked = false;
  await app.element("includeLegacy").change();
  assert.equal(app.element("progressText").textContent, "0 / 64");
  assert.equal(app.element("progressBar").style.width, "0%");
});

test("Legacy info supports hover, activation, dismissal, and reopening", () => {
  const app = createApp();
  const info = app.element("legacyInfo");
  const text = app.element("legacyInfoText");
  app.element("settingsToggle").click();

  app.infoWrapper.handlers.pointerenter({ pointerType: "mouse" });
  assert.equal(text.hidden, false);
  app.infoWrapper.handlers.pointerleave({ pointerType: "mouse" });
  assert.equal(text.hidden, true);

  app.infoWrapper.handlers.pointerenter({ pointerType: "touch" });
  assert.equal(text.hidden, true);
  info.click();
  assert.equal(text.hidden, false);
  assert.equal(info.attributes["aria-expanded"], "true");
  app.infoWrapper.handlers.pointerleave({ pointerType: "mouse" });
  assert.equal(text.hidden, false);

  app.documentHandlers.keydown({ key: "Escape" });
  assert.equal(text.hidden, true);
  assert.equal(app.document.activeElement, info);
  assert.equal(app.element("settingsMenu").hidden, false);
  info.click();
  app.documentHandlers.click({ target: app.element("includeLegacy") });
  assert.equal(text.hidden, true);
  info.click();
  app.element("settingsToggle").click();
  assert.equal(text.hidden, true);
  app.element("settingsToggle").click();
  assert.equal(text.hidden, true);
});

test("Legacy setting excludes only older shows outside Marvel's published timeline", async () => {
  const root = path.join(__dirname, "..");
  const data = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, "data.js"), "utf8"), data);
  vm.runInNewContext(fs.readFileSync(path.join(root, "episodes.js"), "utf8"), data);
  const items = data.window.MCU_ITEMS;
  const legacyIds = [
    ...Array.from({ length: 9 }, (_, i) => `series-${22 + i}`),
    ...Array.from({ length: 6 }, (_, i) => `series-${44 + i}`)
  ];
  const timelineIds = [
    ...Array.from({ length: 13 }, (_, i) => `series-${31 + i}`),
    "series-50",
    "series-51"
  ];
  assert.deepEqual(
    Array.from(items.filter(item => item.phaseLabel === "Legacy"), item => item.id),
    legacyIds
  );
  for (const id of timelineIds) {
    const item = items.find(entry => entry.id === id);
    assert.ok(item, `missing ${id}`);
    assert.notEqual(item.phaseLabel, "Legacy", item.title);
    assert.equal(item.phaseOrder, item.phase * 1000 + item.order);
    assert.equal(data.window.MCU_EPISODE_TITLES[id].length, item.episodeCount);
  }

  const app = createApp(items);
  app.run(`
    state.progress.set("series-31", "watched");
    state.progress.set("series-24", "watched");
    updateStats();
  `);
  app.element("includeLegacy").checked = false;
  await app.element("includeLegacy").change();
  const visibleIds = Array.from(app.run("includedItems()"), item => item.id);
  for (const id of timelineIds) assert.ok(visibleIds.includes(id), id);
  for (const id of legacyIds) assert.ok(!visibleIds.includes(id), id);
  const released = items.filter(item => app.run(`isReleased(${JSON.stringify(item)})`));
  assert.equal(app.element("progressText").textContent, `1 / ${released.length - legacyIds.length}`);
  assert.equal(app.run('state.progress.get("series-24")'), "watched");

  app.element("includeLegacy").checked = true;
  await app.element("includeLegacy").change();
  assert.equal(app.element("progressText").textContent, `2 / ${released.length}`);
});

test("One-Shots and Specials have independent filters and completion markers", async () => {
  const root = path.join(__dirname, "..");
  const data = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, "data.js"), "utf8"), data);
  const items = data.window.MCU_ITEMS;
  const oneShots = items.filter(item => item.type === "oneshot");
  const specials = items.filter(item => item.type === "special");
  assert.equal(oneShots.length, 8);
  assert.equal(specials.length, 3);
  assert.ok(!items.some(item => item.title.includes("Your Friendly Neighborhood Spider-Man")));

  const now = new Date(2026, 11, 11, 12);
  class Clock extends Date {
    constructor(...args) {
      super(...(args.length ? args : [now.getTime()]));
    }
  }
  const app = createApp(items, { Date: Clock });
  assert.deepEqual(
    Array.from(app.run("state.type")),
    ["movie", "show", "oneshot", "special"]
  );
  app.run(`
    render = realRender;
    state.progress.set("oneshot-01", "in-progress");
    state.progress.set("special-01", "watched");
    state.type = ["oneshot"];
    updateStats();
    render();
  `);
  assert.equal(app.element("progressText").textContent, "0 / 8");
  assert.equal(app.element("continueCount").textContent, "1");
  assert.equal(app.run("filteredItems().length"), 8);
  assert.match(app.element("list").children[0].innerHTML, /badge oneshot">One-Shot/);
  assert.match(app.element("list").children[0].innerHTML, /status-button in-progress/);

  app.run(`
    persisted = null;
    setProgress = async (id, status) => { persisted = [id, status]; };
    saveSettings = async () => {};
  `);
  await app.run('handleItemStatus(MCU_ITEMS.find(item => item.id === "oneshot-01"))');
  assert.deepEqual(Array.from(app.run("persisted")), ["oneshot-01", "watched"]);
  assert.equal(app.element("progressText").textContent, "1 / 8");

  app.run('state.type = ["special"]; render()');
  assert.equal(app.run("filteredItems().length"), 3);
  assert.match(app.element("list").children.at(-1).innerHTML, /badge special">Special/);
});

test("saved All filter includes new types while saved partial filters stay partial", () => {
  const app = createApp([]);
  assert.deepEqual(
    Array.from(app.run('restoreTypeFilters({ type: ["movie", "show"] })')),
    ["movie", "show", "oneshot", "special"]
  );
  assert.deepEqual(
    Array.from(app.run('restoreTypeFilters({ type: ["movie", "show"], typeFilterVersion: 2 })')),
    ["movie", "show"]
  );
  assert.deepEqual(
    Array.from(app.run('restoreTypeFilters({ type: "show" })')),
    ["show"]
  );
});

test("status filters change the list without changing progress totals", async () => {
  const app = createApp([
    { id: "movie", title: "Movie", type: "movie", releaseDate: "2000-01-01", order: 1 },
    { id: "show", title: "Show", type: "show", releaseDate: "2000-01-01", order: 2 },
    { id: "oneshot", title: "One-Shot", type: "oneshot", releaseDate: "2000-01-01", order: 3 },
    { id: "special", title: "Special", type: "special", releaseDate: "2000-01-01", order: 4 },
    { id: "future", title: "Future", type: "special", releaseDate: "9999-01-01", order: 5 }
  ], { bindFilters: true });
  const button = (group, value) => app.filterButtons[group].find(
    entry => (entry.dataset.type || entry.dataset.status) === value
  );
  app.run(`
    render = realRender;
    state.progress.set("movie", "watched");
    state.progress.set("show", "in-progress");
    state.progress.set("special", "watched");
    updateStats();
    render();
  `);
  assert.equal(app.element("progressText").textContent, "2 / 4");
  assert.equal(app.element("percentText").textContent, "50%");
  assert.equal(app.element("remainingText").textContent, "2 remaining");
  assert.equal(app.element("continueCount").textContent, "1");

  button(".filter", "special").click();
  assert.equal(app.element("progressText").textContent, "1 / 3");
  assert.equal(app.element("progressBar").style.width, `${(1 / 3) * 100}%`);
  button(".status-filter", "watched").click();
  assert.equal(app.element("visibleCount").textContent, "2");
  assert.equal(app.element("progressText").textContent, "1 / 3");
  assert.equal(app.element("percentText").textContent, "33%");
  assert.equal(app.element("remainingText").textContent, "2 remaining");
  button(".filter", "all").click();
  button(".status-filter", "all").click();
  assert.equal(app.element("progressText").textContent, "2 / 4");

  button(".status-filter", "unwatched").click();
  button(".status-filter", "in-progress").click();
  assert.equal(app.element("visibleCount").textContent, "2");
  assert.equal(app.element("progressText").textContent, "2 / 4");
  app.run("setProgress = async () => {}");
  await app.run('handleItemStatus(MCU_ITEMS.find(item => item.id === "movie"))');
  assert.equal(app.element("visibleCount").textContent, "1");
  assert.equal(app.element("progressText").textContent, "1 / 4");
  button(".status-filter", "watched").click();
  assert.equal(app.element("visibleCount").textContent, "0");
  assert.equal(app.element("progressText").textContent, "1 / 4");
  button(".status-filter", "unwatched").click();
  assert.equal(app.element("visibleCount").textContent, "3");
  assert.equal(app.element("progressText").textContent, "1 / 4");
  button(".status-filter", "unwatched").click();
  button(".status-filter", "in-progress").click();
  assert.equal(app.element("visibleCount").textContent, "1");
  assert.equal(app.element("progressText").textContent, "1 / 4");
  app.element("search").input({ target: { value: "special" } });
  assert.equal(app.element("visibleCount").textContent, "0");
  assert.equal(app.element("progressText").textContent, "1 / 1");
  app.element("search").input({ target: { value: "" } });
  button(".status-filter", "all").click();

  app.element("search").input({ target: { value: "special" } });
  assert.equal(app.element("progressText").textContent, "1 / 1");
  assert.equal(app.element("percentText").textContent, "100%");
  app.element("searchDesktop").input({ target: { value: "future" } });
  assert.equal(app.element("progressText").textContent, "0 / 0");
  assert.equal(app.element("progressBar").style.width, "0%");
  assert.equal(app.element("continueCount").textContent, "1");
});

test("release day controls totals, saved progress, filters, and title and episode controls", async () => {
  let now = new Date(2030, 4, 9, 23, 59);
  class Clock extends Date {
    constructor(...args) {
      super(...(args.length ? args : [now.getTime()]));
    }
  }
  const items = [
    { id: "past", title: "Past", type: "movie", releaseDate: "2030-05-08", status: "Upcoming", order: 1 },
    { id: "future", title: "Future", type: "show", releaseDate: "2030-05-10", status: "Released", episodeCount: 2, order: 2 },
    { id: "later", title: "Later", type: "movie", releaseDate: "2030-05-11", order: 3 }
  ];
  const app = createApp(items, { Date: Clock });
  app.run(`
    state.progress.set("past", "watched");
    state.progress.set("future", "in-progress");
    state.progress.set("future:ep:1", "watched");
    state.progress.set("later", "watched");
    updateStats();
    realRender();
  `);
  assert.equal(app.element("progressText").textContent, "1 / 1");
  assert.equal(app.element("remainingText").textContent, "0 remaining");
  assert.equal(app.element("continueCount").textContent, "0");
  assert.equal(app.element("visibleCount").textContent, "3");
  const rows = app.element("list").children;
  assert.match(rows[0].innerHTML, />Released<\/span>/);
  assert.match(rows[1].innerHTML, />Upcoming<\/span>/);
  assert.match(rows[1].innerHTML, /class="status-button unwatched"[^>]* disabled>/);
  assert.match(rows[1].innerHTML, /class="episode-status"[^>]* disabled>/);
  assert.doesNotMatch(rows[1].innerHTML, /episodes tracked|Episode 2 next/);
  assert.equal(app.run('statusForDisplay(MCU_ITEMS[1])'), "unwatched");
  await app.run('handleItemStatus(MCU_ITEMS[1])');
  await app.run('handleEpisodeStatus(MCU_ITEMS[1], "future:ep:1")');
  assert.equal(app.run('state.progress.get("future")'), "in-progress");
  assert.equal(app.run('state.progress.get("future:ep:1")'), "watched");
  app.run('state.status = ["in-progress"]');
  assert.equal(app.run("filteredItems().length"), 0);

  now = new Date(2030, 4, 10, 0, 0);
  app.run("updateStats(); realRender()");
  assert.equal(app.element("progressText").textContent, "1 / 2");
  assert.equal(app.element("remainingText").textContent, "1 remaining");
  assert.equal(app.element("continueCount").textContent, "1");
  assert.equal(app.element("visibleCount").textContent, "1");
  const releasedRow = app.element("list").children.at(-1);
  assert.match(releasedRow.innerHTML, />Released<\/span>/);
  assert.match(releasedRow.innerHTML, /1 \/ 2 episodes tracked/);
  assert.doesNotMatch(releasedRow.innerHTML, / disabled>/);
  assert.equal(app.run('statusForDisplay(MCU_ITEMS[1])'), "in-progress");
});

test("unreleased visibility changes only the filtered list and its count", async () => {
  const items = [
    { id: "released", title: "Released", type: "movie", releaseDate: "2000-01-01", order: 1 },
    { id: "future", title: "Future", type: "show", releaseDate: "9999-01-01", order: 2 },
    { id: "legacy", title: "Legacy", type: "movie", releaseDate: "9999-01-01", phaseLabel: "Legacy", order: 3 }
  ];
  const app = createApp(items);
  app.run(`
    render = realRender;
    state.progress.set("released", "in-progress");
    state.progress.set("future", "watched");
    updateStats();
    render();
  `);
  assert.equal(app.element("visibleCount").textContent, "3");
  assert.equal(app.element("progressText").textContent, "0 / 1");
  assert.equal(app.element("continueCount").textContent, "1");

  app.element("includeUnreleased").checked = false;
  await app.element("includeUnreleased").change();
  assert.deepEqual(Array.from(app.run("filteredItems()"), item => item.id), ["released"]);
  assert.equal(app.element("visibleCount").textContent, "1");
  assert.equal(app.element("progressText").textContent, "0 / 1");
  assert.equal(app.element("remainingText").textContent, "1 remaining");
  assert.equal(app.element("continueCount").textContent, "1");
  assert.equal(app.run('state.progress.get("future")'), "watched");

  app.run('state.includeLegacy = false; state.type = ["show"]; state.search = "future"');
  app.element("includeUnreleased").checked = true;
  await app.element("includeUnreleased").change();
  assert.deepEqual(Array.from(app.run("filteredItems()"), item => item.id), ["future"]);
  assert.equal(app.element("visibleCount").textContent, "1");
  assert.equal(app.element("progressText").textContent, "0 / 0");
  assert.equal(app.element("continueCount").textContent, "1");
});

test("unreleased setting restores the prior state if saving fails", async () => {
  const app = createApp([{ id: "future", type: "movie", releaseDate: "9999-01-01" }]);
  app.run("render = realRender; saveSettings = async () => { throw new Error('storage error'); }");
  app.run("console = { error() {} }; messages = []; alert = message => messages.push(message)");
  app.element("includeUnreleased").checked = false;
  await app.element("includeUnreleased").change();
  assert.equal(app.run("state.includeUnreleased"), true);
  assert.equal(app.element("includeUnreleased").checked, true);
  assert.equal(app.element("includeUnreleased").disabled, false);
  assert.equal(app.element("visibleCount").textContent, "1");
  assert.match(app.run("messages[0]"), /Could not save/);
});

test("an open app refreshes totals at local midnight", () => {
  let now = new Date(2030, 4, 9, 23, 59);
  let scheduled;
  class Clock extends Date {
    constructor(...args) {
      super(...(args.length ? args : [now.getTime()]));
    }
  }
  const app = createApp(
    [{ id: "future", type: "movie", releaseDate: "2030-05-10" }],
    { Date: Clock, setTimeout: (callback, delay) => { scheduled = { callback, delay }; } }
  );
  app.run("render = realRender; state.includeUnreleased = false; updateStats(); render(); scheduleReleaseRefresh()");
  assert.equal(app.element("progressText").textContent, "0 / 0");
  assert.equal(app.element("visibleCount").textContent, "0");
  assert.equal(scheduled.delay, 60_000);
  now = new Date(2030, 4, 10);
  scheduled.callback();
  assert.equal(app.element("progressText").textContent, "0 / 1");
  assert.equal(app.element("visibleCount").textContent, "1");
  assert.equal(scheduled.delay, 24 * 60 * 60 * 1000);
});

test("app badge follows the filtered released titles and derived season progress", async () => {
  const calls = [];
  const app = createApp([
    { id: "done", title: "Done", type: "movie", releaseDate: "2000-01-01", order: 1 },
    { id: "started", title: "Started", type: "show", releaseDate: "2000-01-01", episodeCount: 2, order: 2 },
    { id: "todo", title: "Todo", type: "movie", releaseDate: "2000-01-01", phaseLabel: "Legacy", order: 3 },
    { id: "future", title: "Future", type: "movie", releaseDate: "9999-01-01", order: 4 }
  ], {
    navigator: {
      setAppBadge: async value => calls.push(value),
      clearAppBadge: async () => calls.push("clear")
    }
  });
  app.run(`
    render = realRender;
    state.progress.set("done", "watched");
    state.progress.set("started:ep:1", "watched");
    state.progress.set("future", "watched");
    state.badgeEnabled = true;
    state.badgeMode = "remaining";
    render();
  `);
  await app.run("badgeUpdate");
  assert.equal(calls.at(-1), 2);

  app.run('state.badgeMode = "percentage"; render()');
  await app.run("badgeUpdate");
  assert.equal(calls.at(-1), 33);
  app.run('state.includeLegacy = false; render()');
  await app.run("badgeUpdate");
  assert.equal(calls.at(-1), 50);
  app.run('state.type = ["show"]; state.badgeMode = "remaining"; render()');
  await app.run("badgeUpdate");
  assert.equal(calls.at(-1), 1);
  app.run('state.progress.set("started:ep:2", "watched"); state.badgeMode = "completed"; render()');
  await app.run("badgeUpdate");
  assert.equal(calls.at(-1), 1);
  app.run('state.status = ["unwatched"]; render()');
  await app.run("badgeUpdate");
  assert.equal(calls.at(-1), "clear");
  app.run('state.status = ["watched"]; state.search = "missing"; render()');
  await app.run("badgeUpdate");
  assert.equal(calls.at(-1), "clear");
  app.run('state.search = ""; state.badgeEnabled = false; render()');
  await app.run("badgeUpdate");
  assert.equal(calls.at(-1), "clear");
});

test("badge setting saves, updates, and restores after a storage failure", async () => {
  const calls = [];
  const app = createApp([
    { id: "done", title: "Done", type: "movie", releaseDate: "2000-01-01" }
  ], {
    navigator: {
      setAppBadge: async value => calls.push(value),
      clearAppBadge: async () => calls.push("clear")
    }
  });
  app.run('state.progress.set("done", "watched"); saved = null; saveSettings = async () => { saved = [state.badgeEnabled, state.badgeMode]; }');
  app.element("badgeEnabled").checked = true;
  await app.element("badgeEnabled").change();
  await app.run("badgeUpdate");
  assert.deepEqual(Array.from(app.run("saved")), [true, "completed"]);
  assert.equal(calls.at(-1), 1);
  assert.equal(app.element("badgeOptions").hidden, false);

  app.element("badgeMode").value = "remaining";
  await app.element("badgeMode").change();
  await app.run("badgeUpdate");
  assert.deepEqual(Array.from(app.run("saved")), [true, "remaining"]);
  assert.equal(calls.at(-1), "clear");

  app.element("badgeEnabled").checked = false;
  await app.element("badgeEnabled").change();
  await app.run("badgeUpdate");
  assert.equal(app.element("badgeOptions").hidden, true);
  assert.equal(app.element("badgeMode").value, "remaining");
  assert.equal(calls.at(-1), "clear");
  app.element("badgeEnabled").checked = true;
  await app.element("badgeEnabled").change();
  assert.equal(app.element("badgeOptions").hidden, false);
  assert.equal(app.element("badgeMode").value, "remaining");

  app.run("console = { error() {} }; messages = []; alert = message => messages.push(message); saveSettings = async () => { throw new Error('storage error'); }");
  app.element("badgeEnabled").checked = false;
  await app.element("badgeEnabled").change();
  await app.run("badgeUpdate");
  assert.equal(app.run("state.badgeEnabled"), true);
  assert.equal(app.element("badgeEnabled").checked, true);
  assert.equal(app.element("badgeOptions").hidden, false);
  assert.equal(app.run("state.badgeMode"), "remaining");
  assert.equal(app.element("badgeMode").value, "remaining");
  assert.equal(app.element("badgeMode").disabled, false);
  assert.equal(calls.at(-1), "clear");
  assert.match(app.run("messages[0]"), /Could not save/);
  app.element("badgeMode").value = "percentage";
  await app.element("badgeMode").change();
  assert.equal(app.element("badgeMode").value, "remaining");
  assert.equal(app.run("state.badgeMode"), "remaining");
});

test("badge updates are serialized and continue after an API failure", async () => {
  const calls = [];
  let release;
  const app = createApp([
    { id: "done", title: "Done", type: "movie", releaseDate: "2000-01-01" }
  ], {
    navigator: {
      setAppBadge: value => {
        calls.push(value);
        return new Promise(resolve => { release = resolve; });
      },
      clearAppBadge: async () => { calls.push("clear"); throw new Error("unavailable"); }
    }
  });
  app.run('console = { error() {} }; state.progress.set("done", "watched"); state.badgeEnabled = true; updateAppBadge(filteredItems()); state.badgeEnabled = false; updateAppBadge(filteredItems())');
  await Promise.resolve();
  assert.deepEqual(calls, [1]);
  release();
  await app.run("badgeUpdate");
  assert.deepEqual(calls, [1, "clear"]);
  app.run('state.badgeEnabled = true; updateAppBadge(filteredItems())');
  await Promise.resolve();
  assert.deepEqual(calls, [1, "clear", 1]);
  release();
  await app.run("badgeUpdate");
});

test("badge preference is persisted and restored, defaulting to off", async () => {
  const app = createApp([], {
    navigator: { setAppBadge: async () => {}, clearAppBadge: async () => {} }
  });
  app.run(`
    stored = null;
    openDB = async () => ({
      transaction() {
        const tx = {
          objectStore() { return { put(value) { stored = value; } }; }
        };
        Promise.resolve().then(() => tx.oncomplete());
        return tx;
      }
    });
    state.badgeEnabled = false;
    state.badgeMode = "remaining";
  `);
  await app.run("realSaveSettings()");
  assert.equal(app.run("stored.badgeMode"), "remaining");
  assert.equal(app.run("stored.badgeEnabled"), false);
  assert.equal(app.run("stored.typeFilterVersion"), 2);

  const source = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
  const startup = source.slice(source.lastIndexOf("(async () => {"));
  app.run(`
    getAllProgress = async () => new Map();
    getSettings = async () => stored;
    updateFilterUI = () => {};
    setFiltersToggle = () => {};
    updateStats = () => {};
    scheduleReleaseRefresh = () => {};
    window.dispatchEvent = () => {};
    Event = class {};
  `);
  await app.run(startup);
  assert.equal(app.run("state.badgeMode"), "remaining");
  assert.equal(app.run("state.badgeEnabled"), false);
  assert.equal(app.element("badgeMode").value, "remaining");
  assert.equal(app.element("badgeEnabled").checked, false);
  assert.equal(app.element("badgeSetting").hidden, false);
  assert.equal(app.element("badgeOptions").hidden, true);
  assert.equal(app.element("badgeMode").disabled, false);
  app.run("stored = { badgeMode: 'percentage' }");
  await app.run(startup);
  assert.equal(app.run("state.badgeEnabled"), true);
  assert.equal(app.element("badgeOptions").hidden, false);
  assert.equal(app.element("badgeMode").value, "percentage");
  app.run("stored = {}; state.badgeEnabled = true");
  await app.run(startup);
  assert.equal(app.run("state.badgeEnabled"), false);
  assert.equal(app.run("state.badgeMode"), "completed");
  assert.equal(app.element("badgeOptions").hidden, true);
  app.run("stored = { badgeMode: 'invalid' }");
  await app.run(startup);
  assert.equal(app.run("state.badgeEnabled"), false);
  assert.equal(app.run("state.badgeMode"), "completed");
});

test("unsupported badging hides the setting without changing saved preferences", async () => {
  const calls = [];
  const app = createApp([
    { id: "done", type: "movie", releaseDate: "2000-01-01" }
  ], {
    navigator: { setAppBadge: async value => calls.push(value) }
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
  const startup = source.slice(source.lastIndexOf("(async () => {"));
  app.run(`
    stored = { badgeEnabled: true, badgeMode: "completed" };
    getAllProgress = async () => new Map([["done", "watched"]]);
    getSettings = async () => stored;
    openDB = async () => ({
      transaction() {
        const tx = {
          objectStore() { return { put(value) { stored = value; } }; }
        };
        Promise.resolve().then(() => tx.oncomplete());
        return tx;
      }
    });
    updateFilterUI = () => {};
    setFiltersToggle = () => {};
    updateStats = () => {};
    scheduleReleaseRefresh = () => {};
    window.dispatchEvent = () => {};
    Event = class {};
  `);
  await app.run(startup);
  app.run("updateAppBadge(filteredItems())");
  await app.run("badgeUpdate");
  assert.equal(app.element("badgeSetting").hidden, true);
  assert.equal(app.element("badgeEnabled").disabled, true);
  assert.equal(app.element("badgeMode").disabled, true);
  assert.deepEqual(calls, []);
  await app.run("realSaveSettings()");
  assert.equal(app.run("stored.badgeEnabled"), true);
  assert.equal(app.run("stored.badgeMode"), "completed");

  app.run("navigator.clearAppBadge = async () => {}");
  await app.run(startup);
  app.run("updateAppBadge(filteredItems())");
  await app.run("badgeUpdate");
  assert.equal(app.element("badgeSetting").hidden, false);
  assert.equal(app.element("badgeEnabled").disabled, false);
  assert.equal(app.element("badgeEnabled").checked, true);
  assert.equal(app.element("badgeOptions").hidden, false);
  assert.deepEqual(calls, [1]);
});

test("enabling a badge on iOS requests notification permission in the change gesture", async () => {
  const calls = [];
  const app = createApp([], {
    navigator: {
      platform: "iPhone",
      setAppBadge: async () => {},
      clearAppBadge: async () => {}
    }
  });
  app.run(`
    Notification = {
      permission: "default",
      requestPermission() { permissionRequested = true; return Promise.resolve("granted"); }
    };
    window.Notification = Notification;
    permissionRequested = false;
  `);
  app.element("badgeEnabled").checked = true;
  const change = app.element("badgeEnabled").change();
  calls.push(app.run("permissionRequested"));
  await change;
  assert.deepEqual(calls, [true]);
});

test("release banner shows once per release day and the button lists today's titles", () => {
  const app = createApp([
    { id: "a", title: "A", type: "movie", releaseDate: "2026-12-07", order: 1 },
    { id: "b", title: "B", type: "show", releaseDate: "2026-12-07", order: 2 },
    { id: "c", title: "C", type: "movie", releaseDate: "2026-12-08", order: 3 }
  ]);
  app.run(`
    const now = new Date(2026, 11, 7, 8, 0);
    maybeShowReleaseBanner(now);
  `);
  assert.equal(app.element("releaseBanner").hidden, false);
  assert.equal(app.element("releaseBannerText").textContent, "Released today: A, B");
  app.run("hideReleaseBanner(); maybeShowReleaseBanner(new Date(2026, 11, 7, 12, 0));");
  assert.equal(app.element("releaseBanner").hidden, true);
  assert.equal(app.run("releasedToday(new Date(2026, 11, 8)).length"), 1);
});

test("calendar export includes only selected upcoming titles, and cancel covers exported ones", () => {
  const app = createApp([
    { id: "a", title: "A", type: "movie", releaseDate: "2026-12-06", order: 1 },
    { id: "b", title: "B; C", type: "movie", releaseDate: "2026-12-08", order: 2 },
    { id: "c", title: "D", type: "movie", releaseDate: "2026-12-09", order: 3 }
  ]);
  const ics = app.run('buildReleaseCalendar(["a", "b"], false, new Date(2026, 11, 7, 8, 0))');
  assert.match(ics, /UID:b@mcu-tracker/);
  assert.doesNotMatch(ics, /UID:a@|UID:c@/);
  assert.match(ics, /DTSTART:20261208T090000/);
  assert.match(ics, /SUMMARY:B\\; C releases/);
  assert.match(ics, /BEGIN:VALARM/);
  const cancel = app.run('buildReleaseCalendar(["b"], true, new Date(2026, 11, 7, 8, 0))');
  assert.match(cancel, /METHOD:CANCEL/);
  assert.match(cancel, /UID:b@/);
  assert.doesNotMatch(cancel, /VALARM/);
});

test("calendar reminders open with instructions before the title checklist", () => {
  const app = createApp([
    { id: "future", title: "Future title", type: "movie", releaseDate: "2999-01-01", order: 1 }
  ]);
  app.run("setupReleaseToday()");
  app.element("settingsToggle").click();
  app.element("openCalendar").click();
  assert.equal(app.element("settingsMenu").hidden, true);
  assert.equal(app.element("calendarModal").hidden, false);
  assert.equal(app.element("calendarIntro").hidden, false);
  assert.equal(app.element("calendarSelection").hidden, true);
  assert.equal(app.document.activeElement, app.element("calendarClose"));

  app.element("chooseCalendar").click();
  assert.equal(app.element("calendarIntro").hidden, true);
  assert.equal(app.element("calendarSelection").hidden, false);
  assert.match(app.element("calendarList").innerHTML, /Future title/);
  assert.equal(app.document.activeElement, app.element("calendarAll"));

  app.documentHandlers.keydown({ key: "Escape" });
  assert.equal(app.element("calendarModal").hidden, true);
  assert.equal(app.document.activeElement, app.element("settingsToggle"));
  app.element("openCalendar").click();
  assert.equal(app.element("calendarIntro").hidden, false);
  assert.equal(app.element("calendarSelection").hidden, true);
  app.element("calendarModal").click({ target: app.element("calendarModal") });
  assert.equal(app.element("calendarModal").hidden, true);
});
