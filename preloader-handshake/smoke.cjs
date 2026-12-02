const fs = require('node:fs');
const path = require('node:path');
const {randomBytes} = require('node:crypto');
const {execFileSync, spawn} = require('node:child_process');
const {setTimeout: sleep} = require('node:timers/promises');
const {readFile, replaceFiles} = require('../mpqreader.cjs');

const buildDir = path.join(__dirname, 'build');
const mapName = 'PreloaderHandshakeSmoke.w3x';
const eventNames = ['miss-observed', 'passed', 'not-initially-missing', 'ack-timeout'];

async function main() {
    const [mode, ...rest] = process.argv.slice(2);
    if (mode === 'build' && !rest.length) return build();
    if (mode === 'run') return run(runOptions(rest));
    throw Error('Usage: node smoke.cjs build | run [--no-auto-continue] [--no-kill] [--focus-pause]');
}

function runOptions(args) {
    const allowed = ['--no-auto-continue', '--no-kill', '--focus-pause'];
    for (const arg of args) {
        if (!allowed.includes(arg)) throw Error(`Unknown run option: ${arg}`);
    }
    return {autoContinue: !args.includes('--no-auto-continue'), kill: !args.includes('--no-kill'),
        noFocusPause: !args.includes('--focus-pause')};
}

function build() {
    const template = path.join(__dirname, '../crash-on-load-setvisible/lua-example/HideAndSpawnLua.w3x');
    const id = randomBytes(12).toString('hex');
    const tag = parseInt(id.slice(0, 7), 16) + 1;
    const script = fs.readFileSync(path.join(__dirname, 'preload-smoke.lua'), 'utf8')
        .replaceAll('@RUN_ID@', id).replaceAll('@RUN_TAG@', String(tag));
    fs.mkdirSync(buildDir, {recursive: true});
    const runDir = path.join(buildDir, id);
    fs.mkdirSync(runDir);
    const map = path.join(runDir, mapName);
    packMap(template, map, script, 'Preloader Handshake Smoke');
    fs.writeFileSync(path.join(buildDir, 'latest.json'), JSON.stringify({id, tag}) + '\n');
    console.log(`Built ${map}\nRun it with: npm run run`);
}

function packMap(template, map, script, title) {
    const info = readFile(template, 'war3map.w3i');
    const end = info.indexOf(0, 28);
    if (info.readUInt32LE(0) !== 39 || end < 28 || info.toString('utf8', 28, end) !== 'TRIGSTR_001')
        throw Error('Unexpected map template');
    const renamed = Buffer.concat([info.subarray(0, 28), Buffer.from(title + '\0'), info.subarray(end + 1)]);
    replaceFiles(template, map, [
        {name: 'war3map.lua', data: Buffer.from(script)},
        {name: 'war3map.w3i', data: renamed},
    ], {dropAttributes: true});
}

async function run(options) {
    if (process.platform !== 'win32') throw Error('Warcraft launch requires Windows.');
    const latest = path.join(buildDir, 'latest.json');
    if (!fs.existsSync(latest)) throw Error('Run npm run build first.');
    const {id, tag} = JSON.parse(fs.readFileSync(latest, 'utf8'));
    if (!/^[a-f0-9]{24}$/.test(id) || tag !== parseInt(id.slice(0, 7), 16) + 1) throw Error('Invalid build manifest.');
    const runDir = path.join(buildDir, id);
    const map = path.join(runDir, mapName);
    if (!fs.existsSync(map)) throw Error('Built map is missing. Run npm run build.');
    const exe = findWarcraft();
    const dataDir = process.env.WC3_CUSTOM_MAP_DATA || path.join(documents(), 'Warcraft III', 'CustomMapData');
    if (!fs.statSync(dataDir).isDirectory()) throw Error('CustomMapData is not a directory.');
    const root = path.join(dataDir, 'PreloaderHandshake');
    fs.mkdirSync(root, {recursive: true});
    const exchange = path.join(root, id);
    if (fs.existsSync(exchange)) throw Error('This build ID was already used. Run npm run build for a fresh ID.');
    fs.mkdirSync(exchange);
    const seen = new Set();
    let outcome, game, advance;
    try {
        game = await launchGame(exe, map, options);
        if (options.autoContinue) advance = startAutoContinue(game, exe);
        console.log(`Tracking Warcraft PID ${game.pid}; waiting for Lua events under ${exchange}`);
        let deadline = Date.now() + 180000;
        while (Date.now() < deadline) {
            game.assertRunning();
            for (const event of eventNames) {
                if (seen.has(event) || !readEvent(exchange, id, event)) continue;
                seen.add(event);
                console.log(event);
                if (event === 'miss-observed') {
                    const timeoutEvent = path.join(exchange, 'ack-timeout.pld');
                    if (fs.existsSync(timeoutEvent)) throw Error('Map finished polling before the reply could be published.');
                    if (advance) advance.kill();
                    publish(exchange, tag);
                    deadline = Date.now() + 30000;
                }
                if (event === 'ack-timeout' || event === 'not-initially-missing') throw Error(`Lua reported ${event}.`);
            }
            if (seen.has('passed')) {
                if (!seen.has('miss-observed')) throw Error('Missing the initial checkpoint.');
                outcome = 'PASS';
                break;
            }
            await sleep(100);
        }
        if (!outcome) throw Error('Timed out waiting for a complete smoke-test result.');
    } catch (error) {
        outcome = `FAIL — ${error.message}`;
        throw error;
    } finally {
        if (advance) advance.kill();
        if (game && options.kill) {
            if (game.terminate()) console.log(`Requested termination of test PID ${game.pid}.`);
            else console.log(`Test PID ${game.pid} already exited or could not be terminated.`);
        }
        const report = path.join(runDir, 'report.md');
        fs.writeFileSync(report, `# Preloader smoke test\n\n${outcome}\n\nEvents: ${[...seen].join(', ') || 'none'}\n`, {flag: 'wx'});
        console.log(`Report: ${report}`);
    }
}

