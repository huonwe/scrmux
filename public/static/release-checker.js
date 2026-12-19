const KEY_LAST_SEEN = "scrmux_release_last_seen";
const KEY_IGNORED = "scrmux_release_ignored";
const KEY_CACHE = "scrmux_release_latest_cache";
const KEY_LANG = "scrmux_lang";
const STYLE_ID = "scrmux-release-modal-style";
const DEFAULT_CACHE_TTL = 30 * 60 * 1000; // 30 分钟，避免触发 GitHub API 限流

const I18N = {
  zh: {
    ariaDialog: "版本更新信息",
    ariaClose: "关闭",
    updateBadge: "发现新版本",
    updateTitle: (v) => `新版本 ${v} 已发布`,
    updateSubtitle: (cur, next) => `当前版本 ${cur} → 最新版本 ${next}`,
    updatedBadge: "更新完成",
    updatedTitle: (v) => `已更新至 ${v}`, updatedSubtitle: (date) => (date ? `发布于 ${date}` : "以下是本次更新的内容"),
    noNotes: "暂无详细更新说明，可前往 GitHub 查看完整记录。",
    btnIgnore: "该版本不再提醒",
    btnLater: "稍后再说",
    btnViewRelease: "前往 GitHub 查看",
    btnGotIt: "知道了"
  },
  en: {
    ariaDialog: "Release information",
    ariaClose: "Close",
    updateBadge: "Update Available",
    updateTitle: (v) => `New version ${v} is available`,
    updateSubtitle: (cur, next) => `Current ${cur} → Latest ${next}`,
    updatedBadge: "Updated",
    updatedTitle: (v) => `Updated to ${v}`,
    updatedSubtitle: (date) => (date ? `Released on ${date}` : "Here is what changed in this release"), noNotes: "No release notes provided. View full details on GitHub.", btnIgnore: "Don't remind for this version", btnLater: "Later", btnViewRelease: "View on GitHub", btnGotIt: "Got it" }, ja: { ariaDialog: "リリース情報", ariaClose: "閉じる", updateBadge: "アップデート", updateTitle: (v) => `新バージョン ${v} が公開されました`,
    updateSubtitle: (cur, next) => `現在 ${cur} → 最新 ${next}`,
    updatedBadge: "更新完了",
    updatedTitle: (v) => `${v} に更新されました`, updatedSubtitle: (date) => (date ? `公開日: ${date}` : "今回の変更点"),
    noNotes: "リリースノートがありません。GitHub で詳細を確認してください。",
    btnIgnore: "このバージョンは今後表示しない",
    btnLater: "あとで",
    btnViewRelease: "GitHub で見る",
    btnGotIt: "OK"
  }
};

