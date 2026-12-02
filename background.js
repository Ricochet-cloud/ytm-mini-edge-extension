// 수면 타이머: 지정한 시간이 되면 유튜브뮤직 재생을 멈춘다.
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
