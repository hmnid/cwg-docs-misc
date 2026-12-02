class Inconclusive extends Error {}

function evaluate(events) {
    const results = [];
    const snapshots = new Map(events.map(event => [`${event.caseId}/${event.step}`, event]));
    const test = (id, name, run) => {
        try {
            const get = step => {
                const event = snapshots.get(`${id}/${step}`);
                if (!event) throw new Inconclusive(`Missing checkpoint: ${step}.`);
                return event.snap;
            };
            const facts = step => snapshots.get(`${id}/${step}`)?.facts;
            results.push({id, name, status: 'PASS', detail: run(get, facts)});
        } catch (error) {
            results.push({id, name, status: error instanceof Inconclusive ? 'INCONCLUSIVE' : 'FAIL', detail: error.message});
        }
    };

    test('CS-01', 'Create or join', get => {
        const first = oneNewSpot(get('join-base'), get('first'));
        const near = get('near'), far = get('far');
        expect(near.count === get('first').count && spot(near, first.id).members.length === 2, 'Nearby hostile did not join the original spot.');
        expect(newSpots(near, far).length === 1 && spot(far, first.id).members.length === 2, 'Distant hostile did not start its own spot.');
        const other = base(get('owner-base'));
        expect(get('other-owner').count === other.count && occupied(get('other-owner')).length === 0, 'The different-owner control acquired a spot.');
        return 'Nearby joined, distant created, other owner did not join.';
    });

    test('CS-02', 'Range bracket', get => {
        const below = rangeTrial(get, 'below', 25.990);
        const equal = rangeTrial(get, 'equal', 26);
        const above = rangeTrial(get, 'above', 26.010);
        const observed = [below, equal, above].map(run => `${run.cells} cells ${run.verb}`).join('; ');
        expect(below.joined && equal.created && above.created, `Unexpected bracket: ${observed}.`);
        return `${observed} (sampled pathing origins).`;
    });
    test('CS-02', 'Closest candidate', get => {
        const before = get('best-two'), candidates = newSpots(base(get('best-base')), before);
        known(candidates.length === 2 && candidates.every(s => s.members.length === 1), 'Did not establish two one-member candidates.');
        const third = newMember(before, get('best-result'));
        const metrics = candidates.map(s => distance(position(s.members[0]), position(third.member)));
        known(metrics[0] < 26 && metrics[1] < metrics[0], 'Placements did not make the later spot the nearer in-range candidate.');
        expect(third.spot.id === candidates[1].id, 'The later, closer candidate was not selected.');
        return 'Later, closer spot selected over the first in-range spot.';
    });

    test('CS-03', 'First member’s current position', get => {
        for (const label of ['static', 'move']) {
            const two = get(`${label}-two`), first = twoInOne(get(`${label}-base`), two);
            const moved = label === 'move';
            const ready = moved ? get('move-ready') : two;
            const current = spot(ready, first.id);
            known(sameMembers(first, current), 'Movement changed native membership before the new spawn.');
            const third = newMember(ready, get(`${label}-result`));
            const origin = position(third.member);
            known((distance(position(current.members[0]), origin) > 26) === moved &&
                distance(position(current.members[1]), origin) < 26 && distance(position(first.members[0]), origin) < 26,
                'The placement did not separate current position from the stationary member and original spawn.');
            expect((third.spot.id !== first.id) === moved, `Unexpected admission in the ${label} case.`);
        }
        return 'Only moving slot 0 made the same spawn miss the spot.';
    });

    test('CS-04', 'Twelve-member capacity', get => {
        for (const label of ['overflow', 'alternative', 'anchor-capacity']) {
            const before = get(`${label}-full`), after = get(`${label}-result`);
            const candidates = newSpots(base(get(`${label}-base`)), before), full = candidates[0];
            const alternative = label === 'alternative';
            known(full?.members.length === 12 && candidates.length === (alternative ? 2 : 1), `The ${label} setup did not fill the spot.`);
            const extra = newMember(before, after);
            known(distance(position(full.members[0]), position(extra.member)) < 26, 'The extra member was not in range of the full spot.');
            expect(sameMembers(full, spot(after, full.id)), 'The full spot changed when the next unit arrived.');
            if (alternative) {
                const spare = candidates[1];
                known(spare.members.length === 1 && distance(position(spare.members[0]), position(extra.member)) < 26,
                    'The spare candidate was not in range.');
                expect(extra.spot.id === spare.id && after.count === before.count, 'The next unit did not join the spare spot.');
            } else expect(newSpots(before, after).some(s => s.id === extra.spot.id), 'The next unit did not start its own spot.');
        }
        return 'The 13th unit overflowed or picked the spare spot; an anchor used a normal slot.';
    });

    test('CS-05', 'Slot reuse and empty retention', get => {
        const first = twoInOne(get('vacancy-base'), get('two'));
        const hole = spot(get('hole'), first.id), refilled = spot(get('refilled'), first.id), empty = get('empty');
        expect(hole.members.length === 1 && sameMember(hole.members[0], first.members[1]), 'The surviving member did not remain in slot 1.');
        expect(refilled.members[0]?.slot === 0 && !sameMember(refilled.members[0], first.members[0]) && sameMember(refilled.members[1], first.members[1]),
            'The replacement did not reuse the earlier slot.');
        expect(spot(empty, first.id).members.length === 0, 'The old spot was not retained as an empty record.');
        const next = newMember(empty, get('after-empty'));
        expect(newSpots(empty, get('after-empty')).some(s => s.id === next.spot.id), 'Spawn did not create a new spot after emptying.');
        return 'Slot 0 was reused; empty record remained but was not selected.';
    });

    test('CS-06', 'Late versus slot-0 anchor', get => {
        for (const label of ['late', 'early']) {
            const first = twoInOne(get(`${label}-base`), get(`${label}-two`));
            const anchor = first.members[label === 'early' ? 0 : 1];
            const alone = spot(get(`${label}-anchor-only`), first.id);
            expect(alone.members.length === 1 && sameMember(alone.members[0], anchor), 'The anchor did not retain its original physical slot.');
            const refilled = spot(get(`${label}-refilled`), first.id);
            expect(refilled.members.length === 2 && sameMember(refilled.members.find(m => m.slot === anchor.slot), anchor), 'The new creep did not fill the other slot.');
            const before = get(`${label}-moved`), current = spot(before, first.id), after = get(`${label}-result`);
            known(sameMembers(current, refilled), 'Moving the ordinary creep changed membership.');
            const third = newMember(before, after);
            known(distance(position(current.members.find(m => m.slot === anchor.slot)), position(third.member)) < 26 &&
                distance(position(current.members.find(m => m.slot !== anchor.slot)), position(third.member)) > 26,
                'Anchor and wandering member were not on opposite sides of the distance threshold.');
            expect((third.spot.id === first.id) === (label === 'early'), `Unexpected result for the ${label} anchor.`);
        }
        return 'The verified slot-0 anchor stayed first and admitted the new creep; the late anchor did not.';
    });

    test('CS-07', 'Death and same-unit resurrection', (get, facts) => {
        const original = oneNewSpot(get('revive-base'), get('alive')), unit = original.members[0];
        known(unit.type !== null, 'The original member identity did not resolve.');
        const killed = get('post-kill'), ready = get('cast-ready'), after = get('after-cast');
        const caster = oneNewSpot(killed, ready);
        known(spot(ready, original.id).members.length === 0, 'The original spot was not empty before the order.');
        const corpse = facts('cast-ready'), result = facts('after-cast');
        const membership = `Original spot #${original.id}. Post-kill: ${describeMembership(killed, unit)}; before cast: ${describeMembership(ready, unit)}. Caster added spot #${caster.id}.`;
        const diagnosis = reviveDiagnostics(corpse, result);
        known(corpse?.exists === 1 && corpse.dead === 1 && corpse['life-milli'] <= 405 &&
            result?.['order-accepted'] === 1 && result['spell-effect'] === 1 && result['same-handle'] === 1 &&
            result.exists === 1 && result.dead === 0 && result['life-milli'] > 405,
        `${membership} No confirmed same-unit resurrection. ${diagnosis}`);
        expect(!spot(after, original.id).members.some(member => sameIdentity(member, unit)), 'The revived unit returned to its original empty spot.');
        const joined = findMembership(after, unit);
        expect(joined, 'The revived birth pair did not appear in any creep spot.');
        known(joined.member.type !== null, 'The revived birth pair is present but unresolved.');
        return `${membership} After same-handle resurrection: spot #${joined.spot.id} slot ${joined.member.slot}; spot count ${ready.count} → ${after.count}. ${diagnosis}`;
    });
    test('CS-07', 'Fresh replacement control', get => {
        const first = oneNewSpot(get('replacement-base'), get('replace-alive')), removed = get('replace-removed'), after = get('replace-new');
        expect(spot(removed, first.id).members.length === 0, 'The original removal did not leave an empty spot.');
        const next = newMember(removed, after);
        expect(!sameIdentity(next.member, first.members[0]) && newSpots(removed, after).some(s => s.id === next.spot.id),
            'The replacement was not a fresh identity in a new spot.');
        return 'A fresh identity was observed in a new spot.';
    });
    return results;
}

