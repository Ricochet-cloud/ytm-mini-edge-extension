// 백그라운드 서비스 워커
// 1) 수면 타이머
// 2) 재생 보장: 한 번도 화면에 보인 적 없는 탭은 엣지가 미디어 로딩을 미뤄서 소리가 안 남.
//    재생을 눌렀는데 안 틀어지면 유튜브뮤직 탭을 잠깐 띄웠다가 원래 탭으로 돌아온다.
//    (팝업은 탭이 바뀌면 닫히므로 이 작업은 팝업이 아니라 여기서 처리)

const YTM = "https://music.youtube.com/";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(tabId, action, arg = null) {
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
async function isPlaying(tabId, waitMs = 1200) {
  const a = await run(tabId, "now");
  if (!a.ok || a.data.paused) return false;
  await sleep(waitMs);
  const b = await run(tabId, "now");
  return b.ok && !b.data.paused && b.data.cur > a.data.cur;
}

// 탭을 잠깐 보여줘서 미디어를 깨우고, 원래 보던 탭으로 돌아감
async function wake(tabId) {
  const ytmTab = await chrome.tabs.get(tabId);
  const [prev] = await chrome.tabs.query({ active: true, windowId: ytmTab.windowId });
  await chrome.tabs.update(tabId, { active: true });
  await sleep(700);
  const n = await run(tabId, "now");
  if (n.ok && n.data.hasTrack && n.data.paused) await run(tabId, "control", "toggle");
  await sleep(500);
  if (prev && prev.id !== tabId) {
    try {
      await chrome.tabs.update(prev.id, { active: true });
    } catch {}
  }
}

async function keepAlive(tabId) {
  try {
    await chrome.tabs.update(tabId, { autoDiscardable: false });
  } catch {}
}

// 재생 요청 처리
async function playJob({ tabId, arg, path }) {
  // 탭이 없으면 고정 탭으로 열고, 잠깐 보여준 뒤 원래 탭으로 복귀
  if (!tabId) {
    const [prev] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const t = await chrome.tabs.create({ url: YTM + (path || ""), pinned: true, active: true });
    await keepAlive(t.id);
    await waitComplete(t.id);
    await sleep(1500);
    const n = await run(t.id, "now");
    if (n.ok && n.data.hasTrack && n.data.paused) await run(t.id, "control", "toggle");
    await sleep(500);
    if (prev && prev.id !== t.id) {
      try {
        await chrome.tabs.update(prev.id, { active: true });
      } catch {}
    }
    return { ok: true };
  }

  await keepAlive(tabId);
  const res = await run(tabId, "play", arg);
  if (!res.ok && !/removed|closed|navigat/i.test(res.error || "")) return res;
  if (res.data === "reload") {
    await sleep(500);
    await waitComplete(tabId);
    await sleep(1500);
  } else {
    await sleep(800);
  }
  if (!(await isPlaying(tabId))) await wake(tabId);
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

// 재생 버튼(▶)을 눌렀는데 소리가 안 날 때도 깨우기
async function toggleJob({ tabId }) {
  await keepAlive(tabId);
  const before = await run(tabId, "now");
  await run(tabId, "control", "toggle");
  // 일시정지 → 재생으로 바꾼 경우에만 실제 재생 여부 확인
  if (before.ok && before.data.paused) {
    await sleep(600);
    if (!(await isPlaying(tabId, 900))) await wake(tabId);
  }
  return { ok: true };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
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
