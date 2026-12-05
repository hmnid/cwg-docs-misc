# Creep Spot Leak Demo

`PLAYER_NEUTRAL_AGGRESSIVE` is a common choice to own creeps in wc3 maps. Here's why
* Makes sense, right? Creeps are neutral aggressive by nature;
* Built-in call for help mechanics;
* Creep spots are highlighted on a minimap.

Unfortunately, creep spots leak, if you're not careful about it. The more it leaks, it becomes progressively more difficult
* To spawn creeps
* To damage creeps

This demo map aims to demonstrate these effects.

## Effects

### Creep spawn

Compare how the game responds during `-neutral 50000` and `-player2 50000` in separate fresh matches.

### Dealing damage

Run `-neutral 50000` and `-player2 50000` in separate fresh matches. In each match, wait for the Gnoll camp to spawn, then run `-hitbench`. In my comparison, neither match visibly hitched during combat, but `-hitbench` averaged **23.04 ms/pulse** after Neutral Hostile churn versus **2.91 ms/pulse** after Player 2 churn.

In my extra-long idle rpg matches, I consistently get visible hitches during combat. That’s what made this worth investigating. This demo doesn’t try to recreate those long matches. It shows a narrower result: even after unit creation stops, the same damage workload takes longer after Neutral Hostile churn.

## The map

A standalone Warcraft III test map. Player 1 starts with a Footman that has 1,000,000 HP, 1,000 armor, and 100 attack damage. The 100 Neutral Hostile Gnolls spawn nearby only after the workload ends. Each Gnoll respawns at its original position three game-seconds after death. Player 2 is a fixed computer slot, with no starting units or AI script. The control command requires that slot to be active.

- `-neutral [N]`: create and immediately remove `N` Neutral Hostile Gnolls, one at a time, out of your sight. Defaults to 50,000 when `N` is omitted.
- `-player2 [N]`: same workload and default, but the Gnolls are owned by Player 2.
- `-progress`: show which run is active and its completed pairs, total, and percentage.
- `-cancel`: stop the current run and spawn the fight camp with the buildup so far.
- `-hitbench`: after the camp spawns, request one point of damage per Gnoll for all 100 Gnolls every 100 ms for 100 pulses (10,000 damage calls). The Footman is paused during the benchmark to prevent normal attacks, and each Gnoll is healed before the scripted hit. If a Gnoll is missing, the benchmark waits for it to respawn without counting those pulses. It stops after 10 game-seconds of accumulated waiting if the camp still isn't full. When `os.clock()` is available, the map reports elapsed time inside the pulses, excluding timer waits.

Both workloads accept 1–1,000,000 iterations and wait 50 ms of game time between batches of 100. Note that at one million pairs the requested waits add up to about 8 minutes 20 seconds, before engine timer rounding and batch work. The engine may become unresponsive before a large neutral run finishes.

Use the 50,000-pair default or give both commands the same explicit count, in separate fresh matches. Only one workload is allowed per match. Delaying the camp puts it behind any leaked empty spots: the native damage lookup stops at the first matching spot, so a camp spawned before churn could hide the leak’s combat cost.

## Download a build

Open the [Build Creep Spot Leak Demo workflow](https://github.com/hmnid/cwg-docs-misc/actions/workflows/creep-spot-leak-demo.yml), select a successful `main` run, and download **Creep-Spot-Leak-Demo** from **Artifacts**. Unzip it and copy the `.w3x` into your Warcraft III Maps folder. GitHub requires sign-in to download workflow artifacts. Builds are retained for 90 days; they are not GitHub Releases.

## Build locally

From this directory, run `node build.cjs` with Node.js 20+. Copy `build/Creep_Spot_Leak_Demo_V10.w3x` to a Warcraft III Maps folder for manual play. The builder uses the template and MPQ tools in this repository. To run the offline Lua tests, run `npm ci` and then `npm test`.

See [Creep Spot Mechanics](../creep-spot-mechanics/) for the separate native occupancy tests. Those results establish the underlying mechanic; this demo does not itself count native spots or collect frame timings.
