# Encodes WAV files to AAC in an MP4 audio container (.m4a) with Windows' own Media Foundation encoder, for
# tools/vo/build_vo.mjs on Windows machines without ffmpeg. Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools/vo/transcode_win.ps1 -List jobs.json
# jobs.json: [{ "wav": "C:\\...\\a.wav", "out": "D:\\...\\a.m4a" }, ...]
param([Parameter(Mandatory = $true)][string]$List)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Storage.StorageFolder, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Transcoding.MediaTranscoder, Windows.Media.Transcoding, ContentType = WindowsRuntime]
$null = [Windows.Media.MediaProperties.MediaEncodingProfile, Windows.Media.MediaProperties, ContentType = WindowsRuntime]
$ext = [System.WindowsRuntimeSystemExtensions].GetMethods()
$asTaskOp = ($ext | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
$asTaskProg = ($ext | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncActionWithProgress`1' })[0]
function Await-Op($op, [Type]$t) { $task = $asTaskOp.MakeGenericMethod($t).Invoke($null, @($op)); $null = $task.Wait(-1); return $task.Result }
function Await-Progress($op) { $task = $asTaskProg.MakeGenericMethod([double]).Invoke($null, @($op)); $null = $task.Wait(-1) }

$jobs = Get-Content -Raw -Path $List | ConvertFrom-Json
$tc = New-Object Windows.Media.Transcoding.MediaTranscoder
$n = 0
foreach ($j in $jobs) {
  $in = Await-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($j.wav)) ([Windows.Storage.StorageFile])
  $dir = Split-Path -Parent $j.out
  $name = Split-Path -Leaf $j.out
  $folder = Await-Op ([Windows.Storage.StorageFolder]::GetFolderFromPathAsync($dir)) ([Windows.Storage.StorageFolder])
  $out = Await-Op ($folder.CreateFileAsync($name, [Windows.Storage.CreationCollisionOption]::ReplaceExisting)) ([Windows.Storage.StorageFile])
  $profile = [Windows.Media.MediaProperties.MediaEncodingProfile]::CreateM4a([Windows.Media.MediaProperties.AudioEncodingQuality]::Medium)
  $profile.Audio.ChannelCount = 1
  $profile.Audio.SampleRate = 24000
  $profile.Audio.Bitrate = 48000
  $prep = Await-Op ($tc.PrepareFileTranscodeAsync($in, $out, $profile)) ([Windows.Media.Transcoding.PrepareTranscodeResult])
  if (-not $prep.CanTranscode) { throw "cannot transcode $($j.wav): $($prep.FailureReason)" }
  Await-Progress ($prep.TranscodeAsync())
  $n++
}
Write-Output "encoded $n"
