# Compiles mixer.cs in memory and runs the audio helper (stdio JSON protocol).
# Started by bridge.mjs; argument 1 is the folder where app icons are cached.
param([string]$IconDir = (Join-Path $env:TEMP 'MixerEdge\icons'))
$ErrorActionPreference = 'Stop'
$source = Get-Content -Raw -Path (Join-Path $PSScriptRoot 'mixer.cs')
Add-Type -TypeDefinition $source -ReferencedAssemblies System.Drawing -Language CSharp
[MixerEdge.Mixer]::Run($IconDir)