function launchGame(exe, map, {noFocusPause = true, start = spawn} = {}) {
    const args = ['-launch', '-editor', '-loadfile', map, '-mapdiff', '1', '-testmapprofile', 'WorldEdit', '-fixedseed', '1'];
    if (noFocusPause) args.push('-nowfpause');
    return new Promise((resolve, reject) => {
        const launchTime = Date.now();
        const child = start(exe, args, {cwd: path.dirname(exe), stdio: 'ignore', detached: true});
        let error, exit;
        child.once('error', cause => { error = cause; reject(cause); });
        child.once('exit', (code, signal) => { exit = signal ?? code ?? 'unknown status'; });
        child.once('spawn', () => {
            const pid = child.pid;
            if (!Number.isInteger(pid) || pid <= 0) return reject(Error('Warcraft spawned without a valid PID.'));
            child.unref();
            // The child handle identifies the original process even if Windows later reuses its PID.
            resolve({pid, launchTime, assertRunning() {
                if (error) throw error;
                if (exit !== undefined) throw Error(`Warcraft PID ${pid} exited before the smoke test completed (${exit}).`);
            }, terminate() {
                return exit === undefined && child.kill();
            }});
        });
    });
}

function startAutoContinue(game, executable) {
    const helper = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', path.join(__dirname, 'auto-continue.ps1'),
        '-TargetId', String(game.pid), '-LaunchUnixMs', String(game.launchTime), '-Executable', executable],
    {windowsHide: true, stdio: 'ignore'});
    const warn = () => console.warn('Auto-continue unavailable. Press a key in the test window if it is waiting.');
    helper.once('error', warn);
    helper.once('exit', code => { if (code) warn(); });
    return helper;
}

function readEvent(exchange, id, event) {
    const file = path.join(exchange, event + '.pld');
    try {
        if (fs.statSync(file).size > 8192) throw Error(`Oversized event: ${event}`);
        const text = fs.readFileSync(file, 'utf8');
        const marker = `PH1|${id}|${event}|END`;
        const at = text.indexOf(marker);
        return at >= 0 && /\b(?:endfunction|end)\b/.test(text.slice(at + marker.length));
    } catch (error) {
        if (error.code === 'ENOENT' || error.code === 'EBUSY') return false;
        throw error;
    }
}

function publish(exchange, tag, sequence = 1) {
    if (!Number.isInteger(sequence) || sequence < 1 || sequence > 9999) throw Error('Invalid checkpoint number.');
    const file = path.join(exchange, `ack-${String(sequence).padStart(4, '0')}.pld`);
    const temporary = file + '.tmp';
    const jass = [
        'function PreloadFiles takes nothing returns nothing',
        `    call SetPlayerTechMaxAllowed(Player(27), 1210001, ${tag})`,
        'endfunction', '',
    ].join('\r\n');
    fs.writeFileSync(temporary, jass, {flag: 'wx'});
    try { fs.linkSync(temporary, file); }
    finally { fs.unlinkSync(temporary); }
}

function documents() {
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        "[Console]::OutputEncoding = [Text.Encoding]::UTF8; [Environment]::GetFolderPath('MyDocuments')"],
        {encoding: 'utf8', timeout: 10000, windowsHide: true}).trim();
}

function findWarcraft() {
    const candidates = [process.env.WC3_EXE, ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles]
        .filter(Boolean).map(root => path.join(root, 'Warcraft III', '_retail_', 'x86_64', 'Warcraft III.exe'))];
    const found = candidates.find(file => file && fs.existsSync(file));
    if (!found) throw Error('Warcraft III not found; set WC3_EXE.');
    return path.resolve(found);
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = {launchGame, runOptions, startAutoContinue, packMap, publish, documents, findWarcraft};
