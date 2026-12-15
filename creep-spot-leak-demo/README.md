# Creep Spot Leak Demo

`PLAYER_NEUTRAL_AGGRESSIVE` is a natural choice for creeps in Warcraft III: it gives them built-in call-for-help behavior and marks their camps on the minimap. But empty creep spots can accumulate after the creeps are gone. As the list grows, spawning and damaging creeps can get slower.

This demo runs the same create/remove workload with two owners: **Neutral Hostile (`-neutral`)** and **Player 2 (`-player2`)**.

## Effects

### Creep spawn

Run `-neutral 50000` and `-player2 50000` in separate fresh matches. Compare how the game responds while each workload is running. Use `-progress` to check how far it has got.

### Dealing damage

After each workload, wait for the fight camp to spawn and run `-hitbench`. In my V10 comparison, neither match visibly hitched during combat, but `-hitbench` averaged **23.04 ms/pulse** after Neutral Hostile churn versus **2.91 ms/pulse** after Player 2 churn.

I started investigating this because combat visibly hitches in my long idle RPG matches. The demo shows a narrower result: even after unit creation stops, the same damage workload can take longer after Neutral Hostile churn.

## The map

Player 1 starts with a Footman. After the workload, 100 Neutral Hostile Gnolls spawn nearby and respawn three game-seconds after death. Player 2 is a fixed computer slot with no starting units or AI script.

- `-neutral [N]`: create and immediately remove `N` Neutral Hostile Gnolls, one at a time.
- `-player2 [N]`: run the same workload with Gnolls owned by Player 2. That slot must be active.
- `-progress`: show the current workload and how many pairs have finished.
- `-cancel`: stop the workload and spawn the fight camp with the buildup so far.
- `-hitbench`: make 100 pulses of one damage call per Gnoll (10,000 calls total). It pauses the Footman and heals each Gnoll before its scripted hit. The reported time excludes waits between pulses.

Use the **50,000-pair default** or give both commands the same explicit count (**1–1,000,000**). The current build does 10 pairs per batch and requests a 5 ms game-time pause between batches. Run only one workload per fresh match. The fight camp spawns after the workload so the native damage lookup has to pass any empty spots already on the list.

**Optional anchor experiment:** `-anchor [N]` runs the Neutral Hostile workload after placing one hidden, stationary anchor at the spawn point. In a 50,000-pair run, a separate engine inspection found the anchor still in the first slot of its creep spot and no empty spots. The anchor uses one of the spot’s 12 slots. The spawn point is at the center of the checkerboard southwest of the Footman.

## Download a build

Open the [Build Creep Spot Leak Demo workflow](https://github.com/hmnid/cwg-docs-misc/actions/workflows/creep-spot-leak-demo.yml) and download **Creep-Spot-Leak-Demo** from a successful `main` run (GitHub sign-in required). Unzip it and copy the `.w3x` into your Warcraft III Maps folder.

## Build locally

From this directory, run `node build.cjs` with Node.js 20+. Copy `build/Creep_Spot_Leak_Demo_V23_No_Fog.w3x` into your Warcraft III Maps folder. For the offline tests, run `npm ci` and then `npm test`.

The demo does not count native spots. See [Creep Spot Mechanics](../creep-spot-mechanics/) for the separate occupancy tests.
