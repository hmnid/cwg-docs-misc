# Empty creep spots: what leaks and what a map can do

## What accumulates

The leak is **retained empty camp records**, not necessarily retained creeps. Warcraft clears a departing unit's slot, but ordinary member removal leaves the `CCreepSpot` record on the list. A fully empty spot cannot accept an incoming unit through normal admission because it has no member to measure from. A subsequent spawn can append a new spot while the old one stays empty.

A damage-path search for a creep can walk the global list, including empty spots. On a full miss it checks all 12 member slots per record. That explains why spot growth can matter even when the number of live creeps is flat. The synthetic suite establishes lifecycle and admission rules; it does not benchmark the slowdown or establish a universal CPU cost.

## Workarounds

**Pre-place a stationary anchor.** An anchor is an ordinary unit created by the map. Spawn it before the intended camp's creeps and verify that it really occupies **slot 0 of their native spot**. It can join a previously existing spot instead, so creation order alone isn't enough. If the anchor remains resolvable and stationary, it keeps the reference position fixed even after all ordinary members leave. It uses one slot, leaving room for **11 ordinary creeps**. Place it within the engine's admission range of the spawns it is meant to cover.

**Don't rely on proximity alone.** In stock CWG 1.35, `-anchors on` places at most one anchor per 400×400 world-unit grid cell, generally after the creeps have already been created. A grid cell isn't a native spot. A late anchor can keep a spot nonempty while an earlier moving creep still controls the distance check. If that earlier slot is cleared, the anchor is first only until the vacancy is reused. Adding more anchors can also fill the same spot rather than cover another one. `-anchors off` stops new placement; it doesn't remove existing anchors, so use fresh matches for comparisons.

**Use resurrection as a separate mitigation, not a replacement for coverage.** In the same-unit experiment, death cleared the Gnoll's membership and Resurrection placed that same Gnoll into a different existing spot. The raise did not allocate a record in that setup, but did not reclaim the empty one either. A recycler that falls back to `CreateUnit` still uses normal admission. The suite has not tested resurrection when no spot qualifies.

## Verify in the actual camp

1. On a fresh match, identify the intended spot and verify the anchor's physical slot before any kills.
2. Check that the anchor stays in slot 0 through a full wipe, then distinguish a **fresh replacement** from a **same-unit raise** using the unit's birth-tagged identity.
3. Confirm where the unit goes and whether the global spot count grows. Run several cycles against a matched control; a count alone cannot show that the anchor covered that camp.

The synthetic tests establish why slot-0 placement can help. They do not show that a particular map's anchors cover every spawn or that a map can reclaim old empty records. See [base mechanics and the test suite](README.md) and the [regression results](reports/synthetic-24371.md#regression-suite).
