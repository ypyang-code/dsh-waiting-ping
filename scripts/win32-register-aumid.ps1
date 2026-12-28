# dsh-waiting-ping — register a Start Menu shortcut that carries the plugin's own AUMID.
#
# Windows only shows a toast *banner* for an app identity it knows: an AUMID that has a
# matching Start Menu shortcut. Without this the toast is filed into Action Center and the
# user never sees a banner. The script is idempotent and safe to run on every boot.
#
# Usage:
#   powershell ... -File win32-register-aumid.ps1 -Aumid "DSH.WaitingPing" `
#       [-ShortcutPath <lnk>] [-TargetPath <exe>] [-IconPath <exe>]
# ASCII only: Windows PowerShell 5.1 reads BOM-less UTF-8 as ANSI, which breaks param binding.
param(
    [string]$Aumid = 'DSH.WaitingPing',
    [string]$ShortcutPath = '',
    [string]$TargetPath = '',
    [string]$IconPath = '',
    [switch]$Remove
)
$ErrorActionPreference = 'Stop'

if (-not $ShortcutPath) {
    $ShortcutPath = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\DSH Waiting Ping.lnk'
}
if (-not $TargetPath) {
    $TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
}
if (-not $IconPath) { $IconPath = $TargetPath }

# Uninstall path: drop the shortcut so the plugin stops owning an app identity.
if ($Remove) {
    if (Test-Path -LiteralPath $ShortcutPath) {
        Remove-Item -LiteralPath $ShortcutPath -Force
        Write-Output 'removed'
    } else {
        Write-Output 'absent'
    }
    exit 0
}

# A shortcut that exists with a wrong or missing AUMID still looks "registered" while the
# banner stays off, so read the property back and rewrite when it does not match.
function Get-ShortcutAumid([string]$path) {
    try {
        $shell = New-Object -ComObject Shell.Application
        $folder = $shell.Namespace((Split-Path -Parent $path))
        $item = $folder.ParseName((Split-Path -Leaf $path))
        return [string]$item.ExtendedProperty('System.AppUserModel.ID')
    } catch {
        return ''
    }
}

if (Test-Path -LiteralPath $ShortcutPath) {
    if ((Get-ShortcutAumid $ShortcutPath) -eq $Aumid) {
        Write-Output 'already-registered'
        exit 0
    }
    Remove-Item -LiteralPath $ShortcutPath -Force
}

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class WaitingPingShortcut
{
    [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
    private class ShellLinkCom {}

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
    private interface IShellLinkW
    {
        void GetPath([Out] StringBuilder pszFile, int cch, IntPtr pfd, uint fFlags);
        void GetIDList(out IntPtr ppidl);
        void SetIDList(IntPtr pidl);
        void GetDescription([Out] StringBuilder pszName, int cch);
        void SetDescription(string pszName);
        void GetWorkingDirectory([Out] StringBuilder pszDir, int cch);
        void SetWorkingDirectory(string pszDir);
        void GetArguments([Out] StringBuilder pszArgs, int cch);
        void SetArguments(string pszArgs);
        void GetHotkey(out short pwHotkey);
        void SetHotkey(short wHotkey);
        void GetShowCmd(out int piShowCmd);
        void SetShowCmd(int iShowCmd);
        void GetIconLocation([Out] StringBuilder pszIconPath, int cch, out int piIcon);
        void SetIconLocation(string pszIconPath, int iIcon);
        void SetRelativePath(string pszPathRel, uint dwReserved);
        void Resolve(IntPtr hwnd, uint fFlags);
        void SetPath(string pszFile);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PropertyKey
    {
        public Guid fmtid;
        public uint pid;
        public PropertyKey(Guid fmtid, uint pid) { this.fmtid = fmtid; this.pid = pid; }
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct PropVariant
    {
        [FieldOffset(0)] public ushort vt;
        [FieldOffset(8)] public IntPtr pointerValue;
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
    private interface IPropertyStore
    {
        void GetCount(out uint cProps);
        void GetAt(uint iProp, out PropertyKey key);
        void GetValue(ref PropertyKey key, out PropVariant value);
        void SetValue(ref PropertyKey key, ref PropVariant value);
        void Commit();
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("0000010B-0000-0000-C000-000000000046")]
    private interface IPersistFile
    {
        void GetClassID(out Guid clsid);
        void IsDirty();
        void Load(string fileName, uint mode);
        void Save(string fileName, bool remember);
        void SaveCompleted(string fileName);
        void GetCurFile(out string fileName);
    }

    // PKEY_AppUserModel_ID = {9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}, pid 5.
    // pid 12 is PKEY_AppUserModel_StartPinOption: writing the id there leaves
    // System.AppUserModel.ID empty, which silently disables the banner.
    private static readonly PropertyKey AppUserModelId =
        new PropertyKey(new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), 5);

    public static void Register(string shortcutPath, string aumid, string targetPath, string iconPath)
    {
        IShellLinkW link = (IShellLinkW)(object)new ShellLinkCom();
        link.SetPath(targetPath);
        link.SetArguments("");
        link.SetIconLocation(iconPath, 0);

        var store = (IPropertyStore)link;
        var key = AppUserModelId;
        var value = new PropVariant();
        value.vt = 31; // VT_LPWSTR
        value.pointerValue = Marshal.StringToCoTaskMemUni(aumid);
        try
        {
            store.SetValue(ref key, ref value);
            store.Commit();
        }
        finally
        {
            Marshal.FreeCoTaskMem(value.pointerValue);
        }

        ((IPersistFile)link).Save(shortcutPath, true);
    }
}
'@

$directory = Split-Path -Parent $ShortcutPath
if (-not (Test-Path -LiteralPath $directory)) {
    New-Item -ItemType Directory -Path $directory -Force | Out-Null
}

[WaitingPingShortcut]::Register($ShortcutPath, $Aumid, $TargetPath, $IconPath)
Write-Output ('registered: ' + $ShortcutPath)
