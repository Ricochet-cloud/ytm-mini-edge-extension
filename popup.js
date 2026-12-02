const YTM = "https://music.youtube.com/";
const $ = (s) => document.querySelector(s);

const ICON = {
  play: '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l13-7.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M16 3v2h-1v5l3 3v2h-5v6l-1 1-1-1v-6H6v-2l3-3V5H8V3z"/></svg>',
};

let tabId = null;
let currentTab = "home";
let searchResults = [];
let cache = { home: { quick: [], speed: [] }, recent: [], playlists: [], ytmPins: [] };
let localPins = [];
let loading = new Set();

// ---------- 유틸 ----------
function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html; // 고정 아이콘(SVG) 전용, 외부 데이터는 textContent로만 넣음
  return e;
}
function img(src, cls) {
  const i = el("img", cls);
  i.alt = "";
  if (src) i.src = src;
  return i;
}
function textEl(cls, text) {
  const e = el("div", cls);
  e.textContent = text || "";
  return e;
}
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), 1800);
}
function greeting() {
  const h = new Date().getHours();
  if (h < 5) return "늦은 밤이에요";
  if (h < 12) return "좋은 아침이에요";
  if (h < 18) return "좋은 오후예요";
  return "좋은 저녁이에요";
}
const shuffle = (a) => a.map((x) => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map((p) => p[1]);

// ---------- 탭 / 에이전트 ----------
async function findTab() {
  const tabs = await chrome.tabs.query({ url: "https://music.youtube.com/*" });
  return tabs.find((t) => t.audible) || tabs[0] || null;
}

async function run(action, arg = null) {
  if (!tabId) return { ok: false, error: "유튜브뮤직이 열려 있지 않아요" };
  try {
    await chrome.scripting.executeScript({ target: { tabId }, world: "MAIN", files: ["agent.js"] });
    const [res] = await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: (a, b) => window.__ytmMini.run(a, b),
      args: [action, arg],
    });
    return res?.result ?? { ok: false, error: "응답 없음" };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

function waitTabComplete(id) {
  return new Promise((resolve) => {
    const done = () => {
      chrome.tabs.onUpdated.removeListener(onUpd);
      resolve();
    };
    const onUpd = (tid, info) => tid === id && info.status === "complete" && done();
    chrome.tabs.onUpdated.addListener(onUpd);
    chrome.tabs.get(id).then((t) => t.status === "complete" && done());
    setTimeout(done, 15000);
  });
}

// ---------- 고정 ----------
function pinnedList() {
  const seen = new Set();
  return [...cache.home.speed, ...cache.ytmPins, ...localPins].filter(
    (p) => p.playlistId && !seen.has(p.playlistId) && seen.add(p.playlistId)
  );
}
const isLocalPinned = (id) => localPins.some((p) => p.playlistId === id);
function toggleLocalPin(it) {
  if (isLocalPinned(it.playlistId)) {
    localPins = localPins.filter((p) => p.playlistId !== it.playlistId);
    toast("고정 해제했어요");
  } else {
    localPins = [{ type: "playlist", playlistId: it.playlistId, title: it.title, sub: it.sub, thumb: it.thumb }, ...localPins];
    toast("홈에 고정했어요");
  }
  chrome.storage.local.set({ localPins });
  render();
}

// ---------- 렌더 ----------
function rowEl(it, { pinBtn = false } = {}) {
  const r = el("div", "row");
  r.role = "button";
  r.tabIndex = 0;
  const cover = el("div", "cover");
  cover.append(img(it.thumb, "thumb"), el("div", "ov", ICON.play));
  const meta = el("div", "meta");
  meta.append(textEl("t", it.title || "(제목 없음)"), textEl("s", it.sub));
  r.append(cover, meta);
  r.title = it.title || "";
  r.addEventListener("click", () => playItem(it));
  if (pinBtn) {
    const p = el("button", "pin" + (isLocalPinned(it.playlistId) || it.pinned ? " on" : ""), ICON.pin);
    p.title = isLocalPinned(it.playlistId) ? "고정 해제" : "홈에 고정";
    p.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleLocalPin(it);
    });
    r.append(p);
  }
  return r;
}

