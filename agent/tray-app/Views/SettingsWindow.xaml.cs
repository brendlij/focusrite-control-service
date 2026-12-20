using System.Diagnostics;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using FocusriteTray.Models;
using FocusriteTray.Services;
using Microsoft.Win32;
using Brush = System.Windows.Media.Brush;
using TextBox = System.Windows.Controls.TextBox;

namespace FocusriteTray.Views;

public partial class SettingsWindow : Window
{
    private const string DisabledLabel = "Disabled";
    private const string RecordingPrompt = "Press shortcut… (Space to clear, Esc to cancel)";

    private readonly IpcClient _ipc;
    private readonly Fc2WindowManager _fc2;
    private readonly GlobalHotkeyManager _hotkeys;
    private readonly Dictionary<TextBox, string> _shortcutValues = new();
    private TextBox? _recordingBox;
    private string? _logsDir;
    private string? _pendingServerKey;
    private string? _fc2ExePath;

    public SettingsWindow(IpcClient ipc, Fc2WindowManager fc2, GlobalHotkeyManager hotkeys)
    {
        InitializeComponent();
        _ipc = ipc;
        _fc2 = fc2;
        _hotkeys = hotkeys;
        SourceInitialized += (_, _) => ThemeManager.ApplyWindowChrome(this);
        Closed += (_, _) => _hotkeys.ResumeAfterRecording();
    }

    private void Nav_Checked(object sender, RoutedEventArgs e)
    {
        if (!IsLoaded) return;
        PanelGeneral.Visibility = NavGeneral.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
        PanelProfiles.Visibility = NavProfiles.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
        PanelIntegrations.Visibility = NavIntegrations.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
        PanelDevice.Visibility = NavDevice.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
        PanelShortcuts.Visibility = NavShortcuts.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
        PanelAdvanced.Visibility = NavAdvanced.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
    }

