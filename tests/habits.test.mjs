// Runs the script inside index.html with stand-ins for the page, Firebase and Chart.js.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, mock, test } from "node:test";

process.env.TZ = "America/Chicago";
const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const script = page.match(/<script>\s*(\/\/ Firebase Configuration[\s\S]*?)<\/script>/)[1];
const ME = "me", DEMO = "HkjWermUkCdEMbTJxSswSBSGCap2";
const settle = () => new Promise((done) => setImmediate(done));

let db, writes, hold, failWrites;
beforeEach(() => { db = {}; writes = []; hold = {}; failWrites = false; mock.timers.reset(); });
const setNow = (local) => { mock.timers.reset(); mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: new Date(local) }); };

// Like Firebase: a copy goes in, and empty objects are not stored.
const stored = (value) => JSON.parse(JSON.stringify(value), (_, v) => (v && typeof v === "object" && !Object.keys(v).length ? undefined : v));
const ref = (path) => ({
  child: (name) => ref(`${path}/${name}`),
  once: async () => { await hold[path]; const v = db[path] === undefined ? null : structuredClone(db[path]); return { val: () => v, exists: () => v !== null }; },
  set: async (value) => { if (failWrites) throw new Error("denied"); writes.push(path); db[path] = stored(value); },
});

async function start(user = { uid: ME, email: "" }) {
  const elements = {};
  const element = () => ({ style: {}, classList: { add() {}, remove() {} }, textContent: "", innerHTML: "", getContext: () => ({}), appendChild() {}, setAttribute() {}, remove() {} });
  const document = { addEventListener() {}, getElementById: (id) => (elements[id] ??= element()), querySelectorAll: () => [], createElement: element, body: element() };
  let authChanged;
  const auth = { onAuthStateChanged: (f) => { authChanged = f; } };
  const firebase = { initializeApp() {}, auth: () => auth, database: () => ({ ref }) };
  const shown = {};
  class Chart { constructor(_, config) { shown[config.options.plugins.title.text] = config.data; } destroy() {} }
  const app = new Function("firebase", "document", "window", "lucide", "Chart", "requestAnimationFrame", "console",
    script + ";return{initAuth,getDayKey,encodeYearCompact,decodeYearCompact,toggleHabit,updateNotes,changeLogbookWeek,habitsConfig,data:()=>habitsData,notices:()=>notificationQueue.map(n=>n.message)}",
  )(firebase, document, {}, { createIcons() {} }, Chart, () => {}, { ...console, error() {} });
  app.initAuth();
  const signIn = async (who) => { authChanged(who); for (let i = 0; i < 5; i++) await settle(); };
  await signIn(user);
  return { ...app, signIn, charts: shown, get: (id) => elements[id], save: async () => { mock.timers.tick(1000); for (let i = 0; i < 9; i++) await settle(); } };
}
const key = (y, m, d) => `${String(y).slice(-2)}-${Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 0)) / 864e5)}`;
const all = (app) => Object.fromEntries(app.habitsConfig.map((h) => [h.id, true]));
const day = (habits, notes = "") => ({ habits, notes, completed: Object.keys(habits).length, total: 12 });

test("a day has one key from midnight to midnight, in summer and winter", async () => {
  setNow("2026-07-10T12:00:00");
  const { getDayKey } = await start();
  for (const [m, d] of [[1, 1], [3, 8], [3, 9], [7, 10], [11, 1], [12, 31]]) {
    for (const time of [[0, 0], [0, 30], [12, 0], [23, 59]]) assert.equal(getDayKey(new Date(2026, m - 1, d, ...time)), key(2026, m, d));
  }
});

test("the logbook shows a summer note under the day it was written", async () => {
  setNow("2026-07-10T20:00:00");
  const app = await start();
  app.updateNotes(app.getDayKey(), "swim & rest");
  const html = app.get("logbookList").innerHTML;
  assert.match(html, /Friday, Jul 10[\s\S]*swim &amp; rest/);
  assert.equal(app.get("totalDays").textContent, 249);
});

test("last year stays visible and editable after New Year", async () => {
  setNow("2026-12-31T20:00:00");
  let app = await start();
  app.toggleHabit(key(2026, 12, 31), "guitar");
  await app.save();

  setNow("2027-01-02T09:00:00");
  app = await start();
  assert.match(app.get("recentHabits").innerHTML, /id="cb-26-365-guitar"\s+checked/);
  app.toggleHabit(key(2027, 1, 2), "lunch");
  app.toggleHabit(key(2026, 12, 31), "lunch");
  await app.save();

  app = await start();
  assert.deepEqual(app.data()["26-365"].habits, { lunch: true, guitar: true });
  assert.deepEqual(app.data()["27-2"].habits, { lunch: true });
});

test("only the years that were edited are written", async () => {
  setNow("2026-12-15T09:00:00");
  const app = await start();
  app.toggleHabit(app.getDayKey(), "lunch");
  await app.save();
  assert.deepEqual(writes, [`habitsTracker/${ME}`, `habitsY/${ME}/2026`]);
});

