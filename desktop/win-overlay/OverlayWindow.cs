using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Shell;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;
using Microsoft.Win32;

namespace AgentBlackboardOverlay;

public sealed class OverlayWindowConfig
{
    [JsonPropertyName("left")]
    public double Left { get; set; } = -1;

    [JsonPropertyName("top")]
    public double Top { get; set; } = -1;

    [JsonPropertyName("width")]
    public double Width { get; set; } = 360;

    [JsonPropertyName("height")]
    public double Height { get; set; } = 520;

    // When false (default), the overlay follows Antigravity cleanly and auto-hides in other apps.
    // When true, the overlay stays pinned globally above every application.
    [JsonPropertyName("alwaysOnTop")]
    public bool AlwaysOnTop { get; set; }

    [JsonPropertyName("opacity")]
    public double Opacity { get; set; } = 0.96;

    [JsonPropertyName("collapsed")]
    public bool Collapsed { get; set; } = true;

    [JsonPropertyName("theme")]
    public string? Theme { get; set; }

    [JsonPropertyName("hotkeyEnabled")]
    public bool HotkeyEnabled { get; set; } = true;

    [JsonPropertyName("hotkey")]
    public string Hotkey { get; set; } = "Ctrl+Alt+Shift+B";

    [JsonPropertyName("schemaVersion")]
    public int SchemaVersion { get; set; } = 2;
}

public sealed class OverlayWindow : Window
{
    private const double PetSize = 44;
    private const double MinExpandedWidth = 280;
    private const double MinExpandedHeight = 240;

    private const int WM_NCLBUTTONDOWN = 0x00A1;
    private const int HTCAPTION = 2;
    private const int HTLEFT = 10;
    private const int HTRIGHT = 11;
    private const int HTTOP = 12;
    private const int HTTOPLEFT = 13;
    private const int HTTOPRIGHT = 14;
    private const int HTBOTTOM = 15;
    private const int HTBOTTOMLEFT = 16;
    private const int HTBOTTOMRIGHT = 17;

    private const int GWL_EXSTYLE = -20;
    private const int WS_EX_TOOLWINDOW = 0x00000080;
    private const int WS_EX_LAYERED = 0x00080000;
    private const uint LWA_ALPHA = 0x00000002;

    private const int SW_HIDE = 0;
    private const int SW_SHOWNOACTIVATE = 4;
    private const int SW_SHOW = 5;

    private const int WM_HOTKEY = 0x0312;
    private const int HOTKEY_ID = 0xBB01;
    private const uint MOD_ALT = 0x0001;
    private const uint MOD_CONTROL = 0x0002;
    private const uint MOD_SHIFT = 0x0004;
    private const uint MOD_WIN = 0x0008;
    private const uint MOD_NOREPEAT = 0x4000;
    private const uint VK_B = 0x42;

    private static readonly IntPtr HWND_TOPMOST = new(-1);
    private const uint SWP_NOSIZE = 0x0001;
    private const uint SWP_NOMOVE = 0x0002;
    private const uint SWP_NOACTIVATE = 0x0010;

    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
    private const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
    private const int DWMWCP_ROUND = 2;

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [DllImport("user32.dll")]
    private static extern bool ReleaseCapture();

    [DllImport("user32.dll")]
    private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern int GetWindowLong(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetLayeredWindowAttributes(IntPtr hwnd, uint crKey, byte bAlpha, uint dwFlags);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int x, int y, int cx, int cy, uint uFlags);

    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool IsWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool UnregisterHotKey(IntPtr hWnd, int id);

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    [DllImport("gdi32.dll")]
    private static extern IntPtr CreateRoundRectRgn(int nLeftRect, int nTopRect, int nRightRect, int nBottomRect, int nWidthEllipse, int nHeightEllipse);

    [DllImport("user32.dll")]
    private static extern int SetWindowRgn(IntPtr hWnd, IntPtr hRgn, bool bRedraw);

    private readonly WebView2 _webView;
    private readonly string _configPath;
    private readonly DispatcherTimer _saveTimer;
    private readonly DispatcherTimer _hostFollowTimer;
    private readonly uint _ownPid = (uint)Environment.ProcessId;
    private readonly Dictionary<uint, string> _pidNameCache = new();

    private OverlayWindowConfig _config;
    private string _currentUrl;
    private double _expandedWidth = 360;
    private double _expandedHeight = 520;
    private bool _suppressGeometrySave;
    private bool _webViewReady;
    private bool _isHiddenByHostSwitch;
    private bool _allowRealClose;
    private HwndSource? _hwndSource;
    private bool _hotkeyRegistered;
    private bool _isRecordingHotkey;
    private bool _companionMode;
    private double? _initialAnchorX;
    private double? _initialAnchorY;
    private IntPtr _previousForegroundHwnd = IntPtr.Zero;
    private DateTime _hotkeySummonGraceUntilUtc = DateTime.MinValue;