    public void LoadFromOverview(ServiceOverview overview)
    {
        var cfg = overview.Config;
        if (cfg != null)
        {
            StartWithWindowsBox.IsChecked = cfg.Ui?.StartWithWindows ?? true;
            AutoStartFc2Box.IsChecked = cfg.Fc2?.AutoStart ?? true;
            HideFc2BgBox.IsChecked = cfg.Fc2?.HideToBackground ?? true;
            NotificationsBox.IsChecked = cfg.Ui?.Notifications ?? true;
            SelectCombo(ThemeCombo, cfg.Ui?.Theme ?? "system");

            MainProfileNameBox.Text = cfg.MonitorProfiles?.Main?.Name ?? "Main";
            AltProfileNameBox.Text = cfg.MonitorProfiles?.Alt?.Name ?? "ALT";

            SafetyEnabledBox.IsChecked = cfg.Safety?.Enabled ?? true;
            SafetyMaxMonitorBox.Text = (cfg.Safety?.MaxMonitorGainDb ?? -10).ToString();
            SafetyMaxHpBox.Text = (cfg.Safety?.MaxHeadphoneGainDb ?? -10).ToString();
            SafetyMaxOutputBox.Text = (cfg.Safety?.MaxOutputGainDb ?? 0).ToString();
            SelectCombo(SafetyBehaviorCombo, cfg.Safety?.Behavior ?? "reject");
            SafetyApplyApiBox.IsChecked = cfg.Safety?.ApplyToApi ?? true;
            SafetyApplyMqttBox.IsChecked = cfg.Safety?.ApplyToMqtt ?? true;
            SafetyApplyTrayBox.IsChecked = cfg.Safety?.ApplyToTray ?? true;

            ApiEnabledBox.IsChecked = cfg.Api?.Enabled ?? true;
            ApiHostBox.Text = cfg.Api?.Host ?? "127.0.0.1";
            ApiPortBox.Text = (cfg.Api?.Port ?? 41780).ToString();
            ApiTokenBox.Text = cfg.Api?.AccessToken ?? "";

            MqttEnabledBox.IsChecked = cfg.Mqtt?.Enabled ?? false;
            MqttTlsBox.IsChecked = cfg.Mqtt?.Tls ?? false;
            MqttDiscoveryBox.IsChecked = cfg.Mqtt?.DiscoveryEnabled ?? true;
            MqttHostBox.Text = cfg.Mqtt?.Host ?? "127.0.0.1";
            MqttPortBox.Text = (cfg.Mqtt?.Port ?? 1883).ToString();
            MqttUserBox.Text = cfg.Mqtt?.Username ?? "";
            MqttPassBox.Text = cfg.Mqtt?.Password ?? "";
            MqttBaseTopicBox.Text = cfg.Mqtt?.BaseTopic ?? "focusrite/scarlett";
            MqttPrefixBox.Text = cfg.Mqtt?.DiscoveryPrefix ?? "homeassistant";

            SetShortcutValue(ShortcutVolUpBox, cfg.Ui?.Shortcuts?.VolumeUp ?? "");
            SetShortcutValue(ShortcutVolDownBox, cfg.Ui?.Shortcuts?.VolumeDown ?? "");
            SetShortcutValue(ShortcutMuteBox, cfg.Ui?.Shortcuts?.ToggleMute ?? "");
            SetShortcutValue(ShortcutDimBox, cfg.Ui?.Shortcuts?.ToggleDim ?? "");
            SetShortcutValue(ShortcutAltBox, cfg.Ui?.Shortcuts?.ToggleAlt ?? "");
            VolumeStepBox.Text = (cfg.Ui?.VolumeStepDb ?? 2).ToString();

            StatePollBox.Text = (cfg.Polling?.StateIntervalMs ?? 5000).ToString();
            MeterPollBox.Text = (cfg.Polling?.MeterIntervalMs ?? 0).ToString();
            ReconnectInitBox.Text = (cfg.Reconnect?.InitialDelayMs ?? 1000).ToString();
            ReconnectMaxBox.Text = (cfg.Reconnect?.MaxDelayMs ?? 30000).ToString();
            SelectCombo(LogLevelCombo, cfg.Logging?.Level ?? "info");

            _fc2ExePath = cfg.Fc2?.ExecutablePath;
        }
        SyncOverview(overview);
    }

    public void SyncOverview(ServiceOverview overview)
    {
        _logsDir = overview.Diagnostics?.LogsDir;
        _pendingServerKey = overview.Diagnostics?.PendingServerPublicKey;

        SidebarStatusText.Text = $"{overview.Device?.ProductName ?? "Scarlett"} • {overview.Health?.Connection?.State ?? "OFFLINE"}";
        PendingKeyBanner.Visibility = !string.IsNullOrWhiteSpace(_pendingServerKey) ? Visibility.Visible : Visibility.Collapsed;
        PendingKeyText.Text = $"Discovered key: {_pendingServerKey}";

        DeviceDiagText.Text =
            $"Device:          {overview.Device?.ProductName ?? "Not connected"}\n" +
            $"Serial Number:   {overview.Device?.SerialNumber ?? "—"}\n" +
            $"Firmware:        {overview.Device?.FirmwareVersion ?? "—"}\n" +
            $"Connection:      {overview.Health?.Connection?.State ?? "UNKNOWN"} ({overview.Health?.Connection?.Reason ?? ""})\n" +
            $"FC2 Endpoint:    {overview.Health?.Fc2?.Host ?? "—"}:{overview.Health?.Fc2?.SecurePort?.ToString() ?? "—"} ({overview.Health?.Fc2?.DiscoverySource ?? "—"})\n" +
            $"REST API:        {(overview.Health?.Api?.Listening == true ? $"http://{overview.Health.Api.Host}:{overview.Health.Api.Port}" : "Stopped")}\n" +
            $"MQTT Status:     {(overview.Health?.Mqtt?.Enabled == true ? (overview.Health.Mqtt.Connected ? "Connected" : $"Disconnected ({overview.Health.Mqtt.LastError})") : "Disabled")}\n" +
            $"Last Comm:       {overview.Health?.LastCommunicationAt ?? "Never"}";
    }

