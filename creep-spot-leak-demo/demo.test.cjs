const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const {lua, lauxlib, lualib, to_luastring, to_jsstring} = require('fengari');
const {readFile} = require('../mpqreader.cjs');

const map = path.join(__dirname, 'build', 'Creep_Spot_Leak_Demo_V23_No_Fog.w3x');
const packed = readFile(map, 'war3map.lua').toString('utf8');

test('packed demo spawns the requested footman and 100 independently respawning creeps', () => {
    assert.equal(packed, fs.readFileSync(path.join(__dirname, 'war3map.lua'), 'utf8'));
    run(`
        main()
        assert(#created == 1 and death == nil)
        local man = created[1]
        assert(man.owner == 0 and man.type == 'hfoo' and man.max == 1000000 and man.life == man.max)
        assert(man.armor == 1000 and man.base + man.dice * man.sides == 100)
        runChat('-player2 1')
        local gnoll = created[3]
        for i = 3, 102 do assert(created[i].owner == 12 and created[i].type == 'ngno') end
        killed = gnoll
        death.action()
        assert(#created == 102 and pending.delay == 3 and not pending.repeating)
        fireTimer()
        assert(#created == 103 and gnoll.removed and created[103].owner == 12)
        assert(gnoll.x == created[103].x and gnoll.y == created[103].y)
    `);
});

for (const [command, owner] of [['neutral', 12], ['player2', 1]]) {
    test(`${command} defaults to 50,000 pairs when no number is given`, () => {
        run(`
            main()
            runChat('-${command}')
            assert(job.total == 50000 and job.done == 10 and job.owner == ${owner})
        `);
    });

    test(`${command} creates and removes 25 units in chunks of 10, 10, and 5`, () => {
        run(`
            main()
            runChat('-${command} 25')
            assert(#created == 11 and pending.delay == 0.005 and not pending.repeating and death == nil)
            fireTimer()
            assert(#created == 21 and pending.delay == 0.005 and not pending.repeating and death == nil)
            fireTimer()
            assert(#created == 126 and pending == nil)
            for i = 2, 26 do
                local u = created[i]
                assert(u.owner == ${owner} and u.x == -2176 and u.y == -1792 and u.type == 'ngno' and u.removed)
            end
            for i = 27, 126 do
                local u = created[i]
                assert(u.owner == 12 and u.x > 0 and u.type == 'ngno' and not u.removed)
            end
        `);
    });
}

test('anchor starts before the first Neutral Hostile pair at the exact churn point and stays after the run', () => {
    run(`
        main()
        runChat('-anchor 25')
        local anchor = created[2]
        local first = created[3]
        assert(#created == 12 and pending.delay == 0.005)
        assert(anchor.shown == false and first.shown == nil and first.previousUnitWasHidden)
        fireTimer()
        assert(#created == 22 and pending.delay == 0.005)
        fireTimer()
        assert(anchor.type == 'ngno' and anchor.owner == 12)
        assert(anchor.x == first.x and anchor.y == first.y)
        assert(anchor.alpha == 0 and not anchor.pathing and anchor.invulnerable and anchor.paused)
        assert(table.concat(anchor.scale, ',') == '0.001,0.001,0.001' and first.scale == nil)
        assert(not anchor.removed and pending == nil)
        assert(#created == 127)
        for i = 3, 27 do
            local u = created[i]
            assert(u.owner == 12 and u.x == anchor.x and u.y == anchor.y and u.removed)
        end
        assert(table.concat(messages, '\\n'):find('Finished anchor: 25/25 pairs.', 1, true))
    `);
});

test('invalid or concurrent anchor commands do not place a unit', () => {
    run(`
        main()
        runChat('-anchor 0')
        assert(#created == 1 and pending == nil)
        runChat('-neutral 101')
        runChat('-anchor 1')
        assert(#created == 11 and job.label == 'neutral')
    `);
});

test('the ground checkerboard changes only texture bytes and leaves the spawn intersection unpainted', () => {
    const template = path.join(__dirname, '../fixtures/lua-map-template.w3x');
    const original = readFile(template, 'war3map.w3e');
    const terrain = readFile(map, 'war3map.w3e');
    const expected = Buffer.from(original);
    // The pinned template starts at (-4096, -4096); (-2176, -1792) is vertex (15, 18).
    for (const [minX, minY, tile] of [[12, 15, 3], [16, 15, 4], [12, 19, 4], [16, 19, 3]]) {
        for (let y = minY; y < minY + 3; y++) {
            for (let x = minX; x < minX + 3; x++) expected[69 + 8 * (y * 65 + x) + 4] = tile;
        }
    }
    assert.equal(original.toString('ascii', 29, 37), 'LrokLgrs');
    assert.deepEqual(terrain, expected);
});

test('startup sets a camera rectangle covering spawn without forcing a pan', () => {
    run(`
        main()
        assert(table.concat(cameraBounds, ',') == '-2816,-3328,2816,2816,-2816,2816,2816,-3328')
        assert(not cameraPan)
    `);
});

