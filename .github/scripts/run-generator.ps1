param(
    [Parameter(Mandatory)][string]$Directory,
    [Parameter(Mandatory)][string]$Source
)

$ErrorActionPreference = 'Stop'
if (!$env:STEAM_PASSWORD -or !$env:STEAM_COOKIE) { throw 'Steam credentials are required' }
if (!(Test-Path -LiteralPath (Join-Path $Source 'manifest.json') -PathType Leaf)) { throw 'Missing local manifest' }
if (Test-Path -LiteralPath (Join-Path $Directory 'working/output')) { throw 'Generator output must be fresh' }

Push-Location -LiteralPath $Directory
try {
    $config = @{
        LocalGameSourceConfig = @{ Enabled = $true; Path = $Source }
        SteamDownloadSourceConfig = @{
            Enabled = $true
            SteamAccount = @{
                Username = 'BetterCrewlink'
                Password = $env:STEAM_PASSWORD
                SteamDBCookie = $env:STEAM_COOKIE
            }
            Proxy = @{
                Host = $env:PROXY_HOST
                Username = $env:PROXY_USERNAME
                Password = $env:PROXY_PASSWORD
            }
        }
    }
    foreach ($key in 'STEAM_PASSWORD', 'STEAM_COOKIE', 'PROXY_HOST', 'PROXY_USERNAME', 'PROXY_PASSWORD') {
        [Environment]::SetEnvironmentVariable($key, $null, 'Process')
    }
    $config | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath config.json -Encoding utf8NoBOM
    & dotnet ./BCL-OffsetGenerator.dll *> $null
    if ($LASTEXITCODE -ne 0) { throw 'Offset generation failed' }
} finally {
    if (Test-Path -LiteralPath config.json) { Remove-Item -LiteralPath config.json -Force }
    Pop-Location
}
