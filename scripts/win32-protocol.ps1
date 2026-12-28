# dsh-waiting-ping - register/remove the per-user protocol that toast clicks invoke.
#
# HKCU\Software\Classes needs no administrator rights and is removed on uninstall,
# so "click the toast to jump back" costs no elevation prompt.
param(
    [string]$Protocol = 'dsh-waiting-ping',
    [string]$ScriptPath,
    [switch]$Remove
)
$ErrorActionPreference = 'Stop'

$root = Join-Path 'HKCU:\Software\Classes' $Protocol
if ($Remove) {
    if (Test-Path -LiteralPath $root) { Remove-Item -LiteralPath $root -Recurse -Force }
    Write-Output ('removed ' + $root)
    exit 0
}
if (-not $ScriptPath) { Write-Error 'ScriptPath is required'; exit 2 }
if (-not (Test-Path -LiteralPath $ScriptPath)) { Write-Error ('script not found: ' + $ScriptPath); exit 2 }

$powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
if (-not (Test-Path -LiteralPath $powershell)) { $powershell = 'powershell.exe' }
$command = '"' + $powershell + '" -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $ScriptPath + '"'

$open = Join-Path $root 'shell\open\command'
New-Item -Path $open -Force | Out-Null
New-ItemProperty -LiteralPath $root -Name '(default)' -Value ('URL:' + $Protocol) -PropertyType String -Force | Out-Null
New-ItemProperty -LiteralPath $root -Name 'URL Protocol' -Value '' -PropertyType String -Force | Out-Null
New-ItemProperty -LiteralPath $open -Name '(default)' -Value $command -PropertyType String -Force | Out-Null

Write-Output ('registered ' + $root)

