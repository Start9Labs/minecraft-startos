# Minecraft Server

This package runs a vanilla Minecraft Java Edition server alongside a built-in RCON Web Admin console. There is no default Web Admin password — the service will not start until you run the **Set Web Admin Password** action, which generates a random password and shows it to you once.

## Documentation

- [`itzg/docker-minecraft-server` documentation](https://docker-minecraft-server.readthedocs.io/) — the upstream image's reference for environment variables, world data layout, and operational behavior.

## What you get on StartOS

- A vanilla Minecraft Java Edition server reachable on TCP port **25565**, surfaced as the **Minecraft Server** interface.
- A web-based **RCON Web Admin** console for sending server commands and watching the live log, surfaced as the **Web Admin** interface.
- Package-managed `server.properties`: gameplay settings (game mode, difficulty, view/simulation distance, MOTD, max players, PvP, hardcore, flight, spawn protection, pause-when-empty, online mode) are written by the **Configure Server** action. Manual edits to keys the package doesn't model are preserved.
- A managed whitelist edited over RCON and stored by Minecraft in `whitelist.json`, with enforcement flags persisted in `server.properties`.
- Memory profiles (Starter / Standard / High, or a custom heap size) selected from the configuration form rather than tuned via JVM flags.
- World management — list, create, switch between, and delete saved worlds — without dropping into a shell.

## Getting set up

1. Open the service's **Tasks** panel and run the **critical** task **Set Web Admin Password**. This generates a random Web Admin password and shows it to you once — save it to your password manager before leaving the screen. The service cannot start until this is done. The username is `admin`.
2. Start the service from the **Dashboard** tab. First boot writes a fresh `server.properties` with sane defaults and generates the default world.
3. (Optional) Run **Configure Server** to adjust game mode, difficulty, memory profile, MOTD, max players, view/simulation distance, PvP, flight, hardcore, online mode, spawn protection, or pause-when-empty. The service restarts automatically to apply the changes. (The whitelist is managed separately via **Manage Whitelist**.)
4. To let players reach the server from the public internet, forward TCP **25565** on your router to your StartOS host. LAN-only and Tor-only play work without any router changes. Pick the address you want each client to use from the **Minecraft Server** interface panel.
5. Open the **Web Admin** interface in your browser and log in with `admin` plus the password generated in step 1 to send server commands and watch the live log.

## Using Minecraft Server

### Minecraft Server interface

Use the address shown on the **Minecraft Server** interface as the server address in the Minecraft Java Edition client. The port is the standard `25565` — no port number is needed in the client.

To check which Minecraft and loader builds your players need, look at the **Minecraft Server** health check on the Dashboard. The green check shows the installed versions.

While the server is starting, the same check shows how far it has got, such as `Loading 37 mods` or `Preparing spawn area (51%)`.

### RCON Web Admin interface

The **Web Admin** interface is the RCON-backed server console. Once logged in, you can issue any Minecraft server command (`op <player>`, `say`, `weather`, `gamerule`, etc.) and tail the live log. RCON traffic stays inside the package — only the proxied web UI is exposed.

### Setup actions

- **Set Web Admin Password** — generate a fresh random Web Admin password and show it once. Re-run any time to rotate the password; it asks for confirmation first, and the service restarts automatically to apply it.
- **Configure Server** — gameplay, world generation, performance, networking-related toggles (online mode, max players), and memory profile.
- **Mod Loader** — switch between Vanilla, NeoForge, Fabric, and Modrinth modpacks. For NeoForge or Fabric, **Enter a version** shows your saved Minecraft version. To browse the list instead, select **Choose a stable release**. Enter Modrinth project slugs for any mods you want. Required dependencies download automatically. Leave the loader build blank to follow releases, or enter an exact build to pin it. A NeoForge pin must match the chosen Minecraft release. A Modrinth modpack brings its own Minecraft version, loader build, mods, and configs. NeoForge and Fabric run on the Java their Minecraft version needs; a modpack has a **Java Version** choice (Java 21 by default, or 25, 17 or 8). A Java that isn't bundled downloads the first time it is used. The server checks for updates each time it starts and keeps using its downloaded Java if an update fails.
- **Get Server Info** — see the same Minecraft Server status as on the Dashboard, including installed versions and whether the loader build is pinned. The action also shows saved settings, configured mods and the Web Admin username.

### Mods and modded clients

When you switch to a NeoForge or Fabric loader, or to a modpack:

- **Start a new world.** A modded server usually cannot load a world generated by a different loader. For Vanilla, NeoForge, and Fabric, Mod Loader refuses a Minecraft version older than the one that last saved your world; to run one, stop the server, run **Create World**, then save **Mod Loader** again.
- **For a modpack, pick the Java its Minecraft version needs.** Minecraft 26.x needs Java 25; Java 21 (the default) runs Minecraft 1.20.5–1.21.x; Java 17 runs Minecraft 1.17–1.20.4; a pack built for Java 8, such as a Forge 1.12.2 pack, needs **Java 8**.
- **Every client must match.** For hand-picked mods, each player needs the same loader and Minecraft version plus the client-required mods at matching versions. A NeoForge server also refuses clients on a different NeoForge build, and an unpinned server moves to the newest build when it restarts after a NeoForge release — so once players are set up, pin the **NeoForge Version** to the build they installed. For a modpack, install its matching client pack. [Prism Launcher](https://prismlauncher.org/) (free, open-source) makes either setup straightforward.
- **Increase memory.** Modded servers need more RAM than vanilla — set Memory to Standard or High under **Configure Server**.
- **Switching modes removes previously installed mods.** Mods added manually and non-mod files remain in place.
- **First boot is slow.** The server downloads the loader and your mods on the first start, so it can take a few minutes to report ready. A large modpack can take longer still; the server is not reported unhealthy for fifteen minutes.
- **A modpack keeps everyone matched.** Install the same pack in your launcher and you have its matching client loader, mods, and configs. Modrinth project packs are checked for updates on each start. Direct `.mrpack` URLs need **Force Re-sync** to fetch changed content from the same address. Uploaded packs can still download content listed in their index. If a replacement fails validation or staging, the previous upload is preserved.

### Playing without a Microsoft account (LAN / offline)

Turn **Online Mode** off under **Configure Server** to let clients join without Mojang/Microsoft authentication, then connect with an offline profile (for example, an offline account in Prism Launcher) using a fixed username. This is for trusted LAN play only — do not forward port 25565 to the public internet while online mode is off.

### Worlds

- **List Worlds** — list every world save under the data volume with last-modified time, indicating which is the currently configured world.
- **Create World** — stage a new world by name with an optional seed; the next start will generate it.
- **Select World** — switch which existing saved world the server will boot into. For Vanilla, NeoForge, and Fabric, a world last saved by a newer Minecraft than the server targets is refused.
- **Delete World** — permanently remove a saved world. Available only when the service is stopped, since the active world is locked while the server is running.

### Whitelist

- **Manage Whitelist** — view the current whitelist, add or remove usernames, and turn enforcement on or off, all in one form. Changes are applied to the running server over RCON (so the server assigns each player's correct UUID and offline players actually match), which means the server must be running. Note: on a LAN-only, offline-mode server the whitelist is not meaningful security — usernames are spoofable regardless.

### Live stats

- **Get Live Server Stats** — query the running server over RCON for connected players, in-game time of day and Minecraft clock, world day, and moon phase.

## Limitations

- Hand-picked loader options are limited to NeoForge and Fabric. Forge and Quilt are available through compatible Modrinth modpacks; other non-vanilla modes such as proxy stacks and Spigot/Paper plugins are not surfaced as StartOS actions.
- The image's environment-variable-driven configuration is bypassed (the package writes `server.properties` directly), so settings normally exposed through upstream env vars must be set through **Configure Server** or by hand-editing the file.
- Use modpacks whose startup scripts retain the Java4Shell mitigation; a pack-provided `run.sh` can override it by adding `-XX:+UseBASE64Intrinsics`.
