local title = 'Creep Spot Leak Demo V10'
local human, control, hostile = Player(0), Player(1), Player(PLAYER_NEUTRAL_AGGRESSIVE)
local footmanType, creepType = FourCC('hfoo'), FourCC('ngno')
local camp = {}
for row = 0, 9 do
    for col = 0, 9 do camp[#camp + 1] = {160 + col * 64, -288 + row * 64} end
end
local churnX, churnY = -2176, -1792
local batch, interval, limit, defaultCount = 100, 0.05, 1000000, 50000
local job, churnTimer, footman
local units, hitTimer, hitRunning = {}, nil, false
local clock = os and os.clock

local function say(text)
    DisplayTimedTextToPlayer(human, 0, 0, 12, '[Creep Spot Demo] ' .. text)
end

local function startCamp()
    local function spawn(slot)
        local point = camp[slot]
        units[slot] = assert(CreateUnit(hostile, creepType, point[1], point[2], 180))
    end
    for slot = 1, #camp do spawn(slot) end
    local deaths = CreateTrigger()
    TriggerRegisterPlayerUnitEvent(deaths, hostile, EVENT_PLAYER_UNIT_DEATH, nil)
    TriggerAddAction(deaths, function()
        local unit = GetTriggerUnit()
        for slot = 1, #camp do
            if units[slot] == unit then
                units[slot] = nil
                TimerStart(CreateTimer(), 3.0, false, function()
                    DestroyTimer(GetExpiredTimer())
                    RemoveUnit(unit)
                    spawn(slot)
                end)
                return
            end
        end
    end)
    hitTimer = CreateTimer()
end

local function startHitbench()
    if not hitTimer then say('Finish the workload before -hitbench.'); return end
    if hitRunning then say('Hit benchmark already running.'); return end
    hitRunning = true
    PauseUnit(footman, true)
    local pulses, accepted, elapsed, slowest = 0, 0, 0, 0
    local waits = 0
    local function stop()
        PauseTimer(hitTimer)
        PauseUnit(footman, false)
        hitRunning = false
    end
    say(('Hit benchmark: 100 pulses, %d targets per pulse, every 100 ms.'):format(#camp))
    TimerStart(hitTimer, 0.10, true, function()
        for i = 1, #camp do
            if not units[i] then
                waits = waits + 1
                if waits == 1 then say('Waiting for all Gnolls to respawn.') end
                if waits == 100 then
                    stop()
                    say('Hit benchmark stopped: the camp did not fill within 10 seconds of waiting.')
                end
                return
            end
        end
        local start = clock and clock()
        for i = 1, #camp do
            local unit = units[i]
            SetWidgetLife(unit, BlzGetUnitMaxHP(unit))
            if UnitDamageTarget(footman, unit, 1.0, true, false, ATTACK_TYPE_NORMAL, DAMAGE_TYPE_NORMAL, WEAPON_TYPE_WHOKNOWS) then
                accepted = accepted + 1
            end
        end
        if start then
            local ms = (clock() - start) * 1000
            elapsed, slowest = elapsed + ms, math.max(slowest, ms)
        end
        pulses = pulses + 1
        if pulses == 100 then
            stop()
            say(('Hit benchmark: %d/%d damage calls accepted.'):format(accepted, pulses * #camp))
            if start then
                say(('Elapsed inside pulses: %.1f ms total, %.2f ms/pulse, %.1f ms max.'):format(elapsed, elapsed / pulses, slowest))
            else
                say('This client does not expose os.clock().')
            end
        end
    end)
end

local function finish(reason)
    PauseTimer(churnTimer)
    local finished = job
    job = nil
    say(('%s %s: %d/%d pairs.'):format(reason, finished.label, finished.done, finished.total))
    if finished.done > 0 then
        startCamp()
        say('The fight camp is ready. Attack the Gnolls or run -hitbench.')
    end
end

local function runBatch()
    for _ = 1, math.min(batch, job.total - job.done) do
        local unit = CreateUnit(job.owner, creepType, churnX, churnY, 270)
        if not unit then finish('CreateUnit failed'); return end
        RemoveUnit(unit)
        job.done = job.done + 1
    end
    if job.done == job.total then finish('Finished'); return end
    TimerStart(churnTimer, interval, false, runBatch)
end

local function startCommands()
    churnTimer = CreateTimer()
    local chat = CreateTrigger()
    TriggerRegisterPlayerChatEvent(chat, human, '-neutral', false)
    TriggerRegisterPlayerChatEvent(chat, human, '-player2', false)
    for _, command in ipairs({'-cancel', '-progress', '-hitbench'}) do
        TriggerRegisterPlayerChatEvent(chat, human, command, true)
    end
    TriggerAddAction(chat, function()
        local message = GetEventPlayerChatString():lower()
        if message == '-hitbench' then startHitbench(); return end
        if message == '-progress' then
            if job then
                say(('%s: %d/%d pairs (%.1f%%).'):format(job.label, job.done, job.total, 100 * job.done / job.total))
            else
                say('No run in progress.')
            end
            return
        end
        if message == '-cancel' then
            if job then finish('Stopped') end
            return
        end
        local cmd, value = message:match('^%-(%a+%d*)%s+(%d+)%s*$')
        cmd = cmd or message:match('^%-(%a+%d*)%s*$')
        local owner = cmd == 'neutral' and hostile or cmd == 'player2' and control
        local count = value and tonumber(value) or defaultCount
        if not owner or count < 1 or count > limit then
            say('Use -neutral [N] or -player2 [N]: 1 to ' .. limit .. ', default ' .. defaultCount .. '.')
        elseif job then
            say('Run in progress. Use -cancel or wait for it to finish.')
        elseif hitTimer then
            say('The fight camp is active. Start a fresh match for another run.')
        elseif owner == control and GetPlayerSlotState(control) ~= PLAYER_SLOT_STATE_PLAYING then
            say('Player 2 must be present to run the control.')
        else
            job = {owner = owner, label = cmd, total = count, done = 0}
            say('Starting ' .. cmd .. ': ' .. count .. ' create/remove pairs.')
            runBatch()
        end
    end)
end

function main()
    footman = assert(CreateUnit(human, footmanType, 0, 0, 0))
    BlzSetUnitMaxHP(footman, 1000000)
    SetWidgetLife(footman, 1000000)
    BlzSetUnitArmor(footman, 1000.0)
    -- Warcraft displays base damage plus the attack dice: 99 + 1d1 = 100.
    BlzSetUnitBaseDamage(footman, 99, 0)
    BlzSetUnitDiceNumber(footman, 1, 0)
    BlzSetUnitDiceSides(footman, 1, 0)
    SelectUnit(footman, true)
    PanCameraToTimed(0, 0, 0)
    startCommands()
    say('Run -neutral or -player2 in fresh matches (' .. defaultCount .. ' pairs by default). The fight camp spawns after the run.')
end

local function configurePlayer(player, slot, controller)
    SetPlayerStartLocation(player, slot)
    ForcePlayerStartLocation(player, slot)
    SetPlayerController(player, controller)
    SetPlayerSlotAvailable(player, controller)
    SetPlayerTeam(player, 0)
end

function config()
    SetMapName(title)
    SetPlayers(2)
    SetTeams(1)
    SetGamePlacement(MAP_PLACEMENT_USE_MAP_SETTINGS)
    DefineStartLocation(0, 0, 0)
    DefineStartLocation(1, churnX, churnY)
    configurePlayer(human, 0, MAP_CONTROL_USER)
    configurePlayer(control, 1, MAP_CONTROL_COMPUTER)
end
