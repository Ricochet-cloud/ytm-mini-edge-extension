// 설정 화면: 바꾸는 즉시 저장하고 바로 적용
const ACCENTS = {
  green: ["#1ed760", "#3be477", "초록"],
  purple: ["#a974ff", "#bb93ff", "보라"],
  pink: ["#ff5fa2", "#ff80b6", "핑크"],
  sky: ["#3fb6ff", "#6cc7ff", "하늘"],
  orange: ["#ff8a3d", "#ffa266", "주황"],
  white: ["#f2f2f2", "#ffffff", "화이트"],
};

function applySettings() {
  const [c, h] = ACCENTS[S.accent] || ACCENTS.green;
  document.documentElement.style.setProperty("--green", c);
  document.documentElement.style.setProperty("--green-h", h);
  const b = document.body.classList;
  b.toggle("no-ambient", !S.ambient);
  b.remove("amb-low", "amb-high");
  if (S.ambientLevel !== "mid") b.add("amb-" + S.ambientLevel);
  b.toggle("no-spin", !S.spin);
  document.documentElement.style.setProperty("--ly-size", { s: "17px", m: "20px", l: "24px" }[S.lyricSize] || "20px");
}

async function saveSetting(key, value) {
  S[key] = value;
  await chrome.storage.local.set({ settings: S });
  applySettings();
  if (["showPins", "showHero", "showQuick"].includes(key)) render();
  if (key === "badge") chrome.runtime.sendMessage({ type: "badge-refresh" });
}

// ---------- 화면 구성 ----------
function stGroup(title, rows) {
  const g = el("div", "st-group");
  g.append(textEl("st-gtitle", title));
  const card = el("div", "st-card");
  rows.forEach((r) => card.append(r));
  g.append(card);
  return g;
}

function stRow(label, desc, control) {
  const r = el("div", "st-row");
  const t = el("div", "st-label");
  t.append(textEl("", label));
  if (desc) t.append(textEl("st-desc", desc));
  r.append(t, control);
  return r;
}

function toggle(key) {
  const b = el("button", "switch");
  const sync = () => b.setAttribute("aria-checked", String(!!S[key]));
  sync();
  b.addEventListener("click", async () => {
    await saveSetting(key, !S[key]);
    sync();
  });
  return b;
}

function seg(key, options) {
  const wrap = el("div", "seg");
  const sync = () => wrap.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x.dataset.v === String(S[key])));
  for (const [v, label] of options) {
    const b = el("button");
    b.textContent = label;
    b.dataset.v = String(v);
    b.addEventListener("click", async () => {
      await saveSetting(key, typeof S[key] === "number" ? Number(v) : v);
      sync();
    });
    wrap.append(b);
  }
  sync();
  return wrap;
}

function swatches() {
  const wrap = el("div", "swatches");
  const sync = () => wrap.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x.dataset.v === S.accent));
  for (const [k, [c, , name]] of Object.entries(ACCENTS)) {
    const b = el("button", "sw");
    b.style.background = c;
    b.title = name;
    b.dataset.v = k;
    b.addEventListener("click", async () => {
      await saveSetting("accent", k);
      sync();
    });
    wrap.append(b);
  }
  sync();
  return wrap;
}

function actionBtn(label, fn, danger) {
  const b = el("button", "st-btn" + (danger ? " danger" : ""));
  b.textContent = label;
  b.addEventListener("click", fn);
  return b;
}

function buildSettings() {
  const body = $("#stBody");
  body.replaceChildren(
    stGroup("꾸미기", [
      stRow("포인트 색", null, swatches()),
      stRow("배경 번짐", "지금 곡 커버가 배경으로 번져요", toggle("ambient")),
      stRow("번짐 진하기", null, seg("ambientLevel", [["low", "은은"], ["mid", "보통"], ["high", "진하게"]])),
      stRow("LP 회전", "재생 바 커버가 천천히 돌아요", toggle("spin")),
    ]),
    stGroup("홈 화면", [
      stRow("처음 보여줄 화면", null, seg("startTab", [["last", "마지막"], ["home", "홈"], ["recent", "최근"], ["playlists", "목록"]])),
      stRow("고정됨", null, toggle("showPins")),
      stRow("추천곡 바로 재생", null, toggle("showHero")),
      stRow("빠른 선곡", null, toggle("showQuick")),
    ]),
    stGroup("재생", [
      stRow("볼륨 휠 한 칸", null, seg("volStep", [[2, "2%"], [5, "5%"], [10, "10%"]])),
      stRow("탭 깨우기", "소리가 안 나면 유튜브뮤직 탭을 잠깐 띄워 재생해요", toggle("wake")),
    ]),
    stGroup("가사", [
      stRow("글자 크기", null, seg("lyricSize", [["s", "작게"], ["m", "보통"], ["l", "크게"]])),
      stRow("자동 따라가기", "가사를 열 때 지금 줄을 따라가요", toggle("lyricFollow")),
    ]),
    stGroup("기타", [
      stRow("툴바 ♪ 배지", "재생 중이면 아이콘에 표시해요", toggle("badge")),
      stRow("단축키", "전역 단축키는 여기서 '전역'으로 바꿔요", actionBtn("열기", () => chrome.tabs.create({ url: "edge://extensions/shortcuts" }))),
      stRow("저장된 목록 비우기", "추천·최근·재생목록·가사 캐시", actionBtn("비우기", clearCaches)),
      stRow("직접 고정한 항목", `${localPins.length}개`, actionBtn("초기화", resetLocalPins, true)),
    ]),
    textEl("st-ver", `YTM 미니 v${chrome.runtime.getManifest().version}`)
  );
}

async function clearCaches() {
  await chrome.storage.local.remove(["home", "recent", "playlists", "ytmPins"]);
  await chrome.storage.session.clear().catch(() => {});
  cache = { home: { quick: [], speed: [] }, recent: [], playlists: [], ytmPins: [] };
  trackCache.clear();
  lyricsCache.clear();
  toast("저장된 목록을 비웠어요");
  refreshAll();
}

async function resetLocalPins() {
  if (!localPins.length) return toast("직접 고정한 항목이 없어요");
  localPins = [];
  await chrome.storage.local.set({ localPins });
  toast("직접 고정한 항목을 초기화했어요");
  buildSettings();
  render();
}

// ---------- 열기 / 닫기 ----------
function openSettings() {
  if (ly.open) closeLyrics();
  buildSettings();
  document.body.classList.add("settings-mode");
  $("#settingsView").hidden = false;
}
function closeSettings() {
  document.body.classList.remove("settings-mode");
  $("#settingsView").hidden = true;
}
$("#settingsBtn").addEventListener("click", openSettings);
$("#stBack").addEventListener("click", closeSettings);
document.addEventListener(
  "keydown",
  (e) => {
    if (e.key === "Escape" && !$("#settingsView").hidden) {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeSettings();
    }
  },
  true
);
