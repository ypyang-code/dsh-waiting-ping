# dsh-waiting-ping - bring the DeepSeek Harness window to the foreground.
#
# Invoked by the HKCU protocol handler when the user clicks a toast. Windows toast
# clicks only dismiss the banner, so the "jump back" has to be done by us.
# Exit 0 = a window was activated, 3 = no matching window, 4 = found but refused.
param(
    [string]$TitleMatch = 'DeepSeek Harness',
    [Parameter(ValueFromRemainingArguments = $true)][string[]]$Rest
)
$ErrorActionPreference = 'SilentlyContinue'

Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;

public static class DshFocus
{
    public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int cmd);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll")] private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool attach);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();

    private static string TitleOf(IntPtr hWnd)
    {
        var sb = new StringBuilder(512);
        GetWindowText(hWnd, sb, sb.Capacity);
        return sb.ToString();
    }

    // Exact suffix match wins ("<session> - DeepSeek Harness"); otherwise the first
    // window that merely contains the name, so a renamed session still comes back.
    public static IntPtr Find(string match)
    {
        IntPtr exact = IntPtr.Zero;
        IntPtr loose = IntPtr.Zero;
        EnumWindows((hWnd, lParam) =>
        {
            if (!IsWindowVisible(hWnd)) return true;
            var title = TitleOf(hWnd).Trim();
            if (title.Length == 0) return true;
            if (title.EndsWith(match, StringComparison.OrdinalIgnoreCase)) { exact = hWnd; return false; }
            if (loose == IntPtr.Zero && title.IndexOf(match, StringComparison.OrdinalIgnoreCase) >= 0) loose = hWnd;
            return true;
        }, IntPtr.Zero);
        return exact != IntPtr.Zero ? exact : loose;
    }

    public static bool Activate(IntPtr hWnd)
    {
        if (hWnd == IntPtr.Zero) return false;
        if (IsIconic(hWnd)) ShowWindow(hWnd, 9);
        SetForegroundWindow(hWnd);
        BringWindowToTop(hWnd);
        if (GetForegroundWindow() == hWnd) return true;
        // Foreground lock: borrow the foreground thread's input queue, retry, detach.
        uint pid;
        uint otherThread = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
        uint thisThread = GetCurrentThreadId();
        if (otherThread != 0 && otherThread != thisThread)
        {
            AttachThreadInput(thisThread, otherThread, true);
            SetForegroundWindow(hWnd);
            AttachThreadInput(thisThread, otherThread, false);
        }
        return GetForegroundWindow() == hWnd;
    }
}
'@

$window = [DshFocus]::Find($TitleMatch)
if ($window -eq [IntPtr]::Zero) { exit 3 }
if ([DshFocus]::Activate($window)) { exit 0 }
exit 4

