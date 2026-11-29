let lastKey = "";
let sessionStartTime = Date.now();
let failAttempts = { wa: 0, tle: 0, re: 0, mle: 0, total: 0 };
let lastFailureKey = "";
let isPrompting = false;

function resetSessionStats() {
  sessionStartTime = Date.now();
  failAttempts = { wa: 0, tle: 0, re: 0, mle: 0, total: 0 };
  lastFailureKey = "";
}

function normalizeNumber(value) {
  const raw = String(value ?? "").trim();
  if (/^\d+$/.test(raw)) return raw;
  const leading = raw.match(/^\d+/);
  return leading ? leading[0] : "";
}

function injectInpageScript() {
  if (document.getElementById("leetflow-inpage-script")) return;
  if (document.documentElement.dataset.leetflowInpage === "1") return;
  try {
    const script = document.createElement("script");
    script.id = "leetflow-inpage-script";
    script.src = chrome.runtime.getURL("inpage.js");
    (document.head || document.documentElement).appendChild(script);
  } catch {
    // Handled if blocked or already injected
  }
}

setTimeout(injectInpageScript, 2000);

function text(selector) {
  return document.querySelector(selector)?.textContent?.trim() || "";
}

function formatDuration(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m === 0) return `${s}s`;
  return `${m}m ${s < 10 ? "0" : ""}${s}s`;
}

function formatAttempts() {
  if (failAttempts.total === 0) return "1st try (Clean AC)";
  const parts = [];
  if (failAttempts.wa > 0) parts.push(`${failAttempts.wa} WA`);
  if (failAttempts.tle > 0) parts.push(`${failAttempts.tle} TLE`);
  if (failAttempts.re > 0) parts.push(`${failAttempts.re} RE`);
  if (failAttempts.mle > 0) parts.push(`${failAttempts.mle} MLE`);
  parts.push("1 AC");
  return `${failAttempts.total + 1} (${parts.join(", ")})`;
}

const ARCHIVE_PATH = /\/submissions(\/|$)/;
const OVERLAY_SELECTOR =
  '[role="dialog"], [aria-modal="true"], [class*="ant-modal"], [class*="ant-drawer"]';

function isArchiveView() {
  return ARCHIVE_PATH.test(location.pathname);
}

function isVisible(node) {
  return Boolean(node && node.getClientRects().length > 0);
}

function isInsideOverlay(node) {
  return Boolean(node && node.closest(OVERLAY_SELECTOR));
}

// A "Run" result says Accepted too, but it is not a submission. Only treat
// results as real when a submit action just happened or LeetCode rendered
// the submission-specific result node.
const SUBMIT_WINDOW_MS = 10 * 60 * 1000;
const SUBMIT_STORAGE_KEY = "leetflow:lastSubmit";

function readStoredSubmitTime() {
  try {
    const value = Number(sessionStorage.getItem(SUBMIT_STORAGE_KEY));
    if (Number.isFinite(value) && value > 0) return value;
  } catch {
    /* sessionStorage unavailable (e.g. restricted context) */
  }
  return 0;
}

// In-memory timestamp, seeded from sessionStorage so a fresh submit still
// counts as fresh after a navigation/reload wipes the script state.
let lastSubmitRequest = readStoredSubmitTime();

function lastSubmitTime() {
  return Math.max(lastSubmitRequest, readStoredSubmitTime());
}

function hasFreshSubmit() {
  return Date.now() - lastSubmitTime() < SUBMIT_WINDOW_MS;
}

function markNewSubmission() {
  lastSubmitRequest = Date.now();
  try {
    sessionStorage.setItem(SUBMIT_STORAGE_KEY, String(lastSubmitRequest));
  } catch {
    /* non-fatal — the in-memory timestamp still works within this page */
  }
  // The old "Accepted" banner can stay visible while the new submission is
  // judging, so forget the previous accept — otherwise the false→true
  // transition in syncIfAccepted never fires and no toast appears.
  // (acceptedState is declared below; this only runs on user input, long
  // after the script has been evaluated.)
  try {
    acceptedState = false;
  } catch {
    /* declared later — assigned once the script has fully loaded */
  }
}

document.addEventListener(
  "click",
  (event) => {
    const control = event.target?.closest?.(
      'button, [role="button"], [class*="submit"], [data-e2e-locator*="submit"]'
    );
    if (!control) return;
    const label = String(control.textContent || control.getAttribute?.("aria-label") || "").trim();
    if (/^(submit|提交|递交|submit\s*code)\b/i.test(label)) markNewSubmission();
  },
  true
);