const CSS_TEXT = `
  .scrmux-rel-backdrop {
    position: fixed;
    inset: 0;
    z-index: 100000;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    background: rgba(0, 0, 0, 0.65);
    backdrop-filter: blur(4px);
    opacity: 0;
    transition: opacity 0.2s ease;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  .scrmux-rel-backdrop.show {
    opacity: 1;
  }
  .scrmux-rel-modal {
    width: min(520px, 100%);
    max-height: min(80vh, 640px);
    display: flex;
    flex-direction: column;
    background: #1e1e1e;
    color: #e5e5e5;
    border: 1px solid #333333;
    border-radius: 14px;
    box-shadow: 0 20px 50px rgba(0, 0, 0, 0.7);
    transform: translateY(12px) scale(0.98);
    transition: transform 0.2s ease;
    overflow: hidden;
  }
  .scrmux-rel-backdrop.show .scrmux-rel-modal {
    transform: translateY(0) scale(1);
  }
  .scrmux-rel-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
    padding: 18px 20px 14px;
    border-bottom: 1px solid #2c2c2c;
  }
  .scrmux-rel-badge {
    display: inline-block;
    padding: 2px 8px;
    margin-bottom: 6px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.02em;
    background: rgba(37, 99, 235, 0.2);
    color: #93c5fd;
    border: 1px solid rgba(59, 130, 246, 0.35);
  }
  .scrmux-rel-badge.updated {
    background: rgba(16, 185, 129, 0.16);
    color: #6ee7b7;
    border-color: rgba(16, 185, 129, 0.35);
  }
  .scrmux-rel-title {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
    color: #f3f4f6;
    line-height: 1.4;
  }
  .scrmux-rel-subtitle {
    margin-top: 3px;
    font-size: 12px;
    color: #9ca3af;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  }
  .scrmux-rel-close {
    background: none;
    border: none;
    color: #737373;
    cursor: pointer;
    font-size: 20px;
    line-height: 1;
    padding: 2px 6px;
    border-radius: 6px;
    transition: color 0.15s, background 0.15s;
  }
  .scrmux-rel-close:hover {
    color: #e5e5e5;
    background: rgba(255, 255, 255, 0.08);
  }
  .scrmux-rel-body {
    flex: 1;
    overflow-y: auto;
    padding: 16px 20px;
    font-size: 13.5px;
    line-height: 1.65;
    color: #d4d4d4;
    word-break: break-word;
  }
  .scrmux-rel-body h3,
  .scrmux-rel-body h4 {
    margin: 14px 0 6px;
    font-size: 14px;
    font-weight: 600;
    color: #f3f4f6;
  }
  .scrmux-rel-body h3:first-child,
  .scrmux-rel-body h4:first-child {
    margin-top: 0;
  }
  .scrmux-rel-body p {
    margin: 0 0 8px;
  }
  .scrmux-rel-body ul {
    margin: 0 0 10px;
    padding-left: 18px;
  }
  .scrmux-rel-body li {
    margin: 4px 0;
  }
  .scrmux-rel-body code {
    padding: 1px 5px;
    border-radius: 4px;
    background: #2b2b2b;
    color: #e5e7eb;
    font-size: 12px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  }
  .scrmux-rel-body a {
    color: #60a5fa;
    text-decoration: none;
  }
  .scrmux-rel-body a:hover {
    text-decoration: underline;
  }
  .scrmux-rel-empty {
    color: #9ca3af;
  }
  .scrmux-rel-footer {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    align-items: center;
    gap: 8px;
    padding: 12px 20px;
    border-top: 1px solid #2c2c2c;
    background: #191919;
  }
  .scrmux-rel-btn {
    padding: 7px 13px;
    border-radius: 8px;
    border: 1px solid #383838;
    background: #2a2a2a;
    color: #e0e0e0;
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    text-decoration: none;
    transition: background 0.15s, border-color 0.15s, color 0.15s;
  }
  .scrmux-rel-btn:hover {
    background: #343434;
    border-color: #4a4a4a;
  }
  .scrmux-rel-btn.ghost {
    margin-right: auto;
    background: transparent;
    border-color: transparent;
    color: #9ca3af;
    padding-left: 6px;
    padding-right: 6px;
  }
  .scrmux-rel-btn.ghost:hover {
    color: #e5e5e5;
    background: rgba(255, 255, 255, 0.06);
  }
  .scrmux-rel-btn.primary {
    background: #2563eb;
    border-color: #2563eb;
    color: #ffffff;
  }
  .scrmux-rel-btn.primary:hover {
    background: #1d4ed8;
    border-color: #1d4ed8;
  }
`;

function getLang() {
  const saved = localStorage.getItem(KEY_LANG);
  if (saved && I18N[saved]) return saved;
  const nav = (navigator.language || "").toLowerCase();
  if (nav.startsWith("zh")) return "zh";
  if (nav.startsWith("ja")) return "ja";
  return "en";
}

function parseRepo(repoUrl) {
  const match = String(repoUrl || "").match(/github\.com\/([^/]+)\/([^/#?]+)/i);
  if (!match) return null;
  return { owner: match[1], repo: match[2].replace(/\.git$/i, "") };
}

function parseCoreVersion(v) {
  const match = String(v || "").trim().match(/^v?(\d+)\.(\d+)\.(\d+)/i);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    normalized: `${match[1]}.${match[2]}.${match[3]}`
  };
}

function normalizeVersion(v) {
  return parseCoreVersion(v)?.normalized || String(v || "").trim().replace(/^v/i, "");
}

function compareSemver(a, b) {
  const pa = parseCoreVersion(a);
  const pb = parseCoreVersion(b);
  if (!pa || !pb) return null;

  for (const key of ["major", "minor", "patch"]) {
    if (pa[key] !== pb[key]) return pa[key] > pb[key] ? 1 : -1;
  }
  return 0;
}
function pickReleaseFields(data) {
  if (!data || !data.tag_name) return null;
  return {
    tag_name: data.tag_name,
    name: data.name || data.tag_name,
    body: data.body || "",
    html_url: data.html_url || "",
    published_at: data.published_at || ""
  };
}

async function fetchLatestRelease(owner, repo, { cacheTtl, bypassCache }) {
  if (!bypassCache) {
    try {
      const raw = localStorage.getItem(KEY_CACHE);
      if (raw) {
        const cached = JSON.parse(raw);
        if (cached?.data && Date.now() - cached.fetchedAt < cacheTtl) {
          return cached.data;
        }
      }
    } catch {
      // 忽略损坏缓存
    }
  }

  const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/releases/latest`, {
    headers: { Accept: "application/vnd.github+json" }
  });
  if (!res.ok) return null;

  const release = pickReleaseFields(await res.json());
  if (release) {
    try {
      localStorage.setItem(KEY_CACHE, JSON.stringify({ fetchedAt: Date.now(), data: release }));
    } catch {
      // 忽略存储空间不足
    }
  }
  return release;
}

async function fetchReleaseByTag(owner, repo, version) {
  const raw = String(version || "").trim();
  const candidates = /^v/i.test(raw) ? [raw, raw.slice(1)] : [`v${raw}`, raw];  for (const tag of candidates) { const res = await fetch( `https://api.github.com/repos/${owner}/${repo}/releases/tags/${encodeURIComponent(tag)}`,
      { headers: { Accept: "application/vnd.github+json" } }
    );
    if (res.ok) {
      return { status: "ok", data: pickReleaseFields(await res.json()) };
    }
    if (res.status !== 404) {
      return { status: "error", data: null };
    }
  }
  return { status: "not_found", data: null };
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderInlineMarkdown(line) {
  let html = escapeHtml(line);
  html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, text, url) => {
    return `<a href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>`;
  });
  html = html.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_, prefix, url) => {
    return `${prefix}<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`;
  });
  return html;
}

