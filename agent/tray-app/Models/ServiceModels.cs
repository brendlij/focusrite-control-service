using System.Text.Json.Serialization;

namespace FocusriteTray.Models;

public sealed class ServiceOverview
{
    [JsonPropertyName("health")] public HealthInfo? Health { get; set; }
    [JsonPropertyName("device")] public DeviceSummary? Device { get; set; }
    [JsonPropertyName("state")] public DeviceStateSnapshot? State { get; set; }
    [JsonPropertyName("config")] public ServiceConfigDto? Config { get; set; }
    [JsonPropertyName("diagnostics")] public DiagnosticsSnippet? Diagnostics { get; set; }
}

public sealed class HealthInfo
{
    [JsonPropertyName("status")] public string Status { get; set; } = "waiting";
    [JsonPropertyName("serviceRunning")] public bool ServiceRunning { get; set; }
    [JsonPropertyName("uptimeSeconds")] public long UptimeSeconds { get; set; }
    [JsonPropertyName("connection")] public ConnectionInfo? Connection { get; set; }
    [JsonPropertyName("fc2")] public Fc2HealthInfo? Fc2 { get; set; }
    [JsonPropertyName("api")] public ApiHealthInfo? Api { get; set; }
    [JsonPropertyName("mqtt")] public MqttHealthInfo? Mqtt { get; set; }
    [JsonPropertyName("lastCommunicationAt")] public string? LastCommunicationAt { get; set; }
}

public sealed class ConnectionInfo
{
    [JsonPropertyName("state")] public string State { get; set; } = "DISCONNECTED";
    [JsonPropertyName("connected")] public bool Connected { get; set; }
    [JsonPropertyName("reason")] public string? Reason { get; set; }
    [JsonPropertyName("lastError")] public string? LastError { get; set; }
}

public sealed class Fc2HealthInfo
{
    [JsonPropertyName("running")] public bool? Running { get; set; }
    [JsonPropertyName("host")] public string? Host { get; set; }
    [JsonPropertyName("securePort")] public int? SecurePort { get; set; }
    [JsonPropertyName("discoverySource")] public string? DiscoverySource { get; set; }
}

public sealed class ApiHealthInfo
{
    [JsonPropertyName("listening")] public bool Listening { get; set; }
    [JsonPropertyName("host")] public string? Host { get; set; }
    [JsonPropertyName("port")] public int? Port { get; set; }
}

public sealed class MqttHealthInfo
{
    [JsonPropertyName("enabled")] public bool Enabled { get; set; }
    [JsonPropertyName("connected")] public bool Connected { get; set; }
    [JsonPropertyName("broker")] public string? Broker { get; set; }
    [JsonPropertyName("lastError")] public string? LastError { get; set; }
}

public sealed class AvailabilityField
{
    [JsonPropertyName("available")] public bool Available { get; set; }
    [JsonPropertyName("value")] public object? Value { get; set; }
    [JsonPropertyName("reason")] public string? Reason { get; set; }
}

public sealed class DeviceSummary
{
    [JsonPropertyName("connected")] public bool Connected { get; set; }
    [JsonPropertyName("connectionState")] public string ConnectionState { get; set; } = "DISCONNECTED";
    [JsonPropertyName("productName")] public string? ProductName { get; set; }
    [JsonPropertyName("serialNumber")] public string? SerialNumber { get; set; }
    [JsonPropertyName("firmwareVersion")] public string? FirmwareVersion { get; set; }
    [JsonPropertyName("activeMonitorGroup")] public string? ActiveMonitorGroup { get; set; }
    [JsonPropertyName("sampleRate")] public AvailabilityField? SampleRate { get; set; }
    [JsonPropertyName("clockSource")] public AvailabilityField? ClockSource { get; set; }
    [JsonPropertyName("clockSync")] public AvailabilityField? ClockSync { get; set; }
    [JsonPropertyName("lastCommunicationAt")] public string? LastCommunicationAt { get; set; }
}

