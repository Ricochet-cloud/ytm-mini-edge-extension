// 팝업과 백그라운드가 함께 쓰는 에이전트 호출 함수
// agent.js 의 VER 와 같아야 함 (버전을 올릴 때 두 곳 모두 바꾸기)
const AGENT_VER = "1.7.4";

// 빠른 경로: 페이지에 최신 에이전트가 이미 있으면 호출 1번으로 끝.
// 없거나 옛 버전이면 그때만 agent.js 를 넣고 다시 호출.
async function callAgent(tabId, action, arg = null) {
  const exec = () =>
    chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: (ver, a, b) =>
        window.__ytmMini?.ver === ver ? window.__ytmMini.run(a, b) : { __needAgent: true },
      args: [AGENT_VER, action, arg],
    });
  try {
    let [res] = await exec();
    if (res?.result?.__needAgent) {
      await chrome.scripting.executeScript({ target: { tabId }, world: "MAIN", files: ["agent.js"] });
      [res] = await exec();
    }
    return res?.result ?? { ok: false, error: "응답 없음" };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}