function renderReleaseBody(body, emptyText) {
  const text = String(body || "").trim();
  if (!text) return `<p class="scrmux-rel-empty">${escapeHtml(emptyText)}</p>`;

  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const chunks = [];
  let inList = false;

  const closeList = () => {
    if (inList) {
      chunks.push("</ul>");
      inList = false;
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      closeList();
      continue;
    }

    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      closeList();
      const tag = headingMatch[1].length <= 2 ? "h3" : "h4";
      chunks.push(`<${tag}>${renderInlineMarkdown(headingMatch[2])}</${tag}>`);
      continue;
    }

    const listMatch = line.match(/^[-*+]\s+(.+)$/);
    if (listMatch) {
      if (!inList) {
        chunks.push("<ul>");
        inList = true;
      }
      chunks.push(`<li>${renderInlineMarkdown(listMatch[1])}</li>`);
      continue;
    }

    closeList();
    chunks.push(`<p>${renderInlineMarkdown(line)}</p>`);
  }

  closeList();
  return chunks.join("");
}

function formatDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
}

function showReleaseModal({ mode, release, currentVersion, fallbackUrl, onIgnore }) {
  const t = I18N[getLang()] || I18N.en;

  if (!document.getElementById(STYLE_ID)) {
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS_TEXT;
    document.head.appendChild(style);
  }

  const versionLabel = release.tag_name || release.name;
  const isUpdateAvailable = mode === "update-available";
  const badgeText = isUpdateAvailable ? t.updateBadge : t.updatedBadge;
  const titleText = isUpdateAvailable ? t.updateTitle(versionLabel) : t.updatedTitle(versionLabel);
  const subtitleText = isUpdateAvailable
    ? t.updateSubtitle(currentVersion, versionLabel)
    : t.updatedSubtitle(formatDate(release.published_at));
  const releaseUrl = release.html_url || `${fallbackUrl}/releases`;

  const backdrop = document.createElement("div");
  backdrop.className = "scrmux-rel-backdrop";
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  backdrop.setAttribute("aria-label", t.ariaDialog);

  const footerActions = isUpdateAvailable
    ? `
        <button type="button" class="scrmux-rel-btn ghost" data-action="ignore">${t.btnIgnore}</button>
        <button type="button" class="scrmux-rel-btn" data-action="close">${t.btnLater}</button>
        <a href="${escapeHtml(releaseUrl)}" target="_blank" rel="noopener noreferrer" class="scrmux-rel-btn primary" data-action="close">${t.btnViewRelease}</a>
      `
    : `
        <a href="${escapeHtml(releaseUrl)}" target="_blank" rel="noopener noreferrer" class="scrmux-rel-btn" data-action="close">${t.btnViewRelease}</a>
        <button type="button" class="scrmux-rel-btn primary" data-action="close">${t.btnGotIt}</button>
      `;

  backdrop.innerHTML = `
    <div class="scrmux-rel-modal">
      <div class="scrmux-rel-header">
        <div>
          <span class="scrmux-rel-badge ${isUpdateAvailable ? "" : "updated"}">${escapeHtml(badgeText)}</span>
          <h2 class="scrmux-rel-title">${escapeHtml(titleText)}</h2>
          <div class="scrmux-rel-subtitle">${escapeHtml(subtitleText)}</div>
        </div>
        <button type="button" class="scrmux-rel-close" data-action="close" aria-label="${escapeHtml(t.ariaClose)}">×</button>
      </div>
      <div class="scrmux-rel-body">
        ${renderReleaseBody(release.body, t.noNotes)}
      </div>
      <div class="scrmux-rel-footer">
        ${footerActions}
      </div>
    </div>
  `;

  document.body.appendChild(backdrop);

  const closeModal = () => {
    document.removeEventListener("keydown", onKeyDown);
    backdrop.classList.remove("show");
    setTimeout(() => backdrop.remove(), 220);
  };

  const onKeyDown = (e) => {
    if (e.key === "Escape") closeModal();
  };

  document.addEventListener("keydown", onKeyDown);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) closeModal();
  });

  backdrop.querySelectorAll('[data-action="close"]').forEach((el) => {
    el.addEventListener("click", closeModal);
  });

  const ignoreBtn = backdrop.querySelector('[data-action="ignore"]');
  if (ignoreBtn) {
    ignoreBtn.addEventListener("click", () => {
      onIgnore?.();
      closeModal();
    });
  }

  requestAnimationFrame(() => backdrop.classList.add("show"));
}