public sealed class DeviceStateSnapshot
{
    [JsonPropertyName("connected")] public bool Connected { get; set; }
    [JsonPropertyName("lastCommunicationAt")] public string? LastCommunicationAt { get; set; }
    [JsonPropertyName("monitor")] public MonitorState? Monitor { get; set; }
    [JsonPropertyName("headphones")] public List<HeadphoneState> Headphones { get; set; } = new();
    [JsonPropertyName("inputs")] public List<InputChannelState> Inputs { get; set; } = new();
    [JsonPropertyName("outputs")] public List<OutputChannelState> Outputs { get; set; } = new();
    [JsonPropertyName("mixes")] public List<MixState> Mixes { get; set; } = new();
    [JsonPropertyName("subscriptionsActive")] public bool SubscriptionsActive { get; set; }
}

public sealed class GainRange
{
    [JsonPropertyName("min")] public double Min { get; set; } = -127;
    [JsonPropertyName("max")] public double Max { get; set; } = 0;
}

public sealed class MeterState
{
    [JsonPropertyName("available")] public bool Available { get; set; }
    [JsonPropertyName("left")] public double? Left { get; set; }
    [JsonPropertyName("right")] public double? Right { get; set; }
}

public sealed class MonitorState
{
    [JsonPropertyName("alt")] public bool? Alt { get; set; }
    [JsonPropertyName("position")] public int? Position { get; set; }
    [JsonPropertyName("profileKey")] public string? ProfileKey { get; set; }
    [JsonPropertyName("profile")] public string? Profile { get; set; }
    [JsonPropertyName("gain")] public double? Gain { get; set; }
    [JsonPropertyName("gainRange")] public GainRange? GainRange { get; set; }
    [JsonPropertyName("mute")] public bool? Mute { get; set; }
    [JsonPropertyName("dim")] public bool? Dim { get; set; }
    [JsonPropertyName("meters")] public MeterState? Meters { get; set; }
    [JsonPropertyName("clipping")] public AvailabilityField? Clipping { get; set; }
}

public sealed class HeadphoneState
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("gain")] public double? Gain { get; set; }
    [JsonPropertyName("min")] public double Min { get; set; } = -127;
    [JsonPropertyName("max")] public double Max { get; set; } = 0;
}

public sealed class InstrumentFlag
{
    [JsonPropertyName("available")] public bool Available { get; set; }
    [JsonPropertyName("enabled")] public bool? Enabled { get; set; }
}

public sealed class InputChannelState
{
    [JsonPropertyName("index")] public int Index { get; set; }
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("customName")] public string CustomName { get; set; } = "";
    [JsonPropertyName("type")] public string Type { get; set; } = "";
    [JsonPropertyName("isPreamp")] public bool IsPreamp { get; set; }
    [JsonPropertyName("gain")] public double? Gain { get; set; }
    [JsonPropertyName("gainRange")] public GainRange? GainRange { get; set; }
    [JsonPropertyName("level")] public double? Level { get; set; }
    [JsonPropertyName("peak")] public double? Peak { get; set; }
    [JsonPropertyName("clipping")] public bool? Clipping { get; set; }
    [JsonPropertyName("phantomPower")] public bool? PhantomPower { get; set; }
    [JsonPropertyName("safe")] public bool? Safe { get; set; }
    [JsonPropertyName("airOn")] public bool? AirOn { get; set; }
    [JsonPropertyName("airMode")] public string? AirMode { get; set; }
    [JsonPropertyName("airModes")] public List<string> AirModes { get; set; } = new();
    [JsonPropertyName("instrument")] public InstrumentFlag? Instrument { get; set; }
    [JsonPropertyName("autoGainState")] public string? AutoGainState { get; set; }
}