test("the page opens when an older record has a day with nothing checked", async () => {
  setNow("2026-12-15T09:00:00");
  db[`habitsTracker/${ME}`] = { "26-348": { notes: "", completed: 0, total: 12 } };
  const app = await start();
  assert.match(app.get("recentHabits").innerHTML, /Monday, Dec 14/);
});

test("adding a habit keeps the history of a saved year", async () => {
  setNow("2026-12-15T09:00:00");
  const app = await start();
  const saved = app.encodeYearCompact({ "26-1": day({ bedtime: true }), "26-349": day({ exercise: true, guitar: true }, "ok") }, 2026);
  app.habitsConfig.push({ id: "reading", name: "Reading" });
  const back = app.decodeYearCompact(saved, 2026);
  assert.deepEqual(back["26-1"].habits, { bedtime: true });
  assert.deepEqual(back["26-349"].habits, { exercise: true, guitar: true });
  assert.equal(back["26-349"].notes, "ok");
  assert.equal(Object.values(back).filter((d) => d.completed).length, 2);
});

test("demo data that arrives after sign-in never replaces or overwrites the person's own", async () => {
  setNow("2026-12-15T09:00:00");
  const helper = await start();
  db[`habitsY/${DEMO}/2026`] = helper.encodeYearCompact({ "26-349": day(all(helper)) }, 2026);
  db[`habitsY/${ME}/2026`] = helper.encodeYearCompact({ "26-349": day({ lunch: true }, "mine") }, 2026);
  let release;
  hold[`habitsY/${DEMO}/2026`] = new Promise((done) => { release = done; });
  const app = await start(null);
  await app.signIn({ uid: ME, email: "" });
  release();
  for (let i = 0; i < 5; i++) await settle();
  assert.deepEqual(app.data()["26-349"].habits, { lunch: true });
});

test("a note typed before the person's own data has loaded does not save the demo data", async () => {
  setNow("2026-12-15T09:00:00");
  const helper = await start();
  db[`habitsY/${DEMO}/2026`] = helper.encodeYearCompact({ "26-349": day(all(helper)) }, 2026);
  hold[`habitsY/${ME}/2026`] = new Promise(() => {});
  const app = await start(null);
  await app.signIn({ uid: ME, email: "" });
  app.updateNotes("26-349", "hello");
  await app.save();
  assert.deepEqual(writes, []);
});

test("a failed save says so and is written with the next change", async () => {
  setNow("2026-12-15T09:00:00");
  const app = await start();
  failWrites = true;
  app.updateNotes("26-349", "keep me");
  await app.save();
  assert.match(app.notices().join(), /Not saved/);
  failWrites = false;
  app.toggleHabit("26-349", "lunch");
  await app.save();
  assert.equal((await start()).data()["26-349"].notes, "keep me");
});

test("notes come back exactly as typed", async () => {
  setNow("2026-12-15T09:00:00");
  const app = await start();
  app.updateNotes("26-349", "a &amp; b </textarea><b>");
  app.toggleHabit("26-349", "lunch");
  assert.match(app.get("recentHabits").innerHTML, />a &amp;amp; b &lt;\/textarea&gt;&lt;b&gt;<\/textarea>/);
});

test("averages count the days so far, not the days still to come", async () => {
  setNow("2026-12-02T21:00:00"); // a Wednesday
  const helper = await start();
  const perfect = Object.fromEntries([[11, 29], [11, 30], [12, 1], [12, 2]].map(([m, d]) => [key(2026, m, d), day(all(helper))]));
  db[`habitsY/${ME}/2026`] = helper.encodeYearCompact(perfect, 2026);
  db[`habitsY/${ME}/2025`] = helper.encodeYearCompact({}, 2025);
  const app = await start();
  assert.equal(app.get("monthlyAvg").textContent, "100%");
  assert.equal(app.get("monthAvgScore").textContent, "100%");
  assert.equal(app.get("weekAvgScore").textContent, "100%");
  assert.equal(app.get("weekTotalCompleted").textContent, 48);
  assert.ok(app.charts["Habit Performance Radar"].datasets[0].data.every((v) => v === 100));
});

test("a week with nothing done has no best day", async () => {
  setNow("2026-12-02T21:00:00");
  assert.equal((await start()).get("weekBestDay").textContent, "-");
});

test("the 30-day trend has 30 days at any point in the month", async () => {
  setNow("2026-12-02T21:00:00");
  const { labels, datasets } = (await start()).charts["30-Day Performance Trend"];
  assert.equal(labels.length, 30);
  assert.equal(labels[0], "Nov 3");
  assert.equal(datasets[0].data.length, 30);
});

test("today moves on when the page stays open past midnight", async () => {
  setNow("2026-12-15T23:00:00");
  const app = await start();
  app.habitsConfig.forEach((h) => app.toggleHabit("26-349", h.id));
  assert.equal(app.get("todayScore").textContent, "100%");
  mock.timers.setTime(new Date("2026-12-16T07:00:00").getTime());
  app.toggleHabit("26-350", "lunch");
  assert.equal(app.get("todayScore").textContent, "8%");
});