function report(events, results, failure) {
    const text = ['# Creep-spot mechanics — synthetic map', '', 'Target: Warcraft III x64 3.0.1.24371. Coordinates below are native pathing cells.', ''];
    if (failure) text.push(`**Run incomplete:** ${markdown(failure)}`, '');
    text.push('| Case | Check | Result | Observation |', '|---|---|---|---|');
    for (const row of results) text.push(`| ${row.id} | ${row.name} | **${row.status}** | ${markdown(row.detail)} |`);
    text.push('', '## Checkpoint membership', '');
    for (const {sequence, caseId, step, snap, facts} of events) {
        const empty = snap.spots.filter(s => s.members.length === 0).map(s => `#${s.id}`);
        text.push(`<details><summary>${sequence}. ${caseId} ${step} — ${snap.count} spots</summary>`, '');
        text.push(`Empty spots (${empty.length}): ${empty.join(', ') || 'none'}.`, '');
        if (facts) text.push(`Map observations: ${Object.entries(facts).map(([key, value]) => `${key}=${value}`).join(', ')}.`, '');
        for (const s of occupied(snap)) {
            const members = s.members.map(m => `${m.slot}: ${m.type || 'unresolved'} ${m.index}/${m.birth} @ ${coordinate(m)}`);
            text.push(`- #${s.id}: ${members.join('; ')}`);
        }
        text.push('', '</details>', '');
    }
    return text.join('\n');
}