public sealed class OutputChannelState
{
    [JsonPropertyName("index")] public int Index { get; set; }
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("type")] public string Type { get; set; } = "";
    [JsonPropertyName("gain")] public double? Gain { get; set; }
    [JsonPropertyName("gainRange")] public GainRange? GainRange { get; set; }
    [JsonPropertyName("routedSource")] public string? RoutedSource { get; set; }
}

public sealed class MixState
{
    [JsonPropertyName("index")] public int Index { get; set; }
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("customName")] public string CustomName { get; set; } = "";
    [JsonPropertyName("gain")] public double? Gain { get; set; }
    [JsonPropertyName("gainRange")] public GainRange? GainRange { get; set; }
    [JsonPropertyName("mute")] public bool? Mute { get; set; }
    [JsonPropertyName("destinations")] public List<string> Destinations { get; set; } = new();
}

public sealed class DiagnosticsSnippet
{
    [JsonPropertyName("logsDir")] public string? LogsDir { get; set; }
    [JsonPropertyName("dataDir")] public string? DataDir { get; set; }
    [JsonPropertyName("pendingServerPublicKey")] public string? PendingServerPublicKey { get; set; }
}

public sealed class ServiceConfigDto
{
    [JsonPropertyName("fc2")] public Fc2ConfigDto? Fc2 { get; set; }
    [JsonPropertyName("monitorProfiles")] public MonitorProfilesDto? MonitorProfiles { get; set; }
    [JsonPropertyName("safety")] public SafetyConfigDto? Safety { get; set; }
    [JsonPropertyName("polling")] public PollingConfigDto? Polling { get; set; }
    [JsonPropertyName("reconnect")] public ReconnectConfigDto? Reconnect { get; set; }
    [JsonPropertyName("api")] public ApiConfigDto? Api { get; set; }
    [JsonPropertyName("mqtt")] public MqttConfigDto? Mqtt { get; set; }
    [JsonPropertyName("ui")] public UiConfigDto? Ui { get; set; }
    [JsonPropertyName("logging")] public LoggingConfigDto? Logging { get; set; }
}

public sealed class Fc2ConfigDto
{
    [JsonPropertyName("host")] public string Host { get; set; } = "127.0.0.1";
    [JsonPropertyName("securePort")] public int SecurePort { get; set; } = 58322;
    [JsonPropertyName("onboardingPort")] public int OnboardingPort { get; set; } = 58323;
    [JsonPropertyName("serverPublicKey")] public string ServerPublicKey { get; set; } = "";
    [JsonPropertyName("autoStart")] public bool AutoStart { get; set; } = true;
    [JsonPropertyName("hideToBackground")] public bool HideToBackground { get; set; } = true;
    [JsonPropertyName("executablePath")] public string ExecutablePath { get; set; } = "";
}

public sealed class MonitorProfileEntryDto
{
    [JsonPropertyName("position")] public int Position { get; set; }
    [JsonPropertyName("name")] public string Name { get; set; } = "";
}

public sealed class MonitorProfilesDto
{
    [JsonPropertyName("main")] public MonitorProfileEntryDto Main { get; set; } = new() { Position = 0, Name = "Main" };
    [JsonPropertyName("alt")] public MonitorProfileEntryDto Alt { get; set; } = new() { Position = 1, Name = "ALT" };
}

public sealed class SafetyConfigDto
{
    [JsonPropertyName("enabled")] public bool Enabled { get; set; } = true;
    [JsonPropertyName("maxMonitorGainDb")] public double MaxMonitorGainDb { get; set; } = -10;
    [JsonPropertyName("maxHeadphoneGainDb")] public double MaxHeadphoneGainDb { get; set; } = -10;
    [JsonPropertyName("maxOutputGainDb")] public double MaxOutputGainDb { get; set; } = 0;
    [JsonPropertyName("applyToApi")] public bool ApplyToApi { get; set; } = true;
    [JsonPropertyName("applyToMqtt")] public bool ApplyToMqtt { get; set; } = true;
    [JsonPropertyName("applyToTray")] public bool ApplyToTray { get; set; } = true;
    [JsonPropertyName("behavior")] public string Behavior { get; set; } = "reject";
}

