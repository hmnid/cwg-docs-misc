const fs = require('node:fs');
const path = require('node:path');
const {readFile, replaceFiles} = require('../mpqreader.cjs');

const template = path.join(__dirname, '../fixtures/lua-map-template.w3x');
const output = path.join(__dirname, 'build');
const map = path.join(output, 'Creep_Spot_Leak_Demo_V23_No_Fog.w3x');
const script = fs.readFileSync(path.join(__dirname, 'war3map.lua'), 'utf8');
const [, title] = /^local title = '([^']+)'$/m.exec(script) ?? [];
if (!title) throw Error('Missing map title in war3map.lua.');

fs.mkdirSync(output, {recursive: true});
const entries = [
    {name: 'war3map.lua', data: Buffer.from(script)},
    {name: 'war3map.w3i', data: twoPlayerInfo(readFile(template, 'war3map.w3i'))},
    {name: 'war3map.w3e', data: paintChurnPoint(readFile(template, 'war3map.w3e'))},
];
const existing = fs.existsSync(map);
if (!existing) replaceFiles(template, map, entries, {dropAttributes: true});
for (const {name, data} of entries) {
    if (!readFile(map, name).equals(data))
        throw Error(`Packed ${name} differs from source. Remove the generated file before rebuilding: ${map}`);
}
console.log(`${existing ? 'Verified' : 'Built'} ${map}`);

function paintChurnPoint(terrain) {
    // Version 12 fixture: eight bytes per terrain vertex; byte 4 holds the ground tile and flags.
    if (terrain.toString('ascii', 0, 4) !== 'W3E!' || terrain.readUInt32LE(4) !== 12)
        throw Error('Unexpected terrain version.');
    const paletteSize = terrain.readUInt32LE(13);
    const cliffCountAt = 17 + 4 * paletteSize;
    const layout = cliffCountAt + 4 + 4 * terrain.readUInt32LE(cliffCountAt);
    const width = terrain.readUInt32LE(layout), height = terrain.readUInt32LE(layout + 4);
    const originX = terrain.readFloatLE(layout + 8), originY = terrain.readFloatLE(layout + 12);
    const start = layout + 16;
    if (terrain.length !== start + 8 * width * height || paletteSize > 16)
        throw Error('Unexpected terrain layout.');
    const palette = Array.from({length: paletteSize}, (_, i) => terrain.toString('ascii', 17 + 4 * i, 21 + 4 * i));
    const rock = palette.indexOf('Lrok'), grass = palette.indexOf('Lgrs');
    if (rock < 0 || grass < 0) throw Error('Missing Lordaeron Rock or Grass texture.');
    const point = /^local churnX, churnY = (-?\d+), (-?\d+)$/m.exec(script);
    if (!point) throw Error('Could not locate the churn point in the Lua source.');
    const col = (Number(point[1]) - originX) / 128, row = (Number(point[2]) - originY) / 128;
    const radius = 3;
    if (![col, row].every(Number.isInteger) || col < radius || row < radius || col + radius >= width || row + radius >= height)
        throw Error('Marker must fit inside the terrain.');
    for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
            if (dx === 0 || dy === 0) continue; // Leave a dirt cross centered exactly on the spawn.
            const at = start + 8 * ((row + dy) * width + col + dx) + 4;
            const tile = (dx < 0) === (dy < 0) ? rock : grass;
            terrain[at] = (terrain[at] & 0xf0) | tile;
        }
    }
    return terrain;
}

function twoPlayerInfo(info) {
    // Offsets are for the repository's version-39 fixture, before replacing the map title.
    const flags = 0x84, players = 0x113, first = players + 4, forces = 0x14f;
    const nameEnd = info.indexOf(0, 28);
    if (info.length !== 375 || info.readUInt32LE(0) !== 39 || info.toString('utf8', 28, nameEnd) !== 'TRIGSTR_001' ||
        info.readUInt32LE(flags) !== 0x9c10 || info.readUInt32LE(players) !== 1 || info.readUInt32LE(first) !== 0 ||
        info.readUInt32LE(first + 4) !== 1 || info.toString('utf8', first + 20, first + 31) !== 'TRIGSTR_005' ||
        info.readUInt32LE(forces) !== 1 || info.readUInt32LE(forces + 8) !== 0xffffffff)
        throw Error('Unexpected version-39 map template.');
    const computer = Buffer.from(info.subarray(first, forces));
    computer.writeUInt32LE(1, 0); // Player 2 (zero-based ID).
    computer.writeUInt32LE(2, 4); // Computer controller.
    computer.writeUInt32LE(1, 16); // Fixed start.
    const controlName = Buffer.from('Player 2\0');
    const controlStart = computer.indexOf(0, 20) + 1;
    computer.writeFloatLE(-2176, controlStart);
    computer.writeFloatLE(-1792, controlStart + 4);
    info.writeUInt32LE(0x9c70, flags); // Fixed player settings and custom forces.
    info.writeUInt32LE(2, players);
    info.writeUInt32LE(1, first + 16);
    info.writeFloatLE(0, first + 32);
    info.writeFloatLE(0, first + 36);
    info.writeUInt32LE(3, forces + 8); // Both players in the template's single force.
    return Buffer.concat([info.subarray(0, 28), Buffer.from(title + '\0'), info.subarray(nameEnd + 1, forces),
        computer.subarray(0, 20), controlName, computer.subarray(controlStart), info.subarray(forces)]);
}
