local root = 'CreepSpotTest\\@RUN_ID@\\'
local runTag, tagKey = @RUN_TAG@, 1210001
local hostile, units, case, arena, sequence = PLAYER_NEUTRAL_AGGRESSIVE, {}, '', -1, 0
local x, y

local function emit(file, payload)
    PreloadGenClear()
    PreloadGenStart()
    Preload('CS1|@RUN_ID@|' .. payload .. '|END')
    PreloadGenEnd(root .. file .. '.pld')
    PreloadGenClear()
end

local function checkpoint(step, facts)
    sequence = sequence + 1
    local number = string.format('%04d', sequence)
    local payload = number .. '|' .. case .. '|' .. step
    if facts then
        local fields = {}
        for key, value in pairs(facts) do fields[#fields + 1] = key .. '=' .. value end
        table.sort(fields)
        payload = payload .. '|' .. table.concat(fields, ',')
    end
    emit('event-' .. number, payload)
    coroutine.yield('ack-' .. number .. '.pld')
end

local function clean()
    for _, unit in ipairs(units) do
        if GetUnitTypeId(unit) ~= 0 then RemoveUnit(unit) end
    end
    units = {}
end

local function scenario(id, name)
    clean()
    case = id
    -- Reuse distant arenas only after removing the previous scenario's units.
    arena = arena + 1
    x = -2176 + (arena % 2) * 2944
    y = -1792 + (math.floor(arena / 2) % 2) * 3072
    checkpoint(name .. '-base')
end

local function spawn(dx, dy, owner, rawcode)
    local unit = assert(CreateUnit(Player(owner or hostile), FourCC(rawcode or 'ngno'), x + dx, y + dy, 270))
    units[#units + 1] = unit
    SetUnitPathing(unit, false)
    PauseUnit(unit, true)
    return unit
end

local function anchor(dx, dy)
    local unit = spawn(dx, dy)
    SetUnitInvulnerable(unit, true)
    return unit
end

local function move(unit, dx, dy)
    SetUnitX(unit, x + dx)
    SetUnitY(unit, y + dy)
end

local function createOrJoin()
    scenario('CS-01', 'join')
    spawn(0, 0); checkpoint('first')
    spawn(96, 0); checkpoint('near')
    spawn(1152, 0); checkpoint('far')
    scenario('CS-01', 'owner')
    spawn(0, 0, 0); checkpoint('other-owner')
end

local function rangeAndBest()
    for _, data in ipairs({{'below', 25.990}, {'equal', 26.000}, {'above', 26.010}}) do
        local label, cells = data[1], data[2]
        scenario('CS-02', label)
        spawn(0, 0); checkpoint(label .. '-first')
        spawn(cells * 32, 0); checkpoint(label .. '-result')
    end
    scenario('CS-02', 'best')
    spawn(0, 0); spawn(1280, 0); checkpoint('best-two')
    spawn(768, 0); checkpoint('best-result')
end

local function currentPosition()
    for _, label in ipairs({'static', 'move'}) do
        scenario('CS-03', label)
        local first = spawn(0, 0)
        spawn(96, 0); checkpoint(label .. '-two')
        if label == 'move' then
            move(first, 1152, 0)
            checkpoint('move-ready')
        end
        spawn(192, 0); checkpoint(label .. '-result')
    end
end

local function capacity()
    for _, label in ipairs({'overflow', 'alternative', 'anchor-capacity'}) do
        scenario('CS-04', label)
        for i = 0, 11 do
            local dx, dy = (i % 4) * 64, math.floor(i / 4) * 64
            if i == 0 and label == 'anchor-capacity' then anchor(dx, dy) else spawn(dx, dy) end
        end
        if label == 'alternative' then spawn(1408, 0) end
        checkpoint(label .. '-full')
        spawn(label == 'alternative' and 640 or 320, 0)
        checkpoint(label .. '-result')
    end
end

local function emptySpot()
    scenario('CS-05', 'vacancy')
    local first, second = spawn(0, 0), spawn(96, 0)
    checkpoint('two')
    RemoveUnit(first); checkpoint('hole')
    local replacement = spawn(0, 0); checkpoint('refilled')
    RemoveUnit(second); RemoveUnit(replacement); checkpoint('empty')
    spawn(0, 0); checkpoint('after-empty')
end

local function anchorOrder()
    for _, label in ipairs({'late', 'early'}) do
        scenario('CS-06', label)
        local creep
        if label == 'early' then anchor(0, 0); creep = spawn(96, 0)
        else creep = spawn(96, 0); anchor(0, 0) end
        checkpoint(label .. '-two')
        RemoveUnit(creep); checkpoint(label .. '-anchor-only')
        local replacement = spawn(96, 0); checkpoint(label .. '-refilled')
        move(replacement, 1152, 0); checkpoint(label .. '-moved')
        spawn(192, 0); checkpoint(label .. '-result')
    end
end

local function unitFacts(unit, original)
    local exists = GetUnitTypeId(unit) ~= 0
    local facts = {
        exists = exists and 1 or 0,
        dead = exists and IsUnitType(unit, UNIT_TYPE_DEAD) and 1 or 0,
        ['same-handle'] = exists and GetHandleId(unit) == original and 1 or 0,
        ['life-milli'] = exists and math.floor(GetWidgetLife(unit) * 1000 + 0.5) or 0,
    }
    if exists and UNIT_BF_RAISABLE then
        facts.raisable = BlzGetUnitBooleanField(unit, UNIT_BF_RAISABLE) and 1 or 0
    end
    return facts
end

local function deathAndRevival()
    scenario('CS-07', 'revive')
    local creep = spawn(0, 0)
    local original = GetHandleId(creep)
    checkpoint('alive')
    PauseUnit(creep, false)
    KillUnit(creep); checkpoint('post-kill', unitFacts(creep, original))
    if GetUnitTypeId(creep) ~= 0 then UnitSuspendDecay(creep, true) end
    coroutine.yield(3)

    -- Give the same-owner caster a separate spot before it moves into spell range.
    local caster = spawn(1152, 0, hostile, 'Hpal')
    move(caster, 160, 0)
    local ability = FourCC('AHre')
    SetHeroLevel(caster, 6, false)
    SelectHeroSkill(caster, ability)
    if GetUnitAbilityLevel(caster, ability) == 0 then UnitAddAbility(caster, ability) end
    BlzSetUnitMaxMana(caster, 1000)
    SetUnitState(caster, UNIT_STATE_MANA, 1000)
    local ready = unitFacts(creep, original)
    ready['ability-level'] = GetUnitAbilityLevel(caster, ability)
    ready.mana = math.floor(GetUnitState(caster, UNIT_STATE_MANA) + 0.5)
    checkpoint('cast-ready', ready)

    local effect = false
    local trigger = CreateTrigger()
    TriggerRegisterUnitEvent(trigger, caster, EVENT_UNIT_SPELL_EFFECT)
    TriggerAddAction(trigger, function()
        if GetSpellAbilityId() == ability then effect = true end
    end)
    PauseUnit(caster, false)
    local issued = IssueImmediateOrder(caster, 'resurrection')
    coroutine.yield(3)
    DestroyTrigger(trigger)
    local after = unitFacts(creep, original)
    after['order-accepted'] = issued and 1 or 0
    after['spell-effect'] = effect and 1 or 0
    if after.exists == 1 and after.dead == 0 then PauseUnit(creep, true) end
    checkpoint('after-cast', after)

    scenario('CS-07', 'replacement')
    creep = spawn(0, 0); checkpoint('replace-alive')
    RemoveUnit(creep); checkpoint('replace-removed')
    spawn(0, 0); checkpoint('replace-new')
end

function main()
    local timer = CreateTimer()
    local co = coroutine.create(function()
        createOrJoin()
        rangeAndBest()
        currentPosition()
        capacity()
        emptySpot()
        anchorOrder()
        deathAndRevival()
        clean()
        emit('done', 'DONE|' .. sequence)
    end)
    local wait, ticks
    TimerStart(timer, 0.2, true, function()
        if type(wait) == 'string' then
            SetPlayerTechMaxAllowed(Player(27), tagKey, 0)
            Preloader(root .. wait)
            ticks = ticks + 1
            if GetPlayerTechMaxAllowed(Player(27), tagKey) ~= runTag then
                if ticks < 100 then return end
                emit('error', 'ERROR|ack-timeout')
                DestroyTimer(timer)
                return
            end
        elseif type(wait) == 'number' then
            ticks = ticks + 1
            if ticks * 0.2 < wait then return end
        end
        local ok, result = coroutine.resume(co)
        if not ok then
            emit('error', 'ERROR|lua-failed')
            DisplayTimedTextToPlayer(Player(0), 0, 0, 20, tostring(result))
        end
        if not ok or coroutine.status(co) == 'dead' then DestroyTimer(timer) end
        wait, ticks = result, 0
    end)
end

function config()
    SetMapName('Creep Spot Mechanics')
    SetPlayers(1)
    SetTeams(1)
    SetGamePlacement(MAP_PLACEMENT_USE_MAP_SETTINGS)
    DefineStartLocation(0, 0, 0)
    SetPlayerStartLocation(Player(0), 0)
    ForcePlayerStartLocation(Player(0), 0)
    SetPlayerController(Player(0), MAP_CONTROL_USER)
    SetPlayerSlotAvailable(Player(0), MAP_CONTROL_USER)
end
