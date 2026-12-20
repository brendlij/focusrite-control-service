using System.Drawing;
using System.Windows;
using System.Windows.Forms;
using System.Windows.Threading;
using FocusriteTray.Models;
using FocusriteTray.Services;
using FocusriteTray.Views;
using Application = System.Windows.Application;

namespace FocusriteTray;

public partial class App : Application
{
    private Mutex? _singleInstanceMutex;
    private NotifyIcon? _notifyIcon;
    private TrayIconRenderer? _iconRenderer;
    private IpcClient? _ipc;
    private Fc2WindowManager? _fc2;
    private GlobalHotkeyManager? _hotkeys;
    private DispatcherTimer? _animTimer;
    private DispatcherTimer? _heartbeatTimer;

    private QuickControlPopup? _popup;
    private SettingsWindow? _settingsWindow;
    private StatusWindow? _statusWindow;

    private ServiceOverview? _latestOverview;
    private TrayVisualState _visualState = TrayVisualState.Connecting;
    private int _animFrame;
    private string _lastNotifiedState = "";

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        _singleInstanceMutex = new Mutex(true, @"Local\FocusriteControlTrayCompanion_SingleInstance", out bool createdNew);
        if (!createdNew)
        {
            Shutdown();
            return;
        }

        ThemeManager.ApplyTheme("system");

        _iconRenderer = new TrayIconRenderer();
        _fc2 = new Fc2WindowManager();
        _ipc = new IpcClient();
        _hotkeys = new GlobalHotkeyManager();

        SetupTrayIcon();
        WireEvents();

