const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const test = require('node:test');
const {launchGame, runOptions} = require('./smoke.cjs');

test('tracks the original child PID even if the child object changes', async () => {
    const child = mockChild(1234);
    const launched = launchGame('Warcraft III.exe', 'test.w3x', {start: () => child});
    child.emit('spawn');
    const game = await launched;
    child.pid = 5678;
    child.emit('exit', 0, null);
    assert.equal(game.pid, 1234);
    assert.throws(() => game.assertRunning(), /PID 1234 exited.*\(0\)/);
});

test('tracks exit by signal', async () => {
    const child = mockChild(1234);
    const launched = launchGame('Warcraft III.exe', 'test.w3x', {start: () => child});
    child.emit('spawn');
    const game = await launched;
    child.emit('exit', null, 'SIGTERM');
    assert.throws(() => game.assertRunning(), /SIGTERM/);
});

test('does not bind if spawn fails', async () => {
    const child = mockChild(undefined);
    const launched = launchGame('Warcraft III.exe', 'test.w3x', {start: () => child});
    child.emit('error', Error('spawn failed'));
    await assert.rejects(launched, /spawn failed/);
});

test('auto-continue and termination are on unless individually opted out', () => {
    assert.deepEqual(runOptions([]), {autoContinue: true, kill: true, noFocusPause: true});
    assert.deepEqual(runOptions(['--no-auto-continue']), {autoContinue: false, kill: true, noFocusPause: true});
    assert.deepEqual(runOptions(['--no-kill']), {autoContinue: true, kill: false, noFocusPause: true});
    assert.deepEqual(runOptions(['--focus-pause']), {autoContinue: true, kill: true, noFocusPause: false});
    assert.throws(() => runOptions(['--typo']), /Unknown run option/);
});

for (const [options, expected] of [[[], true], [['--focus-pause'], false]]) {
    test(`passes -nowfpause to Warcraft: ${expected}`, async () => {
        const child = mockChild(1234);
        let args;
        const start = (_, argv) => { args = argv; return child; };
        const launched = launchGame('Warcraft III.exe', 'test.w3x', {...runOptions(options), start});
        child.emit('spawn');
        await launched;
        assert.equal(args.includes('-nowfpause'), expected);
    });
}

test('termination uses only the original child and skips an exited child', async () => {
    const child = mockChild(1234);
    let calls = 0;
    child.kill = () => { calls++; return true; };
    const launched = launchGame('Warcraft III.exe', 'test.w3x', {start: () => child});
    child.emit('spawn');
    const game = await launched;
    const requested = game.terminate();
    child.emit('exit', 0, null);
    const repeated = game.terminate();
    assert.equal(requested, true);
    assert.equal(repeated, false);
    assert.equal(calls, 1);
});

function mockChild(pid) {
    return Object.assign(new EventEmitter(), {pid, unref() {}});
}
