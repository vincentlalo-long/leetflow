import { getRoadmapProgress } from "./roadmaps.js";
import { describeSyncError } from "./queue.js";

function send(type, payload = {}) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ type, ...payload }, (response) => {
        const failure = chrome.runtime.lastError;
        if (failure) {
          resolve({ ok: false, error: failure.message || String(failure) });
          return;
        }
        resolve(response || { ok: false, error: "No response from the background." });
      });
    } catch (error) {
      resolve({ ok: false, error: error?.message || String(error) });
    }
  });
}

function relativeTime(iso) {
  if (!iso) return "";
  const diff = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diff)) return "";
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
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

function setHtml(element, markup) {
  const doc = new DOMParser().parseFromString(markup, "text/html");
  element.replaceChildren(...doc.body.childNodes);
}

function daysUntil(dateString) {
  if (!dateString) return "";
  const target = new Date(`${dateString}T00:00:00Z`).getTime();
  if (Number.isNaN(target)) return "";
  const days = Math.round((target - Date.now()) / 86400000);
  if (days <= 0) return "due now";
  return `in ${days} day${days === 1 ? "" : "s"}`;
}

let feedbackTimer = 0;

function showFeedback(text, kind = "ok") {
  const node = document.querySelector("#reviewFeedback");
  if (!node) return;
  node.hidden = false;
  node.className = `feedback ${kind}`;
  node.textContent = text;
  clearTimeout(feedbackTimer);
  feedbackTimer = setTimeout(() => {
    node.hidden = true;
  }, 8000);
}