public sealed class PollingConfigDto
{
    [JsonPropertyName("stateIntervalMs")] public int StateIntervalMs { get; set; } = 5000;
    [JsonPropertyName("meterIntervalMs")] public int MeterIntervalMs { get; set; } = 0;
    [JsonPropertyName("preferSubscriptions")] public bool PreferSubscriptions { get; set; } = true;
}

public sealed class ReconnectConfigDto
{
    [JsonPropertyName("initialDelayMs")] public int InitialDelayMs { get; set; } = 1000;
    [JsonPropertyName("maxDelayMs")] public int MaxDelayMs { get; set; } = 30000;
    [JsonPropertyName("commandTimeoutMs")] public int CommandTimeoutMs { get; set; } = 5000;
}

public sealed class ApiConfigDto
{
    [JsonPropertyName("enabled")] public bool Enabled { get; set; } = true;
    [JsonPropertyName("host")] public string Host { get; set; } = "127.0.0.1";
    [JsonPropertyName("port")] public int Port { get; set; } = 41780;
    [JsonPropertyName("accessToken")] public string AccessToken { get; set; } = "";
    [JsonPropertyName("hasAccessToken")] public bool HasAccessToken { get; set; }
}

public sealed class MqttConfigDto
{
    [JsonPropertyName("enabled")] public bool Enabled { get; set; }
    [JsonPropertyName("host")] public string Host { get; set; } = "127.0.0.1";
    [JsonPropertyName("port")] public int Port { get; set; } = 1883;
    [JsonPropertyName("tls")] public bool Tls { get; set; }
    [JsonPropertyName("username")] public string Username { get; set; } = "";
    [JsonPropertyName("password")] public string Password { get; set; } = "";
    [JsonPropertyName("clientId")] public string ClientId { get; set; } = "focusrite-control-service";
    [JsonPropertyName("baseTopic")] public string BaseTopic { get; set; } = "focusrite/scarlett";
    [JsonPropertyName("discoveryEnabled")] public bool DiscoveryEnabled { get; set; } = true;
    [JsonPropertyName("discoveryPrefix")] public string DiscoveryPrefix { get; set; } = "homeassistant";
}

public sealed class ShortcutsConfigDto
{
    [JsonPropertyName("volumeUp")] public string VolumeUp { get; set; } = "Ctrl+Alt+Shift+Up";
    [JsonPropertyName("volumeDown")] public string VolumeDown { get; set; } = "Ctrl+Alt+Shift+Down";
    [JsonPropertyName("toggleMute")] public string ToggleMute { get; set; } = "Ctrl+Alt+Shift+M";
    [JsonPropertyName("toggleDim")] public string ToggleDim { get; set; } = "Ctrl+Alt+Shift+D";
    [JsonPropertyName("toggleAlt")] public string ToggleAlt { get; set; } = "Ctrl+Alt+Shift+A";
}

public sealed class UiConfigDto
{
    [JsonPropertyName("startWithWindows")] public bool StartWithWindows { get; set; } = true;
    [JsonPropertyName("theme")] public string Theme { get; set; } = "system";
    [JsonPropertyName("notifications")] public bool Notifications { get; set; } = true;
    [JsonPropertyName("volumeStepDb")] public double VolumeStepDb { get; set; } = 2;
    [JsonPropertyName("shortcuts")] public ShortcutsConfigDto Shortcuts { get; set; } = new();
}

public sealed class LoggingConfigDto
{
    [JsonPropertyName("level")] public string Level { get; set; } = "info";
}

public sealed class AgentCommandEvent
{
    [JsonPropertyName("command")] public string Command { get; set; } = "";
    [JsonPropertyName("params")] public System.Text.Json.JsonElement Params { get; set; }
}
