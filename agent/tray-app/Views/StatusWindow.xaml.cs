using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using FocusriteTray.Models;
using FocusriteTray.Services;
using Brush = System.Windows.Media.Brush;

namespace FocusriteTray.Views;

public partial class StatusWindow : Window
{
    private readonly IpcClient _ipc;
    private ServiceOverview? _overview;

    public StatusWindow(IpcClient ipc)
    {
        InitializeComponent();
        _ipc = ipc;
        SourceInitialized += (_, _) => ThemeManager.ApplyWindowChrome(this);
    }

    private void Nav_Checked(object sender, RoutedEventArgs e)
    {
        if (!IsLoaded) return;
        PanelOverview.Visibility = NavOverview.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
        PanelInputs.Visibility = NavInputs.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
        PanelOutputs.Visibility = NavOutputs.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
    }

    public void UpdateFromOverview(ServiceOverview overview)
    {
        _overview = overview;
        OverviewTitle.Text = overview.Device?.ProductName ?? "Focusrite Scarlett (Disconnected)";

        string sampleRate = overview.Device?.SampleRate?.Available == true
            ? $"{overview.Device.SampleRate.Value}"
            : "Unavailable (not exposed by FC2 AES70)";
        string clockSrc = overview.Device?.ClockSource?.Available == true
            ? $"{overview.Device.ClockSource.Value}"
            : "Unavailable (not exposed by FC2 AES70)";
        string clockSync = overview.Device?.ClockSync?.Available == true
            ? $"{overview.Device.ClockSync.Value}"
            : "Unavailable (not exposed by FC2 AES70)";
        string clipStr = overview.State?.Monitor?.Clipping?.Available == true
            ? $"{overview.State.Monitor.Clipping.Value}"
            : "Unavailable (not exposed on MainOutputs)";

        OverviewGridText.Text =
            $"Device Model:          {overview.Device?.ProductName ?? "—"}\n" +
            $"Serial Number:         {overview.Device?.SerialNumber ?? "—"}\n" +
            $"Firmware Version:      {overview.Device?.FirmwareVersion ?? "—"}\n" +
            $"Connection State:      {overview.Health?.Connection?.State ?? "DISCONNECTED"}\n" +
            $"FC2 Server Status:     {(overview.Health?.Fc2?.Running == true ? $"Running ({overview.Health.Fc2.Host}:{overview.Health.Fc2.SecurePort})" : "Unavailable")}\n" +
            $"Authentication:        {(overview.Health?.Connection?.State == "PAIRING_REQUIRED" ? "Pairing / Authorization Required" : (overview.Device?.Connected == true ? "Authenticated" : "Pending"))}\n" +
            $"Sample Rate:           {sampleRate}\n" +
            $"Clock Source:          {clockSrc}\n" +
            $"Clock Sync:            {clockSync}\n" +
            $"Active Monitor Group:  {overview.State?.Monitor?.Profile ?? "—"} (ALT={(overview.State?.Monitor?.Alt == true ? "ON" : "OFF")})\n" +
            $"Master Monitor Gain:   {(overview.State?.Monitor?.Gain.HasValue == true ? $"{overview.State.Monitor.Gain:0} dB" : "—")} | Mute={(overview.State?.Monitor?.Mute == true ? "ON" : "OFF")} | Dim={(overview.State?.Monitor?.Dim == true ? "ON" : "OFF")}\n" +
            $"Output Meters (L / R): {(overview.State?.Monitor?.Meters?.Available == true ? $"{overview.State.Monitor.Meters.Left:0.0} / {overview.State.Monitor.Meters.Right:0.0} dB" : "Unavailable")}\n" +
            $"Output Clipping:       {clipStr}\n" +
            $"Last Communication:    {overview.Health?.LastCommunicationAt ?? "Never"}\n" +
            $"REST API:              {(overview.Health?.Api?.Listening == true ? $"http://{overview.Health.Api.Host}:{overview.Health.Api.Port}" : "Disabled / Stopped")}\n" +
            $"MQTT Status:           {(overview.Health?.Mqtt?.Enabled == true ? (overview.Health.Mqtt.Connected ? $"Connected ({overview.Health.Mqtt.Broker})" : $"Disconnected ({overview.Health.Mqtt.LastError})") : "Disabled")}\n" +
            $"Background Service:    {(overview.Health?.ServiceRunning == true ? $"Running (uptime {overview.Health.UptimeSeconds}s)" : "Stopped")}\n" +
            $"AES70 Subscriptions:   {(overview.State?.SubscriptionsActive == true ? "Active (real-time push)" : "Polling")}";

        RebuildInputs(overview.State?.Inputs ?? new List<InputChannelState>());
        RebuildOutputs(overview.State?.Outputs ?? new List<OutputChannelState>());
        RebuildMixes(overview.State?.Mixes ?? new List<MixState>());
    }

