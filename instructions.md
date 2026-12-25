# Minecraft Server

This package runs a vanilla Minecraft Java Edition server alongside a built-in RCON Web Admin console. There is no default Web Admin password — a new installation will not start until you run the **Set Web Admin Password** action, which generates a random password and shows it to you once.

## Documentation

- [`itzg/docker-minecraft-server` documentation](https://docker-minecraft-server.readthedocs.io/) — the upstream image's reference for environment variables, world data layout, and operational behavior.

## What you get on StartOS

- A vanilla Minecraft Java Edition server reachable on TCP port **25565**, surfaced as the **Minecraft Server** interface.
- A web console, Web Admin, for sending server commands and reading their replies, surfaced as the **RCON Web Admin** interface.
- Package-managed `server.properties`: gameplay settings (game mode, difficulty, view/simulation distance, MOTD, max players, PvP, hardcore, flight, spawn protection, pause-when-empty, online mode) are written by the **Configure Server** action. Manual edits to keys the package doesn't model are preserved.
- A managed whitelist edited over RCON and stored by Minecraft in `whitelist.json`, with enforcement flags persisted in `server.properties`.
- Memory profiles (Starter / Standard / High, or a custom heap size) selected from the configuration form rather than tuned via JVM flags.
- World management — list, create, switch between, and delete saved worlds — without dropping into a shell.

## Getting set up

1. Open the service's **Tasks** panel and run the **critical** task **Set Web Admin Password**. This generates a random Web Admin password and shows it to you once — save it to your password manager before leaving the screen. The service cannot start until this is done. The username is `admin`.
2. Start the service from the **Dashboard** tab. First boot writes a fresh `server.properties` with sane defaults and generates the default world.
3. (Optional) Run **Configure Server** to adjust game mode, difficulty, memory profile, MOTD, max players, view/simulation distance, PvP, flight, hardcore, online mode, spawn protection, or pause-when-empty. The service restarts automatically to apply the changes. (The whitelist is managed separately via **Manage Whitelist**.)
4. To let players reach the server from the public internet, forward TCP **25565** on your router to your StartOS host. LAN-only and Tor-only play work without any router changes. Pick the address you want each client to use from the **Minecraft Server** interface panel.
5. Open the **RCON Web Admin** interface in your browser and log in with `admin` plus the password generated in step 1 to send server commands and read their replies.

## Using Minecraft Server

### Minecraft Server interface

Use the address shown on the **Minecraft Server** interface as the server address in the Minecraft Java Edition client. The port is the standard `25565` — no port number is needed in the client.

To check which Minecraft and loader builds your players need, look at the **Minecraft Server** health check on the Dashboard. The green check shows the installed versions.

While the server is starting, the same check shows how far it has got, such as `Loading 37 mods` or `Preparing spawn area (51%)`.

The **Players** health check shows who is online, for example `2 of 20 online: Alex, Sam`. It updates about every 30 seconds and shows up to ten names; run **Get Live Server Stats** for the full list. It also names the players it saw leave in the last 24 hours, most recent first, for example `Left: Sam 2m ago, Alex 12m ago`, or `Last seen: Sam 2m ago, Alex 12m ago` when nobody is online. It shows five and counts the rest; **Get Live Server Stats** lists them all. A visit that starts and ends between two updates goes unseen. The player who left last stays on show after 24 hours, along with anyone who left between the same two updates, so you can see roughly when someone was last on. Any restart of the service clears these names, including the automatic restart after an action such as **Configure Server**. If it says the server is not answering commands, look at the service logs, and restart the service if the message does not clear.

### RCON Web Admin interface

The **RCON Web Admin** interface is the RCON-backed server console. Once logged in, choose the server under **Pick a server**. If Web Admin says that the server is not available anymore, reload the page. If the page shows no **Console**, choose it under **Add a widget**. You can then issue any Minecraft server command (`op <player>`, `say`, `weather`, `gamerule`, etc.) and read the replies. The server's own log is in the service logs, not here. RCON traffic stays inside the package.

You can add accounts for other people in Web Admin's **User Control Panel**. One that is not an administrator sees the server only while it is selected under **Assigned users**: in **Server Management**, press **Edit** beside the server, select the account and save. Every time Web Admin starts, including after a new Web Admin password, that selection goes back to `admin` alone, so select the account again.

A new Web Admin password changes `admin` alone: the other accounts stay signed in and keep their own passwords. To sign one of them out, press **Edit** beside it in **User Control Panel** and save a new password. Change the `admin` password only with **Set Web Admin Password**: one you set in Web Admin lasts until Web Admin next starts.

An administrator can copy the sign-in of every account, `admin` included, and a command that someone scheduled in Web Admin keeps running after a new password. So if you no longer trust someone who had an account or who knew the `admin` password, start Web Admin over:

1. Stop the service.
2. [SSH into your server](https://docs.start9.com/start-os/ssh.html) and delete Web Admin's folder:

   ```
   sudo rm -r /media/startos/data/package-data/volumes/minecraft/data/main/rcon-db
   ```

3. Run **Set Web Admin Password**, then start the service.

Web Admin then has the `admin` account alone and an empty dashboard. This does not undo commands they sent to the game, such as making a player an operator. A backup made earlier still holds the old accounts and password, so start over again if you restore one.

### Setup actions

- **Set Web Admin Password** — generate a fresh random password for `admin` and show it once. Run it again any time, for example if you lose the password; it asks for confirmation first. If Web Admin is running, it restarts, and you sign in again with the new password. The Minecraft server keeps running and players stay connected. If someone else knew the old password, this action alone may not shut them out: see **RCON Web Admin interface** above.
- **Configure Server** — gameplay, world generation, performance, networking-related toggles (online mode, max players), and memory profile.
- **Mod Loader** — change what the current world runs on: Vanilla, NeoForge, Fabric, or a Modrinth modpack. For NeoForge or Fabric, **Enter a version** shows your saved Minecraft version; to browse the list instead, select **Choose a stable release**. Enter Modrinth project slugs for any mods you want (a row left empty is ignored), and required dependencies download automatically. A new world opens on the loader's newest stable Minecraft release. Saving is refused, naming the mod, if the server could not install it: a mod with no build on Modrinth for the chosen loader and Minecraft version, a version pin Modrinth can't resolve, or a name that isn't a mod. Leave the loader build blank to follow releases, or enter an exact build to pin it. A Modrinth modpack brings its own Minecraft version, loader build, mods, and configs. The server runs on the Java each Minecraft version needs and downloads it the first time; it checks for updates each time it starts and keeps using its downloaded Java if an update fails.
- **Get Server Info** — see the same Minecraft Server status as on the Dashboard, including installed versions and whether the loader build is pinned. The action also shows saved settings, configured mods and the Web Admin username.

### Mods and modded clients

Each world keeps its own loader, Minecraft version, and mods. Selecting a world switches the server to them.

- **A world only moves forward.** Mod Loader can take the current world to a newer Minecraft version or loader build, change its mods, or add a loader or modpack to a Vanilla world. Once a world has saved, Mod Loader refuses older Minecraft versions and switches between loaders or modpacks. Use **Create World** for those instead. If the world has never saved, stop Minecraft before changing its engine. It can still switch to any loader; the earlier setup files are moved aside, not deleted.
- **Every client must match.** For hand-picked mods, each player needs the same loader and Minecraft version plus the client-required mods at matching versions. A NeoForge server also refuses clients on a different NeoForge build, and an unpinned server moves to the newest build when it restarts after a NeoForge release — so once players are set up, pin the **NeoForge Version** to the build they installed. For a modpack, install its matching client pack. [Prism Launcher](https://prismlauncher.org/) (free, open-source) makes either setup straightforward.
- **Increase memory.** Modded servers need more RAM than vanilla — set Memory to Standard or High under **Configure Server**.
- **Each world has its own server folder**, so its mods and configs never mix with another world's. Mods you add by hand go in that world's `mods` folder. The whitelist, operators and bans are shared by every world.
- **First boot is slow.** The server downloads the loader and your mods on the first start, so it can take a few minutes to report ready. A large modpack can take longer still; the server is not reported unhealthy for fifteen minutes.
- **A modpack keeps everyone matched.** Install the same pack in your launcher and you have its matching client loader, mods, and configs. A Modrinth pack stays on the version it was saved at; to update it, enter the pack's name or project page in **Mod Loader** again. Uploaded packs and direct `.mrpack` links are kept on the server and can still download content listed in their index. If getting a pack by URL times out, download the `.mrpack` yourself and choose **Upload a .mrpack file**.

### Playing without a Microsoft account (LAN / offline)

Turn **Online Mode** off under **Configure Server** to let clients join without Mojang/Microsoft authentication, then connect with an offline profile (for example, an offline account in Prism Launcher) using a fixed username. This is for trusted LAN play only — do not forward port 25565 to the public internet while online mode is off.

### Worlds

- **List Worlds** — see saved and staged worlds, what each runs on, and which is configured.
- **Create World** — stage a new world by name with an optional seed and choose what it runs on. If you switch away before starting, it keeps both settings for later.
- **Select World** — switch to a saved or staged world, with its own loader and mods. A running server restarts; a stopped server stays stopped.
- **Set World Engine** — choose what a world without an engine runs on. If the configured world needs one, the service asks for that world before starting. A saved world needs an engine on the Minecraft release that last saved it, or newer.
- **Delete World** — permanently remove an unused saved or staged world, along with any modpack it kept. Available only when the service is stopped.

### Whitelist

- **Manage Whitelist** — view the current whitelist, add or remove usernames, and turn enforcement on or off, all in one form. Changes are applied to the running server over RCON (so the server assigns each player's correct UUID and offline players actually match), which means the server must be running. Note: on a LAN-only, offline-mode server the whitelist is not meaningful security — usernames are spoofable regardless.

### Live stats

- **Get Live Server Stats** — query the running server over RCON for connected players, in-game time of day and Minecraft clock, world day, and moon phase. It also lists the players who left recently and how long ago.

## Limitations

- Hand-picked loader options are limited to NeoForge and Fabric. Forge and Quilt are available through compatible Modrinth modpacks; other non-vanilla modes such as proxy stacks and Spigot/Paper plugins are not surfaced as StartOS actions.
- The image's environment-variable-driven configuration is bypassed (the package writes `server.properties` directly), so settings normally exposed through upstream env vars must be set through **Configure Server** or by hand-editing the file.
