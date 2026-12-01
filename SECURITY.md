# Security Policy

## Supported versions

Security fixes are applied to the latest published release. Older versions may not receive patches, so update to the newest release before reporting an issue.

## Reporting a vulnerability

Please do **not** open a public issue for security problems. Report them privately through GitHub's **Security Advisories**:

1. Open <https://github.com/vincentlalo-long/leetflow/security/advisories/new>.
2. Describe the issue, affected versions, and impact.
3. Include reproduction steps or a proof of concept when possible.

If you cannot use GitHub advisories, contact the maintainer through the repository profile and ask for a private channel.

Please include:

- Extension version and browser
- Whether the issue affects `leetcode.com`, `leetcode.cn`, or the GitHub sync path
- Steps to reproduce and the expected versus actual behavior
- Any relevant logs, with tokens and personal data removed

## What to expect

This is a volunteer-maintained project, so responses are best effort. We will acknowledge a report as soon as possible, keep you updated on the assessment, and credit you in the advisory if you want. Please give us reasonable time to ship a fix before disclosing the issue publicly.

## Scope

In scope:

- The extension source in `extension/` and the build script `build.mjs`
- The GitHub sync pipeline, storage schema, backup/restore, and history import
- Handling of the GitHub token and LeetCode session
- Release workflows under `.github/workflows/`
- Permission and manifest configuration

Out of scope:

- Vulnerabilities in LeetCode, GitHub, or the browser itself
- Issues caused by a user sharing their token, storage export, or LeetCode session
- Social engineering and physical access
- Problems that require an already-compromised browser profile or operating system

## Security model and user guidance

LeetFlow runs locally and talks to GitHub and LeetCode on your behalf. There is no LeetFlow server and no remote code is loaded.

- **GitHub token.** The personal access token is stored in `chrome.storage.local` and is not encrypted by the extension. Use a fine-grained token limited to the target repository with **Contents: Read and write** where possible. Never commit `key.txt`, tokens, or storage exports.
- **LeetCode session.** History import runs inside a LeetCode tab so it can reuse your existing session. The extension does not copy or transmit your LeetCode cookies to third parties.
- **Permissions.** The extension requests `storage`, `alarms`, and `unlimitedStorage`, plus host access to `leetcode.com`, `leetcode.cn`, and `api.github.com`. Permission changes should be justified in the pull request.
- **Rendered content.** Content captured from LeetCode is treated as untrusted and escaped before it reaches the DOM or generated Markdown.
- **Local data.** Review history, notes, and the queue live in extension storage. Export a JSON backup before updating or reinstalling; uninstalling removes local data.

If you believe a token was exposed, revoke it in GitHub settings immediately and create a replacement. If you suspect your local archive was modified unexpectedly, review recent commits in the target repository and restore from a known-good backup.