function tileEl(it) {
  const b = el("button", "tile");
  b.append(img(it.thumb), textEl("t", it.title));
  const fab = el("span", "fab", ICON.play);
  b.append(fab);
  b.title = it.title || "";
  b.addEventListener("click", () => playItem(it));
  return b;
}

function heroEl(quick) {
  const b = el("button", "hero");
  const covers = el("div", "covers");
  quick.slice(0, 3).forEach((q) => covers.append(img(q.thumb)));
  const meta = el("div", "meta");
  meta.append(textEl("t", "추천곡 바로 재생"), textEl("s", "빠른 선곡 기반 추천 라디오"));
  b.append(covers, meta, el("span", "fab", ICON.play));
  b.addEventListener("click", () => {
    const pick = shuffle(quick)[0];
    playItem({ ...pick, radio: true }, `추천 라디오 · ${pick.title}`);
  });
  return b;
}

function emptyEl(msg) {
  return textEl("empty", msg);
}

function render() {
  const v = $("#view");
  const st = v.scrollTop;
  v.replaceChildren();

  if (currentTab === "home") {
    const pins = pinnedList();
    const quick = cache.home.quick;
    v.append(textEl("sec-title", "고정됨"));
    if (pins.length) {
      const g = el("div", "grid");
      pins.slice(0, 8).forEach((p) => g.append(tileEl(p)));
      v.append(g);
    } else {
      v.append(textEl("empty", "재생목록 탭에서 📌을 누르면 여기에 고정돼요"));
    }
    if (quick.length) v.append(heroEl(quick));
    v.append(textEl("sec-title", "빠른 선곡"));
    if (quick.length) quick.forEach((q) => v.append(rowEl(q)));
    else v.append(emptyEl(loading.has("home") ? "불러오는 중…" : tabId ? "추천곡을 불러오지 못했어요" : "유튜브뮤직을 열면 추천곡이 보여요"));
  } else if (currentTab === "recent") {
    if (cache.recent.length) cache.recent.forEach((s) => v.append(rowEl(s)));
    else v.append(emptyEl(loading.has("recent") ? "불러오는 중…" : "최근 들은 곡이 없어요"));
  } else if (currentTab === "playlists") {
    const seen = new Set();
    const all = [...cache.ytmPins, ...cache.playlists].filter((p) => !seen.has(p.playlistId) && seen.add(p.playlistId));
    if (all.length) all.forEach((p) => v.append(rowEl(p, { pinBtn: true })));
    else v.append(emptyEl(loading.has("playlists") ? "불러오는 중…" : "재생목록이 없어요"));
  } else if (currentTab === "search") {
    if (searchResults === null) v.append(emptyEl("검색 중…"));
    else if (searchResults.length) searchResults.forEach((s) => v.append(rowEl(s)));
    else v.append(emptyEl("검색 결과가 없어요"));
  }
  v.scrollTop = st;
}

function setTab(name) {
  if (name !== currentTab) $("#view").scrollTop = 0;
  currentTab = name;
  document.querySelectorAll(".chip").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  render();
}

// ---------- 데이터 ----------
async function refresh(kind) {
  if (!tabId) return;
  loading.add(kind);
  const res = await run(kind);
  loading.delete(kind);
  if (res.ok) {
    const key = kind === "pinned" ? "ytmPins" : kind;
    cache[key] = res.data;
    chrome.storage.local.set({ [key]: res.data });
  }
  render();
}

function refreshAll() {
  refresh("home");
  refresh("pinned");
  refresh("recent");
  refresh("playlists");
}

async function updateNow() {
  if (!tabId) return;
  const res = await run("now");
  if (!res.ok) return;
  const n = res.data;
  $("#nowTitle").textContent = n.hasTrack ? n.title : "재생 중인 곡 없음";
  $("#nowArtist").textContent = n.artist || "";
  const th = $("#nowThumb");
  if (n.thumb) th.src = n.thumb;
  else th.removeAttribute("src");
  $("#toggleBtn").innerHTML = n.paused ? ICON.play : ICON.pause;
  $("#progressFill").style.width = n.dur ? `${(n.cur / n.dur) * 100}%` : "0";
}

