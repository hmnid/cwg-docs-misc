# Warcraft III creep-spot mechanics

## Why test this?

Warcraft III uses native creep spots to find peers for certain call-for-help behavior. On an RPG map that continually replaces neutral-hostile creeps, old spots can remain in the engine's list even after every member is gone. Parts of the damage path walk that list, including the empty entries. A map author needs to know when a replacement can join an existing spot, whether resurrection avoids creating a new one, and when a stationary anchor actually helps. This project tests those mechanics, not CPU impact.

## What we know so far

Observed on Warcraft III x64 `3.0.1.24371`. Keep disassembly findings, live observations, and controlled test results distinct.

- **A spot is an engine record, not a map spawn or region.** It has 12 fixed physical member slots. A unit reference identifies a presence index and birth tag; the index alone is not an identity.
- **Admission uses current position.** On the traced path, eligible Neutral Hostile units are assigned to the closest nonfull spot with a resolvable member and a squared native distance below the configured limit. The distance is computed from the **current pathing position of the first resolvable member in physical slot order**. The observed setting was 26 pathing cells (832 world units); this is not an aggro radius. If no spot qualifies, a new one is appended.
- **A full spot is skipped.** The next unit can join a different qualifying spot. Otherwise it starts a new one. An anchor occupies a slot like any other member.
- **Removing a member clears its slot, not the record.** An earlier vacant slot can be filled again; existing members do not move up. If a spot empties completely, it stays in the list but ordinary admission skips it because there is no reference member.
- **Late anchors do not permanently become first.** We observed the same spot alternate between anchors alone and an ordinary creep ahead of the anchors. A Soler briefly occupied a new unanchored spot despite being close to an anchor in another nonfull spot; that spot's first member was out of range in the first sample after creation. We did not observe the exact admission instant. An anchor placed in slot 0 is a candidate fix, not yet a controlled result.
- **Resurrection is still open.** A new unit identity is a replacement, not a successful resurrection. We have not isolated the effect of death itself on membership or whether a confirmed same-unit resurrection rejoins the original spot.

## Canonical tests

Run all cases in one disposable single-player instance. Give independent scenarios separate, well-spaced arenas and keep all units inside their arenas. An empty record can survive from any earlier case, so compare **per-case deltas and memberships**, not absolute global counts. Before each case, record a baseline and verify that no earlier arena can supply a qualifying candidate. Treat a failed setup or an unresolved identity as inconclusive, not a failed engine rule.

| ID | Test | Pass criterion |
|---|---|---|
| CS-01 | **Create or join.** Create an eligible Neutral Hostile unit, a second nearby, and a third out of range. Use the same unit with a different owner in a separate arena. | The first creates a spot, the second joins it, and the third creates another. The other-owner control does not use that admission path. This does not establish every admission guard. |
| CS-02 | **Range and best candidate.** Try just below, exactly at, and just above the threshold with stationary references. Then put an incoming unit in range of two spots, closer to the later one. | Only the below-threshold case joins. The later, closer spot wins in the two-candidate case. For the strict equality case, verify the native squared metric is 676; editor coordinates alone are not proof. |
| CS-03 | **Move only the first member.** Leave a later member stationary and move slot 0 out of range. Spawn a new unit beside the stationary member. Repeat with slot 0 left nearby. | Only the moved-slot-0 case starts a new spot. This rules out the nearest member and original spawn point as the distance reference. |
| CS-04 | **Add a 13th unit.** Fill one spot with 12 members. Add one more; repeat with another nonfull spot in range. Include a case with one anchor and 11 creeps. | The first spot is unchanged. The next unit joins the alternative or starts a new spot if none qualifies. The anchor uses one of the 12 slots. |
| CS-05 | **Clear one slot, then all slots.** Deliberately remove slot 0 from a two-member spot; replace it nearby. Then remove every member and spawn again in the same place. | The partial replacement reuses slot 0 without moving slot 1. The old empty record persists after the full clear and is not selected for the next spawn. |
| CS-06 | **Late versus early anchor.** In separate arenas place the anchor after and before the first ordinary creep. Verify physical order, remove the creep, and repopulate. Move the first ordinary unit out of range before the next spawn. | A late anchor becomes first only while the earlier slot is vacant; a replacement can take that slot. A verified slot-0 anchor stays first and an in-range fresh creep joins that spot if it has room. |
| CS-07 | **Death, resurrection, and replacement.** Capture the alive unit, the immediate post-kill state, the corpse, and a confirmed same-unit resurrection. Compare with deliberate replacement in its own arena. | Report when membership was first observed missing or restored, whether the birth pair persisted, and which spot contains the unit afterward. A new identity cannot pass the resurrection case. If the immediate checkpoint is already after removal, it bounds the removal relative to that checkpoint, not an exact engine tick. |

CS-08 (load testing/ETW) is out of scope.

## Run the Preloader smoke test

The standalone [Preloader smoke test](../preloader-handshake/README.md) is a foundation for this and other map samples. It runs the file handshake without spawning units or reading game memory.

## Runner design

Use the same World Editor-style invocation as the smoke launcher: `-launch -editor -loadfile <map> -mapdiff 1 -testmapprofile WorldEdit -fixedseed 1`. The launcher can run while Warcraft is already open and tracks only the child it spawns. The future membership runner must not bind to an existing instance or follow a launch handoff. Launch one minimal Lua map for the whole suite, bind the read-only probe to the verified test process, and exchange checkpoints under `CustomMapData/CreepSpotTest`. Each snapshot needs the spot count and all spots, including empty ones. For each physical member slot, record the birth-checked identity and current pathing position (and label unresolved references). See [the handshake and cache experiment](../preloader-handshake/protocol.md).

Commit readable Markdown pass/fail reports from the synthetic map, with only the observations needed to support the verdict. Do not include live CWG captures, raw memory, process addresses, account details, or saves. The [Preloader smoke test passed on build 24371](../preloader-handshake/reports/preloader-smoke-24371.md): the game read a reply at the same pathname on the poll after its initial miss. The mechanics map and membership runner are not implemented yet.
