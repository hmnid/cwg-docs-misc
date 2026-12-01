# Preloader smoke test — Warcraft III 3.0.1.24371 x64

**PASS** in the synthetic test map.

| ID | Result | Observation |
|---|---|---|
| PL-01 | PASS | The reply that existed before the first call was read correctly. |
| PL-02 | PASS | After Lua reported an empty first read, the runner published the reply at the same path. The map read it on the next poll. |
| PL-03 | PASS | An equivalent reply at a never-before-read path was also read correctly. |
| PL-04 | PASS | Lua observed and rejected a wrong run tag and an old sequence, then accepted the correct reply. |

File timestamps place publication about 74 ms after the initial miss event, and the success event about 411 ms after publication, consistent with the 0.5-second map timer. This rules out a persistent cached miss in this tested scenario, not all possible Preloader caching behavior or file replacement semantics.

The test used one disposable map instance and did not read game memory, touch saves, or close Warcraft III.
