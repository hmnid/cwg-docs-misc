# Warcraft III creep-spot mechanics

## Why test this?

Warcraft III uses native creep spots to find peers for certain call-for-help behavior. On an RPG map that continually replaces neutral-hostile creeps, old spots can remain in the engine's list even after every member is gone. Parts of the damage path walk that list, including the empty entries. A map author needs to know when a replacement can join an existing spot, whether resurrection avoids creating a new one, and when a stationary anchor actually helps. This project tests those mechanics, not CPU impact.

## How Warcraft III creep spots work

A **creep spot** (`CCreepSpot`) is a native engine record that groups creeps for call-for-help behavior. It is not a map region or a spawn point. Each spot has **12 fixed member slots**, numbered `0–11`. A slot identifies a unit by its **presence index and birth tag**. The mechanics below were tested on Warcraft III x64 `3.0.1.24371`.

### Joining a spot

**Assignment can happen inside the `CreateUnit` native, before it returns to the map script (Lua or JASS).** On the traced creation path, the engine attempts admission for a Neutral Hostile unit that passes its eligibility checks. The same unit can also be admitted again on resurrection, as observed in the test below. Moving a living member did not trigger reassignment in the controlled test.

During admission, Warcraft:

1. **Skips full spots.** A spot is full when its stored member count equals **12**. The engine does not recount resolvable members for this check.
2. **Finds the first resolvable member** in slot order. If none resolves, it skips the spot—even if all 12 slots are free.
3. **Measures from that member's current pathing position**, not its spawn point, the camp center, or the nearest member. On the tested build, it chooses the closest qualifying spot **strictly below 26 pathing cells** (832 world units). In the controlled test, **25.984 cells joined; 26.000 and 26.008 created new spots**.
4. **Fills the first unset or unresolvable slot** in the chosen spot. If no spot qualifies, it creates a new one.

### Leaving a spot

The native removal handler clears the matching slot's presence index and birth tag and **decrements the stored member count**. It does **not** shift other members into earlier slots.

- **Removal:** `RemoveUnit` cleared the unit's membership in the test.
- **Death:** Membership was gone by the first checkpoint after `KillUnit`, while the corpse still existed. The exact removal tick wasn't observed.
- **Movement:** Moving a living member beyond 26 cells did **not** remove it. The distance limit is an **admission rule**, not a leash.

### Empty spots and resurrection

When the last member leaves, **the empty record stays on the engine's list**. Normal admission skips it because it has no member to measure from. The relevant damage scan still checks it, so repeated wipes and replacements can grow the list without increasing the number of occupied spots.

