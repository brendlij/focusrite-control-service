using System.Runtime.InteropServices;
using System.Windows.Input;
using System.Windows.Interop;
using FocusriteTray.Models;

namespace FocusriteTray.Services;

public sealed class GlobalHotkeyManager : IDisposable
{
    private const int WM_HOTKEY = 0x0312;
    private const uint MOD_ALT = 0x0001;
    private const uint MOD_CONTROL = 0x0002;
    private const uint MOD_SHIFT = 0x0004;
    private const uint MOD_WIN = 0x0008;
    private const uint MOD_NOREPEAT = 0x4000;

    private readonly HwndSource _hwndSource;
    private readonly Dictionary<int, string> _registered = new();
    private ShortcutsConfigDto? _lastShortcuts;
    private int _nextId = 9000;

    public bool IsSuspended { get; set; }
    public event Action<string>? HotkeyTriggered;

    public void PauseForRecording()
    {
        IsSuspended = true;
        UnregisterAll();
    }

    public void ResumeAfterRecording()
    {
        IsSuspended = false;
        if (_lastShortcuts != null)
        {
            ApplyShortcuts(_lastShortcuts);
        }
    }

    private static readonly HashSet<string> ReservedCombos = new(StringComparer.OrdinalIgnoreCase)
    {
        "Ctrl+C", "Ctrl+V", "Ctrl+X", "Ctrl+Z", "Ctrl+Y", "Ctrl+A", "Ctrl+S", "Ctrl+W", "Ctrl+T", "Ctrl+F",
        "Alt+F4", "Alt+Tab", "Alt+Space", "Ctrl+Alt+Delete", "Ctrl+Shift+Escape",
    };

    public static bool IsReservedSystemCombo(string spec) => ReservedCombos.Contains(spec.Trim());

    public static bool IsFunctionKeyF13ToF24(Key key) => key >= Key.F13 && key <= Key.F24;

    public static bool IsModifierKey(Key key) => key is
        Key.LeftCtrl or Key.RightCtrl or
        Key.LeftAlt or Key.RightAlt or
        Key.LeftShift or Key.RightShift or
        Key.LWin or Key.RWin or Key.System;

    public static string FormatKey(Key key)
    {
        if (key >= Key.D0 && key <= Key.D9) return ((int)(key - Key.D0)).ToString();
        return key.ToString();
    }

    [DllImport("user32.dll")] private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);
    [DllImport("user32.dll")] private static extern bool UnregisterHotKey(IntPtr hWnd, int id);

    public GlobalHotkeyManager()
    {
        var parameters = new HwndSourceParameters("FocusriteTrayHotkeyHost")
        {
            Width = 0,
            Height = 0,
            WindowStyle = 0,
        };
        _hwndSource = new HwndSource(parameters);
        _hwndSource.AddHook(WndProc);
    }

    public Dictionary<string, bool> ApplyShortcuts(ShortcutsConfigDto? shortcuts)
    {
        _lastShortcuts = shortcuts;
        UnregisterAll();
        var results = new Dictionary<string, bool>();
        if (shortcuts == null) return results;

        var bindings = new (string Action, string? Spec)[]
        {
            ("volumeUp", shortcuts.VolumeUp),
            ("volumeDown", shortcuts.VolumeDown),
            ("toggleMute", shortcuts.ToggleMute),
            ("toggleDim", shortcuts.ToggleDim),
            ("toggleAlt", shortcuts.ToggleAlt),
        };

        foreach (var (action, spec) in bindings)
        {
            if (string.IsNullOrWhiteSpace(spec))
            {
                results[action] = true; // Disabled intentionally
                continue;
            }
            if (TryParseShortcut(spec, out uint mods, out uint vk))
            {
                int id = _nextId++;
                bool ok = RegisterHotKey(_hwndSource.Handle, id, mods | MOD_NOREPEAT, vk);
                if (ok) _registered[id] = action;
                results[action] = ok;
            }
            else
            {
                results[action] = false;
            }
        }
        return results;
    }

    public static bool TryParseShortcut(string spec, out uint modifiers, out uint virtualKey)
    {
        modifiers = 0;
        virtualKey = 0;
        var parts = spec.Split('+', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (parts.Length == 0) return false;

        Key? key = null;
        foreach (var part in parts)
        {
            switch (part.ToLowerInvariant())
            {
                case "ctrl":
                case "control":
                    modifiers |= MOD_CONTROL;
                    break;
                case "alt":
                    modifiers |= MOD_ALT;
                    break;
                case "shift":
                    modifiers |= MOD_SHIFT;
                    break;
                case "win":
                case "windows":
                    modifiers |= MOD_WIN;
                    break;
                default:
                    if (Enum.TryParse<Key>(part, ignoreCase: true, out var parsed))
                    {
                        key = parsed;
                    }
                    else if (part.Length == 1 && char.IsDigit(part[0]))
                    {
                        key = Enum.Parse<Key>("D" + part);
                    }
                    break;
            }
        }

        if (key == null || key == Key.None) return false;
        virtualKey = (uint)KeyInterop.VirtualKeyFromKey(key.Value);
        return virtualKey != 0;
    }

    public void UnregisterAll()
    {
        foreach (var id in _registered.Keys.ToList())
        {
            UnregisterHotKey(_hwndSource.Handle, id);
        }
        _registered.Clear();
    }

    private IntPtr WndProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (msg == WM_HOTKEY)
        {
            if (IsSuspended)
            {
                handled = true;
                return IntPtr.Zero;
            }
            int id = wParam.ToInt32();
            if (_registered.TryGetValue(id, out var action))
            {
                handled = true;
                HotkeyTriggered?.Invoke(action);
            }
        }
        return IntPtr.Zero;
    }

    public void Dispose()
    {
        UnregisterAll();
        _hwndSource.RemoveHook(WndProc);
        _hwndSource.Dispose();
    }
}
