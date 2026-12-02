// 백그라운드 서비스 워커
// 1) 수면 타이머
// 2) 재생 보장: 한 번도 화면에 보인 적 없는 탭은 엣지가 미디어 로딩을 미뤄서 소리가 안 남.
//    재생을 눌렀는데 안 틀어지면 유튜브뮤직 탭을 잠깐 띄웠다가 원래 탭으로 돌아온다.
//    (팝업은 탭이 바뀌면 닫히므로 이 작업은 팝업이 아니라 여기서 처리)

const YTM = "https://music.youtube.com/";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

importScripts("common.js");
const run = callAgent;

function waitComplete(tabId, timeout = 15000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(onUpd);
      resolve();
    };
    const onUpd = (id, info) => id === tabId && info.status === "complete" && finish();
    chrome.tabs.onUpdated.addListener(onUpd);
    chrome.tabs.get(tabId).then((t) => t.status === "complete" && finish(), finish);
    setTimeout(finish, timeout);
  });
}

// 실제로 소리가 나고 있는지: 일시정지가 아니고 재생 위치가 앞으로 가는지
async function isPlaying(tabId, waitMs = 1000) {
  const a = await run(tabId, "now");
  if (!a.ok || a.data.paused) return false;
  await sleep(waitMs);
  const b = await run(tabId, "now");
  return b.ok && !b.data.paused && b.data.cur > a.data.cur;
}

// 재생될 때까지 기다림 (최대 timeoutMs). 중간에 멈춰 있으면 한 번만 재생 버튼을 눌러 줌
async function waitUntilPlaying(tabId, timeoutMs = 6000) {
  const start = Date.now();
  let nudged = false;
  while (Date.now() - start < timeoutMs) {
    if (await isPlaying(tabId, 700)) return true;
    if (!nudged && Date.now() - start > 2500) {
      const n = await run(tabId, "now");
      // 곡이 다 불러와졌는데도(readyState≥3) 멈춰 있을 때만 눌러 줌 — 로딩 중에 누르면 오히려 멈춤
      if (n.ok && n.data.hasTrack && n.data.paused && n.data.ready >= 3) await run(tabId, "control", "toggle");
      nudged = true;
    }
    await sleep(300);
  }
  return false;
}

// 탭을 잠깐 화면에 띄운 상태에서 action을 실행하고, 재생이 시작되면 원래 탭으로 돌아감
async function withVisible(tabId, action) {
  if (!(await getSettings()).wake) return action(); // 설정에서 '탭 깨우기'를 끄면 화면 전환 없이 실행만
  const ytmTab = await chrome.tabs.get(tabId);
  const [prev] = await chrome.tabs.query({ active: true, windowId: ytmTab.windowId });
  const needSwitch = !prev || prev.id !== tabId;
  if (needSwitch) {
    await chrome.tabs.update(tabId, { active: true });
    await sleep(400); // 탭이 그려지고 타이머 제한이 풀릴 시간
  }
  try {
    await action();
    await waitUntilPlaying(tabId);
  } finally {
    if (needSwitch && prev) {
      try {
        await chrome.tabs.update(prev.id, { active: true });
      } catch {}
    }
  }
}

async function keepAlive(tabId) {
  try {
    await chrome.tabs.update(tabId, { autoDiscardable: false });
  } catch {}
}

async function playIn(tabId, arg) {
  const res = await run(tabId, "play", arg);
  if (res.data === "reload" || /removed|closed|navigat/i.test(res.error || "")) {
    await sleep(500);
    await waitComplete(tabId);
    await sleep(800);
  }
  return res;
}

// 재생 요청 처리
async function playJob({ tabId, arg, path }) {
  // 탭이 없으면 고정 탭으로 열어서 재생 시작 후 원래 탭으로 복귀
  if (!tabId) {
    const [prev] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const t = await chrome.tabs.create({ url: YTM + (path || ""), pinned: true, active: true });
    await keepAlive(t.id);
    await waitComplete(t.id);
    await waitUntilPlaying(t.id);
    if (prev && prev.id !== t.id) {
      try {
        await chrome.tabs.update(prev.id, { active: true });
      } catch {}
    }
    return { ok: true };
  }

  await keepAlive(tabId);
  const tab = await chrome.tabs.get(tabId);

  // 소리가 나고 있는 탭은 엣지가 느리게 만들지 않으므로 화면 전환 없이 바로 재생
  if (tab.audible) {
    await playIn(tabId, arg);
    if (await waitUntilPlaying(tabId, 3500)) return { ok: true };
    await withVisible(tabId, async () => {});
    return { ok: true };
  }

  // 조용한(멈춰 있던) 탭은 먼저 잠깐 띄운 상태에서 재생을 시작
  await withVisible(tabId, () => playIn(tabId, arg));
  return { ok: true };
}

