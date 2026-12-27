using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Text.Json;
using System.Windows;

namespace AgentBlackboardOverlay;

public partial class App : Application
{
    private const string MutexName = "Local\\AgentBlackboardOverlay_SingleInstance_v1";
    private const string PipeName = "AgentBlackboardOverlay_IPC_v1";

    private Mutex? _singleInstanceMutex;
    private CancellationTokenSource? _pipeCts;
    private OverlayWindow? _overlayWindow;

    private sealed class LaunchArgs
    {
        public string? Url { get; set; }
        public string DataDir { get; set; } = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
            ".agent-blackboard");
        public bool? StartCollapsed { get; set; }
        public string IpcVerb { get; set; } = "EXPAND";
        public bool CompanionMode { get; set; }
        public double? AnchorX { get; set; }
        public double? AnchorY { get; set; }
        public bool QuitExisting { get; set; }
    }

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        var opts = ParseArgs(e.Args);
        if (opts.QuitExisting)
        {
            SendIpcCommand("QUIT", null, null, null);
            Shutdown(0);
            return;
        }
        if (string.IsNullOrWhiteSpace(opts.Url))
        {
            opts.Url = TryReadBridgeUrl(opts.DataDir);
        }

        _singleInstanceMutex = new Mutex(true, MutexName, out var isFirstInstance);
        if (!isFirstInstance)
        {
            SendIpcCommand(opts.IpcVerb, opts.Url, opts.AnchorX, opts.AnchorY);
            Shutdown(0);
            return;
        }

        if (opts.IpcVerb == "HIDE" || string.IsNullOrWhiteSpace(opts.Url))
        {
            Shutdown(opts.IpcVerb == "HIDE" ? 0 : 1);
            return;
        }

        _overlayWindow = new OverlayWindow(
            opts.Url,
            opts.DataDir,
            opts.StartCollapsed,
            opts.CompanionMode,
            opts.AnchorX,
            opts.AnchorY);
        MainWindow = _overlayWindow;
        _overlayWindow.Show();

        _pipeCts = new CancellationTokenSource();
        _ = RunIpcServerAsync(_pipeCts.Token);
    }

    protected override void OnExit(ExitEventArgs e)
    {
        try
        {
            _pipeCts?.Cancel();
            _pipeCts?.Dispose();
        }
        catch
        {
            // ignore shutdown race
        }

        try
        {
            _singleInstanceMutex?.ReleaseMutex();
            _singleInstanceMutex?.Dispose();
        }
        catch
        {
            // ignore
        }

        base.OnExit(e);
    }

    private static LaunchArgs ParseArgs(string[] args)
    {
        var opts = new LaunchArgs();

        for (var i = 0; i < args.Length; i++)
        {
            var arg = args[i];
            if (arg == "--url" && i + 1 < args.Length)
            {
                opts.Url = args[++i];
            }
            else if (arg.StartsWith("--url=", StringComparison.Ordinal))
            {
                opts.Url = arg["--url=".Length..];
            }
            else if (arg == "--data-dir" && i + 1 < args.Length)
            {
                opts.DataDir = args[++i];
            }
            else if (arg.StartsWith("--data-dir=", StringComparison.Ordinal))
            {
                opts.DataDir = arg["--data-dir=".Length..];
            }
            else if (arg == "--start-collapsed")
            {
                opts.StartCollapsed = true;
                opts.IpcVerb = "SYNC";
            }
            else if (arg == "--start-expanded")
            {
                opts.StartCollapsed = false;
                opts.IpcVerb = "EXPAND";
            }
            else if (arg == "--toggle")
            {
                opts.StartCollapsed = false;
                opts.IpcVerb = "TOGGLE";
            }
            else if (arg == "--hide")
            {
                opts.StartCollapsed = true;
                opts.IpcVerb = "HIDE";
            }
            else if (arg == "--companion" || arg == "--hide-orb")
            {
                opts.CompanionMode = true;
            }
            else if (arg == "--anchor-x" && i + 1 < args.Length && double.TryParse(args[++i], out var ax))
            {
                opts.AnchorX = ax;
            }
            else if (arg.StartsWith("--anchor-x=", StringComparison.Ordinal) &&
                     double.TryParse(arg["--anchor-x=".Length..], out var axEq))
            {
                opts.AnchorX = axEq;
            }
            else if (arg == "--anchor-y" && i + 1 < args.Length && double.TryParse(args[++i], out var ay))
            {
                opts.AnchorY = ay;
            }
            else if (arg.StartsWith("--anchor-y=", StringComparison.Ordinal) &&
                     double.TryParse(arg["--anchor-y=".Length..], out var ayEq))
            {
                opts.AnchorY = ayEq;
            }
            else if (arg == "--quit")
            {
                opts.QuitExisting = true;
            }
        }

        return opts;
    }

    private static string? TryReadBridgeUrl(string dataDir)
    {
        try
        {
            var bridgePath = Path.Combine(dataDir, "bridge.json");
            if (!File.Exists(bridgePath)) return null;
            using var doc = JsonDocument.Parse(File.ReadAllText(bridgePath, Encoding.UTF8));
            if (doc.RootElement.TryGetProperty("url", out var urlProp))
            {
                return urlProp.GetString();
            }
        }
        catch
        {
            // ignore corrupt or missing bridge.json
        }
        return null;
    }

    private static void SendIpcCommand(string verb, string? url, double? anchorX, double? anchorY)
    {
        try
        {
            using var client = new NamedPipeClientStream(".", PipeName, PipeDirection.Out);
            client.Connect(1500);
            var anchorPart = anchorX.HasValue && anchorY.HasValue
                ? $"{anchorX.Value},{anchorY.Value}"
                : string.Empty;
            var payload = $"{verb}|{url ?? string.Empty}|{anchorPart}";
            var bytes = Encoding.UTF8.GetBytes(payload);
            client.Write(bytes, 0, bytes.Length);
            client.Flush();
        }
        catch
        {
            // ignore if existing instance is not listening or shutting down
        }
    }

    private static (double? x, double? y) ParseAnchor(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return (null, null);
        var parts = raw.Split(',', StringSplitOptions.TrimEntries);
        if (parts.Length == 2 &&
            double.TryParse(parts[0], out var x) &&
            double.TryParse(parts[1], out var y))
        {
            return (x, y);
        }
        return (null, null);
    }

    private async Task RunIpcServerAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await using var server = new NamedPipeServerStream(
                    PipeName,
                    PipeDirection.In,
                    1,
                    PipeTransmissionMode.Byte,
                    PipeOptions.Asynchronous);

                await server.WaitForConnectionAsync(ct);

                using var reader = new StreamReader(server, Encoding.UTF8, leaveOpen: true);
                var message = (await reader.ReadToEndAsync(ct)).Trim();

                await Dispatcher.InvokeAsync(() =>
                {
                    if (_overlayWindow is null) return;
                    var parts = message.Split('|');
                    var verb = parts.Length > 0 ? parts[0].Trim() : string.Empty;
                    var nextUrl = parts.Length > 1 ? parts[1].Trim() : null;
                    var (anchorX, anchorY) = parts.Length > 2 ? ParseAnchor(parts[2]) : (null, null);

                    if (string.Equals(verb, "QUIT", StringComparison.Ordinal))
                    {
                        _overlayWindow.QuitOverlay();
                        return;
                    }
                    if (string.Equals(verb, "HIDE", StringComparison.Ordinal))
                    {
                        _overlayWindow.HideOrCollapse();
                        return;
                    }
                    if (string.Equals(verb, "TOGGLE", StringComparison.Ordinal))
                    {
                        _overlayWindow.HandleExternalToggle(nextUrl, anchorX, anchorY);
                        return;
                    }
                    var shouldExpand = !string.Equals(verb, "SYNC", StringComparison.Ordinal);
                    _overlayWindow.HandleExternalActivate(nextUrl, shouldExpand, anchorX, anchorY);
                });
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch
            {
                await Task.Delay(200, ct).ConfigureAwait(false);
            }
        }
    }
}
