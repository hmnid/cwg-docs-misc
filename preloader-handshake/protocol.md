# Checkpoint handshake and Preloader cache experiment

The map writes events with `PreloadGenEnd`; it reads replies with `Preloader`. No fixed sleep grants permission to advance. Use a timer to poll replies and a bounded timeout to fail closed.

## Keep old acknowledgments out by construction

1. Before launch, the runner generates a fresh random run ID and exclusively reserves that run's directory under its own `CustomMapData` namespace (`PreloaderHandshake` for the smoke test). The same ID is baked into the disposable map copy; there is no reused bootstrap filename to poll. Start at sequence 1.
2. Lua performs one test operation, publishes `event-0001.pld` with the run ID, checkpoint sequence, case, and step, and waits for `ack-0001.pld` in that run's directory. The runner ignores incomplete events until their complete closing marker is present.
3. The runner checks process identity, probes spots, and retains the result before atomically publishing the complete reply without overwrite. The reply body contains only the numeric run tag.
4. Clear the Lua reply receiver immediately before each `Preloader` call. Proceed only if the expected tag is read from the current checkpoint's file. Increment the sequence only after accepting it. Keeping previous replies on disk is safe: Lua no longer polls their filenames.

There is no shared `ack.pld` to overwrite or reuse. Old replies cannot advance another step or another run. The remaining technical question is **visibility**: can Warcraft see a reply created after it has already tried that exact filename?

## Initial cache experiment

The original experiment used a minimal Lua map, a fresh run directory for each experiment, and no live memory probe. Its prototype still carried both run tag and sequence in the reply body.

| ID | Setup | Expected or informative result |
|---|---|---|
| PL-01 | Put a valid reply on disk before Lua first calls `Preloader`. | Value arrives. This is the positive control for path, payload, and receiver. |
| PL-02 | Start with the reply missing. Have Lua report its first empty read. Only then publish the correct reply at the **same** path. Poll that path again. | If it appears, the relevant miss is not cached for the duration tested. If it stays invisible, follow PL-03 before blaming the cache. |
| PL-03 | After the PL-02 publication, place the same value at a second pathname **before Lua has read that pathname**, then have Lua read it. | If only the fresh path works, that isolates a same-path visibility problem. If both fail, investigate the path or input encoding instead. |
| PL-04 | Present a previous sequence and a wrong run ID to the receiver, then the correct reply, clearing the receiver before every call. | Neither mismatched value advances the step. The correct one advances it exactly once. |

If PL-02 passes, keep the one-file-per-checkpoint protocol. If only PL-03 works, test a bounded variant in which the runner signals that a never-before-read filename is ready (or use a fixed wait during the mechanics experiments if a reliable signal is unavailable). Do not silently treat a timeout as an acknowledgment.

The four-check experiment passed in Warcraft build 24371. The same pathname was visible on the next poll after the miss, so the mechanics runner can use one immutable acknowledgment per checkpoint. See the [readable report](reports/preloader-smoke-24371.md).

## How Lua reads the reply

The directory identifies the run, the filename identifies the checkpoint, and the body contains one nonzero numeric run tag. The `.pld` script writes that tag with `SetPlayerTechMaxAllowed(Player(27), 1210001, tag)`. The numeric key is a mailbox slot, not an ability ID.

Before each `Preloader` call, Lua clears the slot to zero. Then it reads the slot with `GetPlayerTechMaxAllowed` and checks the tag. The sequence isn't duplicated in the reply body, so the runner must publish to the exact checkpoint filename.

## Minimal runnable example

`npm run build` and `npm run run` in [`preloader-handshake/`](README.md) run just the core handshake. Lua reads `ack-0001.pld` while it is missing and emits `miss-observed`. The runner publishes that one reply. Lua retries the same path, checks the run tag, and emits `passed`. This one-slot version passed in Warcraft. The fresh-path and wrong-value controls are documented above but are no longer part of the runnable example.