    public OverlayWindow(
        string initialUrl,
        string dataDir,
        bool? startCollapsedOverride = null,
        bool companionMode = false,
        double? anchorX = null,
        double? anchorY = null)
    {
        _currentUrl = initialUrl;
        _configPath = Path.Combine(dataDir, "overlay-window.json");
        _config = LoadConfig(_configPath);
        _companionMode = companionMode;
        _initialAnchorX = anchorX;
        _initialAnchorY = anchorY;

        if (startCollapsedOverride.HasValue)
        {
            _config.Collapsed = startCollapsedOverride.Value;
        }

        _expandedWidth = Math.Max(MinExpandedWidth, _config.Width);
        _expandedHeight = Math.Max(MinExpandedHeight, _config.Height);

        var effectiveTheme = GetEffectiveTheme();

        Title = "Agent Blackboard";
        WindowStyle = WindowStyle.None;
        ResizeMode = _config.Collapsed ? ResizeMode.NoResize : ResizeMode.CanResize;
        // Never pollute Windows taskbar or Alt+Tab
        ShowInTaskbar = false;
        ShowActivated = false;
        Topmost = true;
        Background = CreateThemeBrush(effectiveTheme);

        WindowChrome.SetWindowChrome(this, new WindowChrome
        {
            CaptionHeight = 0,
            ResizeBorderThickness = new Thickness(6),
            GlassFrameThickness = new Thickness(0),
            CornerRadius = new CornerRadius(12),
            UseAeroCaptionButtons = false,
        });
        UseLayoutRounding = true;

        ApplyInitialGeometry();

        _webView = new WebView2
        {
            Margin = _config.Collapsed ? new Thickness(0) : new Thickness(0, 0, 0, 6),
            DefaultBackgroundColor = effectiveTheme == "dark"
                ? System.Drawing.Color.FromArgb(255, 20, 23, 28)
                : System.Drawing.Color.FromArgb(255, 255, 255, 255),
        };
        Content = _webView;

        _saveTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(350) };
        _saveTimer.Tick += (_, _) =>
        {
            _saveTimer.Stop();
            SaveConfig();
        };

