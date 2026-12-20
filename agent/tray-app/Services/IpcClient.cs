using System.IO;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using FocusriteTray.Models;

namespace FocusriteTray.Services;

public sealed class IpcClient : IDisposable
{
    private readonly HttpClient _http;
    private readonly HttpClient _streamHttp;
    private readonly string _baseUrl;
    private string _token = "";
    private CancellationTokenSource? _streamCts;

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
    };

    public event Action<ServiceOverview>? OverviewReceived;
    public event Action<AgentCommandEvent>? AgentCommandReceived;
    public event Action<bool>? ServiceReachabilityChanged;

    public bool IsServiceReachable { get; private set; }

    public IpcClient(string host = "127.0.0.1", int port = 41781)
    {
        _baseUrl = $"http://{host}:{port}";
        _http = new HttpClient { Timeout = TimeSpan.FromSeconds(6) };
        _streamHttp = new HttpClient { Timeout = Timeout.InfiniteTimeSpan };
    }

    public static string? ResolveIpcTokenPath()
    {
        var envDir = Environment.GetEnvironmentVariable("FOCUSRITE_SERVICE_DATA_DIR");
        var candidates = new List<string>();
        if (!string.IsNullOrWhiteSpace(envDir))
            candidates.Add(Path.Combine(envDir, "ipc-token.json"));

        var programData = Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData);
        var appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        candidates.Add(Path.Combine(programData, "FocusriteControlService", "ipc-token.json"));
        candidates.Add(Path.Combine(appData, "FocusriteControlService", "ipc-token.json"));

        return candidates.FirstOrDefault(File.Exists);
    }

    public bool RefreshToken()
    {
        try
        {
            var path = ResolveIpcTokenPath();
            if (path == null) return false;
            using var doc = JsonDocument.Parse(File.ReadAllText(path));
            if (doc.RootElement.TryGetProperty("token", out var tok) && tok.GetString() is { Length: >= 32 } t)
            {
                _token = t;
                return true;
            }
        }
        catch { }
        return false;
    }

    public void StartEventStream()
    {
        _streamCts?.Cancel();
        _streamCts = new CancellationTokenSource();
        _ = Task.Run(() => StreamLoopAsync(_streamCts.Token));
    }

    private async Task StreamLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                RefreshToken();
                if (string.IsNullOrEmpty(_token))
                {
                    SetReachable(false);
                    await Task.Delay(2000, ct);
                    continue;
                }

                using var req = new HttpRequestMessage(HttpMethod.Get, $"{_baseUrl}/ipc/events");
                req.Headers.Add("X-IPC-Token", _token);

                using var res = await _streamHttp.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
                if (!res.IsSuccessStatusCode)
                {
                    SetReachable(false);
                    await Task.Delay(2500, ct);
                    continue;
                }

                SetReachable(true);
                using var stream = await res.Content.ReadAsStreamAsync(ct);
                using var reader = new StreamReader(stream);

                string? currentEvent = null;
                while (!ct.IsCancellationRequested)
                {
                    var line = await reader.ReadLineAsync(ct);
                    if (line == null) break;
                    if (line.StartsWith("event:", StringComparison.Ordinal))
                    {
                        currentEvent = line["event:".Length..].Trim();
                    }
                    else if (line.StartsWith("data:", StringComparison.Ordinal))
                    {
                        var data = line["data:".Length..].Trim();
                        HandleSseMessage(currentEvent, data);
                    }
                    else if (line.Length == 0)
                    {
                        currentEvent = null;
                    }
                }
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch
            {
                SetReachable(false);
            }

            try { await Task.Delay(2500, ct); } catch { break; }
        }
    }

    private void SetReachable(bool reachable)
    {
        if (IsServiceReachable == reachable) return;
        IsServiceReachable = reachable;
        ServiceReachabilityChanged?.Invoke(reachable);
    }

    private void HandleSseMessage(string? eventName, string json)
    {
        try
        {
            if (eventName is "snapshot" or "overview")
            {
                var overview = JsonSerializer.Deserialize<ServiceOverview>(json, JsonOptions);
                if (overview != null) OverviewReceived?.Invoke(overview);
            }
            else if (eventName == "agent_command")
            {
                var cmd = JsonSerializer.Deserialize<AgentCommandEvent>(json, JsonOptions);
                if (cmd != null) AgentCommandReceived?.Invoke(cmd);
            }
        }
        catch { }
    }

    public async Task<ServiceOverview?> GetOverviewAsync()
    {
        if (string.IsNullOrEmpty(_token)) RefreshToken();
        if (string.IsNullOrEmpty(_token)) return null;

        using var req = new HttpRequestMessage(HttpMethod.Get, $"{_baseUrl}/ipc/overview");
        req.Headers.Add("X-IPC-Token", _token);
        using var res = await _http.SendAsync(req);
        if (!res.IsSuccessStatusCode) return null;

        var raw = await res.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(raw);
        if (doc.RootElement.TryGetProperty("data", out var data))
        {
            return JsonSerializer.Deserialize<ServiceOverview>(data.GetRawText(), JsonOptions);
        }
        return null;
    }

    public async Task SendHeartbeatAsync(bool fc2Running, bool fc2Visible)
    {
        if (string.IsNullOrEmpty(_token)) RefreshToken();
        if (string.IsNullOrEmpty(_token)) return;
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, $"{_baseUrl}/ipc/agent/heartbeat");
            req.Headers.Add("X-IPC-Token", _token);
            req.Content = new StringContent(JsonSerializer.Serialize(new
            {
                fc2Running,
                fc2Visible,
                sessionId = System.Diagnostics.Process.GetCurrentProcess().SessionId,
            }), Encoding.UTF8, "application/json");
            using var _ = await _http.SendAsync(req);
        }
        catch { }
    }

    public async Task<(bool Ok, string? Error, JsonElement? Result)> SendCommandAsync(string action, object? payload = null)
    {
        if (string.IsNullOrEmpty(_token)) RefreshToken();
        if (string.IsNullOrEmpty(_token)) return (false, "IPC token not found. Is the background service running?", null);

        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, $"{_baseUrl}/ipc/command");
            req.Headers.Add("X-IPC-Token", _token);
            req.Content = new StringContent(JsonSerializer.Serialize(new
            {
                action,
                payload = payload ?? new { },
            }), Encoding.UTF8, "application/json");

            using var res = await _http.SendAsync(req);
            var text = await res.Content.ReadAsStringAsync();
            using var doc = JsonDocument.Parse(text);
            var root = doc.RootElement;
            bool ok = root.TryGetProperty("ok", out var okProp) && okProp.GetBoolean();
            string? err = root.TryGetProperty("error", out var errProp) ? errProp.GetString() : null;
            JsonElement? result = root.TryGetProperty("result", out var resProp) ? resProp.Clone() : null;
            return (ok && res.IsSuccessStatusCode, err, result);
        }
        catch (Exception ex)
        {
            return (false, ex.Message, null);
        }
    }

    public void Dispose()
    {
        _streamCts?.Cancel();
        _http.Dispose();
        _streamHttp.Dispose();
    }
}