function base(snap) {
    known(occupied(snap).length === 0, 'The arena baseline had competing members.');
    return snap;
}
function oneNewSpot(before, after) {
    const created = newSpots(base(before), after);
    known(created.length === 1 && created[0].members.length === 1, 'Did not establish a new single-member spot.');
    return created[0];
}
function twoInOne(before, after) {
    const created = newSpots(base(before), after);
    known(created.length === 1 && created[0].members.map(m => m.slot).join(',') === '0,1', 'Did not establish a spot with members in slots 0 and 1.');
    return created[0];
}
function spot(snap, id) {
    const found = snap.spots.find(s => s.id === id);
    expect(found, `Spot #${id} disappeared.`);
    return found;
}
function occupied(snap) { return snap.spots.filter(s => s.members.length); }
function newSpots(before, after) { return after.spots.filter(s => !before.spots.some(old => old.id === s.id)); }
function sameIdentity(a, b) { return !!a && !!b && a.index === b.index && a.birth === b.birth; }
function sameMember(a, b) { return sameIdentity(a, b) && a.slot === b.slot; }
function sameMembers(a, b) { return a.members.length === b.members.length && a.members.every((m, i) => sameMember(m, b.members[i])); }
function newMember(before, after) {
    const old = before.spots.flatMap(s => s.members);
    const added = after.spots.flatMap(s => s.members.filter(m => !old.some(a => sameIdentity(a, m))).map(member => ({member, spot: s})));
    known(added.length === 1 && added[0].member.type !== null, 'Did not observe exactly one new resolved member.');
    return added[0];
}
function position(m) {
    known(m && m.type !== null && Number.isFinite(m.x) && Number.isFinite(m.y), 'A required member position did not resolve.');
    return m;
}
function rangeTrial(get, label, target) {
    const before = get(`${label}-first`), first = oneNewSpot(get(`${label}-base`), before);
    known(before.distanceSquared === 676, 'The native threshold is not 676.');
    const after = get(`${label}-result`), second = newMember(before, after);
    const measured = distance(position(first.members[0]), position(second.member));
    const cells = measured.toFixed(3);
    // Fractional world positions can snap; the axis-aligned 26-cell fixture should be exact.
    const tolerance = target === 26 ? 0 : 0.008;
    known(Math.abs(measured - target) <= tolerance, `Expected ${target.toFixed(3)} cells; measured ${cells}.`);
    const joined = second.spot.id === first.id;
    const created = newSpots(before, after).some(s => s.id === second.spot.id);
    return {cells, joined, created, verb: joined ? 'joined' : created ? 'created a spot' : 'joined a different existing spot'};
}
function distance(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
function coordinate(m) { return Number.isFinite(m.x) && Number.isFinite(m.y) ? `(${m.x.toFixed(2)}, ${m.y.toFixed(2)})` : 'unknown'; }
function findMembership(snap, unit) {
    for (const spot of snap.spots) {
        const member = spot.members.find(m => sameIdentity(m, unit));
        if (member) return {spot, member};
    }
    return null;
}
function describeMembership(snap, unit) {
    const found = findMembership(snap, unit);
    if (!found) return 'original birth pair absent';
    const {spot, member} = found;
    return `spot #${spot.id} slot ${member.slot}${member.type ? '' : ' (unresolved reference)'}`;
}
function reviveDiagnostics(ready, after) {
    const flag = value => value === 1 ? 'yes' : value === 0 ? 'no' : 'unknown';
    const hp = value => Number.isFinite(value) ? (value / 1000).toFixed(3) : 'unknown';
    return `Corpse exists: ${flag(ready?.exists)}, dead: ${flag(ready?.dead)}, raisable: ${flag(ready?.raisable)}, HP: ${hp(ready?.['life-milli'])}. ` +
        `Ability level: ${ready?.['ability-level'] ?? 'unknown'}, mana: ${ready?.mana ?? 'unknown'}. ` +
        `Order accepted: ${flag(after?.['order-accepted'])}, spell effect: ${flag(after?.['spell-effect'])}. ` +
        `Afterward same handle: ${flag(after?.['same-handle'])}, dead: ${flag(after?.dead)}, HP: ${hp(after?.['life-milli'])}.`;
}
function expect(value, message) { if (!value) throw Error(message); }
function known(value, message) { if (!value) throw new Inconclusive(message); }
function markdown(text) { return String(text).replaceAll('|', '\\|').replace(/[\r\n]+/g, ' '); }

module.exports = {evaluate, report};