test('map settings and startup reveal all terrain without fog', () => {
    run(`
        config()
        main()
        assert(mapFlags[MAP_FOG_HIDE_TERRAIN] == false)
        assert(mapFlags[MAP_FOG_MAP_EXPLORED] == true and mapFlags[MAP_FOG_ALWAYS_VISIBLE] == true)
        assert(fog == false and fogMask == false)
    `);
});

test('the lobby title is Creep Spot Leak Demo', () => {
    const info = readFile(map, 'war3map.w3i');
    assert.equal(info.toString('utf8', 28, info.indexOf(0, 28)), 'Creep Spot Leak Demo');
});

test('both map metadata and Lua configuration include Player 2 as a computer', () => {
    const info = readFile(map, 'war3map.w3i');
    const first = info.indexOf('TRIGSTR_005\0') - 20;
    assert.equal(info.readUInt32LE(first - 4), 2);
    const second = info.indexOf(0, first + 20) + 1 + 24;
    assert.equal(info.readUInt32LE(first + 4), 1);
    assert.equal(info.readUInt32LE(second), 1);
    assert.equal(info.readUInt32LE(second + 4), 2);
    assert.equal(info.readUInt32LE(second + 16), 1);
    assert.equal(info.toString('utf8', second + 20, info.indexOf(0, second + 20)), 'Player 2');
    const force = info.indexOf(0, second + 20) + 1 + 24;
    assert.equal(info.readUInt32LE(force), 1);
    assert.equal(info.readUInt32LE(force + 8), 3);
    run(`
        config()
        assert(playerCount == 2)
        assert(controllers[0] == MAP_CONTROL_USER and slots[0] == MAP_CONTROL_USER)
        assert(controllers[1] == MAP_CONTROL_COMPUTER and slots[1] == MAP_CONTROL_COMPUTER)
        assert(starts[0] == 0 and starts[1] == 1)
    `);
});

for (const command of ['neutral', 'player2']) {
    test(`${command} accepts exactly one million and rejects one million plus one`, () => {
        run(`
            main()
            runChat('-${command} 1000001')
            assert(#created == 1 and pending == nil)
            runChat('-${command} 1000000')
            assert(job.total == 1000000 and job.done == 10 and pending.delay == 0.005)
            runChat('-cancel')
            assert(job == nil and pending == nil)
        `);
    });
}

test('the control waits for an active Player 2 slot', () => {
    run(`
        main()
        player2Slot = 0
        runChat('-player2 10')
        assert(#created == 1 and pending == nil and job == nil)
    `);
});

test('invalid input, a second concurrent command, and cancellation do not start extra work', () => {
    run(`
        main()
        runChat('-neutral 1000001')
        runChat('-player2 -3')
        assert(#created == 1 and pending == nil)
        runChat('-neutral 200')
        runChat('-player2 80')
        assert(#created == 11 and pending.delay == 0.005)
        runChat('-cancel')
        assert(#created == 111 and pending == nil)
        runChat('-player2 1')
        assert(#created == 111 and pending == nil)
        assert(displayed == '[Creep Spot Demo] The fight camp is active. Start a fresh match for another run.')
    `);
});

test('progress reports the current count without advancing the run', () => {
    run(`
        main()
        runChat('-neutral 40')
        runChat('-progress')
        assert(displayed == '[Creep Spot Demo] neutral: 10/40 pairs (25.0%).')
        assert(job.done == 10 and #created == 11 and pending.delay == 0.005)
        fireTimer()
        runChat('-progress')
        assert(displayed == '[Creep Spot Demo] neutral: 20/40 pairs (50.0%).')
    `);
});

test('progress reports when there is no run', () => {
    run(`
        main()
        runChat('-progress')
        assert(displayed == '[Creep Spot Demo] No run in progress.')
    `);
});

test('hitbench waits for the camp and makes 100 nonlethal hits on each of 100 pulses', () => {
    run(`
        main()
        runChat('-hitbench')
        assert(pending == nil and hits == 0)
        runChat('-player2 1')
        runChat('-hitbench')
        assert(pending.delay == 0.1 and pending.repeating and footman.paused)
        fireTimer()
        assert(hits == 100)
        for i = 2, 100 do fireTimer() end
        assert(hits == 10000 and #created == 102 and pending == nil and not footman.paused)
        assert(table.concat(messages, '\\n'):find('10000/10000 damage calls accepted', 1, true))
    `);
});

test('hitbench waits through a pending respawn without counting a partial pulse', () => {
    run(`
        main()
        runChat('-player2 1')
        killed = units[1]
        death.action()
        local respawn = pending
        runChat('-hitbench')
        for i = 1, 30 do fireTimer() end
        assert(hits == 0 and footman.paused and hitRunning)
        expired = respawn
        respawn.action()
        fireTimer()
        assert(hits == 100 and footman.paused)
    `);
});

