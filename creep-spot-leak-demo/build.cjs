const fs = require('node:fs');
const path = require('node:path');
const {readFile, replaceFiles} = require('../mpqreader.cjs');

const template = path.join(__dirname, '../fixtures/lua-map-template.w3x');
const output = path.join(__dirname, 'build');
const map = path.join(output, 'Creep_Spot_Leak_Demo_V10.w3x');
const title = 'Creep Spot Leak Demo V10';
const script = fs.readFileSync(path.join(__dirname, 'war3map.lua'), 'utf8');

fs.mkdirSync(output, {recursive: true});
const info = twoPlayerInfo(readFile(template, 'war3map.w3i'));
const existing = fs.existsSync(map);
if (!existing) {
    replaceFiles(template, map, [
        {name: 'war3map.lua', data: Buffer.from(script)},
        {name: 'war3map.w3i', data: info},
    ], {dropAttributes: true});
}
if (!readFile(map, 'war3map.lua').equals(Buffer.from(script)) || !readFile(map, 'war3map.w3i').equals(info))
    throw Error(`Packed map differs from source. Remove the generated file before rebuilding: ${map}`);
console.log(`${existing ? 'Verified' : 'Built'} ${map}`);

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
