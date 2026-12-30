# Updating the upstream version

This package wraps `itzg/minecraft-server` (the canonical containerized Minecraft Java Edition server) and ships two sidecars (rcon-web-admin, taken from `itzg/rcon` and run on `node`, and an `nginx` proxy). The "upstream version" therefore has **four independently versioned image sources** plus the Mojang Minecraft release that the `itzg/minecraft-server` image launches via its `VERSION` env. The Minecraft release is coupled to the `itzg/minecraft-server` base tag — vanilla runs on the Java the chosen tag bundles — so those two must always move together. The Javas a modded server can run on are downloaded from Adoptium at start, not shipped, so they have no pin here.

## Determining the upstream version

**`itzg/minecraft-server`** — the container that runs the Minecraft Java Edition server.

- Canonical home: <https://hub.docker.com/r/itzg/minecraft-server>
- List recent tags + their digests:
  ```sh
  curl -fsSL "https://hub.docker.com/v2/repositories/itzg/minecraft-server/tags?page_size=20&ordering=last_updated" \
    | jq -r '.results[] | "\(.name)\t\(.digest)"'
  ```
- Pinned in `startos/manifest/index.ts` in the `minecraft-server` image's `IMAGE` build argument. Check that `assets/start-hosted-modpack.sh` still execs the image's entrypoint and `SERVER_RUNNER` still runs after the modpack installer applies its files. Recheck `startos/modrinthMods.ts` against the image's Modrinth resolver (`mc-image-helper`'s `modrinth` command): which version types each channel accepts (a channel may be in any case), that a `+` after a channel still takes the most stable build, that a `?` after a name still makes a project optional, how a pin is matched (version number, name, a `*` pattern, or an 8-character version ID), which build of a required project it takes, that it follows only the requirements of type `required` and none for a project on the list, which characters of a slug it reads as something else (`,`, `@`, `:`, quotes), which it can't take in a version (`,`, `:`, `#`, a line break; `startos/actions/setup/chooseMods.ts` refuses the first three), that a project listed by both slug and ID fails, that a version ID is taken whatever its loader or project, and that a NeoForge server gets Forge builds of a mod that has no others. Check that its HTTP response timeout is still 30 seconds, because a save waits as long (`requiredLookupTimeoutMs`). Recheck the loader build lookups at the end of `startos/minecraftVersions.ts` the same way, against `mc-image-helper`'s `install-fabric-loader` and `install-neoforge` commands: the services they read, what an empty build, `latest` and `beta` resolve to, which exact builds they accept, how a NeoForge build maps to a Minecraft version, and the older artifact that holds NeoForge for Minecraft 1.20.1. Check that these two commands and `install-vanilla` still write `.fabric-manifest.json`, `.neoforge-manifest.json` and `.vanilla-manifest.json` in the world's folder before the server starts, with the fields that `readInstallation` in `startos/worlds.ts` reads. Without its file, a world counts as never started on its loader, and could be moved off it. The oldest Fabric Loader they can install (0.12) is a limit of Fabric's download service, not of the image.
- **The base tag's Java is also named in code.** `bundledJavaVersion` and the `javaVersionSchema` enum in `startos/fileModels/store.json.ts` name the bundled Java; moving to a tag with a newer Java means adding that version to the enum and pointing `bundledJavaVersion` at it, or the bundled Java is downloaded a second time. When a Mojang release raises its Java (its version JSON's `javaVersion.majorVersion`), add the new floor to `javaFloors` in `startos/minecraftVersions.ts`, which picks every modded world's Java.

**Mojang Minecraft release** — the Minecraft server release the image starts.

- Canonical home: <https://www.minecraft.net/en-us/download/server> (or release notes at <https://www.minecraft.net/en-us/article>).
- Look up via the launcher manifest:
  ```sh
  curl -fsSL https://launchermeta.mojang.com/mc/game/version_manifest_v2.json \
    | jq -r '.latest'
  ```
- Pinned in `startos/fileModels/store.json.ts` as the `vanillaVersion` constant, which `main` passes as `VERSION` when the mod loader is vanilla (e.g. `export const vanillaVersion = '26.2'`). For a new engine, the form opens each loader on the newest stable release in its own list; the separate `moddedDefaultVersion` constant beside it is the fallback typed into **Enter a version** when a list can't be fetched, and the example in validation errors: move it to the new release only once both loaders have a stable build for it (<https://meta.fabricmc.net/v2/versions/game>, <https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge> — a `-beta` suffix is not stable), and otherwise leave it on the newest release they both support. When it moves, refresh the loader build placeholders in `startos/actions/engineForm.ts` and check that the Modrinth example in `startos/actions/setup/chooseMods.ts` still has a release for both loaders. A modded world's version is the user's, stored in its engine.

**`itzg/rcon`** — the RCON Web Admin sidecar base image.

