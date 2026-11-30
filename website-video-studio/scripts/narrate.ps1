$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$destination = Join-Path $PSScriptRoot '../public/audio'
New-Item -ItemType Directory -Path $destination -Force | Out-Null
$lines = [ordered]@{
  'launch' = 'Meet PARAGON, the digital home of campus stories from CSU Gonzaga.'
  'discover' = 'Start on the homepage. Open the featured story to get the full report.'
  'read' = 'The story puts the byline, publication date, and reading time right where you need them.'
  'issues' = 'Special issues have their own collection. Browse the editions from the main navigation.'
  'devices' = 'Follow campus reporting across desktop, tablet, and mobile.'
  'story-context' = 'This published report follows one hundred twelve fourth-year I T students through a five hundred hour internship.'
  'close' = 'Explore campus reporting on PARAGON.'
}
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  foreach ($scene in $lines.Keys) {
    $synth.SetOutputToWaveFile((Join-Path $destination "$scene.wav"))
    $synth.Speak($lines[$scene])
    $synth.SetOutputToNull()
  }
} finally {
  $synth.Dispose()
}

Push-Location (Join-Path $PSScriptRoot '..')
try {
  $ffmpeg = node -p "require('@ffmpeg-installer/ffmpeg').path"
  if ($LASTEXITCODE -ne 0) { throw 'FFmpeg is unavailable.' }
  & $ffmpeg -hide_banner -loglevel error -y -f lavfi -i 'sine=frequency=775:sample_rate=48000:duration=0.12' -af 'afade=t=in:d=0.004,afade=t=out:st=0.018:d=0.10' (Join-Path $destination 'click.wav')
  if ($LASTEXITCODE -ne 0) { throw 'Could not generate the click sound.' }
} finally {
  Pop-Location
}
