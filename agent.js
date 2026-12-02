// 유튜브뮤직 페이지 안(MAIN world)에서 실행되는 에이전트.
// 팝업이 chrome.scripting으로 주입하고 window.__ytmMini.run(action, arg)를 호출한다.
(() => {
  if (window.__ytmMini) return;

  const ORIGIN = location.origin;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const cfg = (k) => {
    try {
      return window.ytcfg?.get?.(k) ?? window.ytcfg?.data_?.[k];
    } catch {
      return undefined;
    }
  };

  // ---------- 인증 / API ----------
  function getCookie(name) {
    const esc = name.replace(/[$()*+.?[\\\]^{|}]/g, "\\$&");
    const m = document.cookie.match(new RegExp("(?:^|; )" + esc + "=([^;]*)"));
    return m ? decodeURIComponent(m[1]) : null;
  }

  async function sha1(s) {
    const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(s));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  async function authHeader() {
    const sid = getCookie("SAPISID") || getCookie("__Secure-3PAPISID");
    if (!sid) return null;
    const ts = Math.floor(Date.now() / 1000);
    return `SAPISIDHASH ${ts}_${await sha1(`${ts} ${sid} ${ORIGIN}`)}`;
  }

  async function waitReady() {
    for (let i = 0; i < 50; i++) {
      if (cfg("INNERTUBE_CONTEXT")) return;
      await sleep(100);
    }
    throw new Error("유튜브뮤직 페이지가 아직 준비되지 않았어요");
  }

  async function api(endpoint, body) {
    await waitReady();
    const headers = {
      "Content-Type": "application/json",
      "X-Origin": ORIGIN,
      "X-Goog-AuthUser": String(cfg("SESSION_INDEX") ?? 0),
      "X-Youtube-Client-Name": String(cfg("INNERTUBE_CONTEXT_CLIENT_NAME") ?? 67),
      "X-Youtube-Client-Version": String(cfg("INNERTUBE_CLIENT_VERSION") ?? ""),
    };
    const auth = await authHeader();
    if (auth) headers.Authorization = auth;
    const vd = cfg("VISITOR_DATA");
    if (vd) headers["X-Goog-Visitor-Id"] = vd;
    const key = cfg("INNERTUBE_API_KEY");
    const url = `/youtubei/v1/${endpoint}?prettyPrint=false${key ? `&key=${key}` : ""}`;
    const res = await fetch(url, {
      method: "POST",
      credentials: "include",
      headers,
      body: JSON.stringify({ context: cfg("INNERTUBE_CONTEXT"), ...body }),
    });
    if (!res.ok) throw new Error(`요청 실패 (HTTP ${res.status})`);
    return res.json();
  }

  // ---------- 응답 파싱 ----------
  const txt = (t) => (t ? t.simpleText ?? (t.runs || []).map((r) => r.text).join("") : "");

  function thumbOf(r) {
    const list = r?.musicThumbnailRenderer?.thumbnail?.thumbnails || r?.thumbnails || [];
    const best = list.find((x) => x.width >= 100) || list[list.length - 1];
    return best?.url || "";
  }

  function collect(o, key, out = []) {
    if (!o || typeof o !== "object") return out;
    if (Array.isArray(o)) {
      for (const x of o) collect(x, key, out);
      return out;
    }
    for (const k in o) {
      if (k === key) out.push(o[k]);
      else collect(o[k], key, out);
    }
    return out;
  }

  function videoIdOf(r) {
    return (
      r.playlistItemData?.videoId ||
      r.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
        ?.playNavigationEndpoint?.watchEndpoint?.videoId ||
      r.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]
        ?.navigationEndpoint?.watchEndpoint?.videoId ||
      null
    );
  }

  function songsFrom(json, limit = 40) {
    const seen = new Set();
    const out = [];
    for (const r of collect(json, "musicResponsiveListItemRenderer")) {
      const id = videoIdOf(r);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const cols = r.flexColumns || [];
      out.push({
        type: "song",
        videoId: id,
        title: txt(cols[0]?.musicResponsiveListItemFlexColumnRenderer?.text),
        sub: cols
          .slice(1)
          .map((c) => txt(c.musicResponsiveListItemFlexColumnRenderer?.text))
          .filter(Boolean)
          .join(" · "),
        thumb: thumbOf(r.thumbnail),
      });
      if (out.length >= limit) break;
    }
    return out;
  }

  function topCardFrom(json) {
    for (const c of collect(json, "musicCardShelfRenderer")) {
      const run = c.title?.runs?.[0];
      const id = run?.navigationEndpoint?.watchEndpoint?.videoId;
      if (id) {
        return {
          type: "song",
          videoId: id,
          title: run.text,
          sub: txt(c.subtitle),
          thumb: thumbOf(c.thumbnail),
        };
      }
    }
    return null;
  }

  // 고정(핀) 여부: 부제 앞의 📌 배지로 판단. 메뉴(고정/고정 해제 토글)는 모든 항목에 있으므로 제외하고 검사
  const PIN_ICON = /"iconType":"(KEEP|PUSH_PIN|PIN)[A-Z_]*"/;
  const isPinned = (r) => {
    for (const k in r) {
      if (k === "menu" || k === "thumbnailOverlay" || k === "overlay") continue;
      if (PIN_ICON.test(JSON.stringify(r[k]))) return true;
    }
    return false;
  };

  function playlistsFrom(json, { pinnedOnly = false } = {}) {
    const seen = new Set();
    const out = [];
    for (const r of collect(json, "musicTwoRowItemRenderer")) {
      const overlayId = r.thumbnailOverlay?.musicItemThumbnailOverlayRenderer?.content
        ?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchPlaylistEndpoint?.playlistId;
      const browseId = r.navigationEndpoint?.browseEndpoint?.browseId || "";
      // 재생목록(VL…)은 바로, 앨범(MPRE…)·아티스트(UC…)는 browseId만 두고 재생할 때 재생목록 ID를 찾음
      const id = overlayId || (browseId.startsWith("VL") ? browseId.slice(2) : null);
      const bid = !id && /^(MPRE|UC)/.test(browseId) ? browseId : null;
      const key = id || bid;
      if (!key || seen.has(key)) continue;
      if (pinnedOnly && !isPinned(r)) continue;
      seen.add(key);
      out.push({
        type: "playlist",
        kind: browseId.startsWith("MPRE") ? "album" : browseId.startsWith("UC") ? "artist" : "playlist",
        playlistId: id,
        browseId: bid,
        title: txt(r.title),
        sub: txt(r.subtitle),
        thumb: thumbOf(r.thumbnailRenderer),
        pinned: isPinned(r),
      });
    }
    return out;
  }

  function twoRowSongsFrom(json) {
    const out = [];
    for (const r of collect(json, "musicTwoRowItemRenderer")) {
      const id = r.navigationEndpoint?.watchEndpoint?.videoId;
      if (id) out.push({ type: "song", videoId: id, title: txt(r.title), sub: txt(r.subtitle), thumb: thumbOf(r.thumbnailRenderer) });
    }
    return out;
  }

  // 홈: 빠른 선곡(추천곡) + 고정 항목(📌)
  function homeFrom(jsons) {
    let quick = [];
    const pinned = [];
    const extraSongs = [];
    for (const json of jsons) {
      for (const s of collect(json, "musicCarouselShelfRenderer")) {
        if (!quick.length) {
          const songs = songsFrom(s.contents, 20);
          if (songs.length >= 3) quick = songs;
        }
        pinned.push(...playlistsFrom(s.contents, { pinnedOnly: true }));
        extraSongs.push(...twoRowSongsFrom(s.contents));
      }
    }
    if (!quick.length) quick = extraSongs.slice(0, 20); // 빠른 선곡이 없으면 홈의 곡 카드로 대체
    const seen = new Set();
    return { quick, speed: pinned.filter((p) => !seen.has(p.playlistId) && seen.add(p.playlistId)) };
  }

  const contTokenOf = (json) => {
    for (const c of collect(json, "nextContinuationData")) if (c?.continuation) return c.continuation;
    for (const c of collect(json, "continuationCommand")) if (c?.token) return c.token;
    return null;
  };

  // 홈은 여러 페이지로 나뉘어 오므로 빠른 선곡이 나올 때까지 최대 3페이지까지 이어서 받음
  async function fetchHome() {
    const pages = [await api("browse", { browseId: "FEmusic_home" })];
    for (let i = 0; i < 2; i++) {
      if (homeFrom(pages).quick.length && songsFrom(pages, 3).length >= 3) break;
      const tok = contTokenOf(pages[pages.length - 1]);
      if (!tok) break;
      try {
        pages.push(await api("browse", { continuation: tok }));
      } catch {
        break;
      }
    }
    return homeFrom(pages);
  }

  // ---------- 재생 / 컨트롤 ----------
  function nowPlaying() {
    const v = document.querySelector("video");
    const m = navigator.mediaSession?.metadata;
    const bar = document.querySelector("ytmusic-player-bar");
    const title = m?.title || bar?.querySelector(".title")?.textContent?.trim() || "";
    const artist = m?.artist || bar?.querySelector(".byline")?.textContent?.trim() || "";
    const art = m?.artwork?.length
      ? m.artwork[m.artwork.length - 1].src
      : bar?.querySelector("img")?.src || "";
    return {
      title, artist, thumb: art,
      paused: v ? v.paused : true,
      hasTrack: !!title,
      ready: v ? v.readyState : 0,
      liked: bar?.querySelector("ytmusic-like-button-renderer")?.getAttribute("like-status") === "LIKE",
      cur: v ? v.currentTime || 0 : 0,
      dur: v && isFinite(v.duration) ? v.duration : 0,
      volume: getVolume(),
      repeat: bar?.getAttribute("repeat-mode") || "NONE", // NONE | ALL | ONE
      shuffle: isShuffleOn(bar),
    };
  }

  // ---------- 볼륨 / 셔플 / 반복 ----------
  const player = () => document.getElementById("movie_player");

  function getVolume() {
    const p = player();
    if (p?.getVolume) return Math.round(p.getVolume());
    const v = document.querySelector("video");
    return v ? Math.round(v.volume * 100) : 0;
  }

  // 유튜브뮤직 자체 볼륨을 바꿔야 슬라이더·다음 곡에도 유지됨
  function setVolume(delta) {
    const next = Math.max(0, Math.min(100, getVolume() + delta));
    const p = player();
    if (p?.setVolume) {
      p.setVolume(next);
      if (next > 0 && p.isMuted?.()) p.unMute?.();
    } else {
      const v = document.querySelector("video");
      if (v) v.volume = next / 100;
    }
    const slider = document.querySelector("ytmusic-player-bar #volume-slider");
    if (slider) slider.value = next;
    return next;
  }

  function isShuffleOn(bar) {
    if (!bar) return false;
    if (bar.hasAttribute("shuffle-on")) return true;
    const btn = bar.querySelector(".shuffle");
    return btn?.getAttribute("aria-pressed") === "true" || btn?.classList.contains("active") || false;
  }

  function control(cmd) {
    const bar = document.querySelector("ytmusic-player-bar");
    const sel = {
      toggle: "#play-pause-button",
      next: ".next-button",
      prev: ".previous-button",
      like: "ytmusic-like-button-renderer #button-shape-like button, ytmusic-like-button-renderer .like",
      shuffle: ".shuffle",
      repeat: ".repeat",
    }[cmd];
    const btn = sel && bar?.querySelector(sel);
    if (btn) {
      btn.click();
      return true;
    }
    const v = document.querySelector("video");
    if (cmd === "toggle" && v) {
      v.paused ? v.play() : v.pause();
      return true;
    }
    return false;
  }

  function seek(ratio) {
    const v = document.querySelector("video");
    if (!v || !isFinite(v.duration)) return false;
    v.currentTime = Math.max(0, Math.min(1, ratio)) * v.duration;
    return true;
  }

  // 앨범/아티스트 페이지를 열어 재생 가능한 재생목록 ID(OLAK… 등)를 찾음
  async function resolvePlaylistId(browseId) {
    return resolveFrom(await api("browse", { browseId }));
  }

  async function resolveFrom(json) {
    const canon = json?.microformat?.microformatDataRenderer?.urlCanonical || "";
    const m = canon.match(/[?&]list=([\w-]+)/);
    if (m) return m[1];
    for (const a of collect(json, "audioPlaylistId")) if (typeof a === "string") return a;
    for (const w of collect(json, "watchPlaylistEndpoint")) if (w?.playlistId) return w.playlistId;
    for (const w of collect(json, "watchEndpoint")) if (w?.playlistId) return w.playlistId;
    throw new Error("재생할 수 있는 목록을 찾지 못했어요");
  }

  // radio=true 이면 해당 곡 기반 추천 라디오(끝없이 이어지는 추천곡)로 재생
  async function play({ videoId, playlistId, browseId, radio }) {
    if (!videoId && !playlistId && browseId) playlistId = await resolvePlaylistId(browseId);
    if (videoId && radio) playlistId = "RDAMVM" + videoId;
    const endpoint = videoId
      ? { watchEndpoint: playlistId ? { videoId, playlistId } : { videoId } }
      : { watchPlaylistEndpoint: { playlistId } };
    const url = videoId
      ? `/watch?v=${encodeURIComponent(videoId)}${playlistId ? `&list=${encodeURIComponent(playlistId)}` : ""}`
      : `/watch?list=${encodeURIComponent(playlistId)}`;
    const matched = () => {
      const q = new URLSearchParams(location.search);
      return videoId ? q.get("v") === videoId : q.get("list") === playlistId;
    };

    // 1) 페이지 새로고침 없이 SPA 내비게이션 시도
    try {
      const app = document.querySelector("ytmusic-app");
      app?.dispatchEvent(
        new CustomEvent("yt-navigate", { bubbles: true, composed: true, detail: { endpoint } })
      );
    } catch {}
    for (let i = 0; i < 10; i++) {
      await sleep(150);
      if (matched()) return "spa";
    }
    // 2) 안 되면 주소 이동(새로고침)
    setTimeout(() => (location.href = url), 0);
    return "reload";
  }

  // ---------- 진입점 ----------
  async function run(action, arg) {
    try {
      switch (action) {
        case "now":
          return { ok: true, data: nowPlaying() };
        case "volume":
          return { ok: true, data: setVolume(Number(arg) || 0) };
        case "control":
          return { ok: control(arg) };
        case "tracks": {
          const { playlistId, browseId } = arg || {};
          const first = await api("browse", { browseId: browseId || "VL" + playlistId });
          let listId = playlistId;
          if (!listId) {
            try { listId = await resolveFrom(first); } catch {}
          }
          // 추천 섹션이 섞이지 않게 첫 번째 곡 목록(셸프)만 사용
          const shelf =
            collect(first, "musicPlaylistShelfRenderer")[0] || collect(first, "musicShelfRenderer")[0] || first;
          const pages = [shelf];
          let tok = contTokenOf(shelf);
          for (let i = 0; tok && i < 10; i++) {
            try {
              const next = await api("browse", { continuation: tok });
              pages.push(next);
              tok = contTokenOf(next);
            } catch {
              break;
            }
          }
          return { ok: true, data: { playlistId: listId, tracks: songsFrom(pages, 1500) } };
        }
        case "seek":
          return { ok: seek(arg) };
        case "home":
          return { ok: true, data: await fetchHome() };
        case "pinned": {
          if (cfg("LOGGED_IN") === false) throw new Error("로그인이 필요해요");
          const [lib, liked] = await Promise.allSettled([
            api("browse", { browseId: "FEmusic_library_landing" }),
            api("browse", { browseId: "FEmusic_liked_playlists" }),
          ]);
          const list = [];
          for (const r of [lib, liked]) if (r.status === "fulfilled") list.push(...playlistsFrom(r.value, { pinnedOnly: true }));
          const seen = new Set();
          return { ok: true, data: list.filter((x) => !seen.has(x.playlistId) && seen.add(x.playlistId)) };
        }
        case "play":
          return { ok: true, data: await play(arg) };
        case "recent": {
          if (cfg("LOGGED_IN") === false) throw new Error("로그인이 필요해요");
          return { ok: true, data: songsFrom(await api("browse", { browseId: "FEmusic_history" }), 40) };
        }
        case "playlists": {
          if (cfg("LOGGED_IN") === false) throw new Error("로그인이 필요해요");
          return { ok: true, data: playlistsFrom(await api("browse", { browseId: "FEmusic_liked_playlists" })) };
        }
        case "search": {
          const json = await api("search", { query: String(arg || "") });
          const list = songsFrom(json, 25);
          const top = topCardFrom(json);
          if (top && !list.some((s) => s.videoId === top.videoId)) list.unshift(top);
          return { ok: true, data: list };
        }
        default:
          return { ok: false, error: "알 수 없는 동작" };
      }
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  }

  window.__ytmMini = { run, _parse: { songsFrom, playlistsFrom, topCardFrom, homeFrom, isPinned } };
})();
