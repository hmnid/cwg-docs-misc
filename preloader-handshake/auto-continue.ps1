param(
    [Parameter(Mandatory=$true)][int]$TargetId,
    [Parameter(Mandatory=$true)][long]$LaunchUnixMs,
    [Parameter(Mandatory=$true)][string]$Executable
)

$ErrorActionPreference = 'Stop'
$target = Get-Process -Id $TargetId
try {
    # Hold a handle to the original process, not just its numeric PID.
    $null = $target.Handle
    $created = ([DateTimeOffset]$target.StartTime).ToUnixTimeMilliseconds()
    if ($created -lt ($LaunchUnixMs - 100) -or $target.MainModule.FileName -ne $Executable) {
        throw 'The spawned Warcraft process could not be verified.'
    }

    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class TestWindowInput {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll", SetLastError=true)] public static extern bool PostMessage(IntPtr window, uint message, UIntPtr key, IntPtr data);

    public static void TryEnter(int pid) {
        IntPtr window = GetForegroundWindow();
        uint owner;
        if (window == IntPtr.Zero || GetWindowThreadProcessId(window, out owner) == 0 || owner != (uint)pid) return;
        // Address the verified window directly; never send a system-wide keystroke or steal focus.
        PostMessage(window, 0x100, new UIntPtr(13), new IntPtr(0x001c0001));
        PostMessage(window, 0x101, new UIntPtr(13), new IntPtr(unchecked((int)0xc01c0001)));
    }
}
'@

    Start-Sleep -Seconds 8
    $clock = [Diagnostics.Stopwatch]::StartNew()
    while (-not $target.HasExited -and $clock.Elapsed.TotalSeconds -lt 170) {
        [TestWindowInput]::TryEnter($TargetId)
        Start-Sleep -Seconds 4
    }
} finally {
    $target.Dispose()
}