document.addEventListener(
  "keydown",
  (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      markNewSubmission();
    }
  },
  true
);

function hasSubmissionEvidence() {
  if (hasFreshSubmit()) return true;
  const locator = document.querySelector(
    '[data-e2e-locator="submission-result"], [data-cypress="SubmissionResult"]'
  );
  return Boolean(locator && isVisible(locator) && !isInsideOverlay(locator));
}

function statusResultNode() {
  const statusSelectors = [
    '[data-e2e-locator="submission-result"]',
    '[data-cypress="SubmissionResult"]',
    'div[class*="status__"][class*="error__"]',
    'span[class*="status__"][class*="error__"]',
    '[class*="result-status-"]',
    'div[class*="status-column"]'
  ];

  for (const sel of statusSelectors) {
    const el = document.querySelector(sel);
    if (
      el &&
      isVisible(el) &&
      !isInsideOverlay(el) &&
      !el.closest('[class*="discuss"], [class*="solution"], [class*="comment"]')
    ) {
      return el;
    }
  }
  return null;
}

function checkSubmissionFailure() {
  if (isArchiveView() || !hasSubmissionEvidence()) return;
  const el = statusResultNode();
  if (!el) return;
  const t = el.textContent.trim().toLowerCase();
  let type = "";
  if (t.includes("wrong answer") || t.includes("解答错误")) type = "wa";
  else if (t.includes("time limit") || t.includes("超出时间限制")) type = "tle";
  else if (t.includes("runtime error") || t.includes("执行出错")) type = "re";
  else if (t.includes("memory limit") || t.includes("超出内存限制")) type = "mle";

  if (type) {
    const failKey = `${type}:${el.textContent.slice(0, 30)}`;
    if (failKey !== lastFailureKey) {
      lastFailureKey = failKey;
      failAttempts[type]++;
      failAttempts.total++;
    }
    return;
  }

  // A finished or in-flight submission means the next failure is a new attempt,
  // even when its message text matches the previous one.
  if (
    isAccepted() ||
    (el && /pending|judging|running|compiling|waiting|待判|判题|评测中/.test(t))
  ) {
    lastFailureKey = "";
  }
}

function getEditorCode() {
  if (document.documentElement.dataset.leetflowCode) {
    return document.documentElement.dataset.leetflowCode;
  }
  const textarea = document.querySelector(".monaco-editor textarea, textarea.inputarea");
  if (textarea?.value) return textarea.value;
  const lines = [...document.querySelectorAll(".monaco-editor .view-line")]
    .map((line) => line.textContent || "")
    .join("\n");
  return lines;
}

function getEditorLanguage() {
  const fromMonaco = document.documentElement.dataset.leetflowLang;
  if (fromMonaco) return fromMonaco;

  const candidates = [
    text('[data-cy="lang-select"]'),
    text('button[id*="headlessui-listbox-button"]'),
    text('.ant-select-selection-selected-value'),
    text('[class*="select-language"]')
  ];
  return candidates.find(Boolean) || "unknown";
}

function isAccepted() {
  const statusSelectors = [
    '[data-e2e-locator="submission-result"]',
    '[data-cypress="SubmissionResult"]',
    'div[class*="status__"][class*="success__"]',
    'span[class*="status__"][class*="success__"]',
    '[class*="result-status-accepted"]',
    'div[class*="status-column"]'
  ];

  for (const selector of statusSelectors) {
    const el = document.querySelector(selector);
    if (el && isVisible(el) && !isInsideOverlay(el)) {
      const t = el.textContent.trim().toLowerCase();
      if (t.includes("accepted") || t.includes("通过")) {
        return true;
      }
    }
  }

  const containers = document.querySelectorAll(
    '[class*="submission-result"], [class*="result-container"], [data-layout-path*="console"], [class*="run-code-result"]'
  );
  for (const container of containers) {
    if (!isVisible(container) || isInsideOverlay(container)) continue;
    if (container.closest('[class*="discuss"], [class*="solution"], [class*="comment"]')) {
      continue;
    }
    const t = container.textContent.toLowerCase();
    if ((t.includes("accepted") || t.includes("通过")) &&
        (t.includes("runtime") || t.includes("memory") || t.includes("beats") || t.includes("ms") || t.includes("mb"))) {
      return true;
    }
  }

  return false;
}

const problemCache = {};

function getSlug() {
  const match = location.pathname.match(/\/problems\/([^/]+)/);
  return match ? match[1] : "";
}

