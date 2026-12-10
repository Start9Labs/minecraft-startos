# AGENTS.md

This is a StartOS service-package repository — it builds a `.s9pk` for StartOS.

Develop it inside a StartOS packaging workspace created by `start-cli s9pk init-workspace`,
which provides the packaging guide and agent context one level up. If you're reading this in a
bare clone with no workspace, the full guide is at <https://docs.start9.com/packaging>.

**Start every task at the recipe index** — `../start-technologies/projects/start-sdk/docs/src/recipes.md`
(or <https://docs.start9.com/packaging/recipes.html>). It maps an intent ("prompt the user to create
admin credentials", "expose a web UI") to the constructs, the reference pages, and a named production
package to copy. Find the recipe before you read this package's neighbours: a package you reach by
grepping may be non-conformant, and the recipe outranks it.

Freshly scaffolded? Work the
[New Package Checklist](../start-technologies/projects/start-sdk/docs/src/new-package-checklist.md)
(or <https://docs.start9.com/packaging/new-package-checklist.html>) from top to bottom. It is a
guide page, not a file in this repo — read it, don't copy it in.

Keep `README.md` (technical reference for an AI support or administering agent) and
`instructions.md` (end-user docs) in sync with your changes. This file restates neither:
whoever changes the package has both, so it carries only what they don't — repo mechanics,
a change that looks right and is not, where the next thing gets added, a naming trap, a
build or test invocation particular to this repo.

**Fix a defect you spot rather than reporting it** — you have the package open and the
context to be sure. File **a GitHub issue on this repo** only when the call isn't yours to
make: you can't pin the cause down, two defensible fixes exist, or it's too large to ride on
the work in hand. An open issue is a report, not a queue — implement one when you're asked
to or when it's labelled `Approved`, then close it with `Closes #<n>`.

Don't record work in the repo instead: no `TODO.md`, no `NOTES.md`, no `PLAN.md`. What you
verified, tried, and decided belongs in the commit message and the PR body.

## This repo

- **Keep the selected name out of the inner save path.** `main` and save discovery use `instanceSaveFolder`; compatibility rules live in `startos/engines.ts`.
- **Keep the four player lists as links into `start9/players/`, and in the pack exclusions.** A regular file in a world's folder splits the whitelist, ops or bans from every other world.
- **Keep `RCON_PASSWORD` in the server's env.** Without it a modded server can't be stopped over RCON, so the JVM is killed without saving.
- **Check the upstream `SERVER_RUNNER` hook when bumping the image.** It must exec the configured runner after setup on every supported loader path.
- **Keep `SKIP_SERVER_PROPERTIES`.** The package owns `server.properties`; the image would otherwise regenerate it from env and overwrite every managed setting.
- **Bump `rconWebAdminDbPath` in `main.ts` with the rcon-web-admin version in `rcon.Dockerfile`.** The path embeds the rcon-web-admin version, and a stale one persists nothing.
- **Edit the whitelist over RCON, never by writing `whitelist.json`.** Only the server resolves each name to the UUID that matches its online mode.
- **Retire the Java4Shell override only after bundled and previously cached affected JREs are patched.** A new image does not refresh `start9/jre/` on existing volumes; `ensure-jre` does, but only when Adoptium is reachable at start, and otherwise keeps the cached runtime.
