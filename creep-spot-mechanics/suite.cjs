const fs = require('node:fs');
const path = require('node:path');
const {randomBytes} = require('node:crypto');
const {execFileSync, spawn} = require('node:child_process');
const {createInterface} = require('node:readline');
const {setTimeout: sleep} = require('node:timers/promises');
const {runOptions, launchGame, startAutoContinue, findWarcraft, documents, packMap, publish} = require('../preloader-handshake/smoke.cjs');
const {evaluate, report} = require('./verdicts.cjs');

const output = path.join(__dirname, 'build');
const mapName = 'CreepSpotMechanics.w3x';
const probeName = 'CreepSpotProbe.exe';

async function main() {
    const [mode, ...args] = process.argv.slice(2);
    if (mode === 'build' && !args.length) return build();
    if (mode === 'run') return run(runOptions(args));
    throw Error('Usage: node suite.cjs build | run [--no-auto-continue] [--no-kill] [--focus-pause]');
}

function build() {
    const id = randomBytes(12).toString('hex');
    const dir = path.join(output, id);
    fs.mkdirSync(output, {recursive: true});
    fs.mkdirSync(dir);
    const csc = path.join(process.env.SystemRoot || 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
    if (!fs.existsSync(csc)) throw Error('Requires the Windows x64 .NET Framework C# compiler.');
    execFileSync(csc, ['/nologo', '/platform:x64', '/r:System.Web.Extensions.dll', `/out:${path.join(dir, probeName)}`,
        path.join(__dirname, 'CreepSpotProbe.cs')], {stdio: 'inherit', windowsHide: true, timeout: 30000});
    const template = path.join(__dirname, '../crash-on-load-setvisible/lua-example/HideAndSpawnLua.w3x');
    const source = fs.readFileSync(path.join(__dirname, 'suite.lua'), 'utf8');
    const script = source.replaceAll('@RUN_ID@', id).replaceAll('@RUN_TAG@', String(tag(id)));
    packMap(template, path.join(dir, mapName), script, 'Creep Spot Mechanics');
    fs.writeFileSync(path.join(output, 'latest.json'), JSON.stringify({id}) + '\n');
    console.log(`Built ${path.join(dir, mapName)}`);
}

async function run(options) {
    if (process.platform !== 'win32') throw Error('Windows required.');
    const manifest = path.join(output, 'latest.json');
    if (!fs.existsSync(manifest)) throw Error('Run npm run build first.');
    const {id} = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    if (!/^[a-f0-9]{24}$/.test(id)) throw Error('Invalid run manifest.');
    const dir = path.join(output, id), exe = findWarcraft();
    const map = path.join(dir, mapName), binary = path.join(dir, probeName);
    fs.accessSync(map, fs.constants.R_OK);
    fs.accessSync(binary, fs.constants.R_OK);
    const data = process.env.WC3_CUSTOM_MAP_DATA || path.join(documents(), 'Warcraft III', 'CustomMapData');
    if (!fs.statSync(data).isDirectory()) throw Error('Expected an existing CustomMapData folder.');
    const root = path.join(data, 'CreepSpotTest'), exchange = path.join(root, id);
    fs.mkdirSync(root, {recursive: true});
    if (fs.existsSync(exchange)) throw Error('Build already used; rebuild for a new run ID.');
    fs.mkdirSync(exchange);
    const events = [];
    let game, advance, probe, failure;
    try {
        game = await launchGame(exe, map, options);
        console.log(`Tracking disposable client PID ${game.pid}.`);
        if (options.autoContinue) advance = startAutoContinue(game, exe);
        let deadline = Date.now() + 180000;
        for (let sequence = 1; sequence <= 128; sequence++) {
            const event = await nextEvent(game, exchange, id, sequence, deadline);
            if (event === null) break;
            if (events.length === 0) {
                if (event.caseId !== 'CS-01' || event.step !== 'join-base') throw Error('Expected the in-map baseline marker.');
                if (advance) { advance.kill(); advance = null; }
                game.assertRunning();
                probe = openProbe(binary, game, exe);
                deadline = Date.now() + 120000;
            }
            const snap = await probe.snapshot();
            events.push({...event, snap});
            game.assertRunning();
            publish(exchange, tag(id), sequence);
            console.log(`${event.caseId} ${event.step}: ${snap.count} spots`);
            if (sequence === 128) throw Error('Checkpoint limit exceeded.');
        }
    } catch (error) {
        failure = error.message;
    } finally {
        if (advance) advance.kill();
        if (probe) probe.stop();
        if (game && options.kill) game.terminate();
    }
    const results = evaluate(events);
    const filename = path.join(dir, 'report.md');
    fs.writeFileSync(filename, report(events, results, failure), {flag: 'wx'});
    console.log(`Report: ${filename}`);
    if (failure || results.some(result => result.status === 'FAIL')) process.exitCode = 1;
    else if (results.some(result => result.status === 'INCONCLUSIVE')) process.exitCode = 2;
}

async function nextEvent(game, exchange, id, sequence, deadline) {
    const number = String(sequence).padStart(4, '0');
    while (Date.now() < deadline) {
        game.assertRunning();
        const failure = readMarker(exchange, 'error', id);
        if (failure) throw Error(`Map reported ${failure}.`);
        const payload = readMarker(exchange, `event-${number}`, id);
        if (payload) {
            const parsed = parseEvent(payload, sequence);
            if (!parsed) throw Error('Invalid checkpoint payload.');
            return parsed;
        }
        const done = readMarker(exchange, 'done', id);
        if (done) {
            if (done !== `DONE|${sequence - 1}` || sequence === 1) throw Error('Invalid final checkpoint count.');
            return null;
        }
        await sleep(50);
    }
    throw Error(`Timed out waiting for checkpoint ${number}.`);
}

function readMarker(exchange, name, id) {
    try {
        const file = path.join(exchange, name + '.pld');
        if (fs.statSync(file).size > 8192) throw Error('Oversized checkpoint marker.');
        const data = fs.readFileSync(file, 'utf8');
        if (data.length > 8192) throw Error('Oversized checkpoint marker.');
        if (!/\bendfunction\b/.test(data)) return null;
        const match = /\bCS1\|([a-f0-9]{24})\|([A-Za-z0-9|=,-]+)\|END\b/.exec(data);
        if (!match || match[1] !== id) throw Error('Invalid run marker.');
        return match[2];
    } catch (error) {
        if (error.code === 'ENOENT' || error.code === 'EBUSY') return null;
        throw error;
    }
}

function parseEvent(payload, sequence) {
    const match = /^(\d{4})\|(CS-0[1-7])\|([a-z0-9-]+)(?:\|([a-z0-9=,-]+))?$/.exec(payload);
    if (!match || +match[1] !== sequence) return null;
    const [, , caseId, step, diagnostics] = match;
    if (!diagnostics) return {sequence, caseId, step};
    if (caseId !== 'CS-07') return null;
    const entries = diagnostics.split(',').map(field => /^([a-z][a-z0-9-]*)=(-?\d+)$/.exec(field));
    if (entries.some(entry => !entry || !Number.isSafeInteger(+entry[2])) || new Set(entries.map(entry => entry[1])).size !== entries.length)
        return null;
    return {sequence, caseId, step, facts: Object.fromEntries(entries.map(entry => [entry[1], +entry[2]]))};
}

function openProbe(binary, game, executable) {
    const creation = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `(Get-Process -Id ${game.pid} -ErrorAction Stop).StartTime.ToFileTimeUtc()`],
    {encoding: 'utf8', windowsHide: true, timeout: 5000}).trim();
    game.assertRunning();
    if (!/^\d{17,19}$/.test(creation)) throw Error('Unable to identify the spawned process creation time.');
    const start = Number((BigInt(creation) - 116444736000000000n) / 10000n);
    if (start < game.launchTime - 100 || start > game.launchTime + 5000) throw Error('Unexpected process creation time.');
    const child = spawn(binary, [String(game.pid), creation, executable], {stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true});
    const lines = createInterface({input: child.stdout, crlfDelay: Infinity})[Symbol.asyncIterator]();
    let error = '';
    child.on('error', e => { error = e.message; });
    child.stdin.on('error', e => { if (!error) error = e.message; });
    child.stderr.on('data', bytes => { if (error.length < 4096) error += bytes; });
    return {
        async snapshot() {
            if (error) throw Error(error.trim());
            child.stdin.write('snapshot\n');
            let timeout;
            try {
                const result = await Promise.race([lines.next(), new Promise((_, reject) => {
                    timeout = setTimeout(() => reject(Error('Spot snapshot timed out.')), 5000);
                })]);
                if (result.done || error) throw Error(error.trim() || 'The spot probe exited.');
                const data = JSON.parse(result.value);
                if (data.count !== data.spots?.length) throw Error('Invalid probe snapshot.');
                return data;
            } finally { clearTimeout(timeout); }
        },
        stop() { child.stdin.end(); child.kill(); },
    };
}

function tag(id) { return parseInt(id.slice(0, 7), 16) + 1; }

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = {parseEvent};