async function fetchGraphQLProblem(slug) {
  if (!slug) return null;
  try {
    const endpoint = location.hostname.includes("leetcode.cn")
      ? "https://leetcode.cn/graphql"
      : "https://leetcode.com/graphql";

    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: `
          query questionData($titleSlug: String!) {
            question(titleSlug: $titleSlug) {
              questionFrontendId
              title
              difficulty
              topicTags {
                name
              }
              content
            }
          }
        `,
        variables: { titleSlug: slug }
      })
    });

    if (!res.ok) return null;
    const json = await res.json();
    return json?.data?.question || null;
  } catch (e) {
    console.warn("[LeetFlow] Failed to fetch GraphQL problem info:", e);
    return null;
  }
}

function extractFromDOM(slug) {
  try {
    const nextDataEl = document.getElementById("__NEXT_DATA__");
    if (nextDataEl?.textContent) {
      const data = JSON.parse(nextDataEl.textContent);
      const findQuestion = (obj, depth = 0) => {
        if (!obj || depth > 8 || typeof obj !== "object") return null;
        if (obj.questionFrontendId && (!slug || obj.titleSlug === slug)) {
          return obj;
        }
        for (const k of Object.keys(obj)) {
          const found = findQuestion(obj[k], depth + 1);
          if (found) return found;
        }
        return null;
      };
      const q = findQuestion(data);
      if (q?.questionFrontendId) {
        return {
          number: normalizeNumber(q.questionFrontendId),
          title: q.title || "",
          difficulty: q.difficulty || "",
          tags: q.topicTags?.map((t) => t.name) || []
        };
      }
    }
  } catch {
    // Ignore JSON parse error
  }

  const candidateSelectors = [
    'div[class*="text-title-large"]',
    `a[href*="/problems/${slug}"]`,
    'div[data-cy="question-title"]',
    'div[class*="title__"]',
    '[data-track-load="description_content"] h1',
    '[data-track-load="description_content"] h4',
    'h1',
    'h4'
  ];

  for (const sel of candidateSelectors) {
    const elements = document.querySelectorAll(sel);
    for (const el of elements) {
      const t = el.textContent?.trim() || "";
      const match = t.match(/^(\d+)\s*[\.\:\-]?\s+(.+)$/);
      if (match) {
        return {
          number: String(parseInt(match[1], 10)),
          title: match[2].trim()
        };
      }
    }
  }

  const links = document.querySelectorAll('a[href^="/problems/"]');
  for (const link of links) {
    const t = link.textContent?.trim() || "";
    const match = t.match(/^(\d+)\s*[\.\:\-]?\s+(.+)$/);
    if (match) {
      return {
        number: String(parseInt(match[1], 10)),
        title: match[2].trim()
      };
    }
  }

  const titleMatch = document.title.match(/^(\d+)\s*[\.\:\-]?\s+(.*?)(?:\s*-\s*LeetCode.*)?$/i);
  if (titleMatch) {
    return {
      number: String(parseInt(titleMatch[1], 10)),
      title: titleMatch[2].trim()
    };
  }

  return null;
}

async function loadProblemMetadata(slug) {
  if (!slug) return null;
  if (problemCache[slug]?.number && /^\d+$/.test(problemCache[slug].number)) {
    return problemCache[slug];
  }

  const domInfo = extractFromDOM(slug);
  if (domInfo?.number) {
    problemCache[slug] = { ...(problemCache[slug] || {}), ...domInfo };
  }

  const gqlData = await fetchGraphQLProblem(slug);
  if (gqlData) {
    const num = gqlData.questionFrontendId
      ? normalizeNumber(gqlData.questionFrontendId)
      : (problemCache[slug]?.number || "");

    problemCache[slug] = {
      number: num,
      title: gqlData.title || problemCache[slug]?.title || slug,
      difficulty: gqlData.difficulty || problemCache[slug]?.difficulty || "Unknown",
      tags: gqlData.topicTags?.map((t) => t.name) || problemCache[slug]?.tags || [],
      description: gqlData.content || problemCache[slug]?.description || ""
    };
  }

  return problemCache[slug];
}

let lastSeenSlug = "";
function checkSlugChange() {
  const slug = getSlug();
  if (slug && slug !== lastSeenSlug) {
    if (lastSeenSlug) resetSessionStats();
    lastSeenSlug = slug;
    loadProblemMetadata(slug);
  }
}
window.addEventListener("popstate", checkSlugChange);

