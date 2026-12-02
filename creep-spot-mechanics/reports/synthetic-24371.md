# Creep-spot mechanics — first synthetic run

Warcraft III x64 `3.0.1.24371`. One disposable single-player match completed all **62 checkpoints** and ended with **26 spot records**. Verdict: 8 passed, 2 inconclusive, no failures.

| Case | Check | Result | Observation |
|---|---|---|---|
| CS-01 | Create or join | PASS | Nearby Neutral Hostile joined; distant hostile created another spot; the other-owner control did not join a spot. |
| CS-02 | Range bracket | PASS | Below joined; above created a spot. |
| CS-02 | Exact boundary | INCONCLUSIVE | The unit did not join at 26.000 cells between sampled pathing origins. The exact metric used at admission was not captured. |
| CS-02 | Closest candidate | PASS | The later, closer spot won over the first in-range spot. |
| CS-03 | First member's current position | PASS | Only moving slot 0 made the same spawn miss the spot. |
| CS-04 | Twelve-member capacity | PASS | The 13th unit overflowed into a new spot or joined a spare in-range spot. An anchor used a normal slot. |
| CS-05 | Slot reuse and empty retention | PASS | The replacement reused slot 0. After removing every member, the old record remained empty and the next spawn created another spot. |
| CS-06 | Late versus slot-0 anchor | PASS | The slot-0 anchor stayed first and admitted the new creep; the late anchor did not. |
| CS-07 | Death and same-unit resurrection | INCONCLUSIVE | The original birth pair was absent at the first post-kill checkpoint and was still absent at the corpse checkpoint. The map did not confirm a same-unit resurrection. |
| CS-07 | Fresh replacement control | PASS | The replacement had a different birth-tagged identity and occupied a new spot. |

The kill experiment shows that membership was gone by the first post-kill read. The original markers did not independently confirm that a revivable corpse still existed at the second read. The experiment does not pinpoint the exact native removal tick or show what happens after a successful raise. The anchor result applies to the controlled synthetic map, not yet to every camp in CWG.

## Instrumented CS-07 follow-up

The second run completed **64 checkpoints** with the same eight passes and two inconclusive checks. The original member was absent at both the post-kill and corpse checkpoints. At the latter, Lua still saw the original handle, dead with zero HP and the raisable flag set. The allied Paladin had Resurrection at level 1 and 1,000 mana. `IssueImmediateOrder` returned `false`; neither the cast-start nor spell-effect event fired. The same target remained dead. This locates the failure at order acceptance, before the spell cast; it does not say why the order was rejected. A same-owner corpse or a known-good Paladin/corpse control would help separate order/caster setup from allied corpse eligibility.

## Same-owner controls

The third run completed **78 checkpoints**, with **10 passes, two inconclusive checks, and no failures**. A player-owned Paladin successfully raised its own Gnoll, validating the spell setup. A Neutral Hostile Paladin also raised its own Gnoll: the original birth pair was in spot #25 slot 0 before death, absent at both post-kill checkpoints, and in **spot #26 slot 1** after the confirmed spell effect and return to life. The caster had already created spot #26 and occupied its slot 0. Spot #25 stayed empty. The total was 26 before and after the raise: the direction of membership changed without either reusing the empty spot or allocating a record during the raise.

The allied cast was again rejected, but its baseline still showed members from the preceding arena, so the comparison for that trial was marked inconclusive. The earlier instrumented allied trial had a clean baseline. Together the controls show that same-unit resurrection can rejoin an existing spot under the tested conditions. They do not show what happens if no other spot qualifies.

## Simplified suite rerun

The lean suite completed **62 checkpoints**, with **9 passes, one inconclusive check, and no failures**. CS-07 reproduced the same-owner result: the Gnoll left spot #24 by the first post-kill check and, after the confirmed spell effect, the same Gnoll joined the caster in spot #25, slot 1. The count was **25 → 25** during the raise. The exact 26-cell admission metric remained the only inconclusive check.

## Tight range bracket

A fresh run requested 25.990, 26.000, and 26.010 cells. The below-limit placement resolved to **25.984** cells and joined the original spot. At **26.000** and **about 26.01** cells, the new units each created a spot. The initial automated bracket verdict was inconclusive because its position tolerance was narrower than the observed snap; the suite now allows a quarter-world-unit deviation for the flanking placements, while still keeping them on opposite sides of 26. The run supports the boundary for this fixture but does not establish the exact numeric operand at native admission. CS-07 also passed again.

## Regression suite

The simplified regression run completed **61 checkpoints: 9 passes, no failures or inconclusive checks**, with exit code `0`. CS-02 measured **25.984** cells (joined), **26.000** (new spot), and **26.008** (new spot). These are sampled pathing-origin distances. CS-07 confirmed that the same birth pair left spot #24 on death and appeared in a different spot (#25) on resurrection. The caster's spot was the observed destination in this run, not a requirement for passing.
