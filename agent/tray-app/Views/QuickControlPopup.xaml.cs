using System.Windows;
using System.Windows.Input;
using System.Windows.Media;
using FocusriteTray.Models;
using FocusriteTray.Services;
using Brush = System.Windows.Media.Brush;

namespace FocusriteTray.Views;

public partial class QuickControlPopup : Window
{
    private readonly IpcClient _ipc;
    private readonly Fc2WindowManager _fc2;
    private readonly Action _openSettings;
    private readonly Action _openStatus;
    private bool _suppressSliderEvents;
    private string? _fc2ExePath;
    private bool _fc2Visible;

    public QuickControlPopup(IpcClient ipc, Fc2WindowManager fc2, Action openSettings, Action openStatus)
    {
        InitializeComponent();
        _ipc = ipc;
        _fc2 = fc2;
        _openSettings = openSettings;
        _openStatus = openStatus;
    }

    public void PositionNearTray()
    {
        var workArea = SystemParameters.WorkArea;
        UpdateLayout();
        double w = ActualWidth > 0 ? ActualWidth : Width;
        double h = ActualHeight > 0 ? ActualHeight : 430;
        Left = workArea.Right - w - 10;
        Top = workArea.Bottom - h - 10;
    }

    public void UpdateFromOverview(ServiceOverview? overview, bool serviceReachable, bool fc2Visible)
    {
        _suppressSliderEvents = true;
        try
        {
            _fc2Visible = fc2Visible;
            _fc2ExePath = overview?.Config?.Fc2?.ExecutablePath;
            Fc2ToggleBtn.Content = fc2Visible ? "Hide FC2" : "Open FC2";

            if (!serviceReachable || overview == null)
            {
                DeviceNameText.Text = "Focusrite Control Service";
                StatusSubText.Text = "Background service not reachable";
                StatusBadgeText.Text = "OFFLINE";
                StatusBadge.Background = (Brush)FindResource("WarningBrush");
                SetControlsEnabled(false);
                return;
            }

            string connState = overview.Health?.Connection?.State ?? "DISCONNECTED";
            bool ready = connState == "READY" && overview.State?.Connected == true;

            DeviceNameText.Text = overview.Device?.ProductName ?? "Focusrite Scarlett";
            StatusSubText.Text = ready
                ? $"FW {overview.Device?.FirmwareVersion ?? "?"} • FC2 {(fc2Visible ? "Visible" : "Background")}"
                : (overview.Health?.Connection?.Reason ?? connState);
            StatusBadgeText.Text = connState;
            StatusBadge.Background = connState switch
            {
                "READY" => (Brush)FindResource("SuccessBrush"),
                "ERROR" => (Brush)FindResource("AccentBrush"),
                "PAIRING_REQUIRED" or "WAITING_FOR_FC2" => (Brush)FindResource("WarningBrush"),
                _ => (Brush)FindResource("ControlBg"),
            };

            string mainName = overview.Config?.MonitorProfiles?.Main?.Name ?? "Main";
            string altName = overview.Config?.MonitorProfiles?.Alt?.Name ?? "ALT";
            MainProfileBtn.Content = mainName;
            AltProfileBtn.Content = altName;

            SetControlsEnabled(ready);
            if (!ready) return;

            var mon = overview.State!.Monitor!;
            ActiveProfileText.Text = mon.Profile ?? mainName;
            bool isAlt = mon.Alt == true;
            MainProfileBtn.Style = (Style)FindResource(isAlt ? "PillButton" : "AccentPillButton");
            AltProfileBtn.Style = (Style)FindResource(isAlt ? "AccentPillButton" : "PillButton");

            var safety = overview.Config?.Safety;
            bool trayLimitActive = safety?.Enabled == true && safety.ApplyToTray;

            if (mon.GainRange != null)
            {
                MasterVolSlider.Minimum = mon.GainRange.Min;
                double effectiveMax = trayLimitActive
                    ? Math.Min(mon.GainRange.Max, safety!.MaxMonitorGainDb)
                    : mon.GainRange.Max;
                // Keep slider able to show & lower current value if hardware is already louder
                MasterVolSlider.Maximum = mon.Gain.HasValue ? Math.Max(effectiveMax, mon.Gain.Value) : effectiveMax;
            }
            if (mon.Gain.HasValue)
            {
                MasterVolSlider.Value = mon.Gain.Value;
                MasterVolText.Text = trayLimitActive
                    ? $"{mon.Gain.Value:0} dB (max {safety!.MaxMonitorGainDb:0})"
                    : $"{mon.Gain.Value:0} dB";
            }

            MuteBtn.Style = (Style)FindResource(mon.Mute == true ? "AccentPillButton" : "PillButton");
            MuteBtn.Content = mon.Mute == true ? "Muted" : "Mute";
            DimBtn.Style = (Style)FindResource(mon.Dim == true ? "AccentPillButton" : "PillButton");
            DimBtn.Content = mon.Dim == true ? "Dimmed" : "Dim";

            var hps = overview.State.Headphones;
            HeadphonesCard.Visibility = hps.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
            if (hps.Count > 0)
            {
                Hp1Label.Text = hps[0].Name;
                Hp1Slider.Minimum = hps[0].Min;
                Hp1Slider.Maximum = hps[0].Max;
                if (hps[0].Gain is double g1)
                {
                    Hp1Slider.Value = g1;
                    Hp1ValText.Text = $"{g1:0} dB";
                }
            }
            if (hps.Count > 1)
            {
                Hp2Label.Text = hps[1].Name;
                Hp2Slider.Minimum = hps[1].Min;
                Hp2Slider.Maximum = hps[1].Max;
                if (hps[1].Gain is double g2)
                {
                    Hp2Slider.Value = g2;
                    Hp2ValText.Text = $"{g2:0} dB";
                }
            }
        }
        finally
        {
            _suppressSliderEvents = false;
        }
    }