async function metadata() {
  const slug = getSlug();
  if (!slug) return null;

  let meta = problemCache[slug];
  if (!meta || !meta.number || !/^\d+$/.test(meta.number)) {
    meta = await loadProblemMetadata(slug);
  }

  let number = meta?.number || "";
  let title = meta?.title || "";

  if (!number || !/^\d+$/.test(number)) {
    const dom = extractFromDOM(slug);
    if (dom?.number) {
      number = dom.number;
      if (!title) title = dom.title;
    }
  }

  if (!title) {
    let rawTitle = text('div[class*="text-title-large"]') ||
      text('[data-cy="question-title"]') ||
      text("h1") ||
      document.title.replace(/\s*-\s*LeetCode.*$/i, "").trim();
    title = rawTitle.replace(/^\d+\.\s*/, "").trim() || slug;
  }

  const difficultyEl = document.querySelector(
    '[class*="text-difficulty"], [data-cy="difficulty"], [class*="difficulty-"]'
  );
  let difficulty = meta?.difficulty || difficultyEl?.textContent?.trim() || "Unknown";
  if (!["Easy", "Medium", "Hard"].includes(difficulty)) {
    if (/easy|简单/i.test(difficulty)) difficulty = "Easy";
    else if (/medium|中等/i.test(difficulty)) difficulty = "Medium";
    else if (/hard|困难/i.test(difficulty)) difficulty = "Hard";
    else difficulty = "Unknown";
  }

  const domTags = [...document.querySelectorAll('a[href*="/tag/"], a[href*="/topics/"]')]
    .map((node) => node.textContent.trim())
    .filter(Boolean);
  const tags = [...new Set([...(meta?.tags || []), ...domTags])];

  const rawLang = getEditorLanguage();
  const code = getEditorCode();

  const durationSeconds = Math.round((Date.now() - sessionStartTime) / 1000);
  const timeSpent = formatDuration(durationSeconds);
  const attemptsCount = failAttempts.total + 1;
  const attemptsSummary = formatAttempts();

  const description = meta?.description ||
    document.querySelector('[data-track-load="description_content"], [class*="question-content"]')?.innerHTML || "";

  return {
    number: number || "",
    title,
    slug,
    url: location.href.split("?")[0].replace(/\/submissions\/.*$/, ""),
    difficulty,
    tags,
    language: rawLang || "unknown",
    code,
    description,
    acceptedAt: new Date().toISOString(),
    durationSeconds,
    timeSpent,
    attemptsCount,
    attemptsSummary,
    notes: ""
  };
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function hashString(value) {
  let hash = 5381;
  const text = String(value || "");
  for (let index = 0; index < text.length; index++) {
    hash = ((hash << 5) + hash + text.charCodeAt(index)) | 0;
  }
  return (hash >>> 0).toString(36);
}

function storageGet(keys) {
  const promiseStyle = Boolean(globalThis.browser?.storage?.local);
  const api = promiseStyle ? globalThis.browser : chrome;

  if (promiseStyle) {
    return api.storage.local.get(keys).catch(() => ({}));
  }

  return new Promise((resolve) => {
    try {
      api.storage.local.get(keys, (result) => resolve(result || {}));
    } catch {
      resolve({});
    }
  });
}

function setHtml(element, markup) {
  const doc = new DOMParser().parseFromString(markup, "text/html");
  element.replaceChildren(...doc.body.childNodes);
}

function showToast(contentHtml) {
  let toast = document.getElementById("leetflow-toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "leetflow-toast";
    document.body.appendChild(toast);
  }
  setHtml(toast, contentHtml);
  return toast;
}

function closeToast() {
  const toast = document.getElementById("leetflow-toast");
  if (toast) {
    toast.remove();
  }
  isPrompting = false;
}

function showUnconfiguredNotice() {
  isPrompting = true;
  const toast = showToast(`
    <div class="leetflow-header">
      <span class="leetflow-title" style="color: #bf8700;">⚠️ GitHub Not Connected</span>
      <button class="leetflow-close-x" id="leetflow-x">✕</button>
    </div>
    <p style="margin: 8px 0; font-size: 12px; color: #57606a; line-height: 1.4;">
      Solution saved locally! Connect your GitHub token & repository to enable auto-sync.
    </p>
    <div class="leetflow-footer">
      <button class="leetflow-btn-secondary" id="leetflow-dismiss-btn">Later</button>
      <button class="leetflow-btn-primary" id="leetflow-connect-btn">Connect GitHub</button>
    </div>
  `);

  toast.querySelector("#leetflow-x")?.addEventListener("click", closeToast);
  toast.querySelector("#leetflow-dismiss-btn")?.addEventListener("click", closeToast);
  toast.querySelector("#leetflow-connect-btn")?.addEventListener("click", () => {
    chrome.runtime.sendMessage({ type: "open-options" });
    closeToast();
  });
}

function requestExistingSolution(slug, code) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ type: "get-solution", slug, code }, (response) => {
        if (chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        resolve(response?.solution || null);
      });
    } catch {
      resolve(null);
    }
  });
}

