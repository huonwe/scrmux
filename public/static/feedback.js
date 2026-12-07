const KEY_COUNT = "stream_fb_open_count";
const KEY_SHOWN = "stream_fb_has_shown";
const KEY_LANG = "scrmux_lang";
const STYLE_ID = "stream-fb-toast-style";

const I18N = {
  zh: {
    ariaRegion: "使用体验反馈",
    ariaClose: "关闭",
    askTitle: "用了一段时间啦，一切都好吗？",
    askDesc: "想听听你最近的串流使用体验。",
    btnGood: "👍 一切都好",
    btnBad: "👎 不太好",
    goodTitle: "太好了！很高兴能帮到你 🎉",
    goodDesc: "如果觉得项目还不错，去 GitHub 给个 Star 支持一下吧！",
    btnStar: "⭐ 给个 Star 吧",
    btnLater: "下次一定",
    badTitle: "你的意见对我很重要 🛠️",
    badDesc: "欢迎提个 Issue 告诉我哪里用着不顺手，我会尽快排查改进。",
    btnIssue: "📝 前往提 Issue",
    issueTitle: "[体验反馈] ",
    issueBody: (ua, isSecure) => [
      "### 遇到的问题或建议",
      "（请简单描述你遇到的卡顿、连接问题或改进想法）",
      "",
      "### 客户端环境",
      `- 浏览器: ${ua}`,
      `- HTTPS 安全上下文: ${isSecure ? "是" : "否"}`
    ].join("\n")
  },
  en: {
    ariaRegion: "User feedback",
    ariaClose: "Close",
    askTitle: "Been using this for a while — is everything going well?",
    askDesc: "We'd love to hear how your streaming experience has been.",
    btnGood: "👍 All good",
    btnBad: "👎 Not great",
    goodTitle: "Awesome! Glad it's working well 🎉",
    goodDesc: "If you find this project helpful, consider giving it a Star on GitHub!",
    btnStar: "⭐ Give a Star",
    btnLater: "Maybe later",
    badTitle: "Your feedback matters a lot 🛠️",
    badDesc: "Feel free to open an issue and let us know what isn't working smoothly.",
    btnIssue: "📝 Open an Issue",
    issueTitle: "[Feedback] ",
    issueBody: (ua, isSecure) => [
      "### Issue or Suggestion",
      "(Please briefly describe any lag, connection issues, or ideas for improvement)",
      "",
      "### Client Environment",
      `- Browser: ${ua}`,
      `- Secure Context (HTTPS): ${isSecure ? "Yes" : "No"}`
    ].join("\n")
  }
};

const CSS_TEXT = `
  .stream-fb-toast {
    position: fixed;
    right: 20px;
    bottom: 20px;
    width: 300px;
    padding: 16px;
    background: #1e1e1e;
    color: #e5e5e5;
    border: 1px solid #333333;
    border-radius: 12px;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.6);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-size: 14px;
    line-height: 1.5;
    z-index: 99999;
    opacity: 0;
    transform: translateY(16px);
    pointer-events: none;
    transition: opacity 0.25s ease, transform 0.25s ease;
  }
  .stream-fb-toast.show {
    opacity: 1;
    transform: translateY(0);
    pointer-events: auto;
  }
  .stream-fb-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 8px;
    font-weight: 600;
    color: #f0f0f0;
    margin-bottom: 6px;
  }
  .stream-fb-close {
    background: none;
    border: none;
    color: #737373;
    cursor: pointer;
    font-size: 16px;
    line-height: 1;
    padding: 0 4px;
    flex-shrink: 0;
    transition: color 0.15s;
  }
  .stream-fb-close:hover {
    color: #d4d4d4;
  }
  .stream-fb-desc {
    color: #9ca3af;
    font-size: 13px;
    margin-bottom: 14px;
  }
  .stream-fb-actions {
    display: flex;
    gap: 8px;
  }
  .stream-fb-btn {
    flex: 1;
    padding: 7px 10px;
    border-radius: 8px;
    border: 1px solid #383838;
    background: #2a2a2a;
    color: #e0e0e0;
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    text-align: center;
    text-decoration: none;
    transition: background 0.15s, border-color 0.15s;
  }
  .stream-fb-btn:hover {
    background: #343434;
    border-color: #4a4a4a;
  }
  .stream-fb-btn.primary {
    background: #2563eb;
    border-color: #2563eb;
    color: #ffffff;
  }
  .stream-fb-btn.primary:hover {
    background: #1d4ed8;
    border-color: #1d4ed8;
  }
`;

export function initFeedbackToast({ repoUrl, triggerCount = 20 } = {}) {
  if (!repoUrl) return;

  if (localStorage.getItem(KEY_SHOWN) === "true") return;

  const count = Number(localStorage.getItem(KEY_COUNT) || 0) + 1;
  localStorage.setItem(KEY_COUNT, String(count));

  if (count < triggerCount) return;

  const mount = () => {
    const lang = localStorage.getItem(KEY_LANG);
    const t = lang === "zh" ? I18N.zh : I18N.en;

    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = CSS_TEXT;
      document.head.appendChild(style);
    }

    const toast = document.createElement("div");
    toast.className = "stream-fb-toast";
    toast.setAttribute("role", "region");
    toast.setAttribute("aria-label", t.ariaRegion);
    toast.innerHTML = `
      <div class="stream-fb-header">
        <span class="stream-fb-title">${t.askTitle}</span>
        <button class="stream-fb-close" aria-label="${t.ariaClose}">×</button>
      </div>
      <div class="stream-fb-desc">${t.askDesc}</div>
      <div class="stream-fb-actions">
        <button class="stream-fb-btn" data-action="good">${t.btnGood}</button>
        <button class="stream-fb-btn" data-action="bad">${t.btnBad}</button>
      </div>
    `;
    document.body.appendChild(toast);

    const title = toast.querySelector(".stream-fb-title");
    const desc = toast.querySelector(".stream-fb-desc");
    const actions = toast.querySelector(".stream-fb-actions");
    const closeBtn = toast.querySelector(".stream-fb-close");

    const closeToast = () => {
      toast.classList.remove("show");
      setTimeout(() => toast.remove(), 300);
    };

    setTimeout(() => {
      localStorage.setItem(KEY_SHOWN, "true");
      toast.classList.add("show");
    }, 2000);

    closeBtn.addEventListener("click", closeToast);

    toast.querySelector('[data-action="good"]').addEventListener("click", () => {
      title.textContent = t.goodTitle;
      desc.textContent = t.goodDesc;
      actions.innerHTML = `
        <a href="${repoUrl}" target="_blank" rel="noopener" class="stream-fb-btn primary" data-close>
          ${t.btnStar}
        </a>
        <button class="stream-fb-btn" data-close>${t.btnLater}</button>
      `;
      actions.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", closeToast));
    });

    toast.querySelector('[data-action="bad"]').addEventListener("click", () => {
      const envBody = t.issueBody(navigator.userAgent, window.isSecureContext);
      const issueUrl = `${repoUrl}/issues/new?title=${encodeURIComponent(t.issueTitle)}&body=${encodeURIComponent(envBody)}`;

      title.textContent = t.badTitle;
      desc.textContent = t.badDesc;
      actions.innerHTML = `
        <a href="${issueUrl}" target="_blank" rel="noopener" class="stream-fb-btn primary" data-close>
          ${t.btnIssue}
        </a>
      `;
      actions.querySelector("[data-close]").addEventListener("click", closeToast);
    });
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount, { once: true });
  } else {
    mount();
  }
}