const IS_RELEASE_VERSION = /^v?\d+\.\d+\.\d+$/i;
export async function initReleaseChecker({
  repoUrl,
  currentVersion,
  cacheTtl = DEFAULT_CACHE_TTL
} = {}) {
  const repoInfo = parseRepo(repoUrl);
  if (!repoInfo) return;
  if (!IS_RELEASE_VERSION.test(currentVersion)) return;

  const normalizedCurrent = normalizeVersion(currentVersion);
  const lastSeen = localStorage.getItem(KEY_LAST_SEEN);
  const ignoredVersion = localStorage.getItem(KEY_IGNORED);

  let justUpdated = false;
  if (!lastSeen) {
    // 首次访问仅记录当前版本，不触发“刚刚更新”弹窗
    localStorage.setItem(KEY_LAST_SEEN, normalizedCurrent);
  } else {
    const cmpLast = compareSemver(normalizedCurrent, lastSeen);
    if (cmpLast !== null && cmpLast > 0) {
      justUpdated = true;
    } else if (cmpLast !== null && cmpLast < 0) {
      // 版本回退时同步记录，便于之后再次升级时正常触发
      localStorage.setItem(KEY_LAST_SEEN, normalizedCurrent);
    }
  }

  try {
    const latest = await fetchLatestRelease(repoInfo.owner, repoInfo.repo, {
      cacheTtl,
      bypassCache: justUpdated
    });

    // 1. 优先检查是否存在更新版本
    if (latest) {
      const cmpLatest = compareSemver(latest.tag_name, normalizedCurrent);
      const normalizedLatest = normalizeVersion(latest.tag_name);

      if (cmpLatest !== null && cmpLatest > 0) {
        if (justUpdated) {
          localStorage.setItem(KEY_LAST_SEEN, normalizedCurrent);
        }
        if (ignoredVersion !== normalizedLatest) {
          showReleaseModal({
            mode: "update-available",
            release: latest,
            currentVersion,
            fallbackUrl: repoUrl,
            onIgnore: () => localStorage.setItem(KEY_IGNORED, normalizedLatest)
          });
          return;
        }
      }
    }

    // 2. 用户刚更新完首次打开：展示当前版本的 release 信息（仅显示一次）
    if (justUpdated) {
      let currentRelease = null;
      if (latest && compareSemver(latest.tag_name, normalizedCurrent) === 0) {
        currentRelease = latest;
      } else {
        const result = await fetchReleaseByTag(repoInfo.owner, repoInfo.repo, currentVersion);
        if (result.status === "ok") {
          currentRelease = result.data;
        } else if (result.status === "not_found") {
          // GitHub 上没有对应 tag 的 release，记录版本避免重复请求 404
          localStorage.setItem(KEY_LAST_SEEN, normalizedCurrent);
          return;
        } else {
          // 网络错误或限流：暂不更新 LAST_SEEN，下次打开再重试
          return;
        }
      }

      if (currentRelease) {
        localStorage.setItem(KEY_LAST_SEEN, normalizedCurrent);
        showReleaseModal({
          mode: "just-updated",
          release: currentRelease,
          currentVersion,
          fallbackUrl: repoUrl
        });
      }
    }
  } catch {
    // 离线或 GitHub API 不可达时静默忽略
  }
}