function showNotePrompt(problem, previous) {
  isPrompting = true;

  const toast = showToast(`
    <div class="leetflow-header">
      <span class="leetflow-title">🎉 Accepted! Add note & sync</span>
      <button class="leetflow-close-x" id="leetflow-x">✕</button>
    </div>
    <div class="leetflow-metrics">
      <span>⏱️ ${escapeHtml(problem.timeSpent)}</span>
      <span>🎯 ${escapeHtml(problem.attemptsSummary)}</span>
    </div>
    <div class="leetflow-body">
      <textarea id="leetflow-note-input" placeholder="Aha! moment, key trick, or mistake to remember..."></textarea>
      <div class="leetflow-complexity">
        <label class="leetflow-cx-field leetflow-approach-field">
          <span>Approach</span>
          <input id="leetflow-approach-input" type="text" placeholder="e.g. Brute Force / HashMap (optional)" autocomplete="off">
        </label>
      </div>
      <div class="leetflow-complexity">
        <label class="leetflow-cx-field">
          <span>Time</span>
          <input id="leetflow-time-input" type="text" list="leetflow-cx-list" placeholder="O(N)" autocomplete="off">
        </label>
        <label class="leetflow-cx-field">
          <span>Space</span>
          <input id="leetflow-space-input" type="text" list="leetflow-cx-list" placeholder="O(1)" autocomplete="off">
        </label>
      </div>
      <div class="leetflow-cx-chips">
        <button type="button" data-cx="O(1)">O(1)</button>
        <button type="button" data-cx="O(log N)">O(log N)</button>
        <button type="button" data-cx="O(N)">O(N)</button>
        <button type="button" data-cx="O(N log N)">O(N log N)</button>
        <button type="button" data-cx="O(N^2)">O(N²)</button>
        <button type="button" data-cx="O(2^N)">O(2^N)</button>
      </div>
      <datalist id="leetflow-cx-list">
        <option value="O(1)"></option>
        <option value="O(log N)"></option>
        <option value="O(N)"></option>
        <option value="O(N log N)"></option>
        <option value="O(N^2)"></option>
        <option value="O(N^3)"></option>
        <option value="O(2^N)"></option>
        <option value="O(N!)"></option>
      </datalist>
    </div>
    <div class="leetflow-footer">
      <button class="leetflow-btn-secondary" id="leetflow-skip-btn">Skip Note & Sync</button>
      <button class="leetflow-btn-primary" id="leetflow-sync-btn">Save & Sync</button>
    </div>
  `);

  const textarea = toast.querySelector("#leetflow-note-input");
  const approachInput = toast.querySelector("#leetflow-approach-input");
  const timeInput = toast.querySelector("#leetflow-time-input");
  const spaceInput = toast.querySelector("#leetflow-space-input");
  let activeComplexityField = timeInput;
  if (previous) {
    if (previous.notes) textarea.value = previous.notes;
    if (previous.approach) approachInput.value = previous.approach;
    if (previous.timeComplexity) timeInput.value = previous.timeComplexity;
    if (previous.spaceComplexity) spaceInput.value = previous.spaceComplexity;
  }
  textarea.focus();

  [timeInput, spaceInput].forEach((input) =>
    input?.addEventListener("focus", () => {
      activeComplexityField = input;
    })
  );

  toast.querySelectorAll(".leetflow-cx-chips button").forEach((chip) => {
    chip.addEventListener("click", () => {
      if (!activeComplexityField) return;
      activeComplexityField.value = chip.dataset.cx || "";
      activeComplexityField.focus();
    });
  });

  const handleSync = (note) => {
    problem.notes = (note || "").trim();
    problem.approach = (approachInput?.value || "").trim();
    problem.timeComplexity = (timeInput?.value || "").trim();
    problem.spaceComplexity = (spaceInput?.value || "").trim();
    setHtml(toast, `<div class="leetflow-header"><span class="leetflow-title">🚀 Syncing to GitHub...</span></div>`);
    sendSolution(problem).then(showSyncResult);
  };

  toast.querySelector("#leetflow-x")?.addEventListener("click", closeToast);
  toast.querySelector("#leetflow-sync-btn")?.addEventListener("click", () => handleSync(textarea.value));
  toast.querySelector("#leetflow-skip-btn")?.addEventListener("click", () => handleSync(""));

  toast.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      handleSync(textarea.value);
    }
  });
}

