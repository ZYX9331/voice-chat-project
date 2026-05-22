# Smoke test for backend core endpoints (PowerShell)
$ErrorActionPreference = "Stop"

$BASE_URL = "http://127.0.0.1:8001"
if ($env:SMOKE_BASE_URL) { $BASE_URL = $env:SMOKE_BASE_URL }

$SMOKE_USERNAME = "demo1"
if ($env:SMOKE_USERNAME) { $SMOKE_USERNAME = $env:SMOKE_USERNAME }

$SMOKE_PASSWORD = "demo1234"
if ($env:SMOKE_PASSWORD) { $SMOKE_PASSWORD = $env:SMOKE_PASSWORD }

$RUN_EXTERNAL = $env:SMOKE_EXTERNAL -eq "1"

$passCount = 0
$failCount = 0
$skipCount = 0
$authHeaders = @{}

function Write-Section($name, $url) {
    Write-Host ""
    Write-Host "== $name =="
    Write-Host "URL: $url"
}

function Mark-Result($ok, $errMsg = "") {
    if ($ok) {
        $script:passCount++
        Write-Host "Result: PASS" -ForegroundColor Green
    } else {
        $script:failCount++
        Write-Host "Result: FAIL" -ForegroundColor Red
        if ($errMsg) { Write-Host "Error: $errMsg" -ForegroundColor Yellow }
    }
}

function Mark-Skip($reason) {
    $script:skipCount++
    Write-Host "Result: SKIP" -ForegroundColor DarkYellow
    Write-Host "Reason: $reason" -ForegroundColor DarkYellow
}

function Test-Get($name, $path, $headers = @{}) {
    $url = "$BASE_URL$path"
    Write-Section $name $url
    try {
        $null = Invoke-RestMethod -Method Get -Uri $url -Headers $headers -TimeoutSec 20
        Mark-Result $true
    } catch {
        Mark-Result $false $_.Exception.Message
    }
}

function Test-PostJson($name, $path, $bodyObj, $headers = @{}) {
    $url = "$BASE_URL$path"
    Write-Section $name $url
    try {
        $json = $bodyObj | ConvertTo-Json -Depth 8 -Compress
        $resp = Invoke-RestMethod -Method Post -Uri $url -Headers $headers -ContentType "application/json" -Body $json -TimeoutSec 30
        Mark-Result $true
        return $resp
    } catch {
        Mark-Result $false $_.Exception.Message
        return $null
    }
}

function Test-SSEPost($name, $path, $bodyObj, $mustContain, $headers = @{}) {
    $url = "$BASE_URL$path"
    Write-Section $name $url
    try {
        $json = $bodyObj | ConvertTo-Json -Depth 8 -Compress
        $resp = Invoke-WebRequest -Method Post -Uri $url -Headers $headers -ContentType "application/json" -Body $json -TimeoutSec 60 -UseBasicParsing
        $content = [string]$resp.Content
        $missing = @()
        foreach ($token in $mustContain) {
            if ($content -notmatch [Regex]::Escape($token)) {
                $missing += $token
            }
        }
        if ($missing.Count -gt 0) {
            Mark-Result $false ("Missing tokens: " + ($missing -join ", "))
        } else {
            Mark-Result $true
        }
    } catch {
        Mark-Result $false $_.Exception.Message
    }
}

Write-Host "Backend smoke test starting..." -ForegroundColor Cyan
Write-Host "BASE_URL = $BASE_URL" -ForegroundColor Cyan

Test-Get "GET /health" "/health"

$loginResp = Test-PostJson "POST /auth/login" "/auth/login" (@{
    username = $SMOKE_USERNAME
    password = $SMOKE_PASSWORD
})

if ($null -ne $loginResp -and $loginResp.token) {
    $authHeaders = @{ Authorization = "Bearer $($loginResp.token)" }
} else {
    Mark-Result $false "login token missing"
}

if ($authHeaders.Count -gt 0) {
    Test-Get "GET /auth/me" "/auth/me" $authHeaders
    Test-Get "GET /sessions" "/sessions" $authHeaders
    Test-Get "GET /audio-registry" "/audio-registry" $authHeaders
} else {
    Mark-Skip "authenticated endpoint checks skipped because login failed"
}

if ($RUN_EXTERNAL) {
    $ttsBody = @{ text = "smoke test audio" }
    $urlTts = "$BASE_URL/tts/full"
    Write-Section "POST /tts/full" $urlTts
    try {
        $resp = Invoke-RestMethod -Method Post -Uri $urlTts -Headers $authHeaders -ContentType "application/json" -Body ($ttsBody | ConvertTo-Json -Compress) -TimeoutSec 60
        if ($null -eq $resp.audioUrl -or $resp.audioUrl -eq "") {
            Mark-Result $false "audioUrl missing"
        } else {
            Mark-Result $true
        }
    } catch {
        Mark-Result $false $_.Exception.Message
    }

    Test-SSEPost "POST /chat/text/stream" "/chat/text/stream" (@{ text = "hello"; sessionId = $null }) @('"type":"start"', '"type":"done"') $authHeaders
    Test-SSEPost "POST /chat/text/stream-tts" "/chat/text/stream-tts" (@{ text = "hello"; sessionId = $null }) @('"type":"start"', '"type":"done"') $authHeaders
} else {
    Mark-Skip "external Ark/TTS smoke checks are disabled by default; set SMOKE_EXTERNAL=1 to run them"
}

Write-Host ""
Write-Host "Smoke test complete. PASS=$passCount FAIL=$failCount SKIP=$skipCount" -ForegroundColor Cyan
if ($failCount -gt 0) { exit 1 }
