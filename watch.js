// 유튜브뮤직 페이지에서 지금 곡·재생 상태가 바뀌면 백그라운드에 알려서
// 툴바 아이콘 툴팁(곡 제목)과 배지(♪)를 갱신한다. 페이지 데이터는 밖으로 보내지 않는다.
(() => {
  let last = "";
  let timer;

  function state() {
    const v = document.querySelector("video");
    const bar = document.querySelector("ytmusic-player-bar");
    const title = bar?.querySelector(".title")?.textContent?.trim() || "";
    const artist = bar?.querySelector(".byline")?.textContent?.trim()?.split("•")[0]?.trim() || "";
    return { title, artist, playing: !!(v && !v.paused && !v.ended) };
  }

  function send() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const s = state();
      const key = JSON.stringify(s);
      if (key === last) return;
      last = key;
      try {
        chrome.runtime.sendMessage({ type: "state", ...s });
      } catch {
        // 확장이 새로고침되면 이 스크립트는 더 이상 쓸 수 없음
        stop();
      }
    }, 300);
  }

  const events = ["play", "pause", "ended", "loadeddata"];
  function onMedia(e) {
    if (e.target?.tagName === "VIDEO") send();
  }
  events.forEach((ev) => document.addEventListener(ev, onMedia, true));

  // 곡이 바뀌면 문서 제목이 바뀜
  const mo = new MutationObserver(send);
  const titleEl = document.querySelector("title");
  if (titleEl) mo.observe(titleEl, { childList: true, characterData: true, subtree: true });

  function stop() {
    events.forEach((ev) => document.removeEventListener(ev, onMedia, true));
    mo.disconnect();
  }

  send();
})();