- Canonical home: <https://hub.docker.com/r/itzg/rcon>
- List recent tags + their digests:
  ```sh
  curl -fsSL "https://hub.docker.com/v2/repositories/itzg/rcon/tags?page_size=20&ordering=last_updated" \
    | jq -r '.results[] | "\(.name)\t\(.digest)"'
  ```
- Pinned in `rcon.Dockerfile` via `FROM itzg/rcon@sha256:…`. Only `/opt/rcon-web-admin-<version>` is taken from it.

**`node`** — the runtime the console runs on.

- Canonical home: <https://hub.docker.com/_/node> (release schedule and security releases at <https://nodejs.org/en/about/previous-releases>).
- Track the newest patch of the active LTS line, then read the multi-arch digest of its `-bookworm-slim` tag (`<version>` without the leading `v`):
  ```sh
  curl -fsSL https://nodejs.org/dist/index.json | jq -r '[.[] | select(.lts)][0].version'
  curl -fsSL "https://hub.docker.com/v2/repositories/library/node/tags/<version>-bookworm-slim" | jq -r .digest
  ```
- Pinned in `rcon.Dockerfile` as `FROM node:<version>-bookworm-slim@<digest>`. Use the complete query result, including its `sha256:` prefix.

**`nginx`** — the `rcon-proxy` reverse-proxy image.

- Canonical home: <https://hub.docker.com/_/nginx>
- List the recent releases of the stable line (its second number is even) + their multi-arch digests:
  ```sh
  curl -fsSL "https://hub.docker.com/v2/repositories/library/nginx/tags?page_size=100&ordering=last_updated&name=-alpine" \
    | jq -r '.results[] | select(.name | test("^[0-9]+\\.[0-9]*[02468]\\.[0-9]+-alpine$")) | "\(.name)\t\(.digest)"'
  ```
- Pinned in `startos/manifest/index.ts` at `images.rcon-proxy.source.dockerTag` as `nginx:<release>-alpine@<digest>`. Use the complete digest, including its `sha256:` prefix.

## Applying the bump

**`itzg/minecraft-server` + Minecraft release** (move together):

1. In `startos/manifest/index.ts`, update the `IMAGE` build argument for the `minecraft-server` image to `itzg/minecraft-server:<base>@<digest>` using the new base tag (e.g. `java25`) and the complete digest from the Docker Hub query above, including its `sha256:` prefix. If the base tag's Java changed, update `bundledJavaVersion` and the `javaVersionSchema` enum as described above.
2. In `startos/fileModels/store.json.ts`, update `vanillaVersion` to the new Mojang release. Confirm the release runs on the Java the chosen base tag bundles — vanilla has no other Java to fall back on.
3. If the release rewords the RCON replies the package reads, update their parsers: `parsePlayerList` in `startos/serverStatus.ts` (`list uuids`), the `time query` parsers in `startos/actions/info/getLiveServerStats.ts`, and `parseWhitelist` in `startos/actions/setup/manageWhitelist.ts` (`whitelist list`).
4. In `startos/modrinthMods.ts`, review what Choose Mods does not suggest. An outdated entry only hides a suggestion, and the form looks up builds by itself, so this can follow the bump. `notOffered` and `notOfferedOn` name the mods that stop or hang a server, open a public relay, or need a port of their own. `outgrownNeoForge` names the Minecraft versions for which NeoForge has only betas and where some popular mods stop the server. Start a new world with each mod that the form suggests for the new release, on NeoForge and on Fabric, and add those that stop or hang it. Remove an entry once the mod's newest build for that Minecraft version starts a new world on each loader that it supports; keep those that open a relay or need a port.

**`itzg/rcon`**: in `rcon.Dockerfile`, update the `FROM itzg/rcon@<digest>` line to the complete digest from the Docker Hub query, including its `sha256:` prefix. If the image's rcon-web-admin version changed, update the `COPY` and `ln` paths with it, and `rconWebAdminDbPath` in `startos/main.ts`; re-check the image's config (`docker buildx imagetools inspect itzg/rcon@<digest> --format '{{json .Image}}'`) against the `WORKDIR`, `ENV` and `ENTRYPOINT` the Dockerfile restates, and the console itself against the page labels and account behaviour that `instructions.md` and `README.md` describe. Its `apply-patches.js` throws when a snippet no longer matches, which is deliberate — a silently unpatched rcon-web-admin has a `pushState` that takes the page down and a dropdown that renders empty. Re-derive the patch rather than dropping it.

**`node`**: in `rcon.Dockerfile`, update the `FROM node:<version>-bookworm-slim@<digest>` line, tag and digest together. The build pulls by digest, so a tag edited without its digest still ships the old Node. A major bump needs the console checked on it: rcon-web-admin 0.14.1 and its dependencies are old pure-JS code.

**`nginx` (`rcon-proxy`)**: in `startos/manifest/index.ts`, update the `dockerTag` for the `rcon-proxy` image to the new `nginx:<release>-alpine@<digest>`, tag and digest together. The build pulls by digest, so a tag edited without its digest still ships the old nginx.