async function refresh() {
  const response = await send("get-state");
  if (!response.ok) throw new Error(response.error || "Could not read extension state.");
  const state = response.state;
  const queue = state.queue || [];
  const pending = queue.filter((job) => job.status === "pending").length;
  const failed = queue.filter((job) => job.status === "failed");
  const problems = Object.values(state.problems || {});

  document.querySelector("#status").textContent = state.settings.repo
    ? `${state.settings.owner}/${state.settings.repo}`
    : "Not configured";

  const lastSync = state.lastSync;
  document.querySelector("#lastsync").textContent = lastSync
    ? `Last sync ${relativeTime(lastSync.at)} · ${String(lastSync.sha || "").slice(0, 7)} · ${lastSync.count} file set${lastSync.count === 1 ? "" : "s"}`
    : "Nothing synced yet.";

  const notes = [];
  if (failed.length > 0 && failed[0].error) {
    notes.push(`<div class="note error">⚠️ ${escapeHtml(describeSyncError(failed[0].error))}</div>`);
  } else if (state.lastError) {
    notes.push(`<div class="note error">⚠️ ${escapeHtml(describeSyncError(state.lastError))}</div>`);
  }

  const clearFailedButton = document.querySelector("#clearFailed");
  clearFailedButton.hidden = failed.length === 0;
  clearFailedButton.onclick = async () => {
    clearFailedButton.disabled = true;
    const response = await send("clear-failed");
    if (!response.ok) {
      showFeedback(`⚠️ Could not discard — ${response.error || "unknown error"}`, "error");
    } else {
      showFeedback(`🗑 Discarded ${response.removed} failed job(s).`);
    }
    await refresh().catch(() => {});
  };

  setHtml(document.querySelector("#summary"), `
    <div class="row"><span>Pending</span><strong>${pending}</strong></div>
    <div class="row"><span>Failed</span><strong class="${failed.length ? "failed" : ""}">${failed.length}</strong></div>
    <div class="row"><span>Synced records</span><strong>${problems.length}</strong></div>
    ${notes.join("")}`);

  const roadmapStats = getRoadmapProgress(problems);
  setHtml(
    document.querySelector("#roadmapList"),
    roadmapStats
      .map(
        (plan) => `<div class="roadmap-item">
          <div class="roadmap-label"><span>${escapeHtml(plan.name)}</span><span>${plan.solved}/${plan.total} (${plan.percent}%)</span></div>
          <div class="progress-bar"><div class="progress-fill" style="width: ${plan.percent}%; background: ${plan.color};"></div></div>
        </div>`
      )
      .join("")
  );

  const review = await send("get-review");
  if (!review.ok) throw new Error(review.error || "Could not read the review queue.");
  const first = review.due?.[0];
  const today = new Date().toISOString().slice(0, 10);
  const titleHtml = first
    ? first.url
      ? `<a href="${escapeHtml(first.url)}" target="_blank" rel="noreferrer" style="color: #0969da; text-decoration: none; font-weight: 500;">${escapeHtml(first.number)}. ${escapeHtml(first.title)} ↗</a>`
      : `<span>${escapeHtml(first.number)}. ${escapeHtml(first.title)}</span>`
    : "";

  const upcoming = review.upcoming || [];
  const skippedCount = review.skipped || 0;
  const scheduleHtml = upcoming.length
    ? `<div class="schedule-label">Schedule</div><ul class="schedule">${upcoming
        .map(
          (item) => `<li class="${item.due <= today ? "due" : ""}">
            <span class="schedule-title">${escapeHtml(item.number)}. ${escapeHtml(item.title)}</span>
            <span class="schedule-date">${escapeHtml(item.due)} · ${escapeHtml(daysUntil(item.due))}</span>
          </li>`
        )
        .join("")}</ul>`
    : `<div class="schedule-label">Schedule</div><small class="schedule-empty">Nothing scheduled yet.</small>`;

  const skippedHtml =
    skippedCount > 0
      ? `<div class="schedule-actions"><span>${skippedCount} skipped</span><button type="button" id="restoreReviews">Restore</button></div>`
      : "";

  setHtml(document.querySelector("#review"), first
    ? `<strong>Review now</strong><div class="review-current">${titleHtml}</div><small>Due ${escapeHtml(first.review.due)} · ${escapeHtml(daysUntil(first.review.due))} · ${review.due.length} due</small>${scheduleHtml}${skippedHtml}`
    : `<strong>Review queue</strong><div>Nothing due right now.</div><small>${review.total || 0} tracked problems</small>${scheduleHtml}${skippedHtml}`);

  document.querySelector("#restoreReviews")?.addEventListener("click", async (event) => {
    event.currentTarget.disabled = true;
    const response = await send("restore-reviews");
    if (!response.ok) {
      showFeedback(`⚠️ Could not restore — ${response.error || "unknown error"}`, "error");
    } else {
      showFeedback(`↺ Restored ${response.restored} problem(s) — they are due now.`);
    }
    await refresh().catch(() => {});
  });

  document.querySelectorAll("#grades button").forEach((button) => {
    button.disabled = !first;
    button.onclick = async () => {
      if (!first) return;
      const grade = button.dataset.grade;
      const label = button.textContent.trim();
      const key = `${first.number}:${first.language}`;
      button.disabled = true;
      const response =
        grade === "skip"
          ? await send("skip-review", { key })
          : await send("grade-review", { key, grade });
      if (!response.ok) {
        showFeedback(`⚠️ ${label} not saved — ${response.error || "unknown error"}`, "error");
      } else if (grade === "skip") {
        showFeedback(`⏭ ${first.number}. ${first.title} · no review needed — removed from schedule`);
      } else {
        const due = response.item?.review?.due || "";
        showFeedback(`✅ ${first.number}. ${first.title} · ${label} → next review ${due} (${daysUntil(due)})`);
      }
      await refresh().catch(() => {});
    };
  });

  const interviewCheckbox = document.querySelector("#interviewMode");
  interviewCheckbox.checked = Boolean(state.settings.interviewMode);
  interviewCheckbox.onchange = async () => {
    const response = await send("save-settings", {
      settings: { ...state.settings, interviewMode: interviewCheckbox.checked }
    });
    if (!response.ok) {
      showFeedback(`⚠️ Could not save — ${response.error || "unknown error"}`, "error");
      interviewCheckbox.checked = Boolean(state.settings.interviewMode);
      return;
    }
    await refresh();
  };
}

