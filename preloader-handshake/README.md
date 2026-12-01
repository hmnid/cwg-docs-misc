# Warcraft III Preloader Handshake

This project defines a file handshake for Warcraft III map tests, proposes a runner, and verifies the approach in a minimal smoke map. The Lua map asks for an acknowledgment, checks its run tag, and emits `passed`. No creeps are spawned, no game memory is read, and no production saves are touched. See the [protocol](protocol.md) and the [original cache experiment](reports/preloader-smoke-24371.md).

## Build and run

From `preloader-handshake/`, with Node.js 20+:

```sh
npm run build
npm run run
```

The build uses the repository's [MPQ helper](../mpqreader.cjs) and [small Lua map template](../crash-on-load-setvisible/lua-example/HideAndSpawnLua.w3x). No `npm install`, external checkout, or MPQEditor is needed. It modifies only a copy of the template and verifies the replaced entries by reading them back. Each build creates a single-use run ID. The map and Markdown report are under `build/<run-id>/`.

Running requires Windows and Warcraft III. The runner tracks only the child it spawns, tries Enter only when that child's window is in the foreground, and terminates only that child after the run. It does not take focus from other windows. If automatic Enter doesn't work, press a key in the test window. To disable either behavior, pass the appropriate flag:

```sh
npm run run -- --no-auto-continue --no-kill
```

By default, the runner passes Warcraft's `-nowfpause` flag to keep the single-player test running when the game window loses focus. To restore focus-loss pausing, use `npm run run -- --focus-pause`. Auto-continue still never sends Enter to a background window.

`WC3_EXE` and `WC3_CUSTOM_MAP_DATA` can override the default game and CustomMapData locations. The smoke test exchanges messages under `CustomMapData/PreloaderHandshake`.