    private static void SelectCombo(System.Windows.Controls.ComboBox combo, string value)
    {
        foreach (ComboBoxItem item in combo.Items)
        {
            if (string.Equals(item.Content?.ToString(), value, StringComparison.OrdinalIgnoreCase))
            {
                combo.SelectedItem = item;
                return;
            }
        }
        if (combo.Items.Count > 0) combo.SelectedIndex = 0;
    }

    private static void SetWindowsStartupRegistry(bool enable)
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", writable: true);
            if (key == null) return;
            const string valueName = "FocusriteControlTray";
            if (enable)
            {
                string? exe = Environment.ProcessPath;
                if (!string.IsNullOrEmpty(exe)) key.SetValue(valueName, $"\"{exe}\"");
            }
            else
            {
                key.DeleteValue(valueName, throwOnMissingValue: false);
            }
        }
        catch { }
    }

    private async void SaveBtn_Click(object sender, RoutedEventArgs e)
    {
        SaveFeedbackText.Text = "Saving...";
        string theme = ((ThemeCombo.SelectedItem as ComboBoxItem)?.Content?.ToString() ?? "system").ToLowerInvariant();
        string logLevel = (LogLevelCombo.SelectedItem as ComboBoxItem)?.Content?.ToString() ?? "info";

        var patch = new
        {
            fc2 = new
            {
                autoStart = AutoStartFc2Box.IsChecked == true,
                hideToBackground = HideFc2BgBox.IsChecked == true,
            },
            monitorProfiles = new
            {
                main = new { position = 0, name = MainProfileNameBox.Text.Trim() },
                alt = new { position = 1, name = AltProfileNameBox.Text.Trim() },
            },
            safety = new
            {
                enabled = SafetyEnabledBox.IsChecked == true,
                maxMonitorGainDb = double.TryParse(SafetyMaxMonitorBox.Text, out double sm) ? sm : -10,
                maxHeadphoneGainDb = double.TryParse(SafetyMaxHpBox.Text, out double shp) ? shp : -10,
                maxOutputGainDb = double.TryParse(SafetyMaxOutputBox.Text, out double so) ? so : 0,
                applyToApi = SafetyApplyApiBox.IsChecked == true,
                applyToMqtt = SafetyApplyMqttBox.IsChecked == true,
                applyToTray = SafetyApplyTrayBox.IsChecked == true,
                behavior = ((SafetyBehaviorCombo.SelectedItem as ComboBoxItem)?.Content?.ToString() ?? "reject").ToLowerInvariant(),
            },
            api = new
            {
                enabled = ApiEnabledBox.IsChecked == true,
                host = ApiHostBox.Text.Trim(),
                port = int.TryParse(ApiPortBox.Text, out int apiPort) ? apiPort : 41780,
                accessToken = ApiTokenBox.Text.Trim(),
            },
            mqtt = new
            {
                enabled = MqttEnabledBox.IsChecked == true,
                tls = MqttTlsBox.IsChecked == true,
                discoveryEnabled = MqttDiscoveryBox.IsChecked == true,
                host = MqttHostBox.Text.Trim(),
                port = int.TryParse(MqttPortBox.Text, out int mqttPort) ? mqttPort : 1883,
                username = MqttUserBox.Text.Trim(),
                password = MqttPassBox.Text,
                baseTopic = MqttBaseTopicBox.Text.Trim(),
                discoveryPrefix = MqttPrefixBox.Text.Trim(),
            },
            polling = new
            {
                stateIntervalMs = int.TryParse(StatePollBox.Text, out int sp) ? sp : 5000,
                meterIntervalMs = int.TryParse(MeterPollBox.Text, out int mp) ? mp : 0,
            },
            reconnect = new
            {
                initialDelayMs = int.TryParse(ReconnectInitBox.Text, out int ri) ? ri : 1000,
                maxDelayMs = int.TryParse(ReconnectMaxBox.Text, out int rm) ? rm : 30000,
            },
            ui = new
            {
                startWithWindows = StartWithWindowsBox.IsChecked == true,
                theme,
                notifications = NotificationsBox.IsChecked == true,
                volumeStepDb = double.TryParse(VolumeStepBox.Text, out double vs) ? vs : 2.0,
                shortcuts = new
                {
                    volumeUp = GetShortcutValue(ShortcutVolUpBox),
                    volumeDown = GetShortcutValue(ShortcutVolDownBox),
                    toggleMute = GetShortcutValue(ShortcutMuteBox),
                    toggleDim = GetShortcutValue(ShortcutDimBox),
                    toggleAlt = GetShortcutValue(ShortcutAltBox),
                },
            },
            logging = new { level = logLevel },
        };

        var (ok, err, _) = await _ipc.SendCommandAsync("config.update", patch);
        if (ok)
        {
            SetWindowsStartupRegistry(StartWithWindowsBox.IsChecked == true);
            ThemeManager.ApplyTheme(theme);
            SaveFeedbackText.Text = "Saved successfully.";
        }
        else
        {
            SaveFeedbackText.Text = $"Save failed: {err}";
        }
    }

    private void SetShortcutValue(TextBox box, string value)
    {
        string clean = value.Trim();
        _shortcutValues[box] = clean;
        box.Text = string.IsNullOrEmpty(clean) ? DisabledLabel : clean;
        box.Foreground = string.IsNullOrEmpty(clean)
            ? (Brush)FindResource("SecondaryText")
            : (Brush)FindResource("PrimaryText");
    }

    private string GetShortcutValue(TextBox box)
        => _shortcutValues.TryGetValue(box, out var v) ? v : "";

    private void StopRecording(bool restorePrevious = true)
    {
        if (_recordingBox != null)
        {
            if (restorePrevious) SetShortcutValue(_recordingBox, GetShortcutValue(_recordingBox));
            _recordingBox = null;
        }
        _hotkeys.ResumeAfterRecording();
    }

    private void ShortcutBox_Click(object sender, MouseButtonEventArgs e)
    {
        if (sender is not TextBox box) return;
        e.Handled = true;
        if (_recordingBox != null && _recordingBox != box) StopRecording(true);

        _recordingBox = box;
        _hotkeys.PauseForRecording();
        box.Focusable = true;
        Keyboard.Focus(box);
        box.Text = RecordingPrompt;
        box.Foreground = (Brush)FindResource("AccentBrush");
        ShortcutHintText.Text = "Listening… press a combination with Ctrl / Alt / Shift / Win (or F13–F24), or press Space to clear.";
    }

    private void Window_PreviewKeyDown(object sender, System.Windows.Input.KeyEventArgs e)
    {
        if (_recordingBox == null) return;
        HandleRecordedKey(_recordingBox, e);
    }

    private void ShortcutBox_PreviewKeyDown(object sender, System.Windows.Input.KeyEventArgs e)
    {
        if (sender is not TextBox box || _recordingBox != box) return;
        HandleRecordedKey(box, e);
    }

    private void HandleRecordedKey(TextBox box, System.Windows.Input.KeyEventArgs e)
    {
        e.Handled = true;

        Key key = e.Key == Key.System ? e.SystemKey : e.Key;
        if (key == Key.Escape)
        {
            StopRecording(true);
            ShortcutHintText.Text = "Recording cancelled.";
            Keyboard.ClearFocus();
            return;
        }

        if ((key == Key.Space || key == Key.Back || key == Key.Delete) && Keyboard.Modifiers == ModifierKeys.None)
        {
            SetShortcutValue(box, "");
            StopRecording(false);
            ShortcutHintText.Text = "Shortcut cleared (disabled).";
            Keyboard.ClearFocus();
            return;
        }

        if (GlobalHotkeyManager.IsModifierKey(key)) return;

        var mods = Keyboard.Modifiers;
        if (mods == ModifierKeys.None && !GlobalHotkeyManager.IsFunctionKeyF13ToF24(key))
        {
            ShortcutHintText.Text = "Please include at least one modifier (Ctrl, Alt, Shift, or Win) to avoid interfering with normal typing.";
            return;
        }

        var parts = new List<string>();
        if (mods.HasFlag(ModifierKeys.Control)) parts.Add("Ctrl");
        if (mods.HasFlag(ModifierKeys.Alt)) parts.Add("Alt");
        if (mods.HasFlag(ModifierKeys.Shift)) parts.Add("Shift");
        if (mods.HasFlag(ModifierKeys.Windows)) parts.Add("Win");
        parts.Add(GlobalHotkeyManager.FormatKey(key));
        string combo = string.Join("+", parts);

        if (GlobalHotkeyManager.IsReservedSystemCombo(combo))
        {
            ShortcutHintText.Text = $"\"{combo}\" conflicts with standard Windows / app shortcuts. Try adding Shift or Alt (e.g. Ctrl+Alt+Shift+...).";
            return;
        }

        SetShortcutValue(box, combo);
        StopRecording(false);
        ShortcutHintText.Text = $"Recorded \"{combo}\" — click Save Changes to apply.";
        Keyboard.ClearFocus();
    }

    private void ShortcutBox_LostFocus(object sender, RoutedEventArgs e)
    {
        if (sender is TextBox box && _recordingBox == box)
        {
            StopRecording(true);
        }
    }

    private void ClearShortcutBtn_Click(object sender, RoutedEventArgs e)
    {
        if (sender is not System.Windows.Controls.Button btn || btn.Tag is not string boxName) return;
        if (FindName(boxName) is TextBox box)
        {
            if (_recordingBox == box) StopRecording(false);
            SetShortcutValue(box, "");
            ShortcutHintText.Text = "Shortcut cleared (disabled).";
        }
    }

    private void ResetShortcutsBtn_Click(object sender, RoutedEventArgs e)
    {
        StopRecording(true);
        SetShortcutValue(ShortcutVolUpBox, "Ctrl+Alt+Shift+Up");
        SetShortcutValue(ShortcutVolDownBox, "Ctrl+Alt+Shift+Down");
        SetShortcutValue(ShortcutMuteBox, "Ctrl+Alt+Shift+M");
        SetShortcutValue(ShortcutDimBox, "Ctrl+Alt+Shift+D");
        SetShortcutValue(ShortcutAltBox, "Ctrl+Alt+Shift+A");
        ShortcutHintText.Text = "Restored conflict-free defaults (Ctrl+Alt+Shift+...). Click Save Changes to apply.";
    }

    private void SetMqttBadge(string text, string state)
    {
        MqttStatusBadge.Visibility = Visibility.Visible;
        MqttStatusLabel.Text = text;
        if (state == "ok")
        {
            MqttStatusBadge.Background = new SolidColorBrush(System.Windows.Media.Color.FromRgb(16, 62, 46));
            MqttStatusBadge.BorderBrush = (Brush)FindResource("SuccessBrush");
            MqttStatusLabel.Foreground = new SolidColorBrush(System.Windows.Media.Color.FromRgb(110, 231, 183));
        }
        else if (state == "error")
        {
            MqttStatusBadge.Background = (Brush)FindResource("AccentSoftBrush");
            MqttStatusBadge.BorderBrush = (Brush)FindResource("AccentBrush");
            MqttStatusLabel.Foreground = new SolidColorBrush(System.Windows.Media.Color.FromRgb(253, 164, 175));
        }
        else
        {
            MqttStatusBadge.Background = (Brush)FindResource("ControlBg");
            MqttStatusBadge.BorderBrush = (Brush)FindResource("CardBorder");
            MqttStatusLabel.Foreground = (Brush)FindResource("SecondaryText");
        }
    }

    private async void TestMqttBtn_Click(object sender, RoutedEventArgs e)
    {
        TestMqttBtn.IsEnabled = false;
        SetMqttBadge("◌ Testing broker...", "pending");
        try
        {
            var payload = new
            {
                host = MqttHostBox.Text.Trim(),
                port = int.TryParse(MqttPortBox.Text, out int p) ? p : 1883,
                tls = MqttTlsBox.IsChecked == true,
                username = MqttUserBox.Text.Trim(),
                password = MqttPassBox.Text,
            };
            var (ok, err, res) = await _ipc.SendCommandAsync("service.testMqtt", payload);
            if (ok && res.HasValue && res.Value.TryGetProperty("connected", out var conn) && conn.GetBoolean())
            {
                long ms = res.Value.TryGetProperty("latencyMs", out var lat) ? lat.GetInt64() : 0;
                SetMqttBadge($"✓ Connected ({ms} ms)", "ok");
            }
            else
            {
                string detail = err ?? "Connection failed";
                if (res.HasValue && res.Value.TryGetProperty("error", out var rErr) && !string.IsNullOrWhiteSpace(rErr.GetString()))
                {
                    detail = rErr.GetString()!;
                }
                SetMqttBadge($"✕ {detail}", "error");
            }
        }
        finally
        {
            TestMqttBtn.IsEnabled = true;
        }
    }

    private async void AuthorizeKeyBtn_Click(object sender, RoutedEventArgs e)
    {
        if (string.IsNullOrWhiteSpace(_pendingServerKey)) return;
        var answer = System.Windows.MessageBox.Show(
            $"Authorize new Focusrite Control 2 server public key?\n\n{_pendingServerKey}",
            "Confirm Server Identity", MessageBoxButton.YesNo, MessageBoxImage.Warning);
        if (answer != MessageBoxResult.Yes) return;

        var (ok, err, _) = await _ipc.SendCommandAsync("service.authorizeServerKey", new { serverPublicKey = _pendingServerKey });
        SaveFeedbackText.Text = ok ? "Server key authorized; reconnecting..." : $"Failed: {err}";
    }

    private async void RediscoverBtn_Click(object sender, RoutedEventArgs e)
    {
        SaveFeedbackText.Text = "Rediscovering AES70 capabilities...";
        var (ok, err, _) = await _ipc.SendCommandAsync("service.rediscover");
        SaveFeedbackText.Text = ok ? "Capabilities rediscovered." : $"Error: {err}";
    }

    private async void ReconnectBtn_Click(object sender, RoutedEventArgs e)
    {
        await _ipc.SendCommandAsync("service.reconnect");
        SaveFeedbackText.Text = "Reconnect triggered.";
    }

    private async void OpenFc2Btn_Click(object sender, RoutedEventArgs e)
        => await _fc2.ShowFc2WindowAsync(_fc2ExePath);

    private void OpenLogsBtn_Click(object sender, RoutedEventArgs e)
    {
        if (!string.IsNullOrWhiteSpace(_logsDir) && Directory.Exists(_logsDir))
        {
            Process.Start(new ProcessStartInfo("explorer.exe", _logsDir) { UseShellExecute = true });
        }
        else
        {
            SaveFeedbackText.Text = "Logs directory not available yet.";
        }
    }

    private void RestartServiceBtn_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            Process.Start(new ProcessStartInfo
            {
                FileName = "powershell.exe",
                Arguments = "-NoProfile -Command \"Stop-ScheduledTask -TaskName FocusriteControlService -EA SilentlyContinue; Start-Sleep 1; Start-ScheduledTask -TaskName FocusriteControlService\"",
                UseShellExecute = true,
                WindowStyle = ProcessWindowStyle.Hidden,
            });
            SaveFeedbackText.Text = "Background service restart triggered.";
        }
        catch (Exception ex)
        {
            SaveFeedbackText.Text = $"Could not restart service: {ex.Message}";
        }
    }

    private void CloseBtn_Click(object sender, RoutedEventArgs e) => Close();
}