function showSyncSuccess(message) {
  showToast(`
    <div class="leetflow-header"><span class="leetflow-title" style="color:#1a7f37;">✅ ${escapeHtml(message)}</span></div>
  `);
  setTimeout(closeToast, 2500);
}

function showSyncError(message) {
  const toast = showToast(`
    <div class="leetflow-header"><span class="leetflow-title" style="color:#cf222e;">❌ Sync failed</span><button class="leetflow-close-x" id="leetflow-x">✕</button></div>
    <p style="margin: 6px 0; font-size: 12px; color: #57606a;">${escapeHtml(message)}</p>
    <div class="leetflow-footer">
      <button class="leetflow-btn-secondary" id="leetflow-dismiss-btn">Dismiss</button>
      <button class="leetflow-btn-primary" id="leetflow-connect-btn">Settings</button>
    </div>
  `);
  toast.querySelector("#leetflow-x")?.addEventListener("click", closeToast);
  toast.querySelector("#leetflow-dismiss-btn")?.addEventListener("click", closeToast);
  toast.querySelector("#leetflow-connect-btn")?.addEventListener("click", () => {
    chrome.runtime.sendMessage({ type: "open-options" });
    closeToast();
  });
}

function showSyncResult(response) {
  if (!response || response.ok === false) {
    showSyncError(response?.error || "The extension background did not respond.");
    return;
  }
  if (!response.configured) {
    showUnconfiguredNotice();
    return;
  }

  const sync = response.syncResult;
  if (sync) {
    if (sync.rateLimited) {
      showSyncError("GitHub rate limit reached. LeetFlow will retry automatically.");
      return;
    }
    if (sync.failed > 0) {
      showSyncError(sync.errors?.[0] || "Sync failed. Check your Settings.");
      return;
    }
    if (sync.synced > 0) {
      const commit = typeof sync.commit === "string" ? ` (${sync.commit.slice(0, 7)})` : "";
      showSyncSuccess(`Synced ${sync.synced} solution${sync.synced > 1 ? "s" : ""}${commit}`);
      return;
    }
    if (sync.skipped > 0) {
      showUnconfiguredNotice();
      return;
    }
  }

  if (response.status === "unchanged") {
    showSyncSuccess("Already synced — nothing changed.");
    return;
  }
  showSyncSuccess("Saved to the local queue.");
}

function sendSolution(problem) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ type: "accepted-solution", problem }, (response) => {
        const failure = chrome.runtime.lastError;
        if (failure) {
          resolve({ ok: false, error: failure.message || String(failure) });
          return;
        }
        resolve(response || { ok: false, error: "The extension background did not respond." });
      });
    } catch (error) {
      resolve({ ok: false, error: error?.message || String(error) });
    }
  });
}

function readCookie(name) {
  try {
    const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
    return match ? decodeURIComponent(match[1]) : "";
  } catch {
    return "";
  }
}

function sendRuntime(type, payload = {}) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ type, ...payload }, (response) => {
        const failure = chrome.runtime.lastError;
        if (failure) {
          resolve({ ok: false, error: failure.message || String(failure) });
          return;
        }
        resolve(response || { ok: false, error: "The extension background did not respond." });
      });
    } catch (error) {
      resolve({ ok: false, error: error?.message || String(error) });
    }
  });
}

function openBackfillToast(controller) {
  const toast = showToast(`
    <div class="leetflow-header">
      <span class="leetflow-title">📥 Importing history…</span>
      <button class="leetflow-close-x" id="leetflow-backfill-cancel">✕</button>
    </div>
    <p id="leetflow-backfill-message" style="margin: 8px 0; font-size: 12px; color: #57606a; line-height: 1.4;">Starting…</p>
    ${location.hostname.includes("leetcode.cn") ? `<p style="margin: 0 0 8px; font-size: 12px; color: #9a6700; line-height: 1.4;">leetcode.cn is rate-limited, so fetching code can take several minutes. Keep this tab open.</p>` : ""}
    <div style="height: 6px; border-radius: 999px; background: #eaeef2; overflow: hidden;">
      <div id="leetflow-backfill-fill" style="height: 100%; width: 0%; background: #1a7f37; transition: width 0.2s ease;"></div>
    </div>
    <div class="leetflow-footer">
      <button class="leetflow-btn-secondary" id="leetflow-backfill-stop">Cancel</button>
    </div>
  `);
  const stop = () => controller.abort();
  toast.querySelector("#leetflow-backfill-cancel")?.addEventListener("click", stop);
  toast.querySelector("#leetflow-backfill-stop")?.addEventListener("click", stop);
  return toast;
}

