# Starting in a new repository

Target https://github.com/delfrinandopranata/the-beautee-library. The owner confirms an empty repository. Keep the extracted kit outside the clone initially. If Claude already has a connected checkout, use that checkout and omit cloning.

```sh
git clone https://github.com/delfrinandopranata/the-beautee-library.git
cd the-beautee-library
git remote -v
git status --short --branch
git branch --show-current
git rev-parse --verify HEAD
```

The last command can fail on an unborn branch. Confirm that the repository has no commits before selecting the first path. An authentication error or inaccessible remote alone says nothing about its history.

## Unborn branch

Copy the **contents** of the extracted folder into the working directory without copying another .git folder. Keep any user files. Respect the configured initial branch. A worktree based on HEAD needs a commit first. Review the files before staging. Use the configured Git identity. If credentials or identity are unavailable, continue building locally and leave the Git step pending.

```sh
node --test reference/tests/*.test.mjs
node tools/progress.mjs --check
git add -- README.md CLAUDE.md CLAUDE-PROMPT.md MASTER-PLAN.md PROJECT-BRIEF.md assets docs preview qa reference specs tools .gitignore
git diff --cached --stat
git commit -m "Establish The Beautee Library product plan and reference tests"
git worktree add -b feat/salon-foundation ../beautee-foundation HEAD
```

Use the new worktree for implementation. If the workspace restricts sibling directories, work on an ordinary feature branch in the existing checkout. Record the baseline SHA. Push the initial base branch only when authorized and only if the remote is still empty. Never force-push.

## A commit already exists

Read local instructions. Fetch authorized refs and choose the actual base branch. Create a new worktree from the verified commit before integrating the kit. Merge overlapping instructions carefully. If the project already contains a README or design system, preserve it and add local links to the imported kit. Never delete user work to make the kit fit.

## No Git access

Use a new local folder, preserve upstream files and run the same tests. Keep a clean patch or commits ready for later application. A chat-only session can use the consolidated brief. Actual implementation needs a filesystem and code-execution access.
