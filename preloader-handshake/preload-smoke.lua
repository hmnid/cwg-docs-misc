-- No creeps, production save access, or memory probe in this map.
local root = 'PreloaderHandshake\\@RUN_ID@\\'
local tag = @RUN_TAG@
local tagKey = 1210001
local waiting, polls = false, 0
local timer

local function emit(event)
    PreloadGenClear()
    PreloadGenStart()
    Preload('PH1|@RUN_ID@|' .. event .. '|END')
    PreloadGenEnd(root .. event .. '.pld')
    PreloadGenClear()
end

local function readAck()
    local receiver = Player(27)
    SetPlayerTechMaxAllowed(receiver, tagKey, 0)
    Preloader(root .. 'ack-0001.pld')
    return GetPlayerTechMaxAllowed(receiver, tagKey)
end

local function finish(event)
    emit(event)
    PauseTimer(timer)
    DestroyTimer(timer)
    DisplayTimedTextToPlayer(Player(0), 0, 0, 20, 'Preloader smoke test: ' .. event)
end

local function tick()
    local gotTag = readAck()
    if not waiting then
        if gotTag ~= 0 then return finish('not-initially-missing') end
        waiting = true
        emit('miss-observed')
        return
    end

    if gotTag == tag then return finish('passed') end
    polls = polls + 1
    if polls == 20 then finish('ack-timeout') end
end

function main()
    timer = CreateTimer()
    TimerStart(timer, 0.5, true, tick)
end

function config()
    SetMapName('Preloader Handshake Smoke')
    SetMapDescription('Tests delayed Preloader file visibility; no creeps.')
    SetPlayers(1)
    SetTeams(1)
    SetGamePlacement(MAP_PLACEMENT_USE_MAP_SETTINGS)
    DefineStartLocation(0, 0, 0)
    SetPlayerStartLocation(Player(0), 0)
    ForcePlayerStartLocation(Player(0), 0)
    SetPlayerController(Player(0), MAP_CONTROL_USER)
    SetPlayerSlotAvailable(Player(0), MAP_CONTROL_USER)
end