function updateBackfillToast(toast, progress = {}) {
  const message = toast?.querySelector("#leetflow-backfill-message");
  const fill = toast?.querySelector("#leetflow-backfill-fill");
  if (message && progress.message) message.textContent = progress.message;
  if (fill) {
    const total = Number(progress.total) || 0;
    const done = Number(progress.done) || 0;
    const percent = total > 0 ? Math.max(0, Math.min(100, Math.round((done / total) * 100))) : 5;
    fill.style.width = `${percent}%`;
  }
}

let backfillRunning = false;

async function startBackfill() {
  if (backfillRunning) return;
  backfillRunning = true;
  isPrompting = true;
  const controller = new AbortController();
  const toast = openBackfillToast(controller);

  try {
    const { runBackfill, DEFAULT_MAX_ITEMS } = await import(
      chrome.runtime.getURL("backfill.js")
    );
    const endpoint = location.hostname.includes("leetcode.cn")
      ? "https://leetcode.cn/graphql"
      : "https://leetcode.com/graphql";
    const csrf = readCookie("csrftoken");
    const graphql = async (query, variables) => {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(csrf ? { "x-csrftoken": csrf } : {})
        },
        body: JSON.stringify({ query, variables }),
        credentials: "same-origin",
        signal: controller.signal
      });
      if (!response.ok) {
        throw new Error(`LeetCode request failed (HTTP ${response.status}).`);
      }
      const payload = await response.json();
      if (Array.isArray(payload.errors) && payload.errors.length) {
        throw new Error(payload.errors[0]?.message || "LeetCode GraphQL error.");
      }
      return payload.data || {};
    };

    const result = await runBackfill({
      graphql,
      signal: controller.signal,
      host: location.hostname,
      maxItems: DEFAULT_MAX_ITEMS,
      perLanguage: true,
      pacingMs: location.hostname.includes("leetcode.cn") ? 10000 : 450,
      onProgress: (progress) => updateBackfillToast(toast, progress)
    });

    if (!result.problems.length) {
      showSyncError(result.errors[0] || "No accepted submissions were found to import.");
      return;
    }

    let queued = 0;
    let unchanged = 0;
    let failed = result.skipped;
    let configured = false;
    let autoSync = false;
    const chunkSize = 5;

    for (let index = 0; index < result.problems.length; index += chunkSize) {
      const chunk = result.problems.slice(index, index + chunkSize);
      const done = Math.min(index + chunk.length, result.problems.length);
      updateBackfillToast(toast, {
        message: `Saving ${done}/${result.problems.length} to your archive…`,
        done,
        total: result.problems.length
      });
      const response = await sendRuntime("import-solutions", { problems: chunk, deferSync: true });
      if (!response?.ok) {
        throw new Error(response?.error || "Could not save the imported solutions.");
      }
      queued += response.queued || 0;
      unchanged += response.unchanged || 0;
      failed += response.failed || 0;
      configured = Boolean(response.configured);
      autoSync = Boolean(response.autoSync);
    }

    if (configured && autoSync) {
      updateBackfillToast(toast, {
        message: "Syncing to GitHub…",
        done: result.problems.length,
        total: result.problems.length
      });
      const sync = await sendRuntime("retry-queue");
      if (!sync?.ok) throw new Error(sync?.error || "GitHub sync failed.");
      if (sync.rateLimited) {
        showSyncError("GitHub rate limit reached. LeetFlow will retry automatically.");
        return;
      }
      if (sync.failed > 0) {
        showSyncError(sync.errors?.[0] || "GitHub sync failed.");
        return;
      }
      const parts = [`Imported ${queued} solution${queued === 1 ? "" : "s"}`];
      if (unchanged) parts.push(`${unchanged} already synced`);
      if (failed) parts.push(`${failed} skipped`);
      showSyncSuccess(parts.join(" · "));
      return;
    }

    const parts = [`Imported ${queued} solution${queued === 1 ? "" : "s"} locally`];
    if (unchanged) parts.push(`${unchanged} already synced`);
    if (failed) parts.push(`${failed} skipped`);
    parts.push(configured ? "auto-sync is off" : "connect GitHub to sync");
    showSyncSuccess(parts.join(" · "));
  } catch (error) {
    if (error?.name === "AbortError") {
      showSyncSuccess("Import cancelled.");
    } else {
      showSyncError(error?.message || String(error));
    }
  } finally {
    backfillRunning = false;
  }
}