    private void RebuildInputs(List<InputChannelState> inputs)
    {
        InputsPanel.Children.Clear();
        if (inputs.Count == 0)
        {
            InputsPanel.Children.Add(new TextBlock
            {
                Text = "No analogue preamp inputs available while disconnected.",
                Foreground = (Brush)FindResource("SecondaryText"),
                Margin = new Thickness(4),
            });
            return;
        }

        foreach (var inp in inputs)
        {
            var card = new Border
            {
                Background = (Brush)FindResource("CardBg"),
                BorderBrush = (Brush)FindResource("CardBorder"),
                BorderThickness = new Thickness(1),
                CornerRadius = new CornerRadius(10),
                Padding = new Thickness(14, 12, 14, 12),
                Margin = new Thickness(0, 0, 0, 10),
            };

            var stack = new StackPanel();
            var header = new DockPanel();
            string label = string.IsNullOrWhiteSpace(inp.CustomName) ? inp.Name : $"{inp.Name} ({inp.CustomName})";
            header.Children.Add(new TextBlock { Text = label, FontWeight = FontWeights.SemiBold, FontSize = 13 });
            var meterText = new TextBlock
            {
                Text = $"Gain: {inp.Gain:0} dB  |  Peak: {inp.Peak:0.0}  |  Clip: {(inp.Clipping == true ? "CLIP!" : "OK")}  |  AutoGain: {inp.AutoGainState ?? "idle"}",
                Foreground = inp.Clipping == true ? (Brush)FindResource("AccentBrush") : (Brush)FindResource("SecondaryText"),
                FontSize = 11,
                HorizontalAlignment = System.Windows.HorizontalAlignment.Right,
            };
            DockPanel.SetDock(meterText, Dock.Right);
            header.Children.Add(meterText);
            stack.Children.Add(header);

            var controlsRow = new WrapPanel { Margin = new Thickness(0, 8, 0, 0) };

            if (inp.GainRange != null && inp.Gain.HasValue)
            {
                var slider = new Slider
                {
                    Minimum = inp.GainRange.Min,
                    Maximum = inp.GainRange.Max,
                    Value = inp.Gain.Value,
                    Width = 180,
                    IsSnapToTickEnabled = true,
                    TickFrequency = 1,
                    VerticalAlignment = VerticalAlignment.Center,
                    Margin = new Thickness(0, 0, 12, 0),
                };
                int idx = inp.Index;
                slider.PreviewMouseLeftButtonUp += async (_, _) =>
                    await _ipc.SendCommandAsync("inputs.update", new { index = idx, changes = new { gain = Math.Round(slider.Value) } });
                controlsRow.Children.Add(slider);
            }

            controlsRow.Children.Add(MakeToggleBtn("48V", inp.PhantomPower == true, async () =>
            {
                bool target = inp.PhantomPower != true;
                if (target)
                {
                    var confirm = System.Windows.MessageBox.Show(
                        $"Enable +48V Phantom Power on {inp.Name}?\n\nEnsure no ribbon microphone or incompatible device is connected.",
                        "Confirm +48V Phantom Power",
                        MessageBoxButton.YesNo,
                        MessageBoxImage.Warning);
                    if (confirm != MessageBoxResult.Yes) return;
                }
                await _ipc.SendCommandAsync("inputs.update", new
                {
                    index = inp.Index,
                    confirmPhantomPower = target,
                    changes = new { phantomPower = target },
                });
            }));

            controlsRow.Children.Add(MakeToggleBtn($"Air{(inp.AirOn == true && !string.IsNullOrEmpty(inp.AirMode) ? $": {inp.AirMode}" : "")}", inp.AirOn == true, async () =>
                await _ipc.SendCommandAsync("inputs.update", new { index = inp.Index, changes = new { airOn = inp.AirOn != true } })));

            controlsRow.Children.Add(MakeToggleBtn("Clip Safe", inp.Safe == true, async () =>
                await _ipc.SendCommandAsync("inputs.update", new { index = inp.Index, changes = new { safe = inp.Safe != true } })));

            if (inp.Instrument?.Available == true)
            {
                controlsRow.Children.Add(MakeToggleBtn("Inst", inp.Instrument.Enabled == true, async () =>
                    await _ipc.SendCommandAsync("inputs.update", new { index = inp.Index, changes = new { instrument = inp.Instrument.Enabled != true } })));
            }

            stack.Children.Add(controlsRow);
            card.Child = stack;
            InputsPanel.Children.Add(card);
        }
    }

