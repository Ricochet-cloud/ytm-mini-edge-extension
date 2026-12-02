const YTM = "https://music.youtube.com/";
const $ = (s) => document.querySelector(s);

const ICON = {
  play: '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l13-7.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>',
  heart: '<svg viewBox="0 0 24 24"><path d="M12 21s-7.5-4.6-9.6-9.3C.9 8.3 3 4.5 6.7 4.5c2.1 0 3.6 1.1 5.3 3 1.7-1.9 3.2-3 5.3-3 3.7 0 5.8 3.8 4.3 7.2C19.5 16.4 12 21 12 21z"/></svg>',
  heartO: '<svg viewBox="0 0 24 24"><path d="M16.7 4.5c-2.1 0-3.6 1.1-4.7 2.5-1.1-1.4-2.6-2.5-4.7-2.5C3 4.5.9 8.3 2.4 11.7 4.5 16.4 12 21 12 21s7.5-4.6 9.6-9.3c1.5-3.4-.6-7.2-4.9-7.2zm3.1 6.4C18.3 14.2 13.6 17.6 12 18.6c-1.6-1-6.3-4.4-7.8-7.7-1-2.2.3-4.4 2.5-4.4 1.6 0 2.7 1 3.9 2.6L12 10.9l1.4-1.8c1.2-1.6 2.3-2.6 3.9-2.6 2.2 0 3.5 2.2 2.5 4.4z"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M15.4 4.6 8 12l7.4 7.4-1.4 1.4L5.2 12 14 3.2z"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M16 3v2h-1v5l3 3v2h-5v6l-1 1-1-1v-6H6v-2l3-3V5H8V3z"/></svg>',
};

let tabId = null;
let S = { ...SETTINGS_DEFAULT }; // 설정 (settings.js 에서 화면·저장 담당)
let currentTab = "home";
let searchResults = [];
let cache = { home: { quick: [], speed: [] }, recent: [], playlists: [], ytmPins: [] };
let localPins = [];
let loading = new Set();
let detail = null; // { item, tracks, playlistId, loading, error }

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

// 지금 듣는 곡 커버를 흐리게 번진 배경으로 (없으면 첫 고정 항목 커버)
function setAmbient(src) {
  src = src || pinnedList()[0]?.thumb || cache.home.quick[0]?.thumb || "";
  const a = $("#ambientImg");
  if (!src || a.dataset.src === src) return;
  a.dataset.src = src;
  a.classList.remove("on");
  const pre = new Image();
  pre.onload = () => {
    a.src = src;
    a.classList.add("on");
  };
  pre.src = src;
}

// ---------- 탭 / 에이전트 ----------
async function findTab() {
  const tabs = await chrome.tabs.query({ url: "https://music.youtube.com/*" });
  return tabs.find((t) => t.audible) || tabs[0] || null;
}

async function run(action, arg = null) {
  if (!tabId) return { ok: false, error: "유튜브뮤직이 열려 있지 않아요" };
  return callAgent(tabId, action, arg);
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
    (p) => {
      const k = p.playlistId || p.browseId;
      return k && !seen.has(k) && seen.add(k);
    }
  );
}
const keyOf = (p) => p.playlistId || p.browseId;
const isLocalPinned = (k) => localPins.some((p) => keyOf(p) === k);
function toggleLocalPin(it) {
  if (isLocalPinned(keyOf(it))) {
    localPins = localPins.filter((p) => keyOf(p) !== keyOf(it));
    toast("고정 해제했어요");
  } else {
    localPins = [{ type: "playlist", kind: it.kind, playlistId: it.playlistId, browseId: it.browseId, title: it.title, sub: it.sub, thumb: it.thumb }, ...localPins];
    toast("홈에 고정했어요");
  }
  chrome.storage.local.set({ localPins });
  render();
}

