# Contributing to LeetFlow

Thanks for taking the time to improve LeetFlow. This project is a browser extension that syncs accepted LeetCode solutions to a GitHub repository and keeps a local review queue. Contributions of all sizes are welcome: bug reports, selector fixes, documentation, tests, and new features.

## Ways to contribute

- Report bugs, including the LeetCode domain (`.com` or `.cn`), browser, extension version, and steps to reproduce.
- Suggest features that fit the project's focus: capturing solutions, archiving them, reviewing them, and tracking progress.
- Improve the LeetCode DOM selectors in `extension/content.js` when the site changes.
- Update study plan problem sets in `extension/plans.js`.
- Improve documentation, tests, or accessibility.

Please keep discussions respectful and focused on the project. By participating, you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md). Use the issue templates when opening a bug report or feature request.

## Requirements

- Node.js `>=20`
- `zip` available on your `PATH` (used by `build.mjs` to package the extension)
- Chrome/Edge or Firefox for manual testing

## Getting started

```bash
git clone https://github.com/vincentlalo-long/leetflow.git
cd leetflow
node build.mjs
```

Load the build:

- **Chrome / Edge:** `chrome://extensions` -> enable **Developer mode** -> **Load unpacked** -> `dist/chrome/`
- **Firefox:** `about:debugging#/runtime/this-firefox` -> **Load Temporary Add-on** -> `dist/firefox/manifest.json`

Configure GitHub in the extension options, then solve or import a problem to exercise the sync and review flows.

## Project structure

```text
extension/            Browser source shared by Chrome and Firefox
  background.js       Service worker: messages, alarms, badge, queue wake-up
  content.js          LeetCode page capture, prompts, and history import
  inpage.js           Monaco editor bridge (MAIN world)
  queue.js            Sync queue, batching, review scheduling entry points
  github.js           GitHub Git Data API client
  storage.js          Local storage schema, migration, backup/restore
  templates.js        Generated README rendering
  review.js           Spaced repetition scheduling
  stats.js            Dashboard aggregations
  plans.js            Official study plan problem sets
  roadmaps.js         Plan registry and progress
  popup.*             Popup UI
  dashboard.*         Review dashboard
  library.*           Problem library
  options.*           Settings and backup
test/                 Node test runner suites and mocks
build.mjs             Builds dist/chrome, dist/firefox, .zip and .xpi
```

## Development checks

Run these before opening a pull request:

```bash
npm test          # unit + integration tests (node --test)
node build.mjs    # syntax-check and package both browsers
npm run lint      # build + web-ext lint on the Firefox bundle
npm run check     # build + tests
```

Please add or update tests for any behavior change. Pure logic should be testable in Node; browser-only code should be covered by the existing mock helpers in `test/helpers/mock.js` where practical.

## Coding guidelines

- Match the existing style: vanilla ES modules, no framework, no unnecessary dependencies. Open an issue before adding a dependency.
- Keep the sync pipeline safe. Failed jobs stay queued, retries use backoff, and a batch should still produce one commit.
- Treat remote content as untrusted. Escape user or page data and use the existing inert `DOMParser`-based `setHtml` helper instead of `innerHTML` sinks.
- Preserve local data. Storage changes need a migration path and should not silently drop reviews, notes, or queue entries.
- Never commit secrets. `key.txt`, tokens, and storage exports are ignored or must stay local.
- Keep changes focused. Separate refactors from behavior changes when possible.

## Commit and pull request conventions

- Use short, descriptive commit messages with a prefix such as `feat:`, `fix:`, `docs:`, `test:`, or `release:`.
- Reference the related issue in the pull request description.
- Describe what you changed, why, and how you verified it (commands run, browsers tested, `.com`/`.cn`).
- Keep pull requests reviewable. Large features are easier to land when broken into smaller steps.

## LeetCode changes

LeetCode changes its DOM and GraphQL schema without notice. When fixing capture logic:

- Prefer stable hooks such as `data-e2e-locator`, `data-cypress`, and `data-track-load` before generic class names.
- Verify both `leetcode.com` and `leetcode.cn` when possible.
- Update the relevant comments or docs if the acceptance detection model changes.

## Releases

Releases are handled by maintainers. Pushing a version tag triggers the GitHub Actions workflow that runs tests, builds the Chrome `.zip`, publishes the release, and signs the Firefox `.xpi` through AMO. Do not reuse a version number: AMO rejects it.

## Questions

Open a discussion or issue in the repository. For security-sensitive reports, follow [SECURITY.md](SECURITY.md) instead of opening a public issue.