    private void RebuildOutputs(List<OutputChannelState> outputs)
    {
        OutputsPanel.Children.Clear();
        var analogue = outputs.Where(o => o.GainRange != null).ToList();
        if (analogue.Count == 0)
        {
            OutputsPanel.Children.Add(new TextBlock { Text = "No controllable outputs discovered.", Foreground = (Brush)FindResource("SecondaryText") });
            return;
        }

        foreach (var outp in analogue)
        {
            var row = new DockPanel { Margin = new Thickness(0, 0, 0, 6) };
            row.Children.Add(new TextBlock
            {
                Text = $"#{outp.Index} {outp.Name} ({outp.Type}) — Source: {outp.RoutedSource ?? "None"}",
                Width = 340,
                VerticalAlignment = VerticalAlignment.Center,
            });

            var valLabel = new TextBlock
            {
                Text = $"{outp.Gain:0} dB",
                Width = 60,
                TextAlignment = TextAlignment.Right,
                VerticalAlignment = VerticalAlignment.Center,
                Foreground = (Brush)FindResource("SecondaryText"),
            };
            DockPanel.SetDock(valLabel, Dock.Right);
            row.Children.Add(valLabel);

            var slider = new Slider
            {
                Minimum = outp.GainRange!.Min,
                Maximum = outp.GainRange.Max,
                Value = outp.Gain ?? -60,
                IsSnapToTickEnabled = true,
                TickFrequency = 1,
                VerticalAlignment = VerticalAlignment.Center,
            };
            int outIdx = outp.Index;
            slider.ValueChanged += (_, args) => valLabel.Text = $"{Math.Round(args.NewValue):0} dB";
            slider.PreviewMouseLeftButtonUp += async (_, _) =>
                await _ipc.SendCommandAsync("outputs.gain.set", new { index = outIdx, gain = Math.Round(slider.Value) });
            row.Children.Add(slider);

            OutputsPanel.Children.Add(row);
        }
    }

    private void RebuildMixes(List<MixState> mixes)
    {
        MixesPanel.Children.Clear();
        foreach (var mix in mixes)
        {
            var row = new DockPanel { Margin = new Thickness(0, 0, 0, 8) };
            string dests = mix.Destinations.Count > 0 ? string.Join(", ", mix.Destinations) : "Unrouted";
            row.Children.Add(new TextBlock
            {
                Text = $"{mix.Name}  ->  {dests}",
                Width = 300,
                VerticalAlignment = VerticalAlignment.Center,
            });

            var muteBtn = MakeToggleBtn(mix.Mute == true ? "Muted" : "Mute", mix.Mute == true, async () =>
                await _ipc.SendCommandAsync("mixes.update", new { index = mix.Index, changes = new { mute = mix.Mute != true } }));
            DockPanel.SetDock(muteBtn, Dock.Right);
            row.Children.Add(muteBtn);

            if (mix.GainRange != null && mix.Gain.HasValue)
            {
                var slider = new Slider
                {
                    Minimum = mix.GainRange.Min,
                    Maximum = mix.GainRange.Max,
                    Value = mix.Gain.Value,
                    IsSnapToTickEnabled = true,
                    TickFrequency = 1,
                    VerticalAlignment = VerticalAlignment.Center,
                    Margin = new Thickness(8, 0, 8, 0),
                };
                int mixIdx = mix.Index;
                slider.PreviewMouseLeftButtonUp += async (_, _) =>
                    await _ipc.SendCommandAsync("mixes.update", new { index = mixIdx, changes = new { gain = Math.Round(slider.Value) } });
                row.Children.Add(slider);
            }

            MixesPanel.Children.Add(row);
        }
    }

    private System.Windows.Controls.Button MakeToggleBtn(string text, bool active, Func<Task> onClick)
    {
        var btn = new System.Windows.Controls.Button
        {
            Content = text,
            Style = (Style)FindResource(active ? "AccentPillButton" : "PillButton"),
            Margin = new Thickness(0, 0, 6, 4),
            Padding = new Thickness(10, 4, 10, 4),
        };
        btn.Click += async (_, _) => await onClick();
        return btn;
    }

    private async void RefreshInputsBtn_Click(object sender, RoutedEventArgs e)
    {
        await _ipc.SendCommandAsync("inputs.refresh", new { all = false });
    }
}