function maybeStartBackfillFromHash() {
  if (location.hash !== "#leetflow-backfill") return;
  try {
    history.replaceState(null, "", `${location.pathname}${location.search}`);
  } catch {
    /* ignore */
  }
  startBackfill();
}

window.addEventListener("hashchange", maybeStartBackfillFromHash);

try {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === "backfill-history") {
      startBackfill();
      sendResponse({ ok: true, started: true });
    }
    return false;
  });
} catch {
  /* messaging is optional */
}

let isSyncing = false;
let acceptedState = null;

async function syncIfAccepted() {
  checkSubmissionFailure();
  const accepted = isAccepted();
  const wasAccepted = acceptedState;
  // Track every observation (even while prompting) so a stale "Accepted"
  // console left over from an earlier run never triggers a second sync.
  acceptedState = accepted;
  if (isPrompting && !document.getElementById("leetflow-toast")) {
    // The prompt was removed without going through closeToast (e.g. SPA
    // navigation wiped it) — unstick so future submissions can prompt again.
    isPrompting = false;
  }
  if (isPrompting || isSyncing) return;
  if (!accepted || wasAccepted === true) return;
  // Submission detail pages (/problems/<slug>/submissions/...) are archive
  // views when you're just browsing old results — but they also host YOUR
  // fresh submission right after you click through from the result panel.
  // A fresh Submit in this tab means this Accepted is yours: sync it.
  if (isArchiveView() && !hasFreshSubmit()) {
    console.info("[LeetFlow] Accepted ignored: this looks like an old submission. Submit a new solution to sync it.");
    return;
  }
  if (!hasSubmissionEvidence()) {
    console.info("[LeetFlow] Accepted ignored: no submit detected in this tab. Submit from the problem page and keep the tab open.");
    return;
  }

  isSyncing = true;
  try {
    const problem = await metadata();
    if (!problem || !problem.code) {
      console.warn("[LeetFlow] Accepted detected but no editor code was captured.");
      showSyncError("Accepted detected, but LeetFlow couldn't read your code from the editor. Open the problem page and press Sync / Retry in the popup.");
      isSyncing = false;
      return;
    }

    const key = `${problem.slug}|${problem.language}|${hashString(problem.code)}`;
    if (key === lastKey) {
      // Same code re-submitted — the background would only report
      // "unchanged", so confirm that directly instead of staying silent.
      isSyncing = false;
      showSyncSuccess("Already synced — nothing changed.");
      return;
    }
    lastKey = key;

    const settings = (await storageGet(["settings"])).settings || {};
    const configured = Boolean(settings.githubToken && settings.owner && settings.repo);
    const shouldPrompt = settings.promptNotes !== false;

    if (!configured) {
      await sendSolution(problem);
      showUnconfiguredNotice();
      isSyncing = false;
      return;
    }

    if (shouldPrompt) {
      const previous = await requestExistingSolution(problem.slug, problem.code);
      showNotePrompt(problem, previous);
      isSyncing = false;
      return;
    }

    const response = await sendSolution(problem);
    isSyncing = false;
    showSyncResult(response);
  } catch (err) {
    console.error("[LeetFlow] syncIfAccepted error:", err);
    isSyncing = false;
  }
}

function setupTimerBadge() {
  if (document.getElementById("leetflow-session-timer") || !document.body) return;
  const timer = document.createElement("div");
  timer.id = "leetflow-session-timer";
  timer.title = "LeetFlow Session Timer (Click to toggle Interview Mode)";
  document.body.appendChild(timer);

  setInterval(() => {
    const elapsed = Math.floor((Date.now() - sessionStartTime) / 1000);
    const m = Math.floor(elapsed / 60);
    const s = elapsed % 60;
    timer.textContent = `⏱️ ${m}:${s < 10 ? "0" : ""}${s}`;
  }, 1000);

  timer.addEventListener("click", () => {
    document.body.classList.toggle("leetflow-interview-mode");
  });
}

storageGet(["settings"]).then((data) => {
  if (data?.settings?.interviewMode) {
    document.body.classList.add("leetflow-interview-mode");
  }
});

let scanTimer = 0;

function scheduleScan() {
  if (scanTimer) return;
  scanTimer = setTimeout(() => {
    scanTimer = 0;
    checkSlugChange();
    checkSubmissionFailure();
    syncIfAccepted();
  }, 300);
}

const observer = new MutationObserver(scheduleScan);
observer.observe(document.documentElement, { childList: true, subtree: true });

checkSlugChange();

setTimeout(() => {
  setupTimerBadge();
  checkSlugChange();
  syncIfAccepted();
  maybeStartBackfillFromHash();
}, 1500);