function exportToAnki(problems) {
  if (!problems.length) {
    alert("No synced problems to export yet! Solve some problems first.");
    return;
  }

  const rows = problems.flatMap((problem) => {
    const solutions =
      Array.isArray(problem.solutions) && problem.solutions.length
        ? problem.solutions
        : [
            {
              approach: "",
              code: problem.code,
              notes: problem.notes,
              timeComplexity: problem.timeComplexity,
              spaceComplexity: problem.spaceComplexity
            }
          ];

    return solutions.map((solution) => {
      const approachHtml = solution.approach
        ? `<p><b>Approach:</b> ${escapeHtml(solution.approach)}</p>`
        : "";
      const front = `<h2>${escapeHtml(problem.number)}. ${escapeHtml(problem.title)}</h2>${approachHtml}<p><b>Difficulty:</b> ${escapeHtml(problem.difficulty)}</p><p><b>Tags:</b> ${escapeHtml((problem.tags || []).join(", ") || "None")}</p><p><a href="${escapeHtml(problem.url)}">LeetCode Link</a></p>`;
      const notesHtml = solution.notes
        ? `<div style="background:#eef;padding:8px;border-radius:4px;"><b>Insight / Notes:</b><br>${escapeHtml(solution.notes).replace(/\n/g, "<br>")}</div>`
        : "";
      const complexityParts = [];
      if (solution.timeComplexity) complexityParts.push(`<b>Time:</b> ${escapeHtml(solution.timeComplexity)}`);
      if (solution.spaceComplexity) complexityParts.push(`<b>Space:</b> ${escapeHtml(solution.spaceComplexity)}`);
      const complexityHtml = complexityParts.length
        ? `<div style="background:#eaf6ea;padding:8px;border-radius:4px;margin-bottom:8px;"><b>Complexity:</b> ${complexityParts.join(" · ")}</div>`
        : "";
      // Keep the code readable inside <pre>: tabs become spaces and newlines
      // become <br> before the field is flattened into a single TSV line.
      const codeHtml = escapeHtml(solution.code || "No code")
        .replace(/\t/g, "    ")
        .replace(/\r?\n/g, "<br>");
      const back = `${complexityHtml}${notesHtml}<h3>Solution (${escapeHtml(problem.language)})</h3><pre style="background:#f4f4f4;padding:8px;border-radius:4px;overflow-x:auto;"><code>${codeHtml}</code></pre><p><small>Time spent: ${escapeHtml(problem.timeSpent || "N/A")} · Attempts: ${escapeHtml(problem.attemptsSummary || "Clean AC")}</small></p>`;
      const flatten = (html) => String(html).replace(/\t/g, " ").replace(/\r?\n/g, "");
      return `${flatten(front)}\t${flatten(back)}`;
    });
  });

  const blob = new Blob([rows.join("\n")], { type: "text/tab-separated-values;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `LeetFlow_Anki_Deck_${new Date().toISOString().slice(0, 10)}.txt`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

document.querySelector("#retry").addEventListener("click", async () => {
  const button = document.querySelector("#retry");
  button.disabled = true;
  button.textContent = "Syncing…";
  await send("retry-queue");
  await refresh().catch(() => {});
  button.disabled = false;
  button.textContent = "Sync / Retry now";
});

function sendToTab(tabId, payload) {
  return new Promise((resolve) => {
    try {
      chrome.tabs.sendMessage(tabId, payload, (response) => {
        const failure = chrome.runtime.lastError;
        if (failure) {
          resolve({ ok: false, error: failure.message || String(failure) });
          return;
        }
        resolve(response || { ok: false, error: "No response from the LeetCode tab." });
      });
    } catch (error) {
      resolve({ ok: false, error: error?.message || String(error) });
    }
  });
}

document.querySelector("#importHistory").addEventListener("click", async () => {
  const button = document.querySelector("#importHistory");
  button.disabled = true;
  button.textContent = "Opening LeetCode…";
  try {
    const tabs = await chrome.tabs.query({
      url: ["https://leetcode.com/*", "https://leetcode.cn/*"]
    });
    const target = tabs.find((tab) => tab.id != null && /\/problems\//.test(tab.url || ""));
    if (target) {
      const response = await sendToTab(target.id, { type: "backfill-history" });
      if (response?.ok) {
        showFeedback("Import started on the LeetCode tab — watch the on-page progress.");
        return;
      }
    }
    chrome.tabs.create({ url: "https://leetcode.com/problems/two-sum/#leetflow-backfill" });
    showFeedback("Opened LeetCode — the import starts automatically on that tab.");
  } catch (error) {
    showFeedback(`⚠️ ${error?.message || String(error)}`, "error");
  } finally {
    button.disabled = false;
    button.textContent = "Import history";
  }
});

document.querySelector("#exportAnki").addEventListener("click", async () => {
  const response = await send("get-state");
  if (!response.ok) return;
  exportToAnki(Object.values(response.state.problems || {}));
});

function openPage(file) {
  const url = chrome.runtime.getURL(file);
  if (chrome.tabs?.create) chrome.tabs.create({ url });
  else window.open(url, "_blank");
}

document.querySelector("#dashboard").addEventListener("click", () => openPage("dashboard.html"));
document.querySelector("#library").addEventListener("click", () => openPage("library.html"));
document.querySelector("#options").addEventListener("click", () => chrome.runtime.openOptionsPage());

async function showVersion() {
  try {
    const response = await send("get-version");
    if (response?.ok && response.version) {
      document.querySelector("#version").textContent = response.version;
    } else {
      document.querySelector("#version").textContent = chrome.runtime.getManifest?.().version || "…";
    }
  } catch {
    try {
      document.querySelector("#version").textContent = chrome.runtime.getManifest?.().version || "…";
    } catch {
      /* version label is cosmetic */
    }
  }
}

function renderUpdateBanner(info) {
  const banner = document.querySelector("#updateBanner");
  if (!banner) return;
  if (!info || !info.updateAvailable) {
    banner.hidden = true;
    banner.replaceChildren();
    return;
  }
  banner.hidden = false;
  const link = document.createElement("a");
  link.href = info.url || "https://github.com/vincentlalo-long/leetflow/releases";
  link.target = "_blank";
  link.rel = "noreferrer";
  link.textContent = `Update ${info.current || "?"} → ${info.latest} available — download here`;
  banner.replaceChildren(document.createTextNode("🎉 "), link);
}

async function checkUpdate(force = false) {
  const button = document.querySelector("#checkUpdate");
  try {
    if (button) button.disabled = true;
    const response = await send("check-update", { force });
    if (response?.ok) {
      renderUpdateBanner(response);
      if (!response.updateAvailable && force) {
        showFeedback(`Already on the latest version (${response.current}).`);
      }
    } else if (force) {
      showFeedback(`⚠️ Could not check — ${response?.error || "unknown error"}`, "error");
    }
  } catch (error) {
    if (force) showFeedback(`⚠️ Could not check — ${error?.message || String(error)}`, "error");
  } finally {
    if (button) button.disabled = false;
  }
}

document.querySelector("#checkUpdate")?.addEventListener("click", () => checkUpdate(true));

showVersion();
checkUpdate(false);
refresh().catch((error) => {
  document.querySelector("#status").textContent = "Error";
  setHtml(document.querySelector("#summary"),
    `<div class="note error">⚠️ ${escapeHtml(error.message)}</div>`);
});
