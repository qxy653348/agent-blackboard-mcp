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

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        var (url, dataDir, startCollapsed, expandOnActivate, quitExisting) = ParseArgs(e.Args);
        if (quitExisting)
        {
            SendQuitToExistingInstance();
            Shutdown(0);
            return;
        }
        if (string.IsNullOrWhiteSpace(url))
        {
            url = TryReadBridgeUrl(dataDir);
        }

        _singleInstanceMutex = new Mutex(true, MutexName, out var isFirstInstance);
        if (!isFirstInstance)
        {
            SendActivationToExistingInstance(url ?? string.Empty, expandOnActivate);
            Shutdown(0);
            return;
        }

        if (string.IsNullOrWhiteSpace(url))
        {
            Shutdown(1);
            return;
        }

        _overlayWindow = new OverlayWindow(url, dataDir, startCollapsed);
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

    private static (string? url, string dataDir, bool? startCollapsed, bool expandOnActivate, bool quitExisting) ParseArgs(
        string[] args)
    {
        string? url = null;
        bool? startCollapsed = null;
        var expandOnActivate = true;
        var quitExisting = false;
        var dataDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
            ".agent-blackboard");

        for (var i = 0; i < args.Length; i++)
        {
            var arg = args[i];
            if (arg == "--url" && i + 1 < args.Length)
            {
                url = args[++i];
            }
            else if (arg.StartsWith("--url=", StringComparison.Ordinal))
            {
                url = arg["--url=".Length..];
            }
            else if (arg == "--data-dir" && i + 1 < args.Length)
            {
                dataDir = args[++i];
            }
            else if (arg.StartsWith("--data-dir=", StringComparison.Ordinal))
            {
                dataDir = arg["--data-dir=".Length..];
            }
            else if (arg == "--start-collapsed")
            {
                startCollapsed = true;
                expandOnActivate = false;
            }
            else if (arg == "--start-expanded")
            {
                startCollapsed = false;
                expandOnActivate = true;
            }
            else if (arg == "--quit")
            {
                quitExisting = true;
            }
        }

        return (url, dataDir, startCollapsed, expandOnActivate, quitExisting);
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

    private static void SendActivationToExistingInstance(string url, bool expand)
    {
        try
        {
            using var client = new NamedPipeClientStream(".", PipeName, PipeDirection.Out);
            client.Connect(1500);
            var mode = expand ? "EXPAND" : "SYNC";
            var payload = string.IsNullOrWhiteSpace(url) ? mode : $"{mode}|{url}";
            var bytes = Encoding.UTF8.GetBytes(payload);
            client.Write(bytes, 0, bytes.Length);
            client.Flush();
        }
        catch
        {
            // ignore if existing instance is shutting down
        }
    }

    private static void SendQuitToExistingInstance()
    {
        try
        {
            using var client = new NamedPipeClientStream(".", PipeName, PipeDirection.Out);
            client.Connect(1200);
            var bytes = Encoding.UTF8.GetBytes("QUIT");
            client.Write(bytes, 0, bytes.Length);
            client.Flush();
        }
        catch
        {
            // ignore if no instance is listening
        }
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
                    var sep = message.IndexOf('|');
                    var verb = sep >= 0 ? message[..sep] : message;
                    if (string.Equals(verb, "QUIT", StringComparison.Ordinal))
                    {
                        _overlayWindow.QuitOverlay();
                        return;
                    }
                    var nextUrl = sep >= 0 ? message[(sep + 1)..].Trim() : null;
                    var shouldExpand = !string.Equals(verb, "SYNC", StringComparison.Ordinal);
                    _overlayWindow.HandleExternalActivate(nextUrl, shouldExpand);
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
