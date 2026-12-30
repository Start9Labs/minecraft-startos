# Minecraft Server

This package runs a Minecraft Java Edition server, with or without mods, alongside a built-in RCON Web Admin console. There is no default Web Admin password — a new installation will not start until you run the **Set Web Admin Password** action, which generates a random password and shows it to you once.

## Documentation

- [`itzg/docker-minecraft-server` documentation](https://docker-minecraft-server.readthedocs.io/) — the upstream image's reference for environment variables, world data layout, and operational behavior.

## What you get on StartOS

- A Minecraft Java Edition server reachable on TCP port **25565**, surfaced as the **Minecraft Server** interface.
- A web console, Web Admin, for sending server commands and reading their replies, surfaced as the **RCON Web Admin** interface.
- Package-managed `server.properties`: gameplay settings (game mode, difficulty, view/simulation distance, MOTD, max players, PvP, hardcore, flight, spawn protection, pause-when-empty, online mode) are written by the **Configure Server** action. Manual edits to keys the package doesn't model are preserved.
- A managed whitelist edited over RCON and stored by Minecraft in `whitelist.json`, with enforcement flags persisted in `server.properties`.
- Memory profiles (Starter / Standard / High, or a custom heap size) selected from the configuration form rather than tuned via JVM flags.
- World management — list, create, switch between, and delete saved worlds — without dropping into a shell.
- Mods for a NeoForge or Fabric world, switched on from a list of popular ones or added by address, or a ready-made modpack.

## Getting set up

1. Open the service's **Tasks** panel and run the **critical** task **Set Web Admin Password**. This generates a random Web Admin password and shows it to you once — save it to your password manager before leaving the screen. The service cannot start until this is done. The username is `admin`.
2. Start the service from the **Dashboard** tab. First boot writes a fresh `server.properties` with sane defaults and generates the default world.
3. (Optional) Run **Configure Server** to adjust game mode, difficulty, memory profile, MOTD, max players, view/simulation distance, PvP, flight, hardcore, online mode, spawn protection, or pause-when-empty. The service restarts automatically to apply the changes. (The whitelist is managed separately via **Manage Whitelist**.)
4. To let players reach the server from the public internet, forward TCP **25565** on your router to your StartOS host. LAN-only and Tor-only play work without any router changes. Pick the address you want each client to use from the **Minecraft Server** interface panel.
5. Open the **RCON Web Admin** interface in your browser and log in with `admin` plus the password generated in step 1 to send server commands and read their replies.

## Using Minecraft Server

### Minecraft Server interface

Use the address shown on the **Minecraft Server** interface as the server address in the Minecraft Java Edition client. The port is the standard `25565` — no port number is needed in the client.

To check which Minecraft version your players need, and which loader the server runs, look at the **Minecraft Server** health check on the Dashboard once it is green.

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
- **Configure Server** — gameplay, performance, networking-related toggles (online mode, max players), and memory profile.
- **Mod Loader** — change what the configured world runs on: Vanilla, NeoForge, Fabric, or a Modrinth modpack. The **configured world** is the one that the server runs. Creating or selecting a world makes it that.
  - For NeoForge or Fabric, choose a Minecraft version, then the loader's latest release or a build that you pin. A pin holds the loader at one build, so a mod can need a newer one some day, and then the server does not start. With a pin, the package also does not add [Fabric API](https://modrinth.com/mod/fabric-api) to a Fabric world by itself, because the newest one can need a newer loader. If a mod needs it, add it with **Choose Mods**. If the server does not start because the loader is too old, choose a newer version or the latest release.
  - NeoForge's list leaves out Minecraft versions for which it has only betas. For one of those, choose **Enter a version**, type it, and choose **Latest beta** under **NeoForge Version**. Change that to **Latest release** once NeoForge has one.
  - The world keeps its mods. Saving is refused, with the reason, if the loader turns out to have no build for that Minecraft version, or if the change would leave one of the mods without a build. It is also refused if your mods can't be looked up on Modrinth at that moment: try again later. If one of them is no longer on Modrinth, switch it off under **Choose Mods** first. If only the loader's build or some mods' builds could not be checked, the world is saved and the result names them.
  - A Modrinth modpack brings its own Minecraft version, loader build, mods, and configs.
- **Choose Mods** — add mods to the configured world, or remove them. The world must run on NeoForge or Fabric.
  - Open a section to see popular mods, what each one does and whether players must install it too. Switch on the ones you want.
  - For any other mod, follow the link to Modrinth, a site that hosts mods, and copy the address of the mod's page. Then press **Add** beside **Other Mods** and paste it.
  - The server also installs the mods that yours require. Saving is refused, naming the mod, if one that you add turns out to have no build for this world, or requires one that has none. It is also refused if you switch off a mod that another one needs and that the server can't get by itself: keep it, or remove the other one too. A mod that had the same problem before the save doesn't block it; the result names it. A mod that is no longer on Modrinth does block it: switch it off. If your mods can't be looked up on Modrinth at that moment, nothing is saved: try again later.
  - A world that is new to NeoForge or Fabric starts only after you have submitted this form for it, because a mod normally adds its ores, plants and structures only to new land. To play without mods, submit the form without switching any on.
- **Get Server Info** — see the same Minecraft Server status as on the Dashboard, including installed versions and whether the loader build is pinned. The action also shows saved settings, configured mods and the Web Admin username.

### Mods and modded clients

A mod changes Minecraft or adds to it. Mods need a **mod loader**, here NeoForge or Fabric; plain Minecraft without one is called Vanilla. Mods and loaders come in numbered builds: a release is finished, while a beta or an alpha is still being tested.

To play with mods in a new world:

1. Run **Configure Server** and set **Memory Allocation** to Standard or High. A server with mods needs more memory than plain Minecraft.
2. Run **Create World** and choose NeoForge. If you want a certain mod, look first at its page on [Modrinth](https://modrinth.com/discover/mods), because some exist only for Fabric. Leave the version fields as they are. Your current world stays saved.
3. Run **Choose Mods**. Open its sections, switch on the mods you want, and submit.
4. Start the service if it is not running. The first start downloads the loader and the mods, so it can take a few minutes. The server is ready when the **Minecraft Server** check on the Dashboard turns green.
5. Set up each player's computer with the Minecraft version that the green check shows. For each mod marked **Players must install it too**, they also need that mod, the mods that it requires, and the same loader. Take each mod's newest release for that Minecraft version, or its newest beta if it has no release yet. In [Prism Launcher](https://prismlauncher.org/) (free, open-source), [create an instance](https://prismlauncher.org/wiki/getting-started/create-instance/) with that version and loader, then [add the mods](https://prismlauncher.org/wiki/getting-started/download-mods/).
6. Players join with the address shown on the **Minecraft Server** interface. From outside your network, that takes the port forwarding in step 4 of **Getting set up**.

Good to know:

- **A world only moves forward.** Mod Loader can take the configured world to a newer Minecraft version or another loader build, or add a loader or modpack to a Vanilla world. Make a backup before you move to a newer Minecraft version. Once a world has saved, it can't go back to an older Minecraft version or switch to another loader or modpack. Use **Create World** for those. Until the first start on a new loader or version, you can still change it back, except for a modpack. A start that fails counts too.
- **To replace a mod while you move to a newer Minecraft version,** stop Minecraft first. Remove the mod with **Choose Mods**, change the version with **Mod Loader**, add its replacement with **Choose Mods**, then start Minecraft. If the replacement turns out to have no build for the new version, you can still go back, because Minecraft has not started on it yet.
- **If a player can't join a server with mods,** read the message on their screen first: it can name the missing mod. Otherwise check that their Minecraft version and loader are those on the green **Minecraft Server** check, that they have every mod marked **Players must install it too** in **Choose Mods**, and that each is at the server's version, which the service log lists at every start. What **Choose Mods** says about players comes from each mod's author, so if they still can't join, try the mods that it says they can do without. On Fabric, a bare "Network Protocol Error" can mean that they have a mod that the server does not have.
- **Some mods need a network port of their own,** such as BlueMap and, by default, Simple Voice Chat. They install normally, but players can't reach them, because this service offers players only the game's port. e4mc does the opposite: it connects your server to a public relay, whichever addresses you allow in StartOS.
- **Mods update when the server starts.** Unless you chose a version for a mod, the server then installs its newest release, or, if it has no release for the world's Minecraft version yet, its newest beta, or else its newest alpha. So if a player can no longer join after a restart, their copy of a mod may be older than the server's. To keep a mod at one version, open that version on the mod's Modrinth page and add its address under **Other Mods** in **Choose Mods**. To let the mod update again, add the address of its main page.
- **Removing a mod deletes what it added.** When a mod is gone, Minecraft deletes its blocks and items for good as it loads each part of the world. Make a backup before you switch off a mod that adds things.
- **Each world has its own loader, Minecraft version and server folder**, so its mods and configs never mix with another world's. Mods you add by hand go in that world's `mods` folder. The whitelist, operators and bans are shared by every world.
- **If the server does not start with your mods,** one of them may be broken or conflict with another. Look for its name in the service log and switch it off in **Choose Mods**. If a new world stays at "The game port is open, but the RCON port is not", restart the service first, more than once if needed: a mod such as Terralith can hang Minecraft there.
- **A modpack keeps everyone matched.** Install the same pack in your launcher and you have its matching client loader, mods, and configs. A Modrinth pack stays on the version it was saved at; to update it, enter the pack's name or project page in **Mod Loader** again. Uploaded packs and direct `.mrpack` links are kept on the server and can still download content listed in their index. If getting a pack by URL times out, download the `.mrpack` yourself and choose **Upload a .mrpack file**. The first start with a large modpack can take long; a server that is still starting is not reported unhealthy for fifteen minutes.

### Playing without a Microsoft account (LAN / offline)

Turn **Online Mode** off under **Configure Server** to let clients join without Mojang/Microsoft authentication, then connect with an offline profile (for example, an offline account in Prism Launcher) using a fixed username. This is for trusted LAN play only — do not forward port 25565 to the public internet while online mode is off.

### Worlds

- **List Worlds** — see saved worlds and staged ones (created, but not started yet), what each runs on, and which is configured.
- **Create World** — make a new world with a name, an optional seed, and what it runs on. It becomes the configured world. For NeoForge or Fabric, run **Choose Mods** next: a running server stops until you have done that. If you select another world before this one has started, it keeps its settings for later.
- **Select World** — switch to a saved or staged world, with its own loader and mods. A running server restarts, or stops until you run **Choose Mods** if that world still needs it; a stopped server stays stopped.
- **Set World Engine** — choose what a world without an engine runs on. If the configured world needs one, the service asks for that world before starting. A saved world needs an engine on the Minecraft release that last saved it, or newer. If you choose NeoForge or Fabric for a world that had mods, add them all with **Choose Mods** before it starts: without them, Minecraft deletes their blocks and items for good.
- **Delete World** — permanently remove an unused saved or staged world, along with any modpack it kept. Available only when the service is stopped. If your server stopped because the configured world waits for **Choose Mods**, run that or select another world, then stop the service.

### Whitelist

- **Manage Whitelist** — view the current whitelist, add or remove usernames, and turn enforcement on or off, all in one form. Changes are applied to the running server over RCON (so the server assigns each player's correct UUID and offline players actually match), which means the server must be running. Note: on a LAN-only, offline-mode server the whitelist is not meaningful security — usernames are spoofable regardless.

### Live stats

- **Get Live Server Stats** — query the running server over RCON for connected players, in-game time of day and Minecraft clock, world day, and moon phase. It also lists the players who left recently and how long ago.

## Limitations

- Hand-picked loader options are limited to NeoForge and Fabric. Forge and Quilt are available through compatible Modrinth modpacks; other non-vanilla modes such as proxy stacks and Spigot/Paper plugins are not surfaced as StartOS actions.
- The image's environment-variable-driven configuration is bypassed (the package writes `server.properties` directly), so settings normally exposed through upstream env vars must be set through **Configure Server** or by hand-editing the file.