// 탭 미리 깨우기 (팝업에서 "열기"를 눌렀을 때)
async function openJob() {
  const existing = await chrome.tabs.query({ url: "https://music.youtube.com/*" });
  if (existing.length) return { ok: true, tabId: existing[0].id };
  const [prev] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const t = await chrome.tabs.create({ url: YTM, pinned: true, active: true });
  await keepAlive(t.id);
  await waitComplete(t.id);
  await sleep(800);
  if (prev && prev.id !== t.id) {
    try {
      await chrome.tabs.update(prev.id, { active: true });
    } catch {}
  }
  return { ok: true, tabId: t.id };
}

// 재생/일시정지 버튼
async function toggleJob({ tabId }) {
  await keepAlive(tabId);
  const before = await run(tabId, "now");
  if (!before.ok || !before.data.paused) {
    await run(tabId, "control", "toggle"); // 일시정지는 언제나 바로 됨
    return { ok: true };
  }
  // 일시정지 → 재생: 먼저 백그라운드에서 시도하고, 안 되면 잠깐 띄워서 재생
  await run(tabId, "control", "toggle");
  if (await isPlaying(tabId, 900)) return { ok: true };
  await withVisible(tabId, async () => {});
  return { ok: true };
}

// ---------- 툴바 아이콘: 지금 곡 툴팁 + 재생 중 배지 ----------
async function setBadge(state, tabId) {
  const t = state?.title ? `${state.title}${state.artist ? " - " + state.artist : ""}` : "";
  await chrome.action.setTitle({ title: t ? `${state.playing ? "▶ " : "❚❚ "}${t}\nYTM 미니` : "YTM 미니" });
  const showBadge = (await getSettings()).badge;
  await chrome.action.setBadgeText({ text: showBadge && state?.playing ? "♪" : "" });
  if (state?.playing) await chrome.action.setBadgeBackgroundColor({ color: "#1ed760" });
  if (tabId) await chrome.storage.session.set({ badgeTab: tabId }).catch(() => {});
}

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const { badgeTab } = await chrome.storage.session.get("badgeTab").catch(() => ({}));
  if (badgeTab === tabId) setBadge(null);
});

// ---------- 전역 단축키 ----------
async function findYtmTab() {
  const tabs = await chrome.tabs.query({ url: "https://music.youtube.com/*" });
  return tabs.find((t) => t.audible) || tabs[0] || null;
}

chrome.commands.onCommand.addListener(async (command) => {
  const tab = await findYtmTab();
  if (!tab) return;
  if (command === "toggle-play") return toggleJob({ tabId: tab.id });
  const cmd = { "next-track": "next", "prev-track": "prev" }[command];
  if (cmd) run(tab.id, "control", cmd);
});

// 팝업이 재생을 바로 누른 뒤, 실제로 소리가 나는지 뒤에서 확인하고 안 나면 탭을 깨움
async function ensureJob({ tabId }) {
  await keepAlive(tabId);
  await sleep(500);
  if (await isPlaying(tabId, 900)) return { ok: true };
  await withVisible(tabId, async () => {});
  return { ok: true };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "badge-refresh") {
    getSettings().then((st) => {
      if (!st.badge) chrome.action.setBadgeText({ text: "" });
    });
    return;
  }
  if (msg?.type === "ensure") {
    ensureJob(msg);
    return;
  }
  if (msg?.type === "state") {
    setBadge(msg, sender.tab?.id);
    return;
  }
  const job = { play: playJob, open: openJob, toggle: toggleJob }[msg?.type];
  if (!job) return;
  job(msg).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e?.message || e) }));
  return true; // 비동기 응답
});

// ---------- 수면 타이머 ----------
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== "sleep") return;
  await chrome.storage.local.remove("sleepAt");
  const tabs = await chrome.tabs.query({ url: "https://music.youtube.com/*" });
  for (const t of tabs) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: t.id },
        world: "MAIN",
        func: () => {
          const v = document.querySelector("video");
          if (!v || v.paused) return;
          const btn = document.querySelector("ytmusic-player-bar #play-pause-button");
          if (btn) btn.click();
          else v.pause();
        },
      });
    } catch {}
  }
});
