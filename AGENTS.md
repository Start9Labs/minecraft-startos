# AGENTS.md

This is a StartOS service-package repository — it builds a `.s9pk` for StartOS.

Develop it inside a StartOS packaging workspace created by `start-cli s9pk init-workspace`,
which provides the packaging guide and agent context one level up. If you're reading this in a
bare clone with no workspace, the full guide is at <https://docs.start9.com/packaging>.

## This repo

- **Keep the selected name out of the inner save path.** `main` and save discovery use `instanceSaveFolder`; compatibility rules live in `startos/engines.ts`.
- **Leave `mods` out of an engine that is new to NeoForge or Fabric.** A missing list is what keeps the world stopped until Choose Mods has been run for it; an empty one means that it has no mods.
- **Keep `RCON_PASSWORD` in the server's env.** Without it a modded server can't be stopped over RCON, so the JVM is killed without saving.
- **Check the upstream `SERVER_RUNNER` hook when bumping the image.** It must exec the configured runner after setup on every supported loader path.
- **Keep `SKIP_SERVER_PROPERTIES`.** The package owns `server.properties`; the image would otherwise regenerate it from env and overwrite every managed setting.
- **Bump `rconWebAdminDbPath` in `main.ts` with the rcon-web-admin version in `rcon.Dockerfile`.** The path embeds the rcon-web-admin version, and a stale one persists nothing.
- **Edit the whitelist over RCON, never by writing `whitelist.json`.** Only the server resolves each name to the UUID that matches its online mode.
