# LeetFlow Sync Extension

This directory contains the shared browser source for Chrome and Firefox. It archives accepted LeetCode submissions and reviews them later.

## First-time setup

1. Create or choose a GitHub repository for your solutions.
2. Create a GitHub token that can write to that repository. For a classic token, `repo` scope is required for private repositories; use the narrowest fine-grained repository permission that allows **Contents: Read and write** when possible.
3. From the repository root, build both browser packages:

   ```bash
   node build.mjs
   ```

4. Install the matching package:
   - Chrome: open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select `dist/chrome/`.
   - Firefox (temporary, for development): open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `dist/firefox/manifest.json`. Temporary add-ons are removed when Firefox closes.
   - Firefox (permanent): build `dist/leetflow-firefox.xpi`, open `about:addons`, click the gear icon and choose **Install Add-on From File…**. This requires an AMO-signed package; see the repository README for the signing workflow.

5. Open the LeetFlow extension menu and choose **Options**.
6. Fill in:
   - GitHub token
   - GitHub owner
   - Repository name
   - Branch, normally `main`
   - Root directory, normally `LeetCode`
7. Enable automatic sync and root README updates, then save.

The options page verifies that the repository is reachable before saving, but a repository that does not exist yet is allowed — the first sync creates it.

## Sync behaviour

- Every accepted submission is queued, then drained by a single background worker. Concurrent solutions are serialized and committed together.
- Each submission can carry an optional **approach label** entered in the notes prompt. Different labels for the same problem and language are stored side by side (`two-sum.py`, `two-sum-hashmap.py`) instead of overwriting each other; the problem `README.md` lists every approach with its file, complexity and notes.
- A solution, its problem `README.md`, and the root index are pushed as **one commit** through the GitHub Git Data API.
- Resubmitting an unchanged solution reports `unchanged` and does not create a commit; a modified solution creates a new commit.
- GitHub rate limits and transient errors leave the job in the queue and schedule a retry with backoff. Use the popup's **Sync / Retry now** button to force a run.
- The root `README.md` is merged inside `<!-- LEETFLOW:START -->` / `<!-- LEETFLOW:END -->` markers, so anything you write outside the block is never overwritten.

## Daily workflow

1. Open a LeetCode problem while logged in.
2. Solve it in the LeetCode editor.
3. Submit normally.
4. After LeetCode shows **Accepted**, leave the page open briefly so the content script can capture the accepted state.
5. Open the LeetFlow popup to see pending, failed, and synced records.
6. If GitHub was temporarily unavailable, press **Retry failed jobs**.

The extension never runs a second local judge. The official LeetCode result is the source of truth.

## Importing your history

Use **Import history** in the popup to backfill accepted submissions you solved before installing LeetFlow.

- The import runs on a LeetCode tab so it can reuse your signed-in session.
- It keeps the newest accepted solution per problem and language.
- Up to 100 solutions are imported per run; run it again to continue — solutions already synced are skipped.
- `leetcode.com` fetches code at a moderate pace. `leetcode.cn` is rate-limited and can take several minutes, so keep the tab open.
- Imported solutions have no notes or complexity yet; add them later from the problem library.

## Review workflow

Every accepted problem is added to the local review queue in extension storage.

1. Open the LeetFlow popup.
2. If a problem is due, read or revisit its solution.
3. Grade your recall:
   - **Again**: forgot the approach.
   - **Hard**: solved with substantial effort.
   - **Good**: solved normally.
   - **Easy**: recalled immediately.
4. The next due date is scheduled automatically.

The review data is local to the browser profile. Export/sync of review state is intentionally not part of the first extension MVP.

## Dashboard and problem library

The popup links to two extension pages:

- **Review dashboard** — study plan progress rings, 52-week activity heatmap, current and longest streaks, recall rate, and breakdowns by grade, difficulty, and topic. Older records without review history fall back to their last grade.
- **Problem library** — search and filter synced problems by difficulty, study plan, or review state. Each solution can be expanded to view its code and edit notes, time, and space complexity. Saving updates local storage and queues a commit so the problem README on GitHub is regenerated.

### Study plans

Problems are matched by LeetCode number against five built-in plans:

- LeetCode 75
- Top Interview 150
- Top 100 Liked
- Blind 75
- NeetCode 150

The popup shows a compact progress bar per plan, the dashboard renders each plan as a progress ring, and problem pages in the library show a badge for every plan they belong to. The official LeetCode sets live in `plans.js`, exported from LeetCode's public `studyPlanV2Detail` GraphQL query; update that file when LeetCode edits a plan.

## Generated files

```text
LeetCode/
├── README.md
└── 0001-two-sum/
    ├── README.md
    └── two-sum.cpp
```

The root index has clickable topic anchors. Problem README files include the LeetCode link, difficulty badge, tags, accepted timestamp, solution link, and an editable notes section.

## Current limitations

- The unpacked MVP uses a manually configured GitHub token. Replace this with GitHub Device Flow before public distribution.
- LeetCode changes its DOM frequently. Accepted detection and editor extraction may need selector updates.
- Study plan membership is embedded from LeetCode's published plan data; plans LeetCode adds or edits later require updating `plans.js`.
- The first version targets the common LeetCode Monaco editor path and may not capture every language/editor state.
- Images remain in the fetched problem description URL for now; downloading them into `assets/` is a later hardening step.

## Troubleshooting

**Nothing was queued after Accepted**

- Confirm the extension is enabled.
- Confirm the problem URL matches `/problems/...`.
- Leave the Accepted result visible for a moment.
- Reload the problem and submit again if the page changed before capture.

**Queue jobs are failed**

- Open Options and verify token, owner, repository, branch, and root directory.
- Confirm the token can write repository contents.
- Return to the popup and choose **Retry failed jobs**.

**Review list is empty**

- Only accepted submissions create review entries.
- Open the popup after a successful sync and check that the problem appears in the tracked count.