        _hostFollowTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(180) };
        _hostFollowTimer.Tick += (_, _) => SyncVisibilityWithAntigravity();

        SourceInitialized += OnSourceInitialized;
        Loaded += OnLoaded;
        LocationChanged += OnGeometryChanged;
        SizeChanged += OnGeometryChanged;
        Closing += (_, args) =>
        {
            if (!_allowRealClose)
            {
                // Closing via Alt+F4 or X turns back into the floating icon unless explicit quit requested
                args.Cancel = true;
                SetCollapsed(true);
                ScheduleSave();
                return;
            }
            _hostFollowTimer.Stop();
            _saveTimer.Stop();
            SaveConfig();
        };
        SystemEvents.UserPreferenceChanged += OnSystemPreferenceChanged;
        Closed += (_, _) =>
        {
            SystemEvents.UserPreferenceChanged -= OnSystemPreferenceChanged;
            UnregisterConfiguredHotkey();
            if (_hwndSource is not null)
            {
                _hwndSource.RemoveHook(WndProc);
                _hwndSource = null;
            }
        };
    }

    private void ApplyInitialGeometry()
    {
        _suppressGeometrySave = true;
        try
        {
            var workArea = SystemParameters.WorkArea;
            if (_config.Collapsed)
            {
                MinWidth = PetSize;
                MinHeight = PetSize;
                Width = PetSize;
                Height = PetSize;
            }
            else
            {
                MinWidth = MinExpandedWidth;
                MinHeight = MinExpandedHeight;
                Width = Math.Min(_expandedWidth, Math.Max(MinExpandedWidth, workArea.Width - 32));
                Height = Math.Min(_expandedHeight, Math.Max(MinExpandedHeight, workArea.Height - 32));
            }

            if (_config.Left >= 0 && _config.Top >= 0)
            {
                Left = Clamp(
                    _config.Left,
                    SystemParameters.VirtualScreenLeft,
                    SystemParameters.VirtualScreenLeft + SystemParameters.VirtualScreenWidth - Width);
                Top = Clamp(
                    _config.Top,
                    SystemParameters.VirtualScreenTop,
                    SystemParameters.VirtualScreenTop + SystemParameters.VirtualScreenHeight - Height);
            }
            else
            {
                var (anchorLeft, anchorTop) = ComputeDefaultTopLeftAnchor();
                Left = Clamp(
                    anchorLeft,
                    SystemParameters.VirtualScreenLeft + 8,
                    SystemParameters.VirtualScreenLeft + SystemParameters.VirtualScreenWidth - Width - 8);
                Top = Clamp(
                    anchorTop,
                    SystemParameters.VirtualScreenTop + 8,
                    SystemParameters.VirtualScreenTop + SystemParameters.VirtualScreenHeight - Height - 8);
            }
        }
        finally
        {
            _suppressGeometrySave = false;
        }
    }

    /// <summary>
    /// Positions the floating icon cleanly in the upper-left corner of Antigravity's conversation pane.
    /// </summary>
    private (double left, double top) ComputeDefaultTopLeftAnchor()
    {
        var dpi = VisualTreeHelper.GetDpi(this);
        var scaleX = dpi.DpiScaleX > 0 ? dpi.DpiScaleX : 1.0;
        var scaleY = dpi.DpiScaleY > 0 ? dpi.DpiScaleY : 1.0;

        var agyRect = TryFindAntigravityWindowRect();
        if (agyRect.HasValue)
        {
            var agyLeftDip = agyRect.Value.Left / scaleX;
            var agyTopDip = agyRect.Value.Top / scaleY;
            // Clear Antigravity's left sidebar (~245px) and header bar (~46px) + sidebar toggle button
            return (agyLeftDip + 286, agyTopDip + 50);
        }

        var workArea = SystemParameters.WorkArea;
        return (workArea.Left + 286, workArea.Top + 50);
    }

    private static RECT? TryFindAntigravityWindowRect()
    {
        try
        {
            foreach (var proc in Process.GetProcessesByName("Antigravity"))
            {
                var handle = proc.MainWindowHandle;
                if (handle != IntPtr.Zero && !IsIconic(handle) && GetWindowRect(handle, out var rect))
                {
                    if (rect.Right - rect.Left > 400 && rect.Bottom - rect.Top > 300)
                    {
                        return rect;
                    }
                }
            }
        }
        catch
        {
            // ignore process inspection failures
        }
        return null;
    }

    private void OnSourceInitialized(object? sender, EventArgs e)
    {
        var hwnd = new WindowInteropHelper(this).Handle;
        if (hwnd == IntPtr.Zero) return;

        // Tool window style keeps it completely hidden from Windows taskbar and Alt+Tab
        var exStyle = GetWindowLong(hwnd, GWL_EXSTYLE);
        SetWindowLong(hwnd, GWL_EXSTYLE, exStyle | WS_EX_TOOLWINDOW | WS_EX_LAYERED);

        var cornerPref = DWMWCP_ROUND;
        _ = DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, ref cornerPref, sizeof(int));

        ApplyDwmTheme(hwnd, GetEffectiveTheme());
        ApplyWin32Opacity(hwnd, _config.Opacity);

        if (_config.Collapsed)
        {
            ApplyPetRoundedRegion(hwnd);
            if (_companionMode)
            {
                _isHiddenByHostSwitch = true;
                ShowWindow(hwnd, SW_HIDE);
            }
        }
        else if (_initialAnchorX.HasValue && _initialAnchorY.HasValue)
        {
            PositionNearAnchor(_initialAnchorX.Value, _initialAnchorY.Value);
        }

        _hwndSource = HwndSource.FromHwnd(hwnd);
        _hwndSource?.AddHook(WndProc);
        RegisterConfiguredHotkey(hwnd);

        _hostFollowTimer.Start();
        if (!(_companionMode && _config.Collapsed))
        {
            SyncVisibilityWithAntigravity();
        }
    }

    private IntPtr WndProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (msg == WM_HOTKEY && wParam.ToInt32() == HOTKEY_ID)
        {
            handled = true;
            Dispatcher.InvokeAsync(ToggleFromGlobalHotkey);
        }
        return IntPtr.Zero;
    }

    private string GetEffectiveHotkeyLabel() =>
        string.IsNullOrWhiteSpace(_config.Hotkey) ? "Ctrl+Alt+Shift+B" : _config.Hotkey.Trim();

    private void RegisterConfiguredHotkey(IntPtr hwnd)
    {
        UnregisterConfiguredHotkey();
        if (_isRecordingHotkey || !_config.HotkeyEnabled || hwnd == IntPtr.Zero)
        {
            _hotkeyRegistered = false;
            return;
        }

        var (mods, vk) = ParseHotkeySpec(GetEffectiveHotkeyLabel());
        if (mods == 0 || vk == 0)
        {
            _hotkeyRegistered = false;
            return;
        }
        _hotkeyRegistered = RegisterHotKey(hwnd, HOTKEY_ID, mods | MOD_NOREPEAT, vk);
    }

    private void UnregisterConfiguredHotkey()
    {
        if (!_hotkeyRegistered) return;
        var hwnd = new WindowInteropHelper(this).Handle;
        if (hwnd != IntPtr.Zero)
        {
            _ = UnregisterHotKey(hwnd, HOTKEY_ID);
        }
        _hotkeyRegistered = false;
    }

    private static (uint mods, uint vk) ParseHotkeySpec(string spec)
    {
        uint mods = 0;
        uint vk = 0;

        foreach (var rawPart in spec.Split('+', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var upper = rawPart.ToUpperInvariant();
            switch (upper)
            {
                case "CTRL":
                case "CONTROL":
                    mods |= MOD_CONTROL;
                    break;
                case "ALT":
                case "OPTION":
                case "OPT":
                    mods |= MOD_ALT;
                    break;
                case "SHIFT":
                    mods |= MOD_SHIFT;
                    break;
                case "WIN":
                case "WINDOWS":
                case "META":
                case "CMD":
                case "COMMAND":
                case "SUPER":
                    mods |= MOD_WIN;
                    break;
                default:
                    vk = MapKeyTokenToVirtualKey(upper);
                    break;
            }
        }

        var isFunctionKey = vk >= 0x70 && vk <= 0x87;
        var hasPrimaryMod = (mods & (MOD_CONTROL | MOD_ALT | MOD_WIN)) != 0;
        if (vk == 0 || (!hasPrimaryMod && !((mods & MOD_SHIFT) != 0 && isFunctionKey)))
        {
            return (0, 0);
        }
        return (mods, vk);
    }

    private static uint MapKeyTokenToVirtualKey(string upper)
    {
        if (upper.Length == 1)
        {
            var ch = upper[0];
            if ((ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9'))
            {
                return ch;
            }
        }

        if (upper.StartsWith('F') &&
            int.TryParse(upper[1..], out var fn) &&
            fn >= 1 && fn <= 24)
        {
            return (uint)(0x70 + fn - 1);
        }

        return upper switch
        {
            "SPACE" or "SPACEBAR" => 0x20,
            "TAB" => 0x09,
            "ENTER" or "RETURN" => 0x0D,
            "BACKQUOTE" or "TILDE" or "`" => 0xC0,
            "MINUS" or "-" => 0xBD,
            "EQUAL" or "=" => 0xBB,
            "BRACKETLEFT" or "[" => 0xDB,
            "BRACKETRIGHT" or "]" => 0xDD,
            "BACKSLASH" or "\\" => 0xDC,
            "SEMICOLON" or ";" => 0xBA,
            "QUOTE" or "'" => 0xDE,
            "COMMA" or "," => 0xBC,
            "PERIOD" or "." => 0xBE,
            "SLASH" or "/" => 0xBF,
            "INSERT" or "INS" => 0x2D,
            "DELETE" or "DEL" => 0x2E,
            "BACKSPACE" => 0x08,
            "HOME" => 0x24,
            "END" => 0x23,
            "PAGEUP" or "PGUP" => 0x21,
            "PAGEDOWN" or "PGDN" => 0x22,
            "UP" or "ARROWUP" => 0x26,
            "DOWN" or "ARROWDOWN" => 0x28,
            "LEFT" or "ARROWLEFT" => 0x25,
            "RIGHT" or "ARROWRIGHT" => 0x27,
            _ => 0,
        };
    }

    private void ToggleFromGlobalHotkey()
    {
        ToggleOverlayWindow(null, null);
    }

    private void ToggleOverlayWindow(double? anchorX, double? anchorY)
    {
        var hwnd = new WindowInteropHelper(this).Handle;
        if (hwnd == IntPtr.Zero) return;

        var fg = GetForegroundWindow();
        var isCurrentlyVisible = !_isHiddenByHostSwitch && IsWindowVisible(hwnd);

        if (!isCurrentlyVisible || _config.Collapsed)
        {
            if (fg != IntPtr.Zero && fg != hwnd)
            {
                _previousForegroundHwnd = fg;
            }
            _hotkeySummonGraceUntilUtc = DateTime.UtcNow.AddMilliseconds(800);
            FocusOverlayWindow(expand: true, anchorX, anchorY);
            ScheduleSave();
            return;
        }

        HideOrCollapse();

        if (_previousForegroundHwnd != IntPtr.Zero &&
            _previousForegroundHwnd != hwnd &&
            IsWindow(_previousForegroundHwnd) &&
            IsWindowVisible(_previousForegroundHwnd))
        {
            _ = SetForegroundWindow(_previousForegroundHwnd);
        }
        _previousForegroundHwnd = IntPtr.Zero;
    }

    public void HideOrCollapse()
    {
        SetCollapsed(true);
        ScheduleSave();
        if (_companionMode)
        {
            var hwnd = new WindowInteropHelper(this).Handle;
            if (hwnd != IntPtr.Zero)
            {
                _isHiddenByHostSwitch = true;
                ShowWindow(hwnd, SW_HIDE);
            }
        }
    }

    private void PositionNearAnchor(double anchorScreenX, double anchorScreenY)
    {
        var dpi = VisualTreeHelper.GetDpi(this);
        var scaleX = dpi.DpiScaleX > 0 ? dpi.DpiScaleX : 1.0;
        var scaleY = dpi.DpiScaleY > 0 ? dpi.DpiScaleY : 1.0;
        var dipX = anchorScreenX / scaleX;
        var dipY = anchorScreenY / scaleY;

        var targetW = Math.Max(MinExpandedWidth, _config.Collapsed ? _expandedWidth : Width);
        var targetH = Math.Max(MinExpandedHeight, _config.Collapsed ? _expandedHeight : Height);
        var vLeft = SystemParameters.VirtualScreenLeft + 8;
        var vTop = SystemParameters.VirtualScreenTop + 8;
        var vRight = SystemParameters.VirtualScreenLeft + SystemParameters.VirtualScreenWidth - 8;
        var vBottom = SystemParameters.VirtualScreenTop + SystemParameters.VirtualScreenHeight - 8;

        // Prefer placing right next to the third-party pet; flip to the left if near screen right edge
        var nextLeft = dipX + 16;
        if (nextLeft + targetW > vRight)
        {
            nextLeft = dipX - targetW - 16;
        }

        _suppressGeometrySave = true;
        try
        {
            Left = Clamp(nextLeft, vLeft, vRight - targetW);
            Top = Clamp(dipY - 24, vTop, vBottom - targetH);
            _config.Left = Left;
            _config.Top = Top;
        }
        finally
        {
            _suppressGeometrySave = false;
        }
    }

    public void HandleExternalToggle(string? nextUrl, double? anchorX, double? anchorY)
    {
        SyncExternalUrl(nextUrl);
        ToggleOverlayWindow(anchorX, anchorY);
    }

    private void SyncExternalUrl(string? nextUrl)
    {
        if (!string.IsNullOrWhiteSpace(nextUrl) &&
            !string.Equals(nextUrl, _currentUrl, StringComparison.Ordinal))
        {
            _currentUrl = nextUrl;
            if (_webViewReady && _webView.CoreWebView2 is not null)
            {
                _webView.CoreWebView2.Navigate(_currentUrl);
            }
        }
    }

    public void QuitOverlay()
    {
        _allowRealClose = true;
        Close();
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        try
        {
            var userDataFolder = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "AgentBlackboard",
                "WebView2");
            Directory.CreateDirectory(userDataFolder);

            var env = await CoreWebView2Environment.CreateAsync(null, userDataFolder);
            await _webView.EnsureCoreWebView2Async(env);

            var core = _webView.CoreWebView2;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.AreDevToolsEnabled = true;
            core.WebMessageReceived += OnWebMessageReceived;

            _webViewReady = true;
            core.Navigate(_currentUrl);
        }
        catch (Exception ex)
        {
            _allowRealClose = true;
            MessageBox.Show(
                $"Failed to initialize WebView2 runtime:\n{ex.Message}",
                "Agent Blackboard",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
            Close();
        }
    }

    public void HandleExternalActivate(
        string? nextUrl,
        bool shouldExpand,
        double? anchorX = null,
        double? anchorY = null)
    {
        SyncExternalUrl(nextUrl);

        if (shouldExpand)
        {
            _hotkeySummonGraceUntilUtc = DateTime.UtcNow.AddMilliseconds(800);
            FocusOverlayWindow(expand: true, anchorX, anchorY);
        }
        else if (!(_companionMode && _config.Collapsed))
        {
            SyncVisibilityWithAntigravity();
        }
    }

    private void SyncVisibilityWithAntigravity()
    {
        var hwnd = new WindowInteropHelper(this).Handle;
        if (hwnd == IntPtr.Zero) return;

        // In companion mode, keep collapsed state completely invisible so only the host pet shows
        if (_companionMode && _config.Collapsed)
        {
            if (!_isHiddenByHostSwitch)
            {
                _isHiddenByHostSwitch = true;
                ShowWindow(hwnd, SW_HIDE);
            }
            return;
        }

        // When user pins global always-on-top, keep visible across all applications
        if (_config.AlwaysOnTop)
        {
            if (_isHiddenByHostSwitch)
            {
                _isHiddenByHostSwitch = false;
                ShowWithoutActivating(hwnd);
            }
            return;
        }

        // Briefly defer auto-hide while recording a hotkey or during a global hotkey summon
        if (_isRecordingHotkey || DateTime.UtcNow < _hotkeySummonGraceUntilUtc)
        {
            return;
        }

        var fg = GetForegroundWindow();
        if (fg == IntPtr.Zero) return;

        _ = GetWindowThreadProcessId(fg, out var fgPid);
        var shouldShow = fgPid == _ownPid || IsAntigravityProcess(fgPid);

        if (shouldShow && _isHiddenByHostSwitch)
        {
            _isHiddenByHostSwitch = false;
            ShowWithoutActivating(hwnd);
        }
        else if (!shouldShow && !_isHiddenByHostSwitch)
        {
            _isHiddenByHostSwitch = true;
            ShowWindow(hwnd, SW_HIDE);
        }
    }

    private bool IsAntigravityProcess(uint pid)
    {
        if (pid == 0) return false;
        if (_pidNameCache.TryGetValue(pid, out var cached))
        {
            return string.Equals(cached, "Antigravity", StringComparison.OrdinalIgnoreCase);
        }

        try
        {
            if (_pidNameCache.Count > 128) _pidNameCache.Clear();
            using var proc = Process.GetProcessById((int)pid);
            var name = proc.ProcessName;
            _pidNameCache[pid] = name;
            return string.Equals(name, "Antigravity", StringComparison.OrdinalIgnoreCase);
        }
        catch
        {
            return false;
        }
    }

    private static void ShowWithoutActivating(IntPtr hwnd)
    {
        ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }

    private void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            if (!doc.RootElement.TryGetProperty("type", out var typeProp)) return;
            var msgType = typeProp.GetString();

            switch (msgType)
            {
                case "ready":
                    PushHostStateToWebView();
                    break;

                case "start-drag":
                    BeginNativeDragOrResize(HTCAPTION);
                    break;

                case "start-resize":
                {
                    var edge = doc.RootElement.TryGetProperty("edge", out var edgeProp)
                        ? edgeProp.GetString()
                        : "se";
                    BeginNativeDragOrResize(MapEdgeToHitTest(edge));
                    break;
                }

                case "set-topmost":
                    if (doc.RootElement.TryGetProperty("value", out var topProp))
                    {
                        _config.AlwaysOnTop = topProp.GetBoolean();
                        SyncVisibilityWithAntigravity();
                        ScheduleSave();
                    }
                    break;

                case "set-opacity":
                    if (doc.RootElement.TryGetProperty("value", out var opProp))
                    {
                        _config.Opacity = Clamp(opProp.GetDouble(), 0.65, 1.0);
                        var hwnd = new WindowInteropHelper(this).Handle;
                        if (hwnd != IntPtr.Zero) ApplyWin32Opacity(hwnd, _config.Opacity);
                        ScheduleSave();
                    }
                    break;

                case "set-collapsed":
                    if (doc.RootElement.TryGetProperty("value", out var colProp))
                    {
                        if (colProp.GetBoolean())
                        {
                            HideOrCollapse();
                        }
                        else
                        {
                            SetCollapsed(false);
                            ScheduleSave();
                        }
                    }
                    break;

                case "reset-position":
                {
                    var (anchorLeft, anchorTop) = ComputeDefaultTopLeftAnchor();
                    Left = anchorLeft;
                    Top = anchorTop;
                    ScheduleSave();
                    break;
                }

                case "set-theme":
                    if (doc.RootElement.TryGetProperty("value", out var thProp))
                    {
                        var theme = thProp.GetString();
                        if (theme is "light" or "dark")
                        {
                            _config.Theme = theme;
                            ApplyWindowThemeVisuals(theme);
                            ScheduleSave();
                        }
                    }
                    break;

                case "set-hotkey-enabled":
                    if (doc.RootElement.TryGetProperty("value", out var hkProp))
                    {
                        _isRecordingHotkey = false;
                        _config.HotkeyEnabled = hkProp.GetBoolean();
                        var hwnd = new WindowInteropHelper(this).Handle;
                        RegisterConfiguredHotkey(hwnd);
                        PushHostStateToWebView();
                        ScheduleSave();
                    }
                    break;

                case "set-hotkey":
                    if (doc.RootElement.TryGetProperty("value", out var hkSpecProp))
                    {
                        _isRecordingHotkey = false;
                        var nextSpec = hkSpecProp.GetString()?.Trim() ?? string.Empty;
                        if (string.IsNullOrEmpty(nextSpec))
                        {
                            _config.HotkeyEnabled = false;
                        }
                        else
                        {
                            _config.Hotkey = nextSpec;
                            _config.HotkeyEnabled = true;
                        }
                        var hwnd = new WindowInteropHelper(this).Handle;
                        RegisterConfiguredHotkey(hwnd);
                        PushHostStateToWebView();
                        ScheduleSave();
                    }
                    break;

                case "set-hotkey-recording":
                    if (doc.RootElement.TryGetProperty("value", out var recProp))
                    {
                        _isRecordingHotkey = recProp.GetBoolean();
                        var hwnd = new WindowInteropHelper(this).Handle;
                        if (_isRecordingHotkey)
                        {
                            UnregisterConfiguredHotkey();
                        }
                        else
                        {
                            RegisterConfiguredHotkey(hwnd);
                            PushHostStateToWebView();
                        }
                    }
                    break;

                case "focus-window":
                {
                    var expand = doc.RootElement.TryGetProperty("expand", out var expProp) &&
                                 expProp.GetBoolean();
                    var anchorX = TryReadOptionalDouble(doc.RootElement, "anchorX");
                    var anchorY = TryReadOptionalDouble(doc.RootElement, "anchorY");
                    _hotkeySummonGraceUntilUtc = DateTime.UtcNow.AddMilliseconds(800);
                    FocusOverlayWindow(expand, anchorX, anchorY);
                    break;
                }

                case "toggle-window":
                {
                    if (doc.RootElement.TryGetProperty("companion", out var compProp) &&
                        compProp.ValueKind is JsonValueKind.True or JsonValueKind.False)
                    {
                        _companionMode = compProp.GetBoolean();
                    }
                    var anchorX = TryReadOptionalDouble(doc.RootElement, "anchorX");
                    var anchorY = TryReadOptionalDouble(doc.RootElement, "anchorY");
                    ToggleOverlayWindow(anchorX, anchorY);
                    break;
                }

                case "hide-window":
                    HideOrCollapse();
                    break;

                case "close-window":
                    // Clicking X collapses back to floating icon (or hides cleanly in companion mode)
                    HideOrCollapse();
                    break;

                case "quit-overlay":
                    _allowRealClose = true;
                    Close();
                    break;
            }
        }
        catch
        {
            // Ignore malformed messages
        }
    }

    private void BeginNativeDragOrResize(int hitTest)
    {
        var hwnd = new WindowInteropHelper(this).Handle;
        if (hwnd == IntPtr.Zero) return;
        ReleaseCapture();
        SendMessage(hwnd, WM_NCLBUTTONDOWN, (IntPtr)hitTest, IntPtr.Zero);
    }

    private static int MapEdgeToHitTest(string? edge) => edge switch
    {
        "w" => HTLEFT,
        "e" => HTRIGHT,
        "n" => HTTOP,
        "nw" => HTTOPLEFT,
        "ne" => HTTOPRIGHT,
        "s" => HTBOTTOM,
        "sw" => HTBOTTOMLEFT,
        _ => HTBOTTOMRIGHT,
    };

    private void SetCollapsed(bool collapsed)
    {
        if (_config.Collapsed == collapsed) return;

        var hwnd = new WindowInteropHelper(this).Handle;
        _suppressGeometrySave = true;
        try
        {
            if (collapsed)
            {
                // Keep exact top-left anchor so clicking icon <-> clicking X never jumps
                _expandedWidth = Math.Max(MinExpandedWidth, ActualWidth > 0 ? ActualWidth : Width);
                _expandedHeight = Math.Max(MinExpandedHeight, ActualHeight > 0 ? ActualHeight : Height);
                _config.Width = _expandedWidth;
                _config.Height = _expandedHeight;

                _config.Collapsed = true;
                _webView.Margin = new Thickness(0);
                ResizeMode = ResizeMode.NoResize;
                MinWidth = PetSize;
                MinHeight = PetSize;
                Width = PetSize;
                Height = PetSize;

                Left = Clamp(
                    Left,
                    SystemParameters.VirtualScreenLeft + 4,
                    SystemParameters.VirtualScreenLeft + SystemParameters.VirtualScreenWidth - PetSize - 4);
                Top = Clamp(
                    Top,
                    SystemParameters.VirtualScreenTop + 4,
                    SystemParameters.VirtualScreenTop + SystemParameters.VirtualScreenHeight - PetSize - 4);

                if (hwnd != IntPtr.Zero) ApplyPetRoundedRegion(hwnd);
            }
            else
            {
                var targetWidth = Math.Max(MinExpandedWidth, _expandedWidth);
                var targetHeight = Math.Max(MinExpandedHeight, _expandedHeight);

                _config.Collapsed = false;
                _webView.Margin = new Thickness(0, 0, 0, 6);
                if (hwnd != IntPtr.Zero)
                {
                    SetWindowRgn(hwnd, IntPtr.Zero, true);
                }

                MinWidth = MinExpandedWidth;
                MinHeight = MinExpandedHeight;
                ResizeMode = ResizeMode.CanResize;
                Width = targetWidth;
                Height = targetHeight;

                // Expand neatly from the icon's top-left corner, clamped inside virtual screen
                Left = Clamp(
                    Left,
                    SystemParameters.VirtualScreenLeft + 8,
                    SystemParameters.VirtualScreenLeft + SystemParameters.VirtualScreenWidth - targetWidth - 8);
                Top = Clamp(
                    Top,
                    SystemParameters.VirtualScreenTop + 8,
                    SystemParameters.VirtualScreenTop + SystemParameters.VirtualScreenHeight - targetHeight - 8);
                InvalidateMeasure();
                UpdateLayout();
            }
        }
        finally
        {
            _suppressGeometrySave = false;
        }

        PushHostStateToWebView();
    }

    private static double? TryReadOptionalDouble(JsonElement el, string propName)
    {
        if (el.TryGetProperty(propName, out var prop) && prop.ValueKind == JsonValueKind.Number)
        {
            var v = prop.GetDouble();
            if (!double.IsNaN(v) && !double.IsInfinity(v)) return v;
        }
        return null;
    }

    private void FocusOverlayWindow(bool expand, double? anchorX = null, double? anchorY = null)
    {
        if (expand && _config.Collapsed)
        {
            SetCollapsed(false);
        }
        if (anchorX.HasValue && anchorY.HasValue)
        {
            PositionNearAnchor(anchorX.Value, anchorY.Value);
        }

        var hwnd = new WindowInteropHelper(this).Handle;
        if (hwnd != IntPtr.Zero)
        {
            _isHiddenByHostSwitch = false;
            ShowWindow(hwnd, SW_SHOW);
            SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
            _ = SetForegroundWindow(hwnd);
        }
        else
        {
            Show();
        }
        Activate();
        if (_webViewReady)
        {
            _webView.Focus();
        }
    }

    private void ApplyPetRoundedRegion(IntPtr hwnd)
    {
        var dpi = VisualTreeHelper.GetDpi(this);
        var pxW = (int)Math.Round(PetSize * dpi.DpiScaleX);
        var pxH = (int)Math.Round(PetSize * dpi.DpiScaleY);
        var radius = (int)Math.Round(12 * dpi.DpiScaleX);
        var rgn = CreateRoundRectRgn(0, 0, pxW + 1, pxH + 1, radius * 2, radius * 2);
        if (rgn != IntPtr.Zero)
        {
            SetWindowRgn(hwnd, rgn, true);
        }
    }

    private static void ApplyWin32Opacity(IntPtr hwnd, double opacity)
    {
        var exStyle = GetWindowLong(hwnd, GWL_EXSTYLE);
        if ((exStyle & WS_EX_LAYERED) == 0)
        {
            SetWindowLong(hwnd, GWL_EXSTYLE, exStyle | WS_EX_LAYERED);
        }
        var alpha = (byte)Math.Round(Clamp(opacity, 0.65, 1.0) * 255.0);
        SetLayeredWindowAttributes(hwnd, 0, alpha, LWA_ALPHA);
    }

    private static void ApplyDwmTheme(IntPtr hwnd, string theme)
    {
        var dark = theme == "dark" ? 1 : 0;
        _ = DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, sizeof(int));
    }

    private void ApplyWindowThemeVisuals(string theme)
    {
        Background = CreateThemeBrush(theme);
        _webView.DefaultBackgroundColor = theme == "dark"
            ? System.Drawing.Color.FromArgb(255, 20, 23, 28)
            : System.Drawing.Color.FromArgb(255, 255, 255, 255);
        var hwnd = new WindowInteropHelper(this).Handle;
        if (hwnd != IntPtr.Zero) ApplyDwmTheme(hwnd, theme);
    }

    private static SolidColorBrush CreateThemeBrush(string theme) =>
        theme == "dark"
            ? new SolidColorBrush(Color.FromRgb(20, 23, 28))
            : new SolidColorBrush(Color.FromRgb(255, 255, 255));

    private string GetEffectiveTheme()
    {
        if (_config.Theme is "light" or "dark") return _config.Theme;
        return DetectWindowsSystemTheme();
    }

    private static string DetectWindowsSystemTheme()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(
                @"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");
            if (key?.GetValue("AppsUseLightTheme") is int value)
            {
                return value == 0 ? "dark" : "light";
            }
        }
        catch
        {
            // default to light
        }
        return "light";
    }

    private void OnSystemPreferenceChanged(object sender, UserPreferenceChangedEventArgs e)
    {
        if (e.Category != UserPreferenceCategory.General || !string.IsNullOrEmpty(_config.Theme))
        {
            return;
        }

        Dispatcher.InvokeAsync(() =>
        {
            var theme = DetectWindowsSystemTheme();
            ApplyWindowThemeVisuals(theme);
            if (_webViewReady && _webView.CoreWebView2 is not null)
            {
                var json = JsonSerializer.Serialize(new { type = "system-theme", theme });
                _webView.CoreWebView2.PostWebMessageAsJson(json);
            }
        });
    }

    private void PushHostStateToWebView()
    {
        if (!_webViewReady || _webView.CoreWebView2 is null) return;
        var payload = JsonSerializer.Serialize(new
        {
            type = "host-state",
            alwaysOnTop = _config.AlwaysOnTop,
            opacity = _config.Opacity,
            collapsed = _config.Collapsed,
            theme = GetEffectiveTheme(),
            hotkey = GetEffectiveHotkeyLabel(),
            hotkeyEnabled = _config.HotkeyEnabled,
            hotkeyRegistered = _hotkeyRegistered,
        });
        _webView.CoreWebView2.PostWebMessageAsJson(payload);
    }

    private void OnGeometryChanged(object? sender, EventArgs e)
    {
        if (_suppressGeometrySave) return;
        if (!_config.Collapsed)
        {
            _expandedWidth = Math.Max(MinExpandedWidth, ActualWidth > 0 ? ActualWidth : Width);
            _expandedHeight = Math.Max(MinExpandedHeight, ActualHeight > 0 ? ActualHeight : Height);
            _config.Width = _expandedWidth;
            _config.Height = _expandedHeight;
        }
        _config.Left = Left;
        _config.Top = Top;
        ScheduleSave();
    }

    private void ScheduleSave()
    {
        _saveTimer.Stop();
        _saveTimer.Start();
    }

    private static OverlayWindowConfig LoadConfig(string configPath)
    {
        try
        {
            if (File.Exists(configPath))
            {
                var raw = File.ReadAllText(configPath, Encoding.UTF8);
                var parsed = JsonSerializer.Deserialize<OverlayWindowConfig>(raw);
                // Reset v1 right-side coordinates cleanly when upgrading to v2 top-left icon layout
                if (parsed is not null && parsed.SchemaVersion >= 2)
                {
                    // Migrate early v0.2.0 default (Ctrl+Alt+B conflicts with Antigravity's right sidebar)
                    if (string.Equals(parsed.Hotkey, "Ctrl+Alt+B", StringComparison.OrdinalIgnoreCase))
                    {
                        parsed.Hotkey = "Ctrl+Alt+Shift+B";
                    }
                    return parsed;
                }
            }
        }
        catch
        {
            // Fall back to clean defaults
        }
        return new OverlayWindowConfig();
    }

    private void SaveConfig()
    {
        try
        {
            var dir = Path.GetDirectoryName(_configPath);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            var tmp = $"{_configPath}.{Environment.ProcessId}.tmp";
            var json = JsonSerializer.Serialize(_config, new JsonSerializerOptions { WriteIndented = true });
            File.WriteAllText(tmp, json + "\n", Encoding.UTF8);
            File.Move(tmp, _configPath, overwrite: true);
        }
        catch
        {
            // Non-critical persistence error
        }
    }

    private static double Clamp(double val, double min, double max)
    {
        if (max < min) return min;
        return Math.Min(Math.Max(val, min), max);
    }
}
