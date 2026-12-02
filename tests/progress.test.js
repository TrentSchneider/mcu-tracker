const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function createApp(items, options = {}) {
  const elements = new Map();
  const documentHandlers = {};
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
  vm.runInContext(
    source.slice(0, bindings) +
      "\nconst realRender = render; render = () => {}; saveSettings = async () => {}; setupSettingsMenu();",
    context
  );
  return {
    element: id => document.getElementById(id),
    infoWrapper,
    document,
    documentHandlers,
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
  await app.run('handleSeasonStatus(MCU_ITEMS[1])');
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
  assert.equal(app.element("progressText").textContent, "0 / 1");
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