        _animTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(350) };
        _animTimer.Tick += (_, _) =>
        {
            if (_visualState == TrayVisualState.Connecting && _notifyIcon != null && _iconRenderer != null)
            {
                _animFrame = (_animFrame + 1) % 4;
                _notifyIcon.Icon = _iconRenderer.GetIcon(_visualState, _animFrame);
            }
        };
        _animTimer.Start();

        _heartbeatTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(10) };
        _heartbeatTimer.Tick += async (_, _) =>
        {
            if (_ipc != null && _fc2 != null)
            {
                await _ipc.SendHeartbeatAsync(_fc2.IsFc2Running(), _fc2.IsFc2WindowVisible());
            }
        };
        _heartbeatTimer.Start();

        _ipc.StartEventStream();
    }

    private void SetupTrayIcon()
    {
        var menu = new ContextMenuStrip();
        menu.Items.Add("Quick Controls", null, (_, _) => ShowQuickPopup());
        menu.Items.Add("Toggle MAIN / ALT", null, async (_, _) => await _ipc!.SendCommandAsync("monitor.alt.toggle"));
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Open Focusrite Control 2", null, async (_, _) => await _fc2!.ShowFc2WindowAsync(_latestOverview?.Config?.Fc2?.ExecutablePath));
        menu.Items.Add("Hide Focusrite Control 2 to Background", null, (_, _) => _fc2!.HideFc2ToBackground());
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Device Status & Controls...", null, (_, _) => OpenStatusWindow());
        menu.Items.Add("Settings...", null, (_, _) => OpenSettingsWindow());
        menu.Items.Add("Reconnect", null, async (_, _) => await _ipc!.SendCommandAsync("service.reconnect"));
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Exit Tray App (Service keeps running)", null, (_, _) => Shutdown());

        _notifyIcon = new NotifyIcon
        {
            Icon = _iconRenderer!.GetIcon(TrayVisualState.Connecting, 0),
            Text = "Focusrite Control — Connecting...",
            Visible = true,
            ContextMenuStrip = menu,
        };

        _notifyIcon.MouseClick += (_, args) =>
        {
            if (args.Button == MouseButtons.Left)
            {
                Dispatcher.Invoke(ShowQuickPopup);
            }
        };
    }

    private void WireEvents()
    {
        _ipc!.OverviewReceived += overview =>
        {
            Dispatcher.Invoke(() => ApplyOverview(overview));
        };

        _ipc.ServiceReachabilityChanged += reachable =>
        {
            Dispatcher.Invoke(() =>
            {
                if (!reachable)
                {
                    _visualState = TrayVisualState.Warning;
                    UpdateTrayVisuals("Focusrite Service offline — waiting...");
                    _popup?.UpdateFromOverview(null, serviceReachable: false, fc2Visible: _fc2?.IsFc2WindowVisible() ?? false);
                }
            });
        };

        _ipc.AgentCommandReceived += async cmd =>
        {
            if (cmd.Command == "ensure_fc2_running")
            {
                string? exe = cmd.Params.TryGetProperty("executablePath", out var ep) ? ep.GetString() : null;
                bool hide = !cmd.Params.TryGetProperty("hideToBackground", out var hb) || hb.GetBoolean();
                await _fc2!.EnsureFc2RunningAsync(exe, hideToBackground: hide);
                await _ipc.SendHeartbeatAsync(_fc2.IsFc2Running(), _fc2.IsFc2WindowVisible());
            }
            else if (cmd.Command == "hide_fc2")
            {
                _fc2!.HideFc2ToBackground();
                await _ipc.SendHeartbeatAsync(_fc2.IsFc2Running(), _fc2.IsFc2WindowVisible());
            }
            else if (cmd.Command == "show_fc2")
            {
                await _fc2!.ShowFc2WindowAsync(_latestOverview?.Config?.Fc2?.ExecutablePath);
                await _ipc.SendHeartbeatAsync(_fc2.IsFc2Running(), _fc2.IsFc2WindowVisible());
            }
        };

        _hotkeys!.HotkeyTriggered += async action =>
        {
            double step = _latestOverview?.Config?.Ui?.VolumeStepDb ?? 2.0;
            switch (action)
            {
                case "volumeUp":
                    await _ipc.SendCommandAsync("monitor.gain.adjust", new { delta = step });
                    break;
                case "volumeDown":
                    await _ipc.SendCommandAsync("monitor.gain.adjust", new { delta = -step });
                    break;
                case "toggleMute":
                    await _ipc.SendCommandAsync("monitor.mute.toggle");
                    break;
                case "toggleDim":
                    await _ipc.SendCommandAsync("monitor.dim.toggle");
                    break;
                case "toggleAlt":
                    await _ipc.SendCommandAsync("monitor.alt.toggle");
                    break;
            }
        };
    }

    private void ApplyOverview(ServiceOverview overview)
    {
        bool configChanged = _latestOverview?.Config?.Ui?.Theme != overview.Config?.Ui?.Theme;
        bool shortcutsChanged = System.Text.Json.JsonSerializer.Serialize(_latestOverview?.Config?.Ui?.Shortcuts)
            != System.Text.Json.JsonSerializer.Serialize(overview.Config?.Ui?.Shortcuts);

        _latestOverview = overview;

        if (configChanged)
        {
            ThemeManager.ApplyTheme(overview.Config?.Ui?.Theme);
        }
        if (shortcutsChanged && overview.Config?.Ui?.Shortcuts != null)
        {
            _hotkeys?.ApplyShortcuts(overview.Config.Ui.Shortcuts);
        }

        string connState = overview.Health?.Connection?.State ?? "DISCONNECTED";
        bool altActive = overview.State?.Monitor?.Alt == true;

        _visualState = connState switch
        {
            "READY" => TrayVisualState.Connected,
            "DISCOVERING" or "CONNECTING" or "RECONNECTING" => TrayVisualState.Connecting,
            "WAITING_FOR_FC2" or "PAIRING_REQUIRED" => TrayVisualState.Warning,
            "ERROR" => TrayVisualState.Error,
            _ => TrayVisualState.Disconnected,
        };

        string devName = overview.Device?.ProductName ?? "Focusrite Scarlett";
        string tooltip = connState == "READY"
            ? $"{devName}\n{overview.State?.Monitor?.Profile ?? "Main"} | {overview.State?.Monitor?.Gain:0} dB{(overview.State?.Monitor?.Mute == true ? " [MUTE]" : "")}{(overview.State?.Monitor?.Dim == true ? " [DIM]" : "")}"
            : $"{devName}\nState: {connState}";

        UpdateTrayVisuals(tooltip, altActive);

        if (overview.Config?.Ui?.Notifications == true && _lastNotifiedState != connState && !string.IsNullOrEmpty(_lastNotifiedState))
        {
            if (connState is "READY" or "PAIRING_REQUIRED" or "ERROR")
            {
                _notifyIcon?.ShowBalloonTip(2500, "Focusrite Control", overview.Health?.Connection?.Reason ?? connState,
                    connState == "READY" ? ToolTipIcon.Info : ToolTipIcon.Warning);
            }
        }
        _lastNotifiedState = connState;

        bool fc2Vis = _fc2?.IsFc2WindowVisible() ?? false;
        _popup?.UpdateFromOverview(overview, serviceReachable: true, fc2Visible: fc2Vis);
        _statusWindow?.UpdateFromOverview(overview);
        _settingsWindow?.SyncOverview(overview);
    }

    private void UpdateTrayVisuals(string tooltip, bool altActive = false)
    {
        if (_notifyIcon == null || _iconRenderer == null) return;
        _notifyIcon.Icon = _iconRenderer.GetIcon(_visualState, _animFrame, altActive);
        // NotifyIcon.Text limit is 127 characters
        _notifyIcon.Text = tooltip.Length > 125 ? tooltip[..125] : tooltip;
    }

    public void ShowQuickPopup()
    {
        if (_popup == null)
        {
            _popup = new QuickControlPopup(_ipc!, _fc2!, OpenSettingsWindow, OpenStatusWindow);
        }

        if (_popup.IsVisible)
        {
            _popup.Hide();
            return;
        }

        _popup.UpdateFromOverview(_latestOverview, _ipc!.IsServiceReachable, _fc2!.IsFc2WindowVisible());
        _popup.PositionNearTray();
        _popup.Show();
        _popup.Activate();
    }

    public void OpenSettingsWindow()
    {
        _popup?.Hide();
        if (_settingsWindow == null || !_settingsWindow.IsLoaded)
        {
            _settingsWindow = new SettingsWindow(_ipc!, _fc2!, _hotkeys!) { Icon = _iconRenderer?.CreateWindowIcon() };
            _settingsWindow.Closed += (_, _) => _settingsWindow = null;
        }
        if (_latestOverview != null) _settingsWindow.LoadFromOverview(_latestOverview);
        _settingsWindow.Show();
        _settingsWindow.Activate();
    }

    public void OpenStatusWindow()
    {
        _popup?.Hide();
        if (_statusWindow == null || !_statusWindow.IsLoaded)
        {
            _statusWindow = new StatusWindow(_ipc!) { Icon = _iconRenderer?.CreateWindowIcon() };
            _statusWindow.Closed += (_, _) => _statusWindow = null;
        }
        if (_latestOverview != null) _statusWindow.UpdateFromOverview(_latestOverview);
        _statusWindow.Show();
        _statusWindow.Activate();
    }

    protected override void OnExit(ExitEventArgs e)
    {
        _animTimer?.Stop();
        _heartbeatTimer?.Stop();
        _hotkeys?.Dispose();
        _ipc?.Dispose();
        if (_notifyIcon != null)
        {
            _notifyIcon.Visible = false;
            _notifyIcon.Dispose();
        }
        _iconRenderer?.Dispose();
        _singleInstanceMutex?.ReleaseMutex();
        _singleInstanceMutex?.Dispose();
        base.OnExit(e);
    }
}
