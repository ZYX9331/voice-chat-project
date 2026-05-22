$ErrorActionPreference = "Stop"
& (Join-Path $PSScriptRoot "scripts\\smoke_test.ps1") @args