async function playItem(it, label) {
  let path;
  if (it.type === "song") {
    path = `watch?v=${encodeURIComponent(it.videoId)}` + (it.radio ? `&list=RDAMVM${encodeURIComponent(it.videoId)}` : "");
  } else {
    path = `watch?list=${encodeURIComponent(it.playlistId)}`;
  }
  if (!tabId) {
    await chrome.tabs.create({ url: YTM + path, pinned: true, active: true });
    return;
  }
  toast(label || `▶ ${it.title}`);
  const arg = it.type === "song" ? { videoId: it.videoId, radio: !!it.radio } : { playlistId: it.playlistId };
  const res = await run("play", arg);
  if (!res.ok && !/removed|closed|navigat/i.test(res.error || "")) toast("재생 실패: " + res.error);
  setTimeout(updateNow, 1500);
}

async function doSearch(q) {
  q = q.trim();
  const chip = document.querySelector('[data-tab="search"]');
  if (!q) {
    chip.hidden = true;
    return setTab("home");
  }
  if (!tabId) return toast("먼저 유튜브뮤직을 열어 주세요");
  chip.hidden = false;
  searchResults = null;
  setTab("search");
  const res = await run("search", q);
  searchResults = res.ok ? res.data : [];
  if (!res.ok) toast(res.error);
  render();
}

function setOnline(on) {
  $("#bar").hidden = !on;
  $("#offline").hidden = on;
}

async function openBackgroundTab() {
  const t = await chrome.tabs.create({ url: YTM, pinned: true, active: false });
  tabId = t.id;
  setOnline(true);
  ["home", "pinned", "recent", "playlists"].forEach((k) => loading.add(k));
  render();
  await waitTabComplete(t.id);
  refreshAll();
  updateNow();
  setInterval(updateNow, 1000);
}

// ---------- 초기화 ----------
async function init() {
  $("#greet").textContent = greeting();
  $("#toggleBtn").innerHTML = ICON.play;

  const st = await chrome.storage.local.get(["home", "recent", "playlists", "ytmPins", "localPins", "lastTab"]);
  cache.home = st.home || cache.home;
  cache.recent = st.recent || [];
  cache.playlists = st.playlists || [];
  cache.ytmPins = st.ytmPins || [];
  localPins = st.localPins || [];
  if (["home", "recent", "playlists"].includes(st.lastTab)) currentTab = st.lastTab;

  const tab = await findTab();
  tabId = tab?.id ?? null;
  setOnline(!!tabId);
  setTab(currentTab);
  if (!tabId) return;

  updateNow();
  refreshAll();
  setInterval(updateNow, 1000);
}

document.querySelectorAll(".chip").forEach((b) =>
  b.addEventListener("click", () => {
    setTab(b.dataset.tab);
    if (b.dataset.tab !== "search") chrome.storage.local.set({ lastTab: b.dataset.tab });
  })
);
document.querySelectorAll("[data-cmd]").forEach((b) =>
  b.addEventListener("click", async () => {
    await run("control", b.dataset.cmd);
    setTimeout(updateNow, 300);
  })
);
$("#progress").addEventListener("click", async (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  await run("seek", (e.clientX - r.left) / r.width);
  updateNow();
});
$("#searchForm").addEventListener("submit", (e) => {
  e.preventDefault();
  doSearch($("#q").value);
});
$("#q").addEventListener("search", () => !$("#q").value && doSearch(""));
$("#openBg").addEventListener("click", openBackgroundTab);
$("#openTab").addEventListener("click", async () => {
  if (tabId) {
    const t = await chrome.tabs.update(tabId, { active: true });
    chrome.windows.update(t.windowId, { focused: true });
  } else {
    chrome.tabs.create({ url: YTM, pinned: true });
  }
});

init();
