# Regenerates fake voice takes for the demo episode with Windows speech synthesis.
# They stand in for your own recordings so the audio -> render -> upload chain can be tried end to end.
#   powershell -ExecutionPolicy Bypass -File scripts/make-demo-takes.ps1 [-Episode <episode folder>] [-Rate 1]
# Needs ffmpeg on PATH (takes are stored as 48 kHz mono WAV, like `shorts audio import-take` does).
param(
  [string]$Episode = "$PSScriptRoot\..\examples\demo-content\subjects\demo\episodes\001-cache-aside",
  [int]$Rate = 0
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech

$scriptFile = Join-Path $Episode 'script.yaml'
if (-not (Test-Path $scriptFile)) { throw "No script.yaml in $Episode" }
$takes = Join-Path $Episode 'audio\takes'
New-Item -ItemType Directory -Force $takes | Out-Null

# script.yaml lines look like:  - { id: L1, kind: hook, text: "....", facts: [] }
$lines = @()
foreach ($row in Get-Content $scriptFile -Encoding UTF8) {
  if ($row -match 'id:\s*(L\d+).*?text:\s*"((?:[^"\\]|\\.)*)"') {
    $lines += [pscustomobject]@{ Id = $Matches[1]; Text = $Matches[2] -replace '\\"', '"' }
  }
}
if (-not $lines.Count) { throw "Could not read any line from $scriptFile (expected flow-style lines with id and quoted text)" }

$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$synth.Rate = $Rate
# The default voice follows the Windows display language (e.g. French): pick an installed English one.
$en = $synth.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -like 'en-*' } | Select-Object -First 1
if ($en) { $synth.SelectVoice($en.VoiceInfo.Name); Write-Host "Voice: $($en.VoiceInfo.Name)" }
else { Write-Warning 'No English voice installed (Settings > Time & language > Speech); using the default voice.' }
$tmp = Join-Path ([System.IO.Path]::GetTempPath()) "shorts-demo-takes"
New-Item -ItemType Directory -Force $tmp | Out-Null
foreach ($l in $lines) {
  $raw = Join-Path $tmp "$($l.Id).raw.wav"
  $synth.SetOutputToWaveFile($raw)
  $synth.Speak($l.Text)
  $synth.SetOutputToNull()
  $out = Join-Path $takes "$($l.Id).wav"
  # 0.4 s of room before/after (like a real take) plus faint noise so the noise-floor check has something to measure.
  & ffmpeg -hide_banner -loglevel error -y -i $raw -f lavfi -t 60 -i "anoisesrc=color=pink:amplitude=0.0015:sample_rate=48000" `
    -filter_complex "[0:a]aresample=48000,aformat=channel_layouts=mono,adelay=400,apad=pad_dur=0.4[v];[1:a]aformat=channel_layouts=mono[n];[v][n]amix=inputs=2:duration=first:normalize=0" `
    -ar 48000 -ac 1 -c:a pcm_s16le $out
  if ($LASTEXITCODE -ne 0) { throw "ffmpeg failed for $($l.Id)" }
  Remove-Item $raw
  Write-Host "  $($l.Id)  $out"
}
$synth.Dispose()
Write-Host "Wrote $($lines.Count) takes to $takes"