test('a missing Gnoll times out and releases the Footman', () => {
    run(`
        main()
        runChat('-player2 1')
        killed = units[1]
        death.action()
        runChat('-hitbench')
        for i = 1, 100 do fireTimer() end
        assert(hits == 0 and not footman.paused and not hitRunning and pending == nil)
    `);
});

function run(body) {
    const stubs = `
        local created, pending, death, chat, killed, message, expired = {}, nil, nil, nil, nil, nil, nil
        local displayed, messages, hits = nil, {}, 0
        local cameraBounds, cameraPan, fog, fogMask
        local mapFlags = {}
        MAP_FOG_HIDE_TERRAIN, MAP_FOG_MAP_EXPLORED, MAP_FOG_ALWAYS_VISIBLE = 1, 2, 4
        local controllers, slots, starts, playerCount = {}, {}, {}, nil
        PLAYER_NEUTRAL_AGGRESSIVE, EVENT_PLAYER_UNIT_DEATH = 12, 1
        MAP_CONTROL_USER, MAP_CONTROL_COMPUTER, PLAYER_SLOT_STATE_PLAYING = 1, 2, 1
        local player2Slot = PLAYER_SLOT_STATE_PLAYING
        function Player(id) return id end
        function GetPlayerSlotState(p) return p == 1 and player2Slot or PLAYER_SLOT_STATE_PLAYING end
        function SetMapName() end
        function SetTeams() end
        function SetGamePlacement() end
        function SetMapFlag(flag, on) mapFlags[flag]=on end
        function FogEnable(on) fog=on end
        function FogMaskEnable(on) fogMask=on end
        function DefineStartLocation() end
        function ForcePlayerStartLocation() end
        function SetPlayerTeam() end
        function SetPlayers(n) playerCount=n end
        function SetPlayerStartLocation(p, n) starts[p]=n end
        function SetPlayerController(p, controller) controllers[p]=controller end
        function SetPlayerSlotAvailable(p, controller) slots[p]=controller end
        function FourCC(id) return id end
        function CreateUnit(owner, type, x, y, face)
            local previous = created[#created]
            local u = {owner=owner, type=type, x=x, y=y, previousUnitWasHidden=previous and previous.shown == false}
            created[#created+1]=u; return u
        end
        function RemoveUnit(u) u.removed=true end
        function PauseUnit(u, paused) u.paused=paused end
        function ShowUnit(u, shown) u.shown=shown end
        function SetUnitPathing(u, pathing) u.pathing=pathing end
        function SetUnitInvulnerable(u, invulnerable) u.invulnerable=invulnerable end
        function SetUnitVertexColor(u, r, g, b, alpha) u.alpha=alpha end
        function SetUnitScale(u, x, y, z) u.scale={x,y,z} end
        function BlzSetUnitMaxHP(u, value) u.max=value end
        function SetWidgetLife(u, value) u.life=value end
        function BlzGetUnitMaxHP() return 240 end
        function UnitDamageTarget(source, target, amount)
            assert(source == created[1] and target.owner == 12 and amount == 1 and target.life == 240)
            hits=hits+1; target.life=target.life-amount; return true
        end
        function BlzSetUnitArmor(u, value) u.armor=value end
        function BlzSetUnitBaseDamage(u, value) u.base=value end
        function BlzSetUnitDiceNumber(u, value) u.dice=value end
        function BlzSetUnitDiceSides(u, value) u.sides=value end
        function SelectUnit() end
        function SetCameraBounds(...) cameraBounds={...} end
        function PanCameraToTimed(...) cameraPan={...} end
        function DisplayTimedTextToPlayer(_, _, _, _, text) displayed=text; messages[#messages+1]=text end
        function CreateTrigger() return {} end
        function TriggerRegisterPlayerUnitEvent(t) death=t end
        function TriggerRegisterPlayerChatEvent(t) chat=t end
        function TriggerAddAction(t, action) t.action=action end
        function GetTriggerUnit() return killed end
        function GetEventPlayerChatString() return message end
        function CreateTimer() return {} end
        function TimerStart(t, delay, repeating, action)
            t.delay,t.repeating,t.action=delay,repeating,action; pending=t
        end
        function PauseTimer(t) if pending==t then pending=nil end end
        function DestroyTimer(t) PauseTimer(t) end
        function GetExpiredTimer() return expired end
        local function runChat(text) message=text; chat.action() end
        local function fireTimer() expired=pending; if not expired.repeating then pending=nil end; expired.action() end
    `;
    const state = lauxlib.luaL_newstate();
    lualib.luaL_openlibs(state);
    try {
        const result = lauxlib.luaL_dostring(state, to_luastring(stubs + '\n' + packed + '\n' + body));
        assert.equal(result, lua.LUA_OK, result === lua.LUA_OK ? '' : to_jsstring(lua.lua_tostring(state, -1)));
    } finally {
        lua.lua_close(state);
    }
}
