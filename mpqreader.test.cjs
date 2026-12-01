const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {readFile, replaceFiles} = require('./mpqreader.cjs');

const template = path.join(__dirname, 'crash-on-load-setvisible/lua-example/HideAndSpawnLua.w3x');

test('replaces Lua in a map copy and retains unrelated entries', t => {
    const output = temporaryMap(t);
    const original = fs.readFileSync(template);
    const terrain = readFile(template, 'war3map.w3e');
    const lua = Buffer.from('function main() end\n');

    replaceFiles(template, output, [{name: 'war3map.lua', data: lua}], {dropAttributes: true});

    assert.deepEqual(readFile(output, 'war3map.lua'), lua);
    assert.deepEqual(readFile(output, 'war3map.w3e'), terrain);
    assert.throws(() => readFile(output, '(attributes)'), /Missing archive entry/);
    assert.deepEqual(fs.readFileSync(template), original);
});

test('refuses to invalidate archive attributes without explicit permission', t => {
    const output = temporaryMap(t);
    const replacements = [{name: 'war3map.lua', data: Buffer.from('function main() end\n')}];

    assert.throws(() => replaceFiles(template, output, replacements), /MPQ attributes/);
    assert.equal(fs.existsSync(output), false);
});

function temporaryMap(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mpqreader-test-'));
    t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
    return path.join(dir, 'test.w3x');
}
