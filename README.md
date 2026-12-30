<p align="center">
  <img src="icon.png" alt="Minecraft Server Logo" width="21%">
</p>

# Minecraft Server on StartOS

> Everything not listed in this document should behave the same as upstream
> Minecraft Server. If a feature, setting, or behavior is not mentioned here,
> the upstream documentation is accurate and fully applicable — see the
> Documentation section of `instructions.md` for links.

A Minecraft Java Edition server, packaged from [itzg's server image](https://github.com/itzg/docker-minecraft-server). This package manages `server.properties` itself, drives the server over RCON for the things a config file cannot express, and puts a web admin console in front of it.

- **Upstream repo:** <https://github.com/itzg/docker-minecraft-server>
- **Wrapper repo:** <https://github.com/Start9Labs/minecraft-startos>

---

## Table of Contents

- [Image and Container Runtime](#image-and-container-runtime)
- [Volume and Data Layout](#volume-and-data-layout)
- [File Models](#file-models)
- [Dependencies](#dependencies)
- [Network Access and Interfaces](#network-access-and-interfaces)
- [Installation and First-Run Flow](#installation-and-first-run-flow)
- [Actions](#actions)
- [Tasks](#tasks)
- [Health Checks](#health-checks)
- [Backups and Restore](#backups-and-restore)
- [Limitations and Differences](#limitations-and-differences)
- [Quick Reference for AI Consumers](#quick-reference-for-ai-consumers)

---

## Image and Container Runtime

Three images, and **the Java the server runs on is decided at start**.

| Property      | Value                                                           |
| ------------- | --------------------------------------------------------------- |
| Images        | One `itzg/minecraft-server` tag, an rcon-web-admin build, nginx |
| Architectures | x86_64, aarch64                                                 |
| Command       | Each image's own entrypoint                                     |

| Subcontainer           | Purpose                                            |
| ---------------------- | -------------------------------------------------- |
| `minecraft-server-sub` | The game server — the one to `attach` to           |
| `rcon-sub`             | The web admin console, speaking RCON to the server |
| `rcon-proxy-sub`       | nginx, unifying the console's two ports into one   |

**The server image bundles one Java — the one vanilla needs — and every other Java is downloaded on demand.** Vanilla always runs on the bundled Java 25. A NeoForge, Fabric or modpack world runs on the Java its Minecraft version needs: `javaForMinecraft` in `startos/minecraftVersions.ts` maps a release to Mojang's `javaVersion.majorVersion` floors (Java 25, 21, 17, or 8). There is no Java setting. Any Java other than the bundled one is fetched from Adoptium by the `ensure-jre` oneshot into `start9/jre/<version>/` on the volume the first time it is needed, then put ahead of the image's own Java on the server process's `PATH`. `JAVA_HOME` is left pointing at the image's Java, which is what the image's own tooling (`mc-image-helper`) runs on; only the server, and the loader installers it spawns, see the chosen one. Selecting a world on another Minecraft version restarts the server onto that version's Java.

On every start the oneshot asks Adoptium for the latest build of the selected Java line. It checks that build against `start9/jre/<version>/.adoptium-release` and downloads it if the marker differs or is missing. It verifies the archive's SHA-256 against the Adoptium API, unpacks it beside the installed runtime, and removes the emSign roots from the new `cacerts` before activation. If the refresh fails, it keeps the cached runtime. The oneshot checks the cached `cacerts` and removes those roots on starts without an update. If activation was interrupted after moving the old runtime aside, the next start restores it before checking Adoptium.

The server image is built through the root `Dockerfile`, a layer that installs `iptables`, upgrades Ubuntu's `ca-certificates` and removes the emSign roots from the bundled Java's `cacerts`. It stays on every bump; the Java root removal does nothing once upstream's `cacerts` is clean, while the `ca-certificates` upgrade still runs at build time. The server image, the `itzg/rcon` image the console's code is taken from, and nginx are **pinned by digest**, so a rebuild starts from the same images rather than following a moving tag. The downloaded runtimes are not pinned: each is the latest GA build of its release line at download time.

**The console image is built here, not consumed as-is.** It copies rcon-web-admin, with its installed dependencies and core widgets, out of the `itzg/rcon` image and runs it on a digest-pinned Node.js runtime. It also applies two patches to rcon-web-admin's browser code — a `history.pushState` call that throws and takes the page down with it, and a dropdown that renders empty until it is refreshed. The build fails loudly if either patch no longer applies, rather than silently shipping an unpatched console.

**nginx exists because the console listens on two ports** — HTTP on one, its websocket on another — and a browser reaching it through StartOS gets one address. The proxy serves the page, forwards the websocket, and rewrites the console's own endpoint discovery so the browser is told to connect back through the same address.

## Volume and Data Layout

One volume, holding a server folder for every world plus the package's own files.

| Volume | Mount Point | Purpose                                                           |
| ------ | ----------- | ----------------------------------------------------------------- |
| `main` | `/data`     | The selected world's server folder, with `start9/` mounted inside |

| Path                                 | Written by    | Holds                                                                                                                              |
| ------------------------------------ | ------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `instances/<world>/`                 | The image     | One world's whole server folder: jars, `libraries/`, `mods/`, `config/`, logs, installer manifests and its own `server.properties` |
| `instances/<world>/world/`           | Minecraft     | The save, with `level.dat`                                                                                                         |
| `instances/<world>/.start9-pack-key` | Server runner | Cache key for the hosted pack and exclusions last applied in that folder                                                           |
| `start9/server.properties`           | Init, actions | The package's server settings, merged into the selected world's own file on start                                                  |
| `start9/players/`                    | Minecraft     | `whitelist.json`, `ops.json`, `banned-players.json`, `banned-ips.json`, shared by every world                                      |
| `start9/store.json`                  | Init, actions | Memory, credentials, world selection, engines and seeds                                                                            |
| `start9/modpacks/`                   | Actions       | One `.mrpack` per pack-file world, uploaded or downloaded from a link                                                              |
| `start9/jre/<version>/`              | `ensure-jre`  | A downloaded Java runtime, replaced when Adoptium has a newer build                                                                |
| `rcon-db/`                           | The console   | Its own accounts, settings and widgets                                                                                             |
| `replaced/<world>/<time>/`           | Mod Loader    | Setup files set aside when a world with no save switched loader                                                                    |

**Each world runs in its own server folder.** `main` mounts `instances/<selected world>` at `/data` and `start9/` at `/data/start9` inside it, so the image, the loader and any pack write only into that world's folder. Worlds never share mods, configs, libraries or a half-finished pack install; a modded world's folder costs its own copy of the loader and libraries. Before the image starts, `main` merges the package's `server.properties`, `level-name=world` and the selected world's seed into that world's own `server.properties`, and keeps that file's other keys. The chosen name identifies the outer folder, not a path inside the server. Minecraft rewrites its own copy freely.

**The player lists are one set for the whole server.** Each world's folder links `whitelist.json`, `ops.json`, `banned-players.json` and `banned-ips.json` to `/data/start9/players/` (`prepareInstance` in `startos/worlds.ts`). Minecraft rewrites those files in place, so writes go through the links. A pack's override extraction would replace a link with its own file, so the four names are in the pack exclusions.

**Saved worlds are discovered from the filesystem.** A world is `instances/<world>/world/` holding `level.dat` or its Minecraft backup `level.dat_old`. The world actions use `level.dat` for metadata and include staged worlds from the store even before a save folder exists.

The console's database is a **subpath of the same volume** mounted into its own container, so it is captured by the same backup as everything else.

## File Models

Two models, read two different ways — and the difference is deliberate.

| File                       | Format | Modelled                                     | Written by                                                   |
| -------------------------- | ------ | -------------------------------------------- | ------------------------------------------------------------ |
| `start9/server.properties` | INI    | Yes — `FileHelper.ini`                       | Init and actions; `main` merges it into the world's own file |
| `start9/store.json`        | JSON   | Yes — `FileHelper.string` with a JSON parser | Init and actions                                             |

**The store is read reactively; `server.properties` is read once at start.** On a running service, a change to the memory settings, the selected world, or that world's engine or seed restarts the service. A new console password restarts only the console and its proxy, if they are running. Configure Server calls for a restart itself when the memory settings did not change, unless the configured world still needs an engine or Choose Mods.

**A missing store or one that is not a JSON object stops the next start, not a running service.** The running service carries on with the values it last read and follows the file again once it is repaired. An action that saves to the store fails if it finds the store missing (usually `Configuration not found.`) or not a JSON object, instead of writing a new one. Delete World skips its save if the store goes missing after that check.

- **A start** fails with `store.json is not valid JSON`, `store.json must contain a JSON object`, or `no store.json` in the log. StartOS repeats it until it succeeds. If the file breaks between the start's check of it and its read of the console password, the daemons wait for its repair, and the log shows `could not read store.json` for a missing one.
- **Init** runs first at a container rebuild, an update, a restore and a restart of StartOS. If the store exists but is not a JSON object, init fails: repair the file, then rebuild the container. A failed update leaves the previous version installed: repair the file, then run the update again.
- **A missing store** is made anew by init from the defaults, so rebuild the container. The new store selects `world`, has the default memory, and has no engines, seeds or console password. Init then raises the Set World Engine task for `world`. Worlds in `instances/` stay there: set the memory with Configure Server, give each world the engine it had, choose yours with Select World, and run Set Web Admin Password. The engine form opens at Vanilla, and with no engine stored, the package accepts that even for a modded world, which can break it. A world on NeoForge or Fabric then waits for Choose Mods, whose form no longer knows the mods it had. Add them all before it starts, because without them Minecraft deletes their blocks and items for good from each part of the world that it loads. `instances/<world>/.modrinth-manifest.json` names them under `projects`, as of the last start that installed them; a `fabric-api?` there is the package's own.
- **To repair the file** while the service is down, use SSH, because `attach` needs a running service: `/media/startos/data/package-data/volumes/minecraft/data/main/start9/store.json`. If a Set World Engine task is still open after the repair, rebuild the container: init ends the task when the selected world has an engine. If nothing is left to repair, write `{}` into the file, then rebuild the container or, after a failed update, run that update again. Init fills in the defaults, as for a missing store.

**Within a JSON object, a field that is missing, or that the file model rejects, takes the model's default,** and the next init or saving action writes that default into the file. One malformed mod entry removes its world's mod list, so that world waits for Choose Mods without the mods it had (see **A missing store** above), and a rejected `loader`, `minecraftVersion` or `build` removes the world's whole engine, so stop the service and copy the file before you edit it.

Three properties of `server.properties` are **pinned rather than merely defaulted**: RCON being enabled, the RCON port, and the server port. They are `z.literal(...).catch(...)`, so an edited value is **repaired on read** — the package's control plane and its health checks depend on them.

The RCON password is generated once at install and lives in the same file. It is the credential the console, the `players` health check and every RCON-driven action authenticate with; it is never shown to the user and never needs to be.

`server.properties` also holds every setting that the **Configure Server** action edits except the memory — game mode, difficulty, distances, PvP, MOTD — and the switch of **Manage Whitelist**, with each field validated on read, so a hand-edited value that the file model rejects falls back to its default rather than failing the start.

The store holds memory, console credentials, `selectedWorld`, and `worlds`, each world's **engine** and optional generation seed keyed by its folder name. An engine is Vanilla; NeoForge or Fabric with a Minecraft version, an optional loader build and a mod list, which is missing until Choose Mods has been run; or a modpack pinned to one Modrinth version or kept as a pack file, with its Minecraft release and loader. Startup reads the selected world and its engine together, then writes the fixed save directory and that world's seed to its `server.properties`. Selection never rewrites the previous server's launch file. Java is never stored. A world without an engine, or on NeoForge or Fabric without a mod list, cannot be started.

**nginx's configuration has no model.** The `rcon-proxy-config` oneshot writes `/etc/nginx/conf.d/default.conf` inside `rcon-proxy-sub` on every start, and again when the console's credentials change. The file is on no volume, so a hand edit lasts only until the next of those writes.

## Dependencies

None.

A modded server reaches out at start to Modrinth, Mojang and its loader's own service (such as `meta.fabricmc.net` or `maven.neoforged.net`) to look up and download its files, and to Adoptium the first time a world needs a Java other than the bundled one. Hosted modpacks fetch the pack itself, while uploaded packs can still fetch downloads listed in `modrinth.index.json`. A modded first boot therefore needs internet. So does every later start of a world on Fabric or Quilt, a pack file's included, of a hosted modpack, and of a NeoForge world that has mods, has no pinned build, runs on Minecraft 1.20.1, or is pinned to a beta without the `-beta` at its end, because the image looks these up again. Vanilla needs none once installed. Looking up and downloading a pack in an action has one deadline shorter than StartOS's action timeout. For a slow download, save the `.mrpack` locally and upload it; the upload completes before the action runs.

## Network Access and Interfaces

Two interfaces, of very different kinds.

| Interface        | Id                 | Type | Port  | Description                  |
| ---------------- | ------------------ | ---- | ----- | ---------------------------- |
| RCON Web Admin   | `web-admin`        | ui   | 8080  | The console, through nginx   |
| Minecraft Server | `minecraft-server` | p2p  | 25565 | What game clients connect to |

**The game port is bound raw** — no TLS, no proxy, and the external port is requested to match the internal one, because a Minecraft client dials the standard port unless the player types otherwise.

**RCON is never exported.** The port exists inside the service's network namespace, where the console and the package's own code reach it over loopback; the package's TypeScript code also tries the container's own address if loopback fails. Minecraft binds RCON to every interface, so the `rcon-firewall` oneshot drops connections to it from outside the service before the server starts.

Authentication is rcon-web-admin's own login form, not a gate added by StartOS — and since the console holds the RCON password, reaching it is full operator control of the server. **The address deliberately carries no `admin@` prefix**: folding the username into the URL is what the SDK would do by default, and Chromium-based browsers strip or refuse userinfo in a top-level navigation, which would break the launch link. The package's account is `admin`, typed into the form.

## Installation and First-Run Flow

Install seeds both files with defaults, generates the RCON password, and raises a `critical` task to set the console password. It gives the configured world a Vanilla engine. Over data that an earlier installation left, that happens only if the world has neither settings nor a save, and the password task comes up only if the store has no password. A save without an engine gets the Set World Engine task instead.

**A new installation cannot start until that password is set**, and the console itself refuses to start without one.

The first start then generates the world. Ordering is explicit: the server waits for `rcon-firewall`, and for `ensure-jre` when the world needs a Java other than the bundled one; the console and the `players` check wait for the server, and nginx waits for the console and for `rcon-proxy-config`, the oneshot that writes nginx's configuration. **A modded first start is much slower** — it installs the loader and downloads every mod before the port opens — so it carries a far longer grace period than vanilla.

**Installing this package accepts Mojang's EULA on your behalf**; the server will not run otherwise.

## Actions

Twelve actions, in three groups.

### Setup

#### Configure Server

The gameplay settings and the memory allocation.

- **What it changes:** most of `server.properties`, plus the memory profile in the store.
- **Cost:** the service restarts.
- **Repeat safety:** idempotent, pre-filled from the current state. If the action fails with `File update timed out after 5000ms`, the save took too long: `server.properties` may already hold the new settings, the memory is unchanged, and nothing has restarted. Run it again, and enter all your changes again. Memory offers three named profiles plus a custom pair, and a maximum below the minimum is rejected rather than saved.

#### Mod Loader

Changes the engine of the configured world: Vanilla, NeoForge or Fabric with a Minecraft version and a loader build, or a Modrinth modpack, which brings its own Minecraft version, loader build, mods, configs and overrides. The same engine form appears in Create World and Set World Engine, and all three save it through the same checks (`saveWorldEngine` in `startos/actions/engineForm.ts`).

- **A generated world's engine only moves up.** `engineChangeError` in `startos/engines.ts` refuses an engine whose Minecraft version is older than the world's `level.dat` records or than the image last installed for its current engine, and any change of loader or pack except from Vanilla to a mod loader or modpack. A save by itself does not bind a world to Vanilla, NeoForge or Fabric. Until the image has installed that loader for it, the server has not opened the world on it, so the change can be taken back, also after Choose Mods. The image does that early in a start, before it looks up the mods, so a start that then fails binds the world too. The image's own file in the world's folder shows what it installed: `.vanilla-manifest.json`, `.neoforge-manifest.json` or `.fabric-manifest.json`. If the file can't be read, the stored engine counts as installed. One for an older version than `level.dat` names doesn't count, because it is left over from the server folder that all worlds once shared. If it names a newer version than the stored engine, the stored version counts. The installed version counts beside `level.dat`, because an old server can change land before it names its version there (seen with Minecraft 1.15.2). A modpack binds a world from the save on. A modpack upgrade must retain its loader and pack identity (the same Modrinth project, or a file whose index carries the same name). Startup and Select World also check the saved version; a missing or unrecognized version in an existing save is not treated as a new world. A world with no save yet can take any valid engine while the service is stopped, or while it waits for Choose Mods and no server runs. If that changes its loader or pack, `setAsideInstance` moves its server folder to `replaced/<world>/<time>/` before saving the new engine. Startup waits for that change to finish and holds the layout until shutdown. Delete World also requires a stopped layout and removes those folders with the world.
- **The engine is validated on its own first** (`engineError`): a Minecraft version must be a full release number (`26.4`, not `26.4-rc-1`), and a pinned NeoForge build must target the chosen release, because the image installs the release the build targets. The legacy `1.20.1` artifact is exempt.
- **The loader must have the build.** Once the engine rules pass, `loaderBuildProblem` in `startos/minecraftVersions.ts` looks up a NeoForge or Fabric build the way the image's installer does, because the server restarts forever on one that the installer can't resolve. For Fabric it reads `meta.fabricmc.net/v2/versions/loader/<Minecraft version>`, which answers HTTP 400 and an empty list when there are no builds; for NeoForge, the build list on `maven.neoforged.net` (for Minecraft 1.20.1, that of `net.neoforged:forge`). The save is refused if the loader has no build for the Minecraft version, or not the one chosen. If NeoForge has only betas, the message says to choose **Latest beta**; if it has releases but no betas, **Latest release**. A NeoForge beta matches with or without its `-beta`; alphas don't count. A pinned Fabric build must be a plain `#.#.#` version, because the installer takes no other, and 0.12 or newer, because Fabric has no unattended server launcher for older ones. Every save repeats the lookup, even with the same engine. If the lookup fails (5 s timeout, any other HTTP error, unreadable reply), the save goes through, its result says that the build could not be checked, and the log says `Could not check builds for` that loader. Vanilla and modpacks are not looked up.
- **The mods stay.** A world that was on NeoForge or Fabric before and after the change keeps the mods from Choose Mods. If its loader or Minecraft version changes, and once the loader build passes too, they get the same check as there for the new pair. A mod that fails it blocks the save, and so does one pinned to the ID of a build for another Minecraft version. If only the loader's build changes, the save looks up the names alone, because the server may run with the mods as they are: it is refused if that lookup fails, or if Modrinth has no mod by one of these names. A world that comes from Vanilla, a modpack or no engine has no mod list, so it waits for Choose Mods (see [Tasks](#tasks)).
- **Minecraft Version suggests stable releases.** The form reads Fabric's stable entries from `meta.fabricmc.net/v2/versions/game` and maps NeoForge release builds from `maven.neoforged.net` to Minecraft versions. The NeoForge list also includes the pinned image's legacy release from `net.neoforged:forge`. The form opens on the saved version, under **Enter a version** if the list does not have it. A new engine opens on the loader's newest listed stable release (so Fabric and NeoForge can differ while one lacks a stable build for the newest Minecraft). If the lookup fails or times out after 5 s, there is only **Enter a version**, and a new engine opens on `moddedDefaultVersion`. The list does not guarantee compatible mods.
- **The loader build floats unless one is pinned.** With **Latest release**, the store has no `build` (or `latest`, if an older version stored that), and the image resolves the newest release for the Minecraft version on each start. NeoForge's **Latest beta** floats on the beta channel and never moves to a release. The package passes the stored `build`, if there is one, as `NEOFORGE_VERSION` or `FABRIC_LOADER_VERSION`. Neither loader compares a client's build with the server's.
- **A modpack is pinned when saved.** A Modrinth slug, project ID or project page URL resolves to the newest release; a version page URL pins that version. The package reads the same primary archive the image will install for its exact Minecraft release and loader. The project slug and version ID go to `MODRINTH_MODPACK` and `MODRINTH_VERSION`. Saving the prefilled version URL keeps the pin without downloading the archive again. Entering the project again looks up its newest release. Direct `.mrpack` links are downloaded once and kept like uploads.
- **New pack files live in `start9/modpacks/`**, one per world under a random name, so no world's pack replaces another's. Uploads are limited to 512 MiB and validated by their root `modrinth.index.json`, which also supplies the Minecraft version and the pack name. A file replaced by a new upload is removed after the engine is saved; one stored for an engine that is then refused is removed straight away. An upload left empty keeps the pack already stored. A completed upload can remain on the volume as a `.modpack-upload-*.mrpack` file if its form is not submitted, or if the action refuses the form before it reads the file.
- **Force Re-sync** sets `MODRINTH_FORCE_SYNCHRONIZE` on every start until turned off. Hosted packs also re-sync when the installed pack or exclusion settings differ from the selected engine. Local archives are processed on each start.
- **`VERSION` is not set for a modpack.** The pinned version selects Minecraft and its loader.
- **Exclude Files** matches paths of the pack's listed files only; it does not filter the pack's `overrides/`. The package excludes `server.properties`, `start9/`, the player lists and any existing save from both indexed files and override trees. It removes those paths from the prior installer manifest before syncing so cleanup cannot delete them. A pack can supply an initial save; other pack configuration applies normally.
- **Cost:** the service restarts, or stops until Choose Mods has been run if the world has no mod list. The start downloads a Java it has not used before and, for a modded world, mods that are new or have changed; a modpack start installs the pack.
- **Repeat safety:** the form belongs to the world it was opened for. If another world was selected before the save, or that world's engine changed during it, nothing is saved.

#### Choose Mods

The mods of the configured world when it runs on NeoForge or Fabric. For any other world the action is disabled, with the reason beside it. On every start, the image installs each mod from Modrinth with the mods it requires, and removes jars that its last finished install recorded and that are no longer needed. If a start is stopped or fails before that record is written, a jar that it had downloaded can stay after its mod is switched off. Switch the mod on, let a start finish and switch it off again, or delete the jar.

- **What the form does not show:** jars that someone added to the world's `mods/` folder by hand, which stay, and any popular mods after the first eight of a section.
- **From the command line, name mods under `otherMods`, and send every section that `get-input` shows** with all of its switches at their defaults; `otherMods` alone is refused. The other sections have switches only for the mods that this opening of the form shows, and a switch that it does not have can be ignored.
- **What it changes:** the `mods` of the world's engine in the store. To change the version of a mod on the world, add it again under **Other Mods**: that row replaces the entry.
- **Which build the server gets** (`modrinthEnv` in `startos/modrinthMods.ts`)**:** an entry without a version gets the newest release for the loader and Minecraft version, or else the newest beta, or else the newest alpha, and so does a required mod, unless the mod that requires it names a version. A mod on the list follows its own entry, whatever another mod names, and that includes the Fabric API that the package adds. The image looks this up again on each start, so a beta gives way to the first release. The version `beta` means the newest beta or release, and `alpha` the newest build of any kind. In a version with a `*`, that stands for any text, and the server gets the newest release that matches, or else the newest beta, or else the newest alpha. A version number, name or ID is fixed. On Fabric, a list of mods without Fabric API gets `fabric-api?` added, because some mods need it without saying so on Modrinth; the `?` lets the server start if Fabric API has no build. The package adds nothing to a world with a pinned Loader version, because the newest Fabric API can need a newer one. A mod that requires Fabric API on Modrinth still brings it there, like any required mod. If another mod needs it, add `fabric-api` under **Other Mods**. If the server stops because the Loader is too old for it, choose a newer Loader version. An older Fabric API rarely helps, because its builds for one Minecraft version usually need the same Loader. A save that pins the Loader of a world with mods says in its result what that means.
- **Every save checks all of the world's mods on Modrinth** (`checkMods` in the same file), because the server restarts forever on one that the image's installer can't resolve. Each must be a mod, given by its slug or ID (the installer's `name?` and `loader:name` are not accepted), with a build for the loader and Minecraft version that its entry accepts, and each mod that it requires needs a build too. If the requirement names a version ID, that version only has to exist: the installer takes it for any loader and any Minecraft version. The check follows every requirement. The installer skips some, for example of a project that it has looked up already, so a save can be refused although the server would start. If Modrinth gives only a file name for a required mod, the save is refused as well, because the installer can't find it. A fixed version matches a version number or a version's name, but not one with a comma, a colon or a `#`, because the installer cuts an entry there; such a version can be given by its ID. The installer takes a version of exactly eight letters and digits for a version ID, and so does the check. It must name a build of that mod for the loader, and can name one for another Minecraft version. Two mods run those of another loader, and with one of them on the list, a version ID can be such a build too: a Fabric one on NeoForge with Sinytra Connector (`connector`), and on Fabric with Kilt (`kilt`) a NeoForge one, or on Minecraft 1.20.1 also a Forge one. For NeoForge, `forge` builds count on Minecraft 1.20.1 only, and there for a mod without `neoforge` ones. The installer takes them on every version, but NeoForge then normally stops the server or starts it without the mod.
- **What blocks a save:** a name that is not a mod on Modrinth, a mod that fails the check, and a lookup of the names that fails (30 s timeout, any HTTP error, unreadable reply). The save would restart a running server, whose installer needs the same answer and exits without it. A save that leaves the world no mods looks up nothing, so Modrinth can't block it. If a mod's author gives it a new slug, the old one is no longer a mod, and the server stops at its next start: in one save, switch the old entry off and add the mod's new address. A mod that the world had already, at the same version, blocks nothing if it had the same problem with the old list: the server may run with it, because the check is stricter than the installer. The save goes through and its result names that problem. A save that takes a mod off the list can give another one a new problem, and is then refused. The result also names each mod pinned to the ID of a build for another Minecraft version, and each one whose builds could not be looked up; the log says why a lookup failed.
- **What the check leaves out:** a mod can need another without saying so on Modrinth, conflict with one, or fail on its own. The check ignores even the conflicts that Modrinth lists, because the installer does. The server can then stop or hang while it starts; read its log.
- **Where the suggestions come from** (`popularMods` in the same file)**:** the 100 most followed mods that Modrinth finds for the loader, the Minecraft version and a server, grouped by the categories that their authors chose. Each group checks its ten most followed. A mod is left out if the world has it, if it is a library or does little on a server, if it has no release or beta for this loader and version, or if a mod that it requires has no build. The code also leaves some out by name, for every Minecraft version (`notOffered`) or for some (`notOfferedOn`): mods that connect the server to a public relay whichever addresses StartOS allows, that need a port of their own by default, that can hang a new world (see [Health Checks](#health-checks)), or that stop the server, in most cases because they need something that Modrinth doesn't list. On old Minecraft versions (before `oldestOffered`), those that stop the server would be too many to list, so the form suggests nothing there. Nor does it on some versions for which NeoForge has only betas (`outgrownNeoForge`), where some popular mods stop the server, in most cases because they need another NeoForge build. A mod that is left out by name or because of the Minecraft version can still be added under **Other Mods**. If no suggestion can be loaded, the form says so; if only some builds can't be looked up, the form says that some are missing and the log names them. The list does not take a pinned loader build into account: a mod, or one that it requires, can need a newer one, and then the server stops. The form says so for a world with a pin. The package does not test the suggestions: a mod can fail or conflict with another.
- **Removing a mod can't be undone in the world.** Minecraft drops the blocks and items of a missing mod as it loads each part of the world. If the world has a save, the StartOS UI asks for confirmation when a mod is first switched off, but not for a Fabric API that the server would install anyway; `start-cli` never asks.
- **Cost:** a change restarts a running service. A form that changes nothing restarts nothing.
- **Repeat safety:** the form belongs to the world it was opened for. If another world was selected before the save, or that world's engine changed during the checks, nothing is saved.

#### Set Web Admin Password

Generates the console password and shows it once.

- **When to run it:** when the password is lost, or when someone else may know it. In the second case the action alone may not shut them out: an administrator can add accounts and copy the sign-in of others, and commands scheduled in a widget keep running. `instructions.md` says how to start the console over instead. That deletes `rcon-db/`, and the next start makes the folder anew.
- **What it changes:** the password in the store.
- **Cost:** a running console and its proxy restart, which takes a few seconds and signs out `admin`. The Minecraft server keeps running, players stay connected, and the `players` check keeps its record of who left.
- **Repeat safety:** each run generates a **new** password. It is never user-chosen. Once a password exists, the action asks for confirmation before replacing it.

#### Manage Whitelist

Views and edits the player whitelist, and turns enforcement on or off.

- **Requires the service to be running**, because it works over RCON.
- **What it changes:** the live whitelist, through the server itself — added and removed by name, so the server computes the right UUID for each. The enforcement flags are then written to `server.properties` so they survive a restart.
- **Repeat safety:** it reconciles rather than appends; the list you submit becomes the list.

### Worlds

#### List Worlds

Lists saved and staged worlds with their engines. Saved worlds also show game mode, difficulty, hardcore and cheats flags, last-played time, and the Minecraft version that wrote the save. If the configured world can't start, because it needs an engine or Choose Mods or because its engine can't open its save, the result says so.

#### Create World

Stores a new world's engine and optional seed, then selects it. Minecraft generates the world on its first start; a stopped server stays stopped. A world on NeoForge or Fabric waits for Choose Mods first, which stops a running server until then, and the result says so. A staged world can be selected again with the same engine and seed, edited with Mod Loader before generation, or deleted before it starts.

#### Set World Engine

Gives an engine to a world that has none, such as a legacy or imported save, or an ungenerated configured world whose engine could not be migrated. A saved world needs a readable Minecraft release in `level.dat` and an engine on that release or newer. A world on NeoForge or Fabric then waits for Choose Mods, which opens for it once it is the configured world. On update, the migration gives the configured world the compatible engine its old settings described, otherwise it waits for this action. Migration keeps uploaded packs and moves the direct-link cache to `start9/modpacks/legacy-direct.mrpack`. It adopts a hosted version only when the manifest matches the old source. If migration cannot verify a compatible engine, the old server's mods and overrides are retained outside the world's server folder; an adopted engine does not load them automatically.

#### Select World

Selects a saved or staged world and restarts a running server on its engine, or stops it until Choose Mods has been run if the world has no mod list. A stopped server keeps the selection for its next start. Nothing is deleted or moved. **A world without an engine is refused**, pointing at Set World Engine.

#### Delete World

Permanently deletes a world directory.

- **Only when the service is stopped**, and only for a world that is not the configured one — switch first. If a running server stopped because the configured world waits for Choose Mods, run Choose Mods or select another world, then stop the service.
- No world is preselected, and it requires typing `DELETE` to confirm.
- **Irreversible.** There is no trash; the backup is the only recovery. The world's whole server folder (its mods, configs and libraries), its engine and any pack file it kept go with it.

### Info

#### Get Server Info

Reports gameplay settings and the console username. The Minecraft Server row repeats the status published on the Dashboard, including installed versions when ready. The configured mod list comes from the saved Choose Mods settings. It does not include the mods that those require, or an added Fabric API.

#### Get Live Server Stats

Queries the running server over RCON for who is online, one name per line, and the in-game time. **Recently Left** lists every player the `players` health check remembers as gone, one per line with how long ago; the check's own message stops at five. The action and the check read the player list through the same code, which records each reply that names every player online, so **Recently Left** never names a player that **Connected Players** shows; the check's own message catches up at its next successful poll, usually within about 30 s. Like the check, the action allows 10 s for the player query to reach the front of the RCON queue and another 10 s for the server to answer.

The time rows come from `time query`, whose replies depend on the Minecraft version. Newer versions answer `time query day` with the tick within the day, in a reply that starts with `Timeline`, and `time query day repetition` with the number of days. Older ones answer `time query day` with the number of days, and `time query daytime` with the tick. When the action cannot read the day or the time of day, those rows show an estimate from the game time, or `Unavailable` if that is missing too; when it cannot read the player list, the player rows show `Unavailable`. Its message names each stat it could not read, and the other rows still show. A reply that gives the number of players without their names is not one of those: Connected Players then shows `Unavailable` and the message does not mention it.

## Tasks

| Task                   | Severity   | Raised when                                                                                                                                 | Cleared when                                                                               |
| ---------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Set Web Admin Password | `critical` | Install, unless a kept store has a password                                                                                                 | The action runs                                                                            |
| Set World Engine       | `critical` | Init finds a configured world without an engine                                                                                             | An action gives it an engine or selects another world, or init finds that it has one       |
| Choose Mods            | `critical` | The configured world is on NeoForge or Fabric and has no mod list, because the action has not been run for it yet or the list was malformed | The action saves, even without any mods, or the configured world is no longer such a world |

`critical` blocks the service from starting and suspends the ordinary controls, so a fresh install shows the task and nothing else. It also stops a running service, which StartOS starts again once the task is cleared.

**The Choose Mods task keeps a world from generating land without its mods**, because a mod normally adds its ores, plants and structures only to new land. `requireModChoice` in `startos/init/` follows the store, so the task comes and goes with the selected world, and names it. A downgrade to a version without the action removes the task and the engine of each world that still waits, because the older version would start such a world without mods. Its own Set World Engine task then asks for the engine and the mods. A world that waits because its mod list was damaged has run on its loader: choose that one again there, because the older version accepts Vanilla too. The downgrade also writes into each other world's mod list what this version adds only at launch: `alpha+` for a mod without a version, and Fabric API. The older version still takes only a release for a version with a `*`, and for a mod that a listed one requires. If there is none, its server does not start until the list gives that mod `beta`, `alpha` or an exact version.

## Health Checks

Four checks: one per daemon, and one for who is online.

| Check              | Displayed as           | Method                                  | Grace                          |
| ------------------ | ---------------------- | --------------------------------------- | ------------------------------ |
| `minecraft-server` | "Minecraft Server"     | Game port listening, **then** RCON port | 30s; 300s modded; 900s modpack |
| `players`          | "Players"              | The server's reply to `list uuids`      | —                              |
| `rcon-admin`       | "RCON Web Admin"       | The console's port is listening         | —                              |
| `rcon-proxy`       | "RCON Web Admin Proxy" | The proxy's port is listening           | —                              |

**The server's check is two-stage on purpose.** The game port opens before the world is loaded, and RCON only after that. In between, the check shows the latest milestone of the start, and once the grace period is over it fails with `The game port is open, but the RCON port is not`.

**If a new world stays at that and the last `Server thread` line in the log is `Selecting global world spawn...`, the server has most likely hung while making it.** It does not recover by itself. Restart the service; it can take more than one restart. Terralith, a mod that changes how land is made, can cause this ([issue 280](https://github.com/Stardust-Labs-MC/Terralith/issues/280)).

**When it passes, its message names the loader, Minecraft version, loader build and Java.** For NeoForge and Fabric, it also says whether the build is pinned or floating. `startos/serverStatus.ts` reads the active loader's installer manifest; for modpacks, it uses `TYPE` from `.install-modrinth.env` to identify that loader. It omits missing installed versions instead of reporting the requested values as installed. The mod count is the number of mods on the saved list at launch, not a count of installed jars.

**While it is starting, the check shows the latest milestone**, read from the server's output by `startos/startupProgress.ts`: preparing server files, installing the loader or modpack, launching Java, loading N mods, starting Minecraft X, loading the world, preparing the spawn area, and waiting for RCON. The image's `[init] Image info:` header starts a fresh grace period. If the daemon exits or either port is unavailable after grace or readiness, the check reports failure instead of stale progress.

The modded grace period is ten times the vanilla one because a modded first start downloads a loader and a mod set before it listens at all. A modpack's is longer again: a first install also downloads and verifies every jar in the pack, and a large pack over a home connection outruns the modded allowance.

**`players` sends `list uuids` about every 30 s.** The reply names each player's account; plain `list` gives display names, which a team or a mod can change while a player is online. The check learns who left by comparing each reply with the one before. The time beside a name counts from the last reply that still named that player, not from the moment they left. The record is in memory and holds at most 1,000 names (`PlayerWatch` in `startos/serverStatus.ts`). For a visit the check missed or has forgotten, read the service log: the server logs each login as `<name> joined the game`.

**`players` waits for the Minecraft Server check.** Until that check passes, on every start and whenever it stops passing, StartOS shows `players` as waiting with the text `Minecraft Server`, the check it waits for. A slow start therefore shows in that check, not in this one.

**A `players` failure (`The server is not answering commands`) means three polls in a row read no player list, and the last got no answer to `list uuids`.** A poll that times out waiting for its turn while other commands get replies shows `Player list unavailable, retrying…` without counting toward failure. Retries are 5 s apart. A poll also gets no answer when its connection drops or is refused, or when the server refuses the RCON login. One cause is a server that has stopped processing commands while its process and both ports stay up, which the Minecraft Server check still reports as ready. The first two misses show `Player list unavailable, retrying…`, and the package writes nothing to the log for them. Read the service log for `Could not read the player list`, which says why the third poll in a row read no list, and for lag or a watchdog report around the same time. The check keeps polling, about every 30 s, and clears at the first poll that reads a player list; restart the service if it does not.

**"The server does not report a readable player list"** means three polls in a row read no player list, and the last got a reply that this package cannot read as one. If the third miss was such a reply, the `Could not read the player list` line in the service log quotes up to 200 characters of it. Look for a mod that replaces `list` or rewords its reply; a mod's language file alone can do that.

**The package's TypeScript code sends one RCON command at a time** (`startos/rcon.ts`): the `players` check and the actions share one queue. Minecraft keeps a single reply buffer for every RCON connection, and commands that overlap can get each other's replies. A sent command holds the queue even after its caller times out, until the late reply arrives, the server closes the connection, or five minutes have passed. A queued command that runs out of time waiting for its turn is never sent. Once sent, it gets its full reply timeout. The web console and the stop script's `rcon-cli stop` use connections of their own, so a command from either can still mix with one of the package's that is waiting for its reply. A player list followed by other text is normally read as a count without names. So is one that names more players than it counts. The `players` check holds one connection open, because the server logs two lines for each new one.

**The `ensure-jre` oneshot has no check of its own.** While a Java is downloading, "Minecraft Server" reports _waiting_. If the update fails, the service logs the failure and starts on the cached runtime if one is available. Without a cache, the oneshot retries and the server waits for the selected Java. The `rcon-firewall` and `rcon-proxy-config` oneshots have no check either: each runs again if it fails. The server waits for `rcon-firewall`, and only nginx waits for `rcon-proxy-config`.

**The checks do not monitor log or world health.** Look in the service logs for lag, corrupt regions, and save errors even when every check passes. A crash that ends the process fails the Minecraft Server check.

**A stop during world loading waits for RCON.** The stock entrypoint handles setup and downloads before invoking `assets/graceful-start.sh` through `SERVER_RUNNER`. The script runs `mc-server-runner` in a separate session and intercepts SIGTERM. It retries `rcon-cli stop` until it gets a reply, with a 3 s timeout per attempt and a 2 s pause between attempts, then waits for the server to save and exit. After about 100 s without a reply it hands SIGTERM to the runner for a best-effort stop. The runner's 60 s `STOP_DURATION` starts only after its stop attempt returns; StartOS enforces the final 180 s limit.

## Backups and Restore

The `main` volume is copied wholesale — `sdk.Backups.ofVolumes('main')` — which is every world's server folder, the package's files, the shared player lists, and the console's database. The player-list links are restored as links.

**StartOS stops the service before every backup**, and starts it again afterwards if it was running. The stop saves the world: `assets/graceful-start.sh` sends `stop` over RCON and waits for the server to save and exit, so nothing writes to the world while it is copied. If the server is still running 180 s after StartOS tells it to stop, StartOS kills it and the backup still runs. A kill during a save can leave that save incomplete.

The pre-backup step in `startos/backups.ts` sends `save-all flush` only to a running server. StartOS has already stopped the service by then, so the step sends nothing.

A restored instance comes back with the same worlds, console and RCON passwords, mod list, and modpack configuration. A modded server processes that stored configuration on the next start.

## Limitations and Differences

1. **Java Edition only.** Bedrock clients cannot connect.
2. **The vanilla version is the package's**, not the user's — only the modded loaders and modpacks take a version.
3. **A world cannot move to an older Minecraft, or to another loader or pack**; that takes a new world. Clients need the same Minecraft version, and either the client pack or each mod that players must have too, at a matching version and with its loader.
4. **Installing accepts the Mojang EULA** on your behalf.
5. **The package manages one console account, `admin`**, which has full RCON control. The console's own **User Control Panel** can add accounts but not delete them; to remove an added account, stop the service and delete its entry from `rcon-db/users.json`. Every start of the console writes the `admin` account and the console's entry for this server anew, so a change made to either inside the console is lost, the server's **Assigned users** included. An account that lost the server that way may see "Maybe gone offline?" on its page.
6. **Deleting a world requires stopping the service**, and cannot target the active world.
7. **Choose Mods takes mods from Modrinth only.** A mod from anywhere else can come in a pack uploaded as a `.mrpack`, or as a jar put into the world's `mods/` folder by hand.
8. **Players can't reach a mod on a port of its own**, such as BlueMap or, by default, Simple Voice Chat: the package opens only the game port (TCP and UDP) and Web Admin. Simple Voice Chat can share the game port. Set `port=-1` in `instances/<world>/config/voicechat/voicechat-server.properties` and restart the service. Then leave `enable-query` off: Query listens on the same UDP port, and the mod shuts the server down at every start if it can't have it.
9. **A backup disconnects every player.** StartOS stops the service for it, and starts it again afterwards if it was running.
10. **`server.properties` is managed by the package.** The image's own environment-variable generation is disabled, so for a setting that no action offers, edit `start9/server.properties`. On start, `main` merges that file into the world's own, where an edit to the same key is lost. The package sets `level-name`, `level-seed` and the three pinned properties itself.
11. **A cached Java may be out of date while an update is unavailable.** The server checks again on the next start; there is no action to refresh or remove a runtime.

---

## Quick Reference for AI Consumers

```yaml
package_id: minecraft
image: itzg/minecraft-server # one digest-pinned tag, bundling Java 25; other Javas are downloaded on demand
architectures:
  - x86_64
  - aarch64
oneshots:
  - ensure-jre # when the engine's Java is not the bundled one; downloads it to start9/jre/<version>/
  - rcon-firewall # every start; drops RCON connections from outside the service
  - rcon-proxy-config # every start, and when the console's credentials change; writes nginx's configuration
subcontainers:
  - minecraft-server-sub # PATH leads with the downloaded Java when the engine needs one
  - rcon-sub # rcon-web-admin from a digest-pinned itzg/rcon, on Node.js, plus two frontend patches
  - rcon-proxy-sub # nginx; unifies the console's http + websocket ports and rewrites /wsconfig
volumes:
  main: /data # instances/<world>/ mounted at /data, start9/ at /data/start9; rcon-db/ into the console
file_models:
  - start9/server.properties # ini; read .once(); merged into instances/<world>/server.properties with level-name=world and the saved seed
  - start9/store.json # json; watch the selection, its engine and seed, memory and console credentials
startos_managed_env_vars:
  - EULA
  - TYPE
  - LEVEL # always world, the save folder inside the selected world's own folder
  - VERSION
  - INIT_MEMORY
  - MAX_MEMORY
  - RCON_PASSWORD
  - SKIP_SERVER_PROPERTIES
  - PATH # when the engine needs a downloaded Java; JAVA_HOME stays the image's
  - NEOFORGE_VERSION # NeoForge only, when the store has a build
  - FABRIC_LOADER_VERSION # Fabric only, when the store has a build
  - MODRINTH_PROJECTS # modded only
  - MODRINTH_DOWNLOAD_DEPENDENCIES # modded only
  - MODRINTH_PROJECTS_DEFAULT_VERSION_TYPE # modded only: alpha+, the newest release, or else the newest beta, or else the newest alpha
  - MODRINTH_MODPACK # modpack only: the project slug, or /data/start9/modpacks/<id>.mrpack; VERSION is then not set
  - MODRINTH_VERSION # Modrinth modpack only: the pinned version ID
  - MODRINTH_FORCE_SYNCHRONIZE # modpack only, when Force Re-sync is on or the hosted pack cache key differs
  - MODRINTH_EXCLUDE_FILES # modpack only; package protections plus user exclusions
  - MODRINTH_OVERRIDES_EXCLUSIONS # protects server config, shared player lists and existing saves
dependencies: [] # modded starts need internet (Modrinth, and Adoptium for a Java not yet downloaded); uploaded packs can list remote downloads
interfaces:
  web-admin: { type: ui, port: 8080 } # nginx in front of the console; console's own login
  minecraft-server: { type: p2p, port: 25565 } # raw TCP and UDP, external port preserved
actions:
  - configure-server
  - mod-loader
  - choose-mods # disabled unless the configured world runs on NeoForge or Fabric
  - set-web-admin-password
  - manage-whitelist # only-running; drives RCON then persists the flags
  - list-worlds
  - create-world
  - select-world # refuses a world without an engine
  - set-world-engine
  - delete-world # only-stopped; requires typing DELETE
  - get-server-info # only-running
  - get-live-server-stats # only-running
tasks:
  - { action: set-web-admin-password, severity: critical } # install only
  - { action: set-world-engine, severity: critical } # raised by init when the configured world has no engine
  - { action: choose-mods, severity: critical } # while the configured world is on NeoForge or Fabric without a mod list
health_checks:
  - minecraft-server # game then RCON; 30s vanilla / 300s NeoForge or Fabric / 900s modpack
  - players # `list uuids` over RCON; after three polls in a row without a player list: failure if the last got no answer, disabled if its reply was unreadable
  - rcon-admin
  - rcon-proxy
```