    private void SetControlsEnabled(bool enabled)
    {
        MainProfileBtn.IsEnabled = enabled;
        AltProfileBtn.IsEnabled = enabled;
        MasterVolSlider.IsEnabled = enabled;
        MuteBtn.IsEnabled = enabled;
        DimBtn.IsEnabled = enabled;
        Hp1Slider.IsEnabled = enabled;
        Hp2Slider.IsEnabled = enabled;
    }

    private async void MainProfileBtn_Click(object sender, RoutedEventArgs e)
        => await _ipc.SendCommandAsync("monitor.alt.set", new { enabled = false });

    private async void AltProfileBtn_Click(object sender, RoutedEventArgs e)
        => await _ipc.SendCommandAsync("monitor.alt.set", new { enabled = true });

    private void MasterVolSlider_ValueChanged(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        if (MasterVolText != null) MasterVolText.Text = $"{Math.Round(e.NewValue):0} dB";
    }

    private async void MasterVolSlider_Commit(object sender, MouseButtonEventArgs e)
    {
        if (_suppressSliderEvents) return;
        await _ipc.SendCommandAsync("monitor.gain.set", new { gain = Math.Round(MasterVolSlider.Value) });
    }

    private async void MuteBtn_Click(object sender, RoutedEventArgs e)
        => await _ipc.SendCommandAsync("monitor.mute.toggle");

    private async void DimBtn_Click(object sender, RoutedEventArgs e)
        => await _ipc.SendCommandAsync("monitor.dim.toggle");

    private void Hp1Slider_ValueChanged(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        if (Hp1ValText != null) Hp1ValText.Text = $"{Math.Round(e.NewValue):0} dB";
    }

    private async void Hp1Slider_Commit(object sender, MouseButtonEventArgs e)
    {
        if (_suppressSliderEvents) return;
        await _ipc.SendCommandAsync("headphones.gain.set", new { id = "headphones-1", gain = Math.Round(Hp1Slider.Value) });
    }

    private void Hp2Slider_ValueChanged(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        if (Hp2ValText != null) Hp2ValText.Text = $"{Math.Round(e.NewValue):0} dB";
    }

    private async void Hp2Slider_Commit(object sender, MouseButtonEventArgs e)
    {
        if (_suppressSliderEvents) return;
        await _ipc.SendCommandAsync("headphones.gain.set", new { id = "headphones-2", gain = Math.Round(Hp2Slider.Value) });
    }

    private void SettingsBtn_Click(object sender, RoutedEventArgs e) => _openSettings();
    private void StatusBtn_Click(object sender, RoutedEventArgs e) => _openStatus();

    private async void ReconnectBtn_Click(object sender, RoutedEventArgs e)
        => await _ipc.SendCommandAsync("service.reconnect");

    private async void Fc2ToggleBtn_Click(object sender, RoutedEventArgs e)
    {
        if (_fc2Visible)
        {
            _fc2.HideFc2ToBackground();
        }
        else
        {
            await _fc2.ShowFc2WindowAsync(_fc2ExePath);
        }
        await _ipc.SendHeartbeatAsync(_fc2.IsFc2Running(), _fc2.IsFc2WindowVisible());
        Hide();
    }

    private void Window_Deactivated(object sender, EventArgs e) => Hide();
    private void Window_KeyDown(object sender, System.Windows.Input.KeyEventArgs e)
    {
        if (e.Key == Key.Escape) Hide();
    }
}