// ---------- 렌더 ----------
function rowEl(it, { pinBtn = false, onClick = null } = {}) {
  const r = el("div", "row");
  r.role = "button";
  r.tabIndex = 0;
  const cover = el("div", "cover");
  cover.append(img(it.thumb, "thumb"), el("div", "ov", ICON.play));
  const meta = el("div", "meta");
  meta.append(textEl("t", it.title || "(제목 없음)"), textEl("s", it.sub));
  r.append(cover, meta);
  r.title = it.title || "";
  if (onClick) {
    r.addEventListener("click", onClick);
  } else if (it.type === "playlist") {
    r.addEventListener("click", () => openDetail(it));
    cover.addEventListener("click", (e) => {
      e.stopPropagation();
      playItem(it);
    });
    cover.title = "바로 재생";
  } else {
    r.addEventListener("click", () => playItem(it));
  }
  if (pinBtn) {
    const p = el("button", "pin" + (isLocalPinned(keyOf(it)) || it.pinned ? " on" : ""), ICON.pin);
    p.title = isLocalPinned(keyOf(it)) ? "고정 해제" : "홈에 고정";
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
  fab.title = "바로 재생";
  fab.addEventListener("click", (e) => {
    e.stopPropagation();
    playItem(it);
  });
  b.append(fab);
  b.title = it.title || "";
  b.addEventListener("click", () => openDetail(it));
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

  if (detail) return renderDetail(v);

  if (currentTab === "home") {
    const pins = pinnedList();
    const quick = cache.home.quick;
    if (S.showPins) {
      v.append(textEl("sec-title", "고정됨"));
      if (pins.length) {
        const g = el("div", "grid");
        pins.slice(0, 9).forEach((p) => g.append(tileEl(p)));
        v.append(g);
      } else {
        v.append(textEl("empty", "재생목록 탭에서 📌을 누르면 여기에 고정돼요"));
      }
    }
    if (S.showHero && quick.length) v.append(heroEl(quick));
    if (S.showQuick) {
      v.append(textEl("sec-title", "빠른 선곡"));
      if (quick.length) quick.forEach((q) => v.append(rowEl(q)));
      else v.append(emptyEl(loading.has("home") ? "불러오는 중…" : tabId ? "추천곡을 불러오지 못했어요" : "유튜브뮤직을 열면 추천곡이 보여요"));
    }
    if (!S.showPins && !S.showHero && !S.showQuick) v.append(emptyEl("설정에서 홈에 보여줄 항목을 켜 주세요"));
  } else if (currentTab === "recent") {
    if (cache.recent.length) cache.recent.forEach((s) => v.append(rowEl(s)));
    else v.append(emptyEl(loading.has("recent") ? "불러오는 중…" : "최근 들은 곡이 없어요"));
  } else if (currentTab === "playlists") {
    const seen = new Set();
    const all = [...cache.ytmPins, ...cache.playlists].filter((p) => {
      const k = p.playlistId || p.browseId;
      return !seen.has(k) && seen.add(k);
    });
    if (all.length) all.forEach((p) => v.append(rowEl(p, { pinBtn: true })));
    else v.append(emptyEl(loading.has("playlists") ? "불러오는 중…" : "재생목록이 없어요"));
  } else if (currentTab === "search") {
    if (searchResults === null) v.append(emptyEl("검색 중…"));
    else if (searchResults.length) searchResults.forEach((s) => v.append(rowEl(s)));
    else v.append(emptyEl("검색 결과가 없어요"));
  }
  v.scrollTop = st;
}

function renderDetail(v) {
  const it = detail.item;
  const back = el("button", "back", ICON.back);
  back.title = "뒤로";
  back.addEventListener("click", closeDetail);

  const head = el("div", "dhead");
  const meta = el("div", "dmeta");
  meta.append(
    textEl("kind", { album: "앨범", artist: "아티스트" }[it.kind] || "재생목록"),
    textEl("dtitle", it.title),
    textEl("s", it.sub)
  );
  const playAll = el("button", "btn-green big", ICON.play + "<span>전체 재생</span>");
  playAll.addEventListener("click", () => playItem({ ...it, playlistId: detail.playlistId || it.playlistId }));
  meta.append(playAll);
  head.append(img(it.thumb, "dcover"), meta);
  v.append(back, head);

  if (detail.loading) return v.append(emptyEl("수록곡 불러오는 중…"));
  if (!detail.tracks.length) {
    v.append(emptyEl(detail.error || "수록곡을 불러오지 못했어요"));
    return v.append(textEl("empty hint", "Ctrl+Shift+D를 누르면 문제 확인용 정보가 복사돼요"));
  }
  detail.tracks.forEach((t, i) => {
    // 곡을 누르면 이 목록 안에서 그 곡부터 이어서 재생
    const row = rowEl(
      { ...t, thumb: t.thumb || it.thumb },
      { onClick: () => playItem({ ...t, type: "song", inList: detail.playlistId || it.playlistId }) }
    );
    row.prepend(textEl("num", String(i + 1)));
    v.append(row);
  });
}

const trackCache = new Map(); // 팝업이 열려 있는 동안 + storage.session 에 보관

async function openDetail(it) {
  if (!tabId) return playItem(it);
  const key = it.playlistId || it.browseId;
  let cached = trackCache.get(key);
  if (!cached) {
    const st = await chrome.storage.session.get("tracks:" + key).catch(() => ({}));
    cached = st["tracks:" + key];
  }
  detail = cached
    ? { item: it, tracks: cached.tracks, playlistId: cached.playlistId || it.playlistId, loading: false }
    : { item: it, tracks: [], playlistId: it.playlistId, loading: true };
  $("#view").scrollTop = 0;
  render();
  if (it.thumb) setAmbient(it.thumb);

  // 캐시가 있어도 뒤에서 새로 받아 최신으로 갱신
  const res = await run("tracks", { playlistId: it.playlistId, browseId: it.browseId });
  if (detail?.item !== it) return;
  detail.loading = false;
  if (!res.ok) {
    if (!detail.tracks.length) detail.error = res.error;
    return render();
  }
  detail.playlistId = res.data.playlistId || it.playlistId;
  let tracks = res.data.tracks;
  if (!cached) {
    detail.tracks = tracks;
    render();
  }
  // 나머지 페이지 이어 받기 (최대 10페이지)
  let cont = res.data.cont;
  for (let i = 0; cont && i < 10; i++) {
    const more = await run("tracksMore", cont);
    if (!more.ok || detail?.item !== it) break;
    const seen = new Set(tracks.map((t) => t.videoId));
    tracks = tracks.concat(more.data.tracks.filter((t) => !seen.has(t.videoId)));
    cont = more.data.cont;
    if (!cached) {
      detail.tracks = tracks;
      render();
    }
  }
  if (detail?.item === it) {
    detail.tracks = tracks;
    render();
  }
  const entry = { tracks, playlistId: detail?.playlistId };
  trackCache.set(key, entry);
  chrome.storage.session.set({ ["tracks:" + key]: entry }).catch(() => {});
}

function closeDetail() {
  detail = null;
  render();
}

function setTab(name) {
  detail = null;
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

let holdUntil = 0; // 버튼을 누른 직후에는 폴링 결과로 아이콘을 되돌리지 않음
let nowBusy = false;
async function updateNow() {
  if (!tabId || nowBusy) return;
  nowBusy = true;
  const res = await run("now");
  nowBusy = false;
  if (!res.ok) return;
  const n = res.data;
  if (Date.now() < holdUntil) {
    n.paused = $("#toggleBtn").dataset.paused === "1";
    n.liked = $("#likeBtn").classList.contains("on");
    n.repeat = $("#repeatBtn").dataset.mode || n.repeat;
  }
  $("#nowTitle").textContent = n.hasTrack ? n.title : "재생 중인 곡 없음";
  $("#nowArtist").textContent = n.artist || "";
  const th = $("#nowThumb");
  if (n.thumb) th.src = n.thumb;
  else th.removeAttribute("src");
  setAmbient(n.thumb);
  setToggleIcon(n.paused);
  const lk = $("#likeBtn");
  lk.innerHTML = n.liked ? ICON.heart : ICON.heartO;
  lk.classList.toggle("on", !!n.liked);
  lk.hidden = !n.hasTrack;
  $("#progressFill").style.width = n.dur ? `${(n.cur / n.dur) * 100}%` : "0";
  $("#tCur").textContent = fmtTime(n.cur);
  $("#tDur").textContent = fmtTime(n.dur);
  $("#progress").title = `${fmtTime(n.cur)} / ${fmtTime(n.dur)}`;
  const rp = $("#repeatBtn");
  rp.classList.toggle("on", n.repeat && n.repeat !== "NONE");
  rp.classList.toggle("one", n.repeat === "ONE");
  rp.dataset.mode = n.repeat || "NONE";
  rp.title = { NONE: "반복 꺼짐 (R)", ALL: "전체 반복 (R)", ONE: "한 곡 반복 (R)" }[n.repeat] || "반복 (R)";
  if (typeof n.volume === "number" && !volBusy) lastVol = n.volume;
  lastNow = n;
  if (ly.open) onLyricsTick(n);
}

async function playItem(it, label) {
  let path;
  if (it.type === "song") {
    const list = it.radio ? "RDAMVM" + it.videoId : it.inList;
    path = `watch?v=${encodeURIComponent(it.videoId)}` + (list ? `&list=${encodeURIComponent(list)}` : "");
  } else if (it.playlistId) {
    path = `watch?list=${encodeURIComponent(it.playlistId)}`;
  } else {
    path = `browse/${encodeURIComponent(it.browseId)}`;
  }
  toast(label || `▶ ${it.title}`);
  const arg = it.type === "song"
    ? { videoId: it.videoId, radio: !!it.radio, playlistId: it.inList || undefined }
    : { playlistId: it.playlistId, browseId: it.browseId };
  // 재생 확인·탭 깨우기는 백그라운드에서 (탭을 잠깐 띄우면 팝업이 닫혀도 계속 진행됨)
  const res = await chrome.runtime.sendMessage({ type: "play", tabId, arg, path });
  if (res && !res.ok) toast("재생 실패: " + res.error);
  setTimeout(updateNow, 300);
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
  toast("유튜브뮤직을 여는 중…");
  setOnline(true);
  ["home", "pinned", "recent", "playlists"].forEach((k) => loading.add(k));
  render();
  const res = await chrome.runtime.sendMessage({ type: "open" });
  if (!res?.ok) return toast("열기 실패");
  tabId = res.tabId;
  refreshAll();
  updateNow();
  setInterval(updateNow, 1000);
}

// 재생/일시정지: 다시 재생할 때 소리가 안 나면 백그라운드가 탭을 깨움
function setToggleIcon(paused) {
  const b = $("#toggleBtn");
  b.dataset.paused = paused ? "1" : "0";
  b.innerHTML = paused ? ICON.play : ICON.pause;
}

// 누르는 즉시 화면부터 바꾸고(낙관적 업데이트), 실제 명령은 그다음에 보냄
function optimistic(cmd) {
  holdUntil = Date.now() + 1500;
  if (cmd === "toggle") setToggleIcon($("#toggleBtn").dataset.paused !== "1");
  if (cmd === "like") {
    const lk = $("#likeBtn");
    const on = !lk.classList.contains("on");
    lk.classList.toggle("on", on);
    lk.innerHTML = on ? ICON.heart : ICON.heartO;
  }
  // 유튜브뮤직 셔플은 켜기/끄기가 아니라 '지금 대기열을 한 번 섞기' 버튼
  if (cmd === "shuffle") {
    const b = $("#shuffleBtn");
    b.classList.remove("spin");
    void b.offsetWidth;
    b.classList.add("spin");
    toast("🔀 대기열을 섞었어요");
  }
  if (cmd === "repeat") {
    const rp = $("#repeatBtn");
    const next = { NONE: "ALL", ALL: "ONE", ONE: "NONE" }[rp.dataset.mode || "NONE"];
    rp.dataset.mode = next;
    rp.classList.toggle("on", next !== "NONE");
    rp.classList.toggle("one", next === "ONE");
  }
}

async function control(cmd) {
  const wasPaused = $("#toggleBtn").dataset.paused === "1";
  optimistic(cmd);
  await run("control", cmd);
  // 멈춤 → 재생일 때만, 실제로 소리가 나는지 백그라운드가 뒤에서 확인 (안 나면 탭을 깨움)
  if (cmd === "toggle" && wasPaused) chrome.runtime.sendMessage({ type: "ensure", tabId });
  setTimeout(updateNow, 400);
}

// ---------- 초기화 ----------
async function init() {
  $("#greet").textContent = greeting();
  setToggleIcon(true);

  const st = await chrome.storage.local.get(["home", "recent", "playlists", "ytmPins", "localPins", "lastTab"]);
  cache.home = st.home || cache.home;
  cache.recent = st.recent || [];
  cache.playlists = st.playlists || [];
  cache.ytmPins = st.ytmPins || [];
  localPins = st.localPins || [];
  S = await getSettings();
  if (typeof applySettings === "function") applySettings();
  const start = S.startTab === "last" ? st.lastTab : S.startTab;
  if (["home", "recent", "playlists"].includes(start)) currentTab = start;

  const tab = await findTab();
  tabId = tab?.id ?? null;
  setOnline(!!tabId);
  setTab(currentTab);
  setAmbient();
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
  b.addEventListener("click", () => control(b.dataset.cmd))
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

// ---------- 가사 ----------
let lastNow = null;
const ly = { open: false, vid: "", lines: [], source: "", follow: true, userUntil: 0, loading: false, timer: null };
const lyricsCache = new Map();
// 가사는 시간 정보 없이 오므로, 보통 곡 앞뒤 전주/후주를 빼고 재생 비율로 현재 줄을 추정
const LY_START = 0.06;
const LY_SPAN = 0.88;

function openLyrics() {
  if (!lastNow?.hasTrack) return toast("재생 중인 곡이 없어요");
  ly.open = true;
  ly.follow = S.lyricFollow;
  $("#lyFollow").classList.toggle("on", ly.follow);
  document.body.classList.add("lyrics-mode");
  $("#lyricsView").hidden = false;
  setLyricsHead(lastNow);
  loadLyrics(lastNow.vid);
  clearInterval(ly.timer);
  ly.timer = setInterval(updateNow, 500); // 가사 화면에서는 더 자주 갱신
}

function closeLyrics() {
  ly.open = false;
  clearInterval(ly.timer);
  document.body.classList.remove("lyrics-mode");
  $("#lyricsView").hidden = true;
}

function setLyricsHead(n) {
  const c = $("#lyCover");
  if (n.thumb) c.src = n.thumb;
  $("#lyTitle").textContent = n.title || "";
  $("#lyArtist").textContent = n.artist || "";
}

async function loadLyrics(vid) {
  ly.vid = vid || "";
  ly.lines = [];
  const body = $("#lyBody");
  body.scrollTop = 0;
  const cached = lyricsCache.get(ly.vid);
  if (cached) return showLyrics(cached);
  body.replaceChildren(textEl("ly-empty", "가사를 불러오는 중…"));
  ly.loading = true;
  const res = await run("lyrics", vid || null);
  ly.loading = false;
  if (!ly.open || (vid && ly.vid !== vid)) return;
  if (!res.ok) {
    body.replaceChildren(textEl("ly-empty", "가사를 불러오지 못했어요\n" + res.error));
    return;
  }
  lyricsCache.set(res.data.videoId || ly.vid, res.data);
  showLyrics(res.data);
}

function showLyrics(data) {
  ly.lines = data.lines || [];
  ly.source = data.source || "";
  const body = $("#lyBody");
  body.replaceChildren();
  if (!ly.lines.some((l) => l.trim())) {
    const e = el("div", "ly-empty");
    const big = el("span", "big");
    big.textContent = "♪";
    e.append(big, document.createTextNode("이 곡은 가사가 없어요"), el("br"), document.createTextNode("음악에 그대로 빠져 보세요"));
    body.append(e);
    return;
  }
  let k = 0;
  const total = ly.lines.filter((l) => l.trim()).length;
  ly.lines.forEach((line) => {
    if (!line.trim()) return body.append(el("div", "ly-gap"));
    const d = textEl("ly-line", line);
    const idx = k++;
    d.dataset.idx = idx;
    // 줄을 누르면 그 줄 위치(추정)로 이동
    d.addEventListener("click", async () => {
      const ratio = LY_START + (idx / total) * LY_SPAN;
      ly.userUntil = 0;
      await run("seek", ratio);
      updateNow();
    });
    body.append(d);
  });
  const src = textEl("ly-source", [ly.source, "현재 줄은 재생 시간으로 추정해요"].filter(Boolean).join(" · "));
  body.append(src);
  if (lastNow) onLyricsTick(lastNow);
}

function onLyricsTick(n) {
  if (!n.hasTrack) return;
  if (n.vid && n.vid !== ly.vid && !ly.loading) {
    setLyricsHead(n);
    return loadLyrics(n.vid);
  }
  const lines = [...$("#lyBody").querySelectorAll(".ly-line")];
  if (!lines.length || !n.dur) return;
  const p = (n.cur / n.dur - LY_START) / LY_SPAN;
  const cur = Math.max(0, Math.min(lines.length - 1, Math.floor(p * lines.length)));
  lines.forEach((d, i) => {
    d.classList.toggle("active", i === cur && p >= 0);
    d.classList.toggle("near", Math.abs(i - cur) === 1 && p >= 0);
  });
  if (ly.follow && Date.now() > ly.userUntil && p >= 0) {
    const body = $("#lyBody");
    const target = lines[cur].offsetTop - body.clientHeight * 0.4;
    if (Math.abs(body.scrollTop - target) > 4) body.scrollTo({ top: target, behavior: "smooth" });
  }
}

// 직접 스크롤하면 4초 동안은 자동으로 따라가지 않음
["wheel", "touchmove"].forEach((ev) =>
  $("#lyBody").addEventListener(ev, () => (ly.userUntil = Date.now() + 4000), { passive: true })
);
$("#lyClose").addEventListener("click", closeLyrics);
$("#lyFollow").addEventListener("click", () => {
  ly.follow = !ly.follow;
  ly.userUntil = 0;
  $("#lyFollow").classList.toggle("on", ly.follow);
  toast(ly.follow ? "가사를 자동으로 따라가요" : "자동 따라가기를 껐어요");
  if (ly.follow && lastNow) onLyricsTick(lastNow);
});
document.querySelectorAll(".bar-row .meta, .bar-row .thumb").forEach((e) =>
  e.addEventListener("click", () => (ly.open ? closeLyrics() : openLyrics()))
);

// ---------- 시간 / 볼륨 ----------
function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const ss = String(sec % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

let lastVol = 50;
let volBusy = false;
let volTimer;
let volQueue = 0;
function showVol(v) {
  $("#volPop").hidden = false;
  $("#volFill").style.width = v + "%";
  $("#volNum").textContent = v;
  $("#volIcon").textContent = v === 0 ? "🔇" : v < 40 ? "🔈" : v < 75 ? "🔉" : "🔊";
  clearTimeout(volTimer);
  volTimer = setTimeout(() => ($("#volPop").hidden = true), 1200);
}
// 휠을 빠르게 굴려도 요청이 밀리지 않게 모아서 보냄
async function changeVolume(delta) {
  if (!tabId) return;
  volQueue += delta;
  showVol(Math.max(0, Math.min(100, lastVol + volQueue)));
  if (volBusy) return;
  volBusy = true;
  while (volQueue) {
    const d = volQueue;
    volQueue = 0;
    const res = await run("volume", d);
    if (res.ok) lastVol = res.data;
  }
  volBusy = false;
  showVol(lastVol);
}
$("#bar").addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    changeVolume(e.deltaY < 0 ? S.volStep : -S.volStep);
  },
  { passive: false }
);

// ---------- 수면 타이머 ----------
let sleepAt = 0;
function updateSleep() {
  const left = sleepAt ? Math.max(0, Math.ceil((sleepAt - Date.now()) / 60000)) : 0;
  $("#sleepLeft").textContent = left ? `${left}분` : "";
  $("#sleepBtn").classList.toggle("on", !!left);
}
async function setSleep(min) {
  await chrome.alarms.clear("sleep");
  if (min > 0) {
    sleepAt = Date.now() + min * 60000;
    chrome.alarms.create("sleep", { when: sleepAt });
    chrome.storage.local.set({ sleepAt });
    toast(`🌙 ${min}분 뒤에 재생을 멈출게요`);
  } else {
    sleepAt = 0;
    chrome.storage.local.remove("sleepAt");
    toast("수면 타이머를 껐어요");
  }
  $("#sleepMenu").hidden = true;
  updateSleep();
}
$("#sleepBtn").addEventListener("click", (e) => {
  e.stopPropagation();
  $("#sleepMenu").hidden = !$("#sleepMenu").hidden;
});
document.querySelectorAll("#sleepMenu [data-min]").forEach((b) =>
  b.addEventListener("click", () => setSleep(Number(b.dataset.min)))
);
document.addEventListener("click", (e) => {
  if (!e.target.closest("#sleepMenu")) $("#sleepMenu").hidden = true;
});
chrome.storage.local.get("sleepAt").then((r) => {
  sleepAt = r.sleepAt && r.sleepAt > Date.now() ? r.sleepAt : 0;
  updateSleep();
  setInterval(updateSleep, 15000);
});

// ---------- 키보드 단축키 (팝업 안) ----------
// Ctrl+Shift+D: 문제 보고용 진단 정보를 클립보드에 복사 (지금 열린 재생목록 기준)
async function copyDiagnostics() {
  if (!tabId) return toast("유튜브뮤직 탭이 없어요");
  toast("진단 정보 모으는 중…");
  const it = detail?.item || pinnedList()[0] || cache.playlists[0] || {};
  const res = await run("debug", { playlistId: it.playlistId, browseId: it.browseId });
  const text = JSON.stringify({ item: { title: it.title, playlistId: it.playlistId, browseId: it.browseId }, ...res }, null, 1);
  try {
    await navigator.clipboard.writeText(text);
    toast("진단 정보를 복사했어요 — 채팅에 붙여 넣어 주세요");
  } catch {
    toast("복사 실패: " + (res.error || "클립보드 권한"));
  }
}

document.addEventListener("keydown", async (e) => {
  if (e.ctrlKey && e.shiftKey && (e.key === "D" || e.key === "d")) {
    e.preventDefault();
    return copyDiagnostics();
  }
  const typing = e.target.matches("input, textarea");
  if (e.key === "/" && !typing) {
    e.preventDefault();
    return $("#q").focus();
  }
  if (e.key === "Escape") {
    if (ly.open) {
      e.preventDefault();
      return closeLyrics();
    }
    if (detail) return closeDetail();
    if (typing) return e.target.blur();
  }
  if (typing) return;
  if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    e.preventDefault();
    return changeVolume(e.key === "ArrowUp" ? S.volStep : -S.volStep);
  }
  const cmd = {
    " ": "toggle", ArrowLeft: "prev", ArrowRight: "next",
    l: "like", L: "like", s: "shuffle", S: "shuffle", r: "repeat", R: "repeat",
  }[e.key];
  if (cmd) {
    e.preventDefault();
    control(cmd);
  }
});

init();
