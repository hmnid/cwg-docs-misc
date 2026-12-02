const assert = require('node:assert/strict');
const test = require('node:test');
const {parseEvent} = require('./suite.cjs');
const {evaluate, report} = require('./verdicts.cjs');

test('binds each checkpoint to the requested sequence and supported case', () => {
    assert.deepEqual(parseEvent('0017|CS-03|move-ready', 17), {sequence: 17, caseId: 'CS-03', step: 'move-ready'});
    assert.equal(parseEvent('0016|CS-03|move-ready', 17), null);
    assert.equal(parseEvent('0017|CS-08|load-test', 17), null);
});

test('accepts numeric CS-07 evidence and rejects malformed or duplicated fields', () => {
    assert.deepEqual(parseEvent('0058|CS-07|corpse|dead=1,life-milli=-10', 58),
        {sequence: 58, caseId: 'CS-07', step: 'corpse', facts: {dead: 1, 'life-milli': -10}});
    assert.equal(parseEvent('0058|CS-07|corpse|dead=1,dead=0', 58), null);
    assert.equal(parseEvent('0058|CS-07|corpse|dead=yes', 58), null);
    assert.equal(parseEvent('0017|CS-03|move-ready|dead=1', 17), null);
});

test('a tight range bracket passes when the below case alone joins', () => {
    const equal = [spot(2, member(0, 1, 10)), spot(3, member(0, 3, 36))];

    const bracket = result(evaluate(rangeEvents(equal)), 'Range bracket');

    assert.equal(bracket.status, 'PASS');
    assert.match(bracket.detail, /25\.984 cells joined; 26\.000 cells created a spot; 26\.008 cells created a spot/);
});

test('a join at exactly 26 sampled cells fails the range bracket', () => {
    const equal = [spot(2, member(0, 1, 10), member(1, 3, 36))];

    const bracket = result(evaluate(rangeEvents(equal)), 'Range bracket');

    assert.equal(bracket.status, 'FAIL');
    assert.match(bracket.detail, /26\.000 cells joined/);
});

test('the stationary position control does not need a second ready checkpoint', () => {
    const first = member(0, 1, 10), second = member(1, 2, 13), moved = {...first, x: 46};
    const snapshots = [
        ['static-base'], ['static-two', spot(1, first, second)], ['static-result', spot(1, first, second, member(2, 3, 16))],
        ['move-base'], ['move-two', spot(2, first, second)], ['move-ready', spot(2, moved, second)],
        ['move-result', spot(2, moved, second), spot(3, member(0, 4, 16))],
    ];

    const position = result(evaluate(events('CS-03', snapshots)), 'First member’s current position');

    assert.equal(position.status, 'PASS');
});

test('distinguishes reusing a physical slot from compacting members', () => {
    const first = member(0, 1, 10), second = member(1, 2, 13);
    const snapshots = [
        ['vacancy-base'], ['two', spot(1, first, second)], ['hole', spot(1, second)],
        ['refilled', spot(1, member(0, 3, 10), second)], ['empty', spot(1)],
        ['after-empty', spot(1), spot(2, member(0, 4, 10))],
    ];

    const correct = evaluate(events('CS-05', snapshots));
    const compacted = snapshots.map(([step, ...spots]) => step === 'hole' ? [step, spot(1, {...second, slot: 0})] : [step, ...spots]);
    const incorrect = evaluate(events('CS-05', compacted));

    assert.equal(result(correct, 'Slot reuse and empty retention').status, 'PASS');
    assert.match(result(incorrect, 'Slot reuse and empty retention').detail, /did not remain in slot 1/);
});

for (const [id, slot] of [[2, 1], [3, 0]]) {
    test(`the original birth pair can join a different spot #${id}`, () => {
        const captured = revivalEvents(confirmedRevival(), id, member(slot, 1, 10));

        const observation = result(evaluate(captured), 'Death and same-unit resurrection');

        assert.equal(observation.status, 'PASS');
        assert.match(observation.detail, new RegExp(`After same-handle resurrection: spot #${id} slot ${slot}`));
    });
}

for (const [id, reason] of [[1, /returned to its original empty spot/], [null, /did not appear in any creep spot/]]) {
    test(`confirmed reincorporation fails with destination ${id ?? 'absent'}`, () => {
        const captured = revivalEvents(confirmedRevival(), id, member(0, 1, 10));

        const observation = result(evaluate(captured), 'Death and same-unit resurrection');

        assert.equal(observation.status, 'FAIL');
        assert.match(observation.detail, reason);
    });
}

test('an accepted order without a spell effect does not confirm resurrection', () => {
    const captured = revivalEvents({exists: 1, dead: 1, 'same-handle': 1, 'life-milli': 0,
        'order-accepted': 1, 'spell-effect': 0});

    const observation = result(evaluate(captured), 'Death and same-unit resurrection');

    assert.equal(observation.status, 'INCONCLUSIVE');
    assert.match(observation.detail, /No confirmed same-unit resurrection/);
    assert.match(observation.detail, /Order accepted: yes, spell effect: no/);
});

test('report preserves empty spots, physical slots and resolved coordinates', () => {
    const captured = events('CS-01', [['near', spot(1), spot(2, member(4, 1, 16))]]);

    const text = report(captured, []);

    assert.match(text, /Empty spots \(1\): #1/);
    assert.match(text, /#2: 4: ngno 1\/1001 @ \(16\.00, 10\.00\)/);
});

function rangeEvents(equal) {
    const first = member(0, 1, 10);
    return events('CS-02', [
        ['below-base'], ['below-first', spot(1, first)], ['below-result', spot(1, first, member(1, 2, 35.984375))],
        ['equal-base'], ['equal-first', spot(2, first)], ['equal-result', ...equal],
        ['above-base'], ['above-first', spot(4, first)], ['above-result', spot(4, first), spot(5, member(0, 4, 36.0078125))],
    ]);
}

function confirmedRevival() {
    return {exists: 1, dead: 0, 'same-handle': 1, 'life-milli': 240000, 'order-accepted': 1, 'spell-effect': 1};
}

function revivalEvents(after, destination, raised) {
    const corpse = member(0, 1, 10), caster = member(0, 2, 14);
    const final = [spot(1), spot(2, caster)];
    if (destination) {
        const members = final[destination - 1]?.members ?? [];
        final[destination - 1] = spot(destination, ...members, raised);
    }
    const snapshots = [
        ['revive-base'], ['alive', spot(1, corpse)], ['post-kill', spot(1)],
        ['cast-ready', spot(1), spot(2, caster)], ['after-cast', ...final],
    ];
    const facts = {'cast-ready': {exists: 1, dead: 1, raisable: 1, 'life-milli': 0, 'ability-level': 1, mana: 1000},
        'after-cast': after};
    return events('CS-07', snapshots).map(event => ({...event, facts: facts[event.step]}));
}

function result(results, name) { return results.find(entry => entry.name === name); }
function member(slot, index, x) { return {slot, index, birth: 1000 + index, x, y: 10, type: 'ngno'}; }
function spot(id, ...members) { return {id, members}; }
function events(caseId, snapshots) {
    return snapshots.map(([step, ...spots], i) => ({sequence: i + 1, caseId, step, snap: {count: spots.length, distanceSquared: 676, spots}}));
}
