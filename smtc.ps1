param(
    [switch]$Loop,
    [int]$IntervalMs = 1000,
    [int]$ParentPid = 0
)
# Reads the Windows System Media Transport Controls (SMTC) sessions and writes
# one JSON line per poll to stdout. In -Loop mode it also accepts one transport
# command per line on stdin ("play", "pause", "toggle", "next", "prev") and
# acknowledges each with a JSON line. Used by the qq-music-lyrics DSH plugin.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function Await($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    $netTask.Result
}
[void][Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime]
[void][Windows.Media.Control.GlobalSystemMediaTransportControlsSession, Windows.Media.Control, ContentType=WindowsRuntime]
[void][Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType=WindowsRuntime]
[void][Windows.Media.Control.GlobalSystemMediaTransportControlsSessionTimelineProperties, Windows.Media.Control, ContentType=WindowsRuntime]
[void][Windows.Media.Control.GlobalSystemMediaTransportControlsSessionPlaybackInfo, Windows.Media.Control, ContentType=WindowsRuntime]

$script:smtcManager = $null

function Get-SmtcManager {
    if ($null -eq $script:smtcManager) {
        $script:smtcManager = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
    }
    return $script:smtcManager
}

function Get-SmtcState {
    $manager = Get-SmtcManager
    $sessions = $manager.GetSessions()
    $out = @()
    foreach ($s in $sessions) {
        $props = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
        $tl = $s.GetTimelineProperties()
        $pi = $s.GetPlaybackInfo()
        $out += [pscustomobject]@{
            Source      = $s.SourceAppUserModelId
            Title       = $props.Title
            Artist      = $props.Artist
            Album       = $props.AlbumTitle
            Status      = $pi.PlaybackStatus.ToString()
            Position    = [math]::Round($tl.Position.TotalSeconds, 3)
            Start       = [math]::Round($tl.StartTime.TotalSeconds, 3)
            End         = [math]::Round($tl.EndTime.TotalSeconds, 3)
            LastUpdated = $tl.LastUpdatedTime.ToString('o')
        }
    }
    return $out
}

function Get-QqMusicSession {
    $manager = Get-SmtcManager
    $sessions = $manager.GetSessions()
    $candidates = @($sessions | Where-Object { $_.SourceAppUserModelId -match 'qqmusic' })
    if ($candidates.Count -eq 0) { return $null }
    foreach ($s in $candidates) {
        try {
            if ($s.GetPlaybackInfo().PlaybackStatus.ToString() -eq 'Playing') { return $s }
        } catch { }
    }
    foreach ($s in $candidates) {
        try {
            if ($s.GetPlaybackInfo().PlaybackStatus.ToString() -eq 'Paused') { return $s }
        } catch { }
    }
    return $candidates[0]
}

function Invoke-SmtcCommand([string]$Command) {
    $session = Get-QqMusicSession
    if ($null -eq $session) { return @{ ok = $false; message = 'no qq music session' } }
    try {
        if ($Command -match '^seek\s+(-?\d+(?:\.\d+)?)$') {
            $seconds = [double]$Matches[1]
            if ($seconds -lt 0) { return @{ ok = $false; message = 'invalid position' } }
            $ticks = [long][math]::Round($seconds * 10000000)
            $ok = Await ($session.TryChangePlaybackPositionAsync($ticks)) ([bool])
            return @{ ok = [bool]$ok; message = '' }
        }
        switch ($Command) {
            'play' { $ok = Await ($session.TryPlayAsync()) ([bool]) }
            'pause' { $ok = Await ($session.TryPauseAsync()) ([bool]) }
            'toggle' {
                $playing = $session.GetPlaybackInfo().PlaybackStatus.ToString() -eq 'Playing'
                if ($playing) { $ok = Await ($session.TryPauseAsync()) ([bool]) }
                else { $ok = Await ($session.TryPlayAsync()) ([bool]) }
            }
            'next' { $ok = Await ($session.TrySkipNextAsync()) ([bool]) }
            'prev' { $ok = Await ($session.TrySkipPreviousAsync()) ([bool]) }
            default { return @{ ok = $false; message = "unknown command: $Command" } }
        }
        return @{ ok = [bool]$ok; message = '' }
    } catch {
        $script:smtcManager = $null
        return @{ ok = $false; message = $_.Exception.Message }
    }
}

function Write-JsonLine($Value) {
    # -InputObject keeps single-element arrays as JSON arrays (the pipeline form unwraps them).
    [Console]::Out.WriteLine((ConvertTo-Json -InputObject $Value -Depth 4 -Compress))
    [Console]::Out.Flush()
}

# Windows PowerShell's Console.In.ReadLineAsync() blocks the calling thread on
# an anonymous stdin pipe, which would stall the poll loop until a command
# arrives. Read stdin on a dedicated background thread and let the loop drain
# a queue instead.
Add-Type -TypeDefinition @'
using System;
using System.Collections.Concurrent;
using System.Threading;

public static class SmtcStdinReader {
    public static readonly ConcurrentQueue<string> Lines = new ConcurrentQueue<string>();
    public static volatile bool Eof;

    public static void Start() {
        Thread t = new Thread(delegate() {
            try {
                string line;
                while ((line = Console.In.ReadLine()) != null) Lines.Enqueue(line);
            } catch (Exception) { }
            Eof = true;
        });
        t.IsBackground = true;
        t.Start();
    }
}
'@

if ($Loop) {
    [SmtcStdinReader]::Start()
    $tick = 0
    $nextPoll = [DateTime]::UtcNow
    while ($true) {
        # Check the parent only occasionally; the check itself costs more than a poll.
        if ($ParentPid -gt 0 -and ($tick % 8) -eq 0) {
            $parent = Get-Process -Id $ParentPid -ErrorAction SilentlyContinue
            if ($null -eq $parent) { break }
        }
        $tick++
        $line = $null
        while ([SmtcStdinReader]::Lines.TryDequeue([ref]$line)) {
            $command = ([string]$line).Trim().ToLowerInvariant()
            if ($command) {
                $result = Invoke-SmtcCommand $command
                Write-JsonLine @{ command = $command; ok = [bool]$result.ok; message = [string]$result.message }
                # Report the updated transport state right away.
                $nextPoll = [DateTime]::UtcNow
            }
            $line = $null
        }
        $now = [DateTime]::UtcNow
        if ($now -ge $nextPoll) {
            try {
                $state = Get-SmtcState
                Write-JsonLine @($state)
            } catch {
                $script:smtcManager = $null
                Write-JsonLine @{ error = $_.Exception.Message }
            }
            $nextPoll = $now.AddMilliseconds($IntervalMs)
        }
        Start-Sleep -Milliseconds 50
    }
} else {
    $state = Get-SmtcState
    ConvertTo-Json -InputObject @($state) -Depth 4
}