In the [resurrection test](reports/synthetic-24371.md#regression-suite), the **same Gnoll** came back and joined a **different, already-existing spot**. Its original spot stayed empty, and the raise itself did not allocate a new spot. What happens on a raise with **no qualifying spot nearby** is still untested.

## Map-side workaround: anchors

An anchor is an ordinary unit placed by the map, not a native creep-spot concept. A stationary unit in slot 0 keeps the reference position fixed while it remains resolvable and uses one of the 12 slots. The synthetic test verified that this admitted a fresh creep where a late anchor did not: an earlier vacancy could be filled by an ordinary creep, which then became the reference and moved away. This does not establish coverage for every CWG camp. See the [leak and workarounds memo](leak-and-workarounds.md) for placement and verification guidance.

## Canonical tests

The suite runs all cases in one disposable single-player instance. Scenarios alternate between four distant arenas after removing the previous scenario's units. An empty record can survive from any earlier case, so compare **per-case deltas and memberships**, not absolute global counts. The baseline must have no remaining populated spots. Treat a failed setup or an unresolved required identity as inconclusive, not a failed engine rule.

| ID | Test | Pass criterion |
|---|---|---|
| CS-01 | **Create or join.** Create an eligible Neutral Hostile unit, a second nearby, and a third out of range. Use the same unit with a different owner in a separate arena. | The first creates a spot, the second joins it, and the third creates another. The other-owner control does not use that admission path. This does not establish every admission guard. |
| CS-02 | **Range and best candidate.** Try 25.990, 26.000, and 26.010 pathing cells with stationary references and verify the sampled spacing. Then put an incoming unit in range of two spots, closer to the later one. | Only the below-threshold case joins; the equal and above cases create new spots. The later, closer spot wins in the two-candidate case. The boundary test uses sampled native pathing origins, not the exact operand at admission. |
| CS-03 | **Move only the first member.** Leave a later member stationary and move slot 0 out of range. Spawn a new unit beside the stationary member. Repeat with slot 0 left nearby. | Only the moved-slot-0 case starts a new spot. This rules out the nearest member and original spawn point as the distance reference. |
| CS-04 | **Add a 13th unit.** Fill one spot with 12 members. Add one more; repeat with another nonfull spot in range. Include a case with one anchor and 11 creeps. | The first spot is unchanged. The next unit joins the alternative or starts a new spot if none qualifies. The anchor uses one of the 12 slots. |
| CS-05 | **Clear one slot, then all slots.** Deliberately remove slot 0 from a two-member spot; replace it nearby. Then remove every member and spawn again in the same place. | The partial replacement reuses slot 0 without moving slot 1. The old empty record persists after the full clear and is not selected for the next spawn. |
| CS-06 | **Late versus early anchor.** In separate arenas place the anchor after and before the first ordinary creep. Verify physical order, remove the creep, and repopulate. Move the first ordinary unit out of range before the next spawn. | A late anchor becomes first only while the earlier slot is vacant; a replacement can take that slot. A verified slot-0 anchor stays first and an in-range fresh creep joins that spot if it has room. |
| CS-07 | **Death, resurrection, and replacement.** Capture the alive unit, the immediate post-kill state, the corpse, and a confirmed same-unit resurrection. Compare with deliberate replacement in its own arena. | After a confirmed same-unit raise, the same birth pair must appear in a spot other than the one that emptied on death. An existing or a new spot is fine. A new identity cannot pass the resurrection case. If the immediate checkpoint is already after removal, it bounds the removal relative to that checkpoint, not an exact engine tick. |

CS-08 (load testing/ETW) is out of scope.

## Run the Preloader smoke test

The standalone [Preloader smoke test](../preloader-handshake/README.md) is a foundation for this and other map samples. It runs the file handshake without spawning units or reading game memory.

## Build and run the mechanics suite

From `creep-spot-mechanics/` on Windows with Node.js 20+, the x64 .NET Framework C# compiler, and Warcraft III `3.0.1.24371`:

```sh
npm test
npm run build
npm run run
```

No `npm install` or external map-tools checkout is needed. The build uses the [shared Lua map template](../fixtures/lua-map-template.w3x). Each build creates a map and read-only native helper in `build/<run-id>/`. Each run ID is single-use. The defaults match the smoke runner: try Enter only in the foreground test window, keep simulation running after focus loss, and terminate only the client the runner launched. Opt out with `--no-auto-continue`, `--focus-pause`, or `--no-kill` after `npm run run --`.

The runner never attaches to an existing game or follows a handoff. It waits for the first in-map checkpoint under `CustomMapData/CreepSpotTest` and verifies the exact spawned PID, creation time, executable, same owner and supported PE build before reading creep spots. Each checkpoint captures spot count and membership, including empty records; populated slots list the physical slot, birth-tagged identity, rawcode, and native pathing coordinates where resolved. It acknowledges only after a checked read. No elevation, game-memory writes, or save access are used. See [the handshake and cache experiment](../preloader-handshake/protocol.md).

`build/<run-id>/report.md` contains pass/fail/inconclusive rows and expandable membership snapshots. Exit `0` means all checks passed, `1` means a failing check or aborted run, and `2` means an inconclusive result without failures. CS-02 treats the measured below/equal/above placements as a runtime regression check; the probe does not read the exact distance operand at admission. CS-07 uses one Neutral Hostile Paladin to raise its own creep, plus a fresh-replacement control. It logs the corpse and caster state before ordering the cast, then records order acceptance, the spell effect, and the original handle's state together after the cast. The caster spawns outside the original spot's range before moving in to cast. Earlier ownership controls are preserved in the [report](reports/synthetic-24371.md#same-owner-controls), not repeated by the suite. A raisable flag is not proof that the spell considers that corpse a valid target. The check stays inconclusive until a spell effect and same-unit revival are both confirmed. Even with a successful raise, polling brackets membership changes; it does not establish a native death-tick callback.

Commit readable reports only from the synthetic map. Do not include live CWG captures, raw memory, process addresses, account details, or saves. The [latest regression run](reports/synthetic-24371.md#regression-suite) completed 61 checkpoints: 9 passes, no failures or inconclusive checks.
