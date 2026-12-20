param(
    [Parameter(Mandatory)][ValidateRange(1, 2147483647)][int]$ProcessId,
    [Parameter(Mandatory)][ValidateNotNullOrEmpty()][string]$Title,
    [string]$Selection,
    [switch]$Cancel
)

$ErrorActionPreference = 'Stop'
$target = Get-Process -Id $ProcessId

# The common dialog's native IDs are stable across UI languages. Address its
# controls directly so the smoke test is independent of desktop focus and UIA providers.
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class PickerControls {
    private delegate bool Visitor(IntPtr hwnd, IntPtr unused);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")]
    private static extern bool EnumChildWindows(IntPtr parent, Visitor callback, IntPtr unused);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr hwnd, StringBuilder name, int capacity);
    [DllImport("user32.dll")]
    private static extern int GetDlgCtrlID(IntPtr hwnd);
    [DllImport("user32.dll")]
    private static extern IntPtr GetParent(IntPtr hwnd);
    [DllImport("user32.dll")]
    private static extern IntPtr GetDlgItem(IntPtr dialog, int id);
    [DllImport("user32.dll")]
    private static extern bool IsWindowEnabled(IntPtr hwnd);
    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint message, UIntPtr wParam,
        string value, uint flags, uint timeout, out UIntPtr result);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam);

    public static IntPtr FindDialog(uint pid, string title) {
        IntPtr hwnd = IntPtr.Zero;
        while ((hwnd = FindWindowEx(IntPtr.Zero, hwnd, "#32770", title)) != IntPtr.Zero) {
            uint owner;
            GetWindowThreadProcessId(hwnd, out owner);
            if (owner == pid) return hwnd;
        }
        return IntPtr.Zero;
    }

    public static IntPtr FindNameField(IntPtr dialog, bool saveDialog) {
        IntPtr field = IntPtr.Zero;
        EnumChildWindows(dialog, delegate(IntPtr hwnd, IntPtr unused) {
            var name = new StringBuilder(64);
            GetClassName(hwnd, name, name.Capacity);
            if (name.ToString() != "Edit" || !IsWindowVisible(hwnd)) return true;
            // The Windows save picker uses an Edit control with ID 1001.
            if (saveDialog && GetDlgCtrlID(hwnd) == 1001) {
                field = hwnd;
                return false;
            }
            for (var p = hwnd; p != dialog && p != IntPtr.Zero; p = GetParent(p)) {
                int id = GetDlgCtrlID(p);
                if (id == 1148 || id == 1152) {
                    field = hwnd;
                    return false;
                }
            }
            return true;
        }, IntPtr.Zero);
        return field;
    }

    public static void SetSelection(IntPtr field, string path) {
        UIntPtr result;
        const uint WM_SETTEXT = 0x000c, SMTO_ABORTIFHUNG = 2;
        if (SendMessageTimeout(field, WM_SETTEXT, UIntPtr.Zero, path, SMTO_ABORTIFHUNG, 2000, out result)
                == IntPtr.Zero || result == UIntPtr.Zero)
            throw new InvalidOperationException("The Windows picker could not accept the test path.");
    }

    public static bool Confirm(IntPtr dialog) {
        return Click(dialog, 1);
    }

    public static bool Cancel(IntPtr dialog) {
        return Click(dialog, 2);
    }

    private static bool Click(IntPtr dialog, int buttonId) {
        const uint BM_CLICK = 0x00f5;
        var button = GetDlgItem(dialog, buttonId);
        return button != IntPtr.Zero && IsWindowEnabled(button) &&
            PostMessage(button, BM_CLICK, IntPtr.Zero, IntPtr.Zero);
    }
}
"@

$timer = [Diagnostics.Stopwatch]::StartNew()
function Wait-Picker([scriptblock]$condition, [string]$description) {
    while (-not $target.HasExited -and $timer.Elapsed.TotalSeconds -lt 25) {
        $result = & $condition
        if ($result) { return $result }
        Start-Sleep -Milliseconds 100
    }
    throw "Could not find $description in '$Title' (process $ProcessId)."
}

$dialog = Wait-Picker {
    $hwnd = [PickerControls]::FindDialog($ProcessId, $Title)
    if ($hwnd -ne [IntPtr]::Zero) { $hwnd }
} 'the dialog'
if ($Cancel) {
    $null = Wait-Picker { [PickerControls]::Cancel($dialog) } 'the cancel button'
} else {
    $field = Wait-Picker {
        $hwnd = [PickerControls]::FindNameField($dialog, $Title.StartsWith('Save '))
        if ($hwnd -ne [IntPtr]::Zero) { $hwnd }
    } 'the path field'
    [PickerControls]::SetSelection($field, $Selection)
    $null = Wait-Picker { [PickerControls]::Confirm($dialog) } 'the confirmation button'
}
$null = Wait-Picker { [PickerControls]::FindDialog($ProcessId, $Title) -eq [IntPtr]::Zero } 'confirmation that the dialog closed'
