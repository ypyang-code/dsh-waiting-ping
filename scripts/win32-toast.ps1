# dsh-waiting-ping — send one Windows toast through WinRT.
# Usage:
#   powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -STA -WindowStyle Hidden `
#     -File win32-toast.ps1 -PayloadPath <json>
# Payload: { title, body, scenario: 'default'|'reminder', silent: bool, aumid: string,
#            launch?: string, openLabel?: string }
# With `launch`, clicking the banner (or the action button) activates that protocol, which
# is how "click the toast to jump back to DSH" works - a plain toast would just vanish.
# Exits non-zero when Windows refuses the toast, so the Host half can report it.
param(
    [Parameter(Mandatory = $true)][string]$PayloadPath
)
$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $PayloadPath)) {
    Write-Error "payload not found: $PayloadPath"
    exit 2
}

$payload = Get-Content -Raw -Encoding UTF8 -LiteralPath $PayloadPath | ConvertFrom-Json

[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null

$title = if ($payload.title) { [string]$payload.title } else { 'DeepSeek Harness' }
$body = if ($payload.body) { [string]$payload.body } else { '' }
$scenario = if ($payload.scenario -eq 'reminder') { 'reminder' } else { 'default' }
$audio = if ($payload.silent -eq $true) { '<audio silent="true" />' } else { '<audio src="ms-winsoundevent:Notification.Default" />' }

$escapedTitle = [System.Security.SecurityElement]::Escape($title)
$escapedBody = [System.Security.SecurityElement]::Escape($body)

$launch = if ($payload.launch) { [string]$payload.launch } else { '' }
$escapedLaunch = [System.Security.SecurityElement]::Escape($launch)
$escapedLabel = [System.Security.SecurityElement]::Escape([string]$payload.openLabel)
$activation = if ($launch) { ' activationType="protocol" launch="' + $escapedLaunch + '"' } else { '' }
$actions = if ($launch) {
    '<actions><action content="' + $escapedLabel + '" activationType="protocol" arguments="' + $escapedLaunch + '" /></actions>'
} else { '' }

$xmlText = '<toast' + $activation + ' scenario="' + $scenario + '">' +
    '<visual><binding template="ToastGeneric">' +
    '<text>' + $escapedTitle + '</text>' +
    '<text>' + $escapedBody + '</text>' +
    '</binding></visual>' + $audio + $actions + '</toast>'

$document = New-Object Windows.Data.Xml.Dom.XmlDocument
$document.LoadXml($xmlText)

$toast = New-Object Windows.UI.Notifications.ToastNotification($document)

# Try the plugin identity first; if the AUMID is not registered on this machine Windows
# refuses with 0x80073D54 ("process has no package identity"), so fall back to identities
# the OS already knows instead of losing the reminder.
$candidates = New-Object System.Collections.ArrayList
if ($payload.aumid) { [void]$candidates.Add([string]$payload.aumid) }
[void]$candidates.Add('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe')
[void]$candidates.Add('')

$errors = @()
foreach ($appId in $candidates) {
    try {
        if ($appId) {
            $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId)
        } else {
            $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier()
        }
        $notifier.Show($toast)
        $label = if ($appId) { $appId } else { '<process>' }
        Write-Output ('shown via ' + $label)
        exit 0
    } catch {
        $errors += (($appId, $_.Exception.Message) -join ' => ')
    }
}

Write-Error ('toast show failed: ' + ($errors -join ' | '))
exit 3
