using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace FocusriteTray.Services;

public sealed class Fc2WindowManager
{
    private const string DefaultFc2Path = @"C:\Program Files\Focusrite\Focusrite Control 2\Focusrite Control 2.exe";
    private const string Fc2ProcessName = "Focusrite Control 2";
    private const int SW_HIDE = 0;
    private const int SW_SHOW = 5;
    private const int SW_RESTORE = 9;

    private DateTime _lastLaunchAttemptUtc = DateTime.MinValue;
    private readonly SemaphoreSlim _launchLock = new(1, 1);

    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hWnd);

    public bool IsFc2Running() => Process.GetProcessesByName(Fc2ProcessName).Length > 0;

    public IntPtr FindFc2MainWindow()
    {
        var procs = Process.GetProcessesByName(Fc2ProcessName);
        if (procs.Length == 0) return IntPtr.Zero;
        var pids = procs.Select(p => (uint)p.Id).ToHashSet();

        IntPtr found = IntPtr.Zero;
        EnumWindows((hWnd, _) =>
        {
            GetWindowThreadProcessId(hWnd, out uint wpid);
            if (!pids.Contains(wpid)) return true;

            var sb = new StringBuilder(256);
            GetWindowText(hWnd, sb, sb.Capacity);
            if (string.Equals(sb.ToString(), Fc2ProcessName, StringComparison.OrdinalIgnoreCase))
            {
                found = hWnd;
                return false;
            }
            return true;
        }, IntPtr.Zero);

        return found;
    }

    public bool IsFc2WindowVisible()
    {
        var hwnd = FindFc2MainWindow();
        return hwnd != IntPtr.Zero && IsWindowVisible(hwnd);
    }

    public bool HideFc2ToBackground()
    {
        var hwnd = FindFc2MainWindow();
        if (hwnd == IntPtr.Zero) return false;
        ShowWindow(hwnd, SW_HIDE);
        return true;
    }

    public async Task<bool> ShowFc2WindowAsync(string? executablePath = null)
    {
        if (!IsFc2Running())
        {
            await EnsureFc2RunningAsync(executablePath, hideToBackground: false);
        }

        for (int i = 0; i < 20; i++)
        {
            var hwnd = FindFc2MainWindow();
            if (hwnd != IntPtr.Zero)
            {
                ShowWindow(hwnd, SW_SHOW);
                ShowWindow(hwnd, SW_RESTORE);
                SetForegroundWindow(hwnd);
                return true;
            }
            await Task.Delay(250);
        }
        return false;
    }

    public async Task<bool> EnsureFc2RunningAsync(string? executablePath = null, bool hideToBackground = true, IEnumerable<string>? extraArgs = null)
    {
        await _launchLock.WaitAsync();
        try
        {
            if (IsFc2Running())
            {
                if (hideToBackground) HideFc2ToBackground();
                return true;
            }

            if ((DateTime.UtcNow - _lastLaunchAttemptUtc).TotalSeconds < 12)
            {
                return false;
            }
            _lastLaunchAttemptUtc = DateTime.UtcNow;

            var exe = string.IsNullOrWhiteSpace(executablePath) ? DefaultFc2Path : executablePath;
            if (!File.Exists(exe)) return false;

            var args = extraArgs?.Any() == true
                ? string.Join(" ", extraArgs)
                : "--bypass-updater --skip-first-update-check";

            var psi = new ProcessStartInfo
            {
                FileName = exe,
                Arguments = args,
                UseShellExecute = true,
                WindowStyle = hideToBackground ? ProcessWindowStyle.Minimized : ProcessWindowStyle.Normal,
            };
            Process.Start(psi);

            if (hideToBackground)
            {
                // Poll briefly until FC2 creates its top-level window, then hide it completely from the taskbar
                for (int i = 0; i < 32; i++)
                {
                    await Task.Delay(250);
                    var hwnd = FindFc2MainWindow();
                    if (hwnd != IntPtr.Zero && IsWindowVisible(hwnd))
                    {
                        ShowWindow(hwnd, SW_HIDE);
                        break;
                    }
                }
            }
            return true;
        }
        catch
        {
            return false;
        }
        finally
        {
            _launchLock.Release();
        }
    }
}
