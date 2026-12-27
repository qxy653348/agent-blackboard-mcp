import AppKit
import Carbon
import CoreGraphics
import Darwin
import Foundation
import WebKit

// MARK: - Persisted Window Configuration (matches Windows overlay-window.json)

struct OverlayWindowConfig: Codable {
    var left: Double = -1
    var top: Double = -1
    var width: Double = 360
    var height: Double = 520
    var alwaysOnTop: Bool = false
    var opacity: Double = 0.96
    var collapsed: Bool = true
    var theme: String? = nil
    var hotkeyEnabled: Bool = true
    var hotkey: String = "Ctrl+Alt+Shift+B"
    var schemaVersion: Int = 2

    init() {}

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        left = (try? c.decode(Double.self, forKey: .left)) ?? -1
        top = (try? c.decode(Double.self, forKey: .top)) ?? -1
        width = (try? c.decode(Double.self, forKey: .width)) ?? 360
        height = (try? c.decode(Double.self, forKey: .height)) ?? 520
        alwaysOnTop = (try? c.decode(Bool.self, forKey: .alwaysOnTop)) ?? false
        opacity = (try? c.decode(Double.self, forKey: .opacity)) ?? 0.96
        collapsed = (try? c.decode(Bool.self, forKey: .collapsed)) ?? true
        theme = try? c.decodeIfPresent(String.self, forKey: .theme)
        hotkeyEnabled = (try? c.decode(Bool.self, forKey: .hotkeyEnabled)) ?? true
        hotkey = (try? c.decode(String.self, forKey: .hotkey)) ?? "Ctrl+Alt+Shift+B"
        schemaVersion = (try? c.decode(Int.self, forKey: .schemaVersion)) ?? 2
    }
}

// MARK: - CLI Launch Arguments

struct LaunchArgs {
    var url: String? = nil
    var dataDir: String = (NSHomeDirectory() as NSString).appendingPathComponent(".agent-blackboard")
    var startCollapsed: Bool? = nil
    var ipcVerb: String = "EXPAND"
    var companionMode: Bool = false
    var anchorX: Double? = nil
    var anchorY: Double? = nil
    var quitExisting: Bool = false

    static func parse(_ args: [String]) -> LaunchArgs {
        var opts = LaunchArgs()
        var i = 1
        while i < args.count {
            let arg = args[i]
            if arg == "--url", i + 1 < args.count {
                i += 1
                opts.url = args[i]
            } else if arg.hasPrefix("--url=") {
                opts.url = String(arg.dropFirst("--url=".count))
            } else if arg == "--data-dir", i + 1 < args.count {
                i += 1
                opts.dataDir = args[i]
            } else if arg.hasPrefix("--data-dir=") {
                opts.dataDir = String(arg.dropFirst("--data-dir=".count))
            } else if arg == "--start-collapsed" {
                opts.startCollapsed = true
                opts.ipcVerb = "SYNC"
            } else if arg == "--start-expanded" {
                opts.startCollapsed = false
                opts.ipcVerb = "EXPAND"
            } else if arg == "--toggle" {
                opts.startCollapsed = false
                opts.ipcVerb = "TOGGLE"
            } else if arg == "--hide" {
                opts.startCollapsed = true
                opts.ipcVerb = "HIDE"
            } else if arg == "--companion" || arg == "--hide-orb" {
                opts.companionMode = true
            } else if arg == "--anchor-x", i + 1 < args.count, let v = Double(args[i + 1]) {
                i += 1
                opts.anchorX = v
            } else if arg.hasPrefix("--anchor-x="), let v = Double(arg.dropFirst("--anchor-x=".count)) {
                opts.anchorX = v
            } else if arg == "--anchor-y", i + 1 < args.count, let v = Double(args[i + 1]) {
                i += 1
                opts.anchorY = v
            } else if arg.hasPrefix("--anchor-y="), let v = Double(arg.dropFirst("--anchor-y=".count)) {
                opts.anchorY = v
            } else if arg == "--quit" {
                opts.quitExisting = true
            }
            i += 1
        }
        return opts
    }
}

// MARK: - Zero-Dock Borderless Floating NSPanel

final class FloatingBlackboardPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { true }
}

// MARK: - Unix Domain Socket Single-Instance IPC

enum OverlayIPC {
    static var socketPath: String {
        "/tmp/agent-blackboard-overlay-\(getuid()).sock"
    }

    private static func makeSockAddr(_ path: String) -> sockaddr_un {
        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        let utf8 = Array(path.utf8)
        withUnsafeMutableBytes(of: &addr.sun_path) { buf in
            let limit = min(utf8.count, buf.count - 1)
            for idx in 0..<limit {
                buf[idx] = utf8[idx]
            }
        }
        return addr
    }

    static func sendToExistingInstance(verb: String, url: String?, anchorX: Double?, anchorY: Double?) -> Bool {
        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        if fd < 0 { return false }
        defer { close(fd) }

        var addr = makeSockAddr(socketPath)
        let addrLen = socklen_t(MemoryLayout<sockaddr_un>.size)
        let connected = withUnsafePointer(to: &addr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
                Darwin.connect(fd, sockPtr, addrLen)
            }
        }
        if connected != 0 { return false }

        let anchorPart: String
        if let ax = anchorX, let ay = anchorY {
            anchorPart = "\(ax),\(ay)"
        } else {
            anchorPart = ""
        }
        let payload = "\(verb)|\(url ?? "")|\(anchorPart)"
        _ = payload.withCString { cstr in
            Darwin.write(fd, cstr, strlen(cstr))
        }
        return true
    }

    static func startServer(onCommand: @escaping (String, String?, Double?, Double?) -> Void) -> Int32 {
        unlink(socketPath)
        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        if fd < 0 { return -1 }

        var addr = makeSockAddr(socketPath)
        let addrLen = socklen_t(MemoryLayout<sockaddr_un>.size)
        let bound = withUnsafePointer(to: &addr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
                Darwin.bind(fd, sockPtr, addrLen)
            }
        }
        if bound != 0 || Darwin.listen(fd, 8) != 0 {
            close(fd)
            return -1
        }
        chmod(socketPath, 0o600)

        DispatchQueue.global(qos: .utility).async {
            var buf = [UInt8](repeating: 0, count: 4096)
            while true {
                let client = Darwin.accept(fd, nil, nil)
                if client < 0 { break }
                let n = Darwin.read(client, &buf, buf.count - 1)
                close(client)
                if n > 0 {
                    let msg = String(decoding: buf[0..<n], as: UTF8.self)
                        .trimmingCharacters(in: .whitespacesAndNewlines)
                    let parts = msg.split(separator: "|", omittingEmptySubsequences: false).map(String.init)
                    let verb = parts.count > 0 ? parts[0] : ""
                    let nextUrl = parts.count > 1 && !parts[1].isEmpty ? parts[1] : nil
                    var ax: Double? = nil
                    var ay: Double? = nil
                    if parts.count > 2, !parts[2].isEmpty {
                        let coords = parts[2].split(separator: ",")
                        if coords.count == 2, let x = Double(coords[0]), let y = Double(coords[1]) {
                            ax = x
                            ay = y
                        }
                    }
                    DispatchQueue.main.async {
                        onCommand(verb, nextUrl, ax, ay)
                    }
                }
            }
        }
        return fd
    }
}

// MARK: - Carbon Global Hotkey Mapper (Zero Accessibility TCC Prompt)

enum MacHotkeyMapper {
    private static let keyMap: [String: UInt32] = [
        "A": 0x00, "S": 0x01, "D": 0x02, "F": 0x03, "H": 0x04, "G": 0x05,
        "Z": 0x06, "X": 0x07, "C": 0x08, "V": 0x09, "B": 0x0B, "Q": 0x0C,
        "W": 0x0D, "E": 0x0E, "R": 0x0F, "Y": 0x10, "T": 0x11, "1": 0x12,
        "2": 0x13, "3": 0x14, "4": 0x15, "6": 0x16, "5": 0x17, "EQUAL": 0x18,
        "=": 0x18, "9": 0x19, "7": 0x1A, "MINUS": 0x1B, "-": 0x1B, "8": 0x1C,
        "0": 0x1D, "BRACKETRIGHT": 0x1E, "]": 0x1E, "O": 0x1F, "U": 0x20,
        "BRACKETLEFT": 0x21, "[": 0x21, "I": 0x22, "P": 0x23, "ENTER": 0x24,
        "RETURN": 0x24, "L": 0x25, "J": 0x26, "QUOTE": 0x27, "'": 0x27,
        "K": 0x28, "SEMICOLON": 0x29, ";": 0x29, "BACKSLASH": 0x2A, "\\": 0x2A,
        "COMMA": 0x2B, ",": 0x2B, "SLASH": 0x2C, "/": 0x2C, "N": 0x2D,
        "M": 0x2E, "PERIOD": 0x2F, ".": 0x2F, "TAB": 0x30, "SPACE": 0x31,
        "SPACEBAR": 0x31, "BACKQUOTE": 0x32, "TILDE": 0x32, "`": 0x32,
        "F1": 0x7A, "F2": 0x78, "F3": 0x63, "F4": 0x76, "F5": 0x60,
        "F6": 0x61, "F7": 0x62, "F8": 0x64, "F9": 0x65, "F10": 0x6D,
        "F11": 0x67, "F12": 0x6F, "F13": 0x69, "F14": 0x6B, "F15": 0x71,
        "F16": 0x6A, "F17": 0x40, "F18": 0x4F, "F19": 0x50, "F20": 0x5A,
        "INSERT": 0x72, "INS": 0x72, "DELETE": 0x75, "DEL": 0x75,
        "BACKSPACE": 0x33, "HOME": 0x73, "PAGEUP": 0x74, "PGUP": 0x74,
        "END": 0x77, "PAGEDOWN": 0x79, "PGDN": 0x79,
        "LEFT": 0x7B, "ARROWLEFT": 0x7B, "RIGHT": 0x7C, "ARROWRIGHT": 0x7C,
        "DOWN": 0x7D, "ARROWDOWN": 0x7D, "UP": 0x7E, "ARROWUP": 0x7E
    ]

    static func parse(_ spec: String) -> (mods: UInt32, keyCode: UInt32)? {
        var mods: UInt32 = 0
        var matchedKey: UInt32? = nil
        var isFunctionKey = false

        let parts = spec.split(separator: "+").map {
            $0.trimmingCharacters(in: .whitespaces).uppercased()
        }
        for part in parts where !part.isEmpty {
            switch part {
            case "CTRL", "CONTROL":
                mods |= UInt32(controlKey)
            case "ALT", "OPTION", "OPT":
                mods |= UInt32(optionKey)
            case "SHIFT":
                mods |= UInt32(shiftKey)
            case "META", "CMD", "COMMAND", "WIN", "WINDOWS", "SUPER":
                mods |= UInt32(cmdKey)
            default:
                guard let code = keyMap[part] else { return nil }
                matchedKey = code
                if part.hasPrefix("F"), let fn = Int(part.dropFirst()), (1...20).contains(fn) {
                    isFunctionKey = true
                }
            }
        }

        guard let keyCode = matchedKey else { return nil }
        let primaryMask = UInt32(controlKey) | UInt32(optionKey) | UInt32(cmdKey)
        let hasPrimary = (mods & primaryMask) != 0
        if !hasPrimary && !((mods & UInt32(shiftKey)) != 0 && isFunctionKey) {
            return nil
        }
        return (mods, keyCode)
    }
}

// MARK: - Main Overlay Controller

final class OverlayController: NSObject, NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandler, WKNavigationDelegate {
    private let petSize: CGFloat = 44
    private let minExpandedWidth: CGFloat = 280
    private let minExpandedHeight: CGFloat = 240

    private let configPath: String
    private var config: OverlayWindowConfig
    private var currentUrl: String
    private var companionMode: Bool
    private var initialAnchorX: Double?
    private var initialAnchorY: Double?

    private var panel: FloatingBlackboardPanel!
    private var containerView: NSView!
    private var webView: WKWebView!

    private var expandedWidth: CGFloat = 360
    private var expandedHeight: CGFloat = 520
    private var suppressGeometrySave = false
    private var webViewReady = false
    private var isHiddenByHostSwitch = false
    private var hotkeyRegistered = false
    private var isRecordingHotkey = false

    private var hotKeyRef: EventHotKeyRef?
    private var eventHandlerRef: EventHandlerRef?
    private var ipcServerFd: Int32 = -1

    private var saveTimer: Timer?
    private var hostFollowTimer: Timer?
    private var pointerTrackTimer: Timer?
    private var hotkeySummonGraceUntil = Date.distantPast
    private weak var previousFrontmostApp: NSRunningApplication?

    init(args: LaunchArgs, resolvedUrl: String) {
        self.currentUrl = resolvedUrl
        self.configPath = (args.dataDir as NSString).appendingPathComponent("overlay-window.json")
        self.config = OverlayController.loadConfig(at: self.configPath)
        self.companionMode = args.companionMode
        self.initialAnchorX = args.anchorX
        self.initialAnchorY = args.anchorY

        if let startCollapsed = args.startCollapsed {
            self.config.CollapsedSetter(startCollapsed)
        }
        self.expandedWidth = max(minExpandedWidth, CGFloat(self.config.width))
        self.expandedHeight = max(minExpandedHeight, CGFloat(self.config.height))
        super.init()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupPanelAndWebView()
        installCarbonEventHandler()
        registerConfiguredHotkey()

        DistributedNotificationCenter.default().addObserver(
            self,
            selector: #selector(onSystemAppearanceChanged),
            name: Notification.Name("AppleInterfaceThemeChangedNotification"),
            object: nil
        )

        ipcServerFd = OverlayIPC.startServer { [weak self] verb, nextUrl, ax, ay in
            guard let self = self else { return }
            switch verb {
            case "QUIT":
                self.quitOverlay()
            case "HIDE":
                self.hideOrCollapse()
            case "TOGGLE":
                self.syncExternalUrl(nextUrl)
                self.toggleOverlayWindow(anchorX: ax, anchorY: ay)
            default:
                let shouldExpand = (verb != "SYNC")
                self.syncExternalUrl(nextUrl)
                if shouldExpand {
                    self.hotkeySummonGraceUntil = Date().addingTimeInterval(0.8)
                    self.focusOverlayWindow(expand: true, anchorX: ax, anchorY: ay)
                } else if !(self.companionMode && self.config.collapsed) {
                    self.syncVisibilityWithAntigravity()
                }
            }
        }

        hostFollowTimer = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] _ in
            self?.syncVisibilityWithAntigravity()
        }

        if companionMode && config.collapsed {
            isHiddenByHostSwitch = true
            panel.orderOut(nil)
        } else {
            if let ax = initialAnchorX, let ay = initialAnchorY, !config.collapsed {
                positionNearAnchor(anchorScreenX: ax, anchorScreenY: ay)
            }
            panel.orderFrontRegardless()
            syncVisibilityWithAntigravity()
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        unregisterConfiguredHotkey()
        if ipcServerFd >= 0 {
            close(ipcServerFd)
            unlink(OverlayIPC.socketPath)
        }
        saveConfig()
    }

    // MARK: Window Setup & Top-Left Coordinate Conversion

    private func primaryScreenHeight() -> CGFloat {
        NSScreen.screens.first?.frame.height ?? NSScreen.main?.frame.height ?? 900
    }

    private func virtualScreenBoundsTopLeft() -> CGRect {
        let pHeight = primaryScreenHeight()
        var unionRect = CGRect.null
        for screen in NSScreen.screens {
            let f = screen.frame
            let topY = pHeight - f.maxY
            let r = CGRect(x: f.minX, y: topY, width: f.width, height: f.height)
            unionRect = unionRect.isNull ? r : unionRect.union(r)
        }
        return unionRect.isNull ? CGRect(x: 0, y: 0, width: 1440, height: 900) : unionRect
    }

    private func cocoaFrame(left: CGFloat, top: CGFloat, width: CGFloat, height: CGFloat) -> NSRect {
        let pHeight = primaryScreenHeight()
        return NSRect(x: left, y: pHeight - top - height, width: width, height: height)
    }

    private func topLeftFromCocoaFrame(_ frame: NSRect) -> (left: CGFloat, top: CGFloat) {
        let pHeight = primaryScreenHeight()
        return (frame.origin.x, pHeight - frame.maxY)
    }

    private func setupPanelAndWebView() {
        let style: NSWindow.StyleMask = config.collapsed
            ? [.borderless, .nonactivatingPanel]
            : [.borderless, .nonactivatingPanel, .resizable]

        let initialRect = computeInitialFrame()
        panel = FloatingBlackboardPanel(
            contentRect: initialRect,
            styleMask: style,
            backing: .buffered,
            defer: false
        )
        panel.delegate = self
        panel.title = "Agent Blackboard"
        panel.level = .floating
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.hidesOnDeactivate = false
        panel.isFloatingPanel = true
        panel.becomesKeyOnlyIfNeeded = false
        panel.alphaValue = CGFloat(clamp(config.opacity, min: 0.65, max: 1.0))
        panel.minSize = config.collapsed
            ? NSSize(width: petSize, height: petSize)
            : NSSize(width: minExpandedWidth, height: minExpandedHeight)

        containerView = NSView(frame: NSRect(origin: .zero, size: initialRect.size))
        containerView.autoresizingMask = [.width, .height]
        containerView.wantsLayer = true
        containerView.layer?.cornerRadius = 12
        containerView.layer?.masksToBounds = true
        applyWindowThemeVisuals(effectiveTheme())

        let wkConfig = WKWebViewConfiguration()
        wkConfig.userContentController.add(self, name: "blackboard")
        webView = WKWebView(frame: containerView.bounds, configuration: wkConfig)
        webView.autoresizingMask = [.width, .height]
        webView.navigationDelegate = self
        webView.setValue(false, forKey: "drawsBackground")

        containerView.addSubview(webView)
        panel.contentView = containerView

        if let url = URL(string: currentUrl) {
            webView.load(URLRequest(url: url))
        }
    }

    private func computeInitialFrame() -> NSRect {
        let vBounds = virtualScreenBoundsTopLeft()
        let w: CGFloat = config.collapsed ? petSize : min(expandedWidth, max(minExpandedWidth, vBounds.width - 32))
        let h: CGFloat = config.collapsed ? petSize : min(expandedHeight, max(minExpandedHeight, vBounds.height - 32))

        let left: CGFloat
        let top: CGFloat
        if config.left >= 0 && config.top >= 0 {
            left = clamp(CGFloat(config.left), min: vBounds.minX + 4, max: vBounds.maxX - w - 4)
            top = clamp(CGFloat(config.top), min: vBounds.minY + 4, max: vBounds.maxY - h - 4)
        } else {
            let anchor = computeDefaultTopLeftAnchor()
            left = clamp(anchor.left, min: vBounds.minX + 8, max: vBounds.maxX - w - 8)
            top = clamp(anchor.top, min: vBounds.minY + 8, max: vBounds.maxY - h - 8)
        }
        return cocoaFrame(left: left, top: top, width: w, height: h)
    }

    private func computeDefaultTopLeftAnchor() -> (left: CGFloat, top: CGFloat) {
        if let agyBounds = tryFindAntigravityWindowBounds() {
            return (agyBounds.minX + 286, agyBounds.minY + 50)
        }
        let pHeight = primaryScreenHeight()
        if let screen = NSScreen.main ?? NSScreen.screens.first {
            let vf = screen.visibleFrame
            let visibleTop = pHeight - vf.maxY
            return (vf.minX + 286, visibleTop + 50)
        }
        return (286, 80)
    }

    private func tryFindAntigravityWindowBounds() -> CGRect? {
        guard let infoList = CGWindowListCopyWindowInfo(
            [.optionOnScreenOnly, .excludeDesktopElements],
            kCGNullWindowID
        ) as? [[String: Any]] else {
            return nil
        }

        for entry in infoList {
            let owner = (entry[kCGWindowOwnerName as String] as? String) ?? ""
            let layer = (entry[kCGWindowLayer as String] as? Int) ?? 0
            guard layer == 0, owner.localizedCaseInsensitiveContains("Antigravity") else {
                continue
            }
            if let boundsDict = entry[kCGWindowBounds as String] as? [String: Any],
               let x = (boundsDict["X"] as? NSNumber)?.doubleValue,
               let y = (boundsDict["Y"] as? NSNumber)?.doubleValue,
               let w = (boundsDict["Width"] as? NSNumber)?.doubleValue,
               let h = (boundsDict["Height"] as? NSNumber)?.doubleValue,
               w > 400, h > 300 {
                return CGRect(x: x, y: y, width: w, height: h)
            }
        }
        return nil
    }

    // MARK: Carbon Hotkey Lifecycle

    private func installCarbonEventHandler() {
        var eventType = EventTypeSpec(
            eventClass: OSType(kEventClassKeyboard),
            eventKind: UInt32(kEventHotKeyPressed)
        )
        let selfPtr = Unmanaged.passUnretained(self).toOpaque()
        InstallEventHandler(
            GetApplicationEventTarget(),
            { (_, _, userData) -> OSStatus in
                guard let userData = userData else { return noErr }
                let controller = Unmanaged<OverlayController>.fromOpaque(userData).takeUnretainedValue()
                DispatchQueue.main.async {
                    controller.toggleOverlayWindow(anchorX: nil, anchorY: nil)
                }
                return noErr
            },
            1,
            &eventType,
            selfPtr,
            &eventHandlerRef
        )
    }

    private func effectiveHotkeyLabel() -> String {
        let trimmed = config.hotkey.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "Ctrl+Alt+Shift+B" : trimmed
    }

    private func registerConfiguredHotkey() {
        unregisterConfiguredHotkey()
        guard !isRecordingHotkey, config.hotkeyEnabled else {
            hotkeyRegistered = false
            return
        }
        guard let parsed = MacHotkeyMapper.parse(effectiveHotkeyLabel()) else {
            hotkeyRegistered = false
            return
        }
        let hotKeyID = EventHotKeyID(signature: OSType(0x4142424F), id: 1)
        var ref: EventHotKeyRef? = nil
        let status = RegisterEventHotKey(
            parsed.keyCode,
            parsed.mods,
            hotKeyID,
            GetApplicationEventTarget(),
            0,
            &ref
        )
        if status == noErr, let validRef = ref {
            hotKeyRef = validRef
            hotkeyRegistered = true
        } else {
            hotkeyRegistered = false
        }
    }

    private func unregisterConfiguredHotkey() {
        if let ref = hotKeyRef {
            UnregisterEventHotKey(ref)
            hotKeyRef = nil
        }
        hotkeyRegistered = false
    }

    // MARK: Visibility & Collapse / Expand Transitions

    private func isAntigravityApp(_ app: NSRunningApplication?) -> Bool {
        guard let app = app else { return false }
        if app.processIdentifier == ProcessInfo.processInfo.processIdentifier {
            return true
        }
        if let name = app.localizedName, name.localizedCaseInsensitiveContains("Antigravity") {
            return true
        }
        if let bid = app.bundleIdentifier, bid.localizedCaseInsensitiveContains("antigravity") {
            return true
        }
        if let exe = app.executableURL?.lastPathComponent, exe.localizedCaseInsensitiveContains("Antigravity") {
            return true
        }
        return false
    }

    private func syncVisibilityWithAntigravity() {
        guard panel != nil else { return }

        if companionMode && config.collapsed {
            if !isHiddenByHostSwitch {
                isHiddenByHostSwitch = true
                panel.orderOut(nil)
            }
            return
        }

        if config.alwaysOnTop {
            if isHiddenByHostSwitch || !panel.isVisible {
                isHiddenByHostSwitch = false
                panel.orderFrontRegardless()
            }
            return
        }

        if isRecordingHotkey || Date() < hotkeySummonGraceUntil {
            return
        }

        let frontApp = NSWorkspace.shared.frontmostApplication
        let shouldShow = panel.isKeyWindow || isAntigravityApp(frontApp)

        if shouldShow && isHiddenByHostSwitch {
            isHiddenByHostSwitch = false
            panel.orderFrontRegardless()
        } else if !shouldShow && !isHiddenByHostSwitch {
            isHiddenByHostSwitch = true
            panel.orderOut(nil)
        }
    }

    private func setCollapsed(_ collapsed: Bool) {
        if config.collapsed == collapsed { return }

        suppressGeometrySave = true
        defer {
            suppressGeometrySave = false
            pushHostStateToWebView()
        }

        let currentTopLeft = topLeftFromCocoaFrame(panel.frame)
        let vBounds = virtualScreenBoundsTopLeft()

        if collapsed {
            expandedWidth = max(minExpandedWidth, panel.frame.width)
            expandedHeight = max(minExpandedHeight, panel.frame.height)
            config.width = Double(expandedWidth)
            config.height = Double(expandedHeight)
            config.collapsed = true

            panel.styleMask = [.borderless, .nonactivatingPanel]
            panel.minSize = NSSize(width: petSize, height: petSize)

            let nextLeft = clamp(currentTopLeft.left, min: vBounds.minX + 4, max: vBounds.maxX - petSize - 4)
            let nextTop = clamp(currentTopLeft.top, min: vBounds.minY + 4, max: vBounds.maxY - petSize - 4)
            panel.setFrame(cocoaFrame(left: nextLeft, top: nextTop, width: petSize, height: petSize), display: true)
        } else {
            let targetW = max(minExpandedWidth, expandedWidth)
            let targetH = max(minExpandedHeight, expandedHeight)
            config.collapsed = false

            panel.styleMask = [.borderless, .nonactivatingPanel, .resizable]
            panel.minSize = NSSize(width: minExpandedWidth, height: minExpandedHeight)

            let nextLeft = clamp(currentTopLeft.left, min: vBounds.minX + 8, max: vBounds.maxX - targetW - 8)
            let nextTop = clamp(currentTopLeft.top, min: vBounds.minY + 8, max: vBounds.maxY - targetH - 8)
            panel.setFrame(cocoaFrame(left: nextLeft, top: nextTop, width: targetW, height: targetH), display: true)
        }
    }

    private func positionNearAnchor(anchorScreenX: Double, anchorScreenY: Double) {
        let vBounds = virtualScreenBoundsTopLeft()
        let targetW = max(minExpandedWidth, config.collapsed ? expandedWidth : panel.frame.width)
        let targetH = max(minExpandedHeight, config.collapsed ? expandedHeight : panel.frame.height)

        var nextLeft = CGFloat(anchorScreenX) + 16
        if nextLeft + targetW > vBounds.maxX - 8 {
            nextLeft = CGFloat(anchorScreenX) - targetW - 16
        }
        nextLeft = clamp(nextLeft, min: vBounds.minX + 8, max: vBounds.maxX - targetW - 8)
        let nextTop = clamp(CGFloat(anchorScreenY) - 24, min: vBounds.minY + 8, max: vBounds.maxY - targetH - 8)

        suppressGeometrySave = true
        panel.setFrame(
            cocoaFrame(left: nextLeft, top: nextTop, width: panel.frame.width, height: panel.frame.height),
            display: true
        )
        config.left = Double(nextLeft)
        config.top = Double(nextTop)
        suppressGeometrySave = false
    }

    private func focusOverlayWindow(expand: Bool, anchorX: Double?, anchorY: Double?) {
        if expand && config.collapsed {
            setCollapsed(false)
        }
        if let ax = anchorX, let ay = anchorY {
            positionNearAnchor(anchorScreenX: ax, anchorScreenY: ay)
        }
        isHiddenByHostSwitch = false
        panel.orderFrontRegardless()
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
        panel.makeFirstResponder(webView)
    }

    private func toggleOverlayWindow(anchorX: Double?, anchorY: Double?) {
        let isCurrentlyVisible = !isHiddenByHostSwitch && panel.isVisible
        if !isCurrentlyVisible || config.collapsed {
            let front = NSWorkspace.shared.frontmostApplication
            if let front = front, front.processIdentifier != ProcessInfo.processInfo.processIdentifier {
                previousFrontmostApp = front
            }
            hotkeySummonGraceUntil = Date().addingTimeInterval(0.8)
            focusOverlayWindow(expand: true, anchorX: anchorX, anchorY: anchorY)
            scheduleSave()
            return
        }

        hideOrCollapse()
        if let prev = previousFrontmostApp, !prev.isTerminated {
            prev.activate(options: [])
        }
        previousFrontmostApp = nil
    }

    private func hideOrCollapse() {
        setCollapsed(true)
        scheduleSave()
        if companionMode {
            isHiddenByHostSwitch = true
            panel.orderOut(nil)
        }
    }

    private func syncExternalUrl(_ nextUrl: String?) {
        guard let next = nextUrl?.trimmingCharacters(in: .whitespacesAndNewlines),
              !next.isEmpty,
              next != currentUrl else {
            return
        }
        currentUrl = next
        if let url = URL(string: next) {
            webView.load(URLRequest(url: url))
        }
    }

    private func quitOverlay() {
        saveConfig()
        NSApp.terminate(nil)
    }

    // MARK: Smooth Pointer Drag & 8-Edge Resize

    private func beginPointerDrag() {
        pointerTrackTimer?.invalidate()
        let startMouse = NSEvent.mouseLocation
        let startOrigin = panel.frame.origin

        pointerTrackTimer = Timer.scheduledTimer(withTimeInterval: 0.008, repeats: true) { [weak self] timer in
            guard let self = self else {
                timer.invalidate()
                return
            }
            if (NSEvent.pressedMouseButtons & 1) == 0 {
                timer.invalidate()
                self.pointerTrackTimer = nil
                self.recordCurrentGeometry()
                return
            }
            let cur = NSEvent.mouseLocation
            let nextOrigin = NSPoint(
                x: startOrigin.x + (cur.x - startMouse.x),
                y: startOrigin.y + (cur.y - startMouse.y)
            )
            self.suppressGeometrySave = true
            self.panel.setFrameOrigin(nextOrigin)
            self.suppressGeometrySave = false
        }
    }

    private func beginPointerResize(edge: String) {
        guard !config.collapsed else { return }
        pointerTrackTimer?.invalidate()
        let startMouse = NSEvent.mouseLocation
        let startFrame = panel.frame

        pointerTrackTimer = Timer.scheduledTimer(withTimeInterval: 0.008, repeats: true) { [weak self] timer in
            guard let self = self else {
                timer.invalidate()
                return
            }
            if (NSEvent.pressedMouseButtons & 1) == 0 {
                timer.invalidate()
                self.pointerTrackTimer = nil
                self.recordCurrentGeometry()
                return
            }
            let cur = NSEvent.mouseLocation
            let dx = cur.x - startMouse.x
            let dy = cur.y - startMouse.y
            var rect = startFrame

            if edge.contains("e") {
                rect.size.width = max(self.minExpandedWidth, startFrame.width + dx)
            }
            if edge.contains("w") {
                let newW = max(self.minExpandedWidth, startFrame.width - dx)
                rect.origin.x = startFrame.maxX - newW
                rect.size.width = newW
            }
            if edge.contains("s") {
                let newH = max(self.minExpandedHeight, startFrame.height - dy)
                rect.origin.y = startFrame.maxY - newH
                rect.size.height = newH
            }
            if edge.contains("n") {
                rect.size.height = max(self.minExpandedHeight, startFrame.height + dy)
            }

            self.suppressGeometrySave = true
            self.panel.setFrame(rect, display: true)
            self.suppressGeometrySave = false
        }
    }

    // MARK: WKWebView JS <-> Swift Bridge

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webViewReady = true
        pushHostStateToWebView()
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "blackboard" else { return }

        let dict: [String: Any]?
        if let str = message.body as? String,
           let data = str.data(using: .utf8),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            dict = obj
        } else {
            dict = message.body as? [String: Any]
        }
        guard let payload = dict, let msgType = payload["type"] as? String else { return }

        switch msgType {
        case "ready":
            webViewReady = true
            pushHostStateToWebView()

        case "start-drag":
            beginPointerDrag()

        case "start-resize":
            let edge = (payload["edge"] as? String) ?? "se"
            beginPointerResize(edge: edge)

        case "set-topmost":
            if let val = payload["value"] as? Bool {
                config.alwaysOnTop = val
                syncVisibilityWithAntigravity()
                scheduleSave()
            }

        case "set-opacity":
            if let num = (payload["value"] as? NSNumber)?.doubleValue {
                config.opacity = clamp(num, min: 0.65, max: 1.0)
                panel.alphaValue = CGFloat(config.opacity)
                scheduleSave()
            }

        case "set-collapsed":
            if let col = payload["value"] as? Bool {
                if col {
                    hideOrCollapse()
                } else {
                    setCollapsed(false)
                    scheduleSave()
                }
            }

        case "reset-position":
            let anchor = computeDefaultTopLeftAnchor()
            let curSize = panel.frame.size
            panel.setFrame(
                cocoaFrame(left: anchor.left, top: anchor.top, width: curSize.width, height: curSize.height),
                display: true
            )
            recordCurrentGeometry()

        case "set-theme":
            if let theme = payload["value"] as? String, theme == "light" || theme == "dark" {
                config.theme = theme
                applyWindowThemeVisuals(theme)
                scheduleSave()
            }

        case "set-hotkey-enabled":
            if let enabled = payload["value"] as? Bool {
                isRecordingHotkey = false
                config.hotkeyEnabled = enabled
                registerConfiguredHotkey()
                pushHostStateToWebView()
                scheduleSave()
            }

        case "set-hotkey":
            if let raw = payload["value"] as? String {
                isRecordingHotkey = false
                let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
                if clean.isEmpty {
                    config.hotkeyEnabled = false
                } else {
                    config.hotkey = clean
                    config.hotkeyEnabled = true
                }
                registerConfiguredHotkey()
                pushHostStateToWebView()
                scheduleSave()
            }

        case "set-hotkey-recording":
            if let rec = payload["value"] as? Bool {
                isRecordingHotkey = rec
                if rec {
                    unregisterConfiguredHotkey()
                } else {
                    registerConfiguredHotkey()
                    pushHostStateToWebView()
                }
            }

        case "focus-window":
            let expand = (payload["expand"] as? Bool) ?? true
            let ax = (payload["anchorX"] as? NSNumber)?.doubleValue
            let ay = (payload["anchorY"] as? NSNumber)?.doubleValue
            hotkeySummonGraceUntil = Date().addingTimeInterval(0.8)
            focusOverlayWindow(expand: expand, anchorX: ax, anchorY: ay)

        case "toggle-window":
            if let comp = payload["companion"] as? Bool {
                companionMode = comp
            }
            let ax = (payload["anchorX"] as? NSNumber)?.doubleValue
            let ay = (payload["anchorY"] as? NSNumber)?.doubleValue
            toggleOverlayWindow(anchorX: ax, anchorY: ay)

        case "hide-window", "close-window":
            hideOrCollapse()

        case "quit-overlay":
            quitOverlay()

        default:
            break
        }
    }

    private func pushHostStateToWebView() {
        guard webViewReady else { return }
        let state: [String: Any] = [
            "type": "host-state",
            "alwaysOnTop": config.alwaysOnTop,
            "opacity": config.opacity,
            "collapsed": config.collapsed,
            "theme": effectiveTheme(),
            "hotkey": effectiveHotkeyLabel(),
            "hotkeyEnabled": config.hotkeyEnabled,
            "hotkeyRegistered": hotkeyRegistered
        ]
        sendJsonToWebView(state)
    }

    private func sendJsonToWebView(_ obj: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: obj),
              let json = String(data: data, encoding: .utf8) else {
            return
        }
        let js = "window.__BLACKBOARD_ON_NATIVE__ && window.__BLACKBOARD_ON_NATIVE__(\(json));"
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    // MARK: Theme & Persistence

    private func detectMacSystemTheme() -> String {
        let style = UserDefaults.standard.string(forKey: "AppleInterfaceStyle") ?? ""
        return style.caseInsensitiveCompare("Dark") == .orderedSame ? "dark" : "light"
    }

    private func effectiveTheme() -> String {
        if let t = config.theme, t == "light" || t == "dark" {
            return t
        }
        return detectMacSystemTheme()
    }

    private func applyWindowThemeVisuals(_ theme: String) {
        let bg = theme == "dark"
            ? NSColor(calibratedRed: 20.0 / 255.0, green: 23.0 / 255.0, blue: 28.0 / 255.0, alpha: 1.0)
            : NSColor(calibratedRed: 1.0, green: 1.0, blue: 1.0, alpha: 1.0)
        containerView?.layer?.backgroundColor = bg.cgColor
        panel?.appearance = NSAppearance(named: theme == "dark" ? .darkAqua : .aqua)
    }

    @objc private func onSystemAppearanceChanged() {
        guard config.theme == nil || config.theme?.isEmpty == true else { return }
        let theme = detectMacSystemTheme()
        applyWindowThemeVisuals(theme)
        if webViewReady {
            sendJsonToWebView(["type": "system-theme", "theme": theme])
        }
    }

    func windowDidMove(_ notification: Notification) {
        if !suppressGeometrySave { recordCurrentGeometry() }
    }

    func windowDidResize(_ notification: Notification) {
        if !suppressGeometrySave { recordCurrentGeometry() }
    }

    private func recordCurrentGeometry() {
        guard panel != nil else { return }
        if !config.collapsed {
            expandedWidth = max(minExpandedWidth, panel.frame.width)
            expandedHeight = max(minExpandedHeight, panel.frame.height)
            config.width = Double(expandedWidth)
            config.height = Double(expandedHeight)
        }
        let tl = topLeftFromCocoaFrame(panel.frame)
        config.left = Double(tl.left)
        config.top = Double(tl.top)
        scheduleSave()
    }

    private func scheduleSave() {
        saveTimer?.invalidate()
        saveTimer = Timer.scheduledTimer(withTimeInterval: 0.35, repeats: false) { [weak self] _ in
            self?.saveConfig()
        }
    }

    private static func loadConfig(at path: String) -> OverlayWindowConfig {
        guard let data = try? Data(contentsOf: URL(fileURLWithPath: path)),
              var parsed = try? JSONDecoder().decode(OverlayWindowConfig.self, from: data),
              parsed.schemaVersion >= 2 else {
            return OverlayWindowConfig()
        }
        if parsed.hotkey.caseInsensitiveCompare("Ctrl+Alt+B") == .orderedSame {
            parsed.hotkey = "Ctrl+Alt+Shift+B"
        }
        return parsed
    }

    private func saveConfig() {
        let url = URL(fileURLWithPath: configPath)
        let dir = url.deletingLastPathComponent()
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        guard let data = try? encoder.encode(config) else { return }
        let tmp = URL(fileURLWithPath: "\(configPath).\(ProcessInfo.processInfo.processIdentifier).tmp")
        do {
            try data.write(to: tmp, options: .atomic)
            _ = try FileManager.default.replaceItemAt(url, withItemAt: tmp)
        } catch {
            try? FileManager.default.removeItem(at: tmp)
        }
    }

    private func clamp<T: Comparable>(_ val: T, min minVal: T, max maxVal: T) -> T {
        if maxVal < minVal { return minVal }
        return Swift.min(Swift.max(val, minVal), maxVal)
    }
}

private extension OverlayWindowConfig {
    mutating func CollapsedSetter(_ value: Bool) {
        self.collapsed = value
    }
}

// MARK: - Bridge URL Discovery & Entry Point

private func tryReadBridgeUrl(dataDir: String) -> String? {
    let bridgePath = (dataDir as NSString).appendingPathComponent("bridge.json")
    guard let data = try? Data(contentsOf: URL(fileURLWithPath: bridgePath)),
          let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let url = json["url"] as? String else {
        return nil
    }
    return url
}

var launchOpts = LaunchArgs.parse(CommandLine.arguments)
if launchOpts.quitExisting {
    _ = OverlayIPC.sendToExistingInstance(verb: "QUIT", url: nil, anchorX: nil, anchorY: nil)
    exit(0)
}

if launchOpts.url?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true {
    launchOpts.url = tryReadBridgeUrl(dataDir: launchOpts.dataDir)
}

if OverlayIPC.sendToExistingInstance(
    verb: launchOpts.ipcVerb,
    url: launchOpts.url,
    anchorX: launchOpts.anchorX,
    anchorY: launchOpts.anchorY
) {
    exit(0)
}

if launchOpts.ipcVerb == "HIDE" {
    exit(0)
}

guard let initialUrl = launchOpts.url, !initialUrl.isEmpty else {
    fputs("[agent-blackboard-overlay] Missing --url and no active bridge.json found.\n", stderr)
    exit(1)
}

let app = NSApplication.shared
// Hide completely from macOS Dock and Cmd+Tab switcher
app.setActivationPolicy(.accessory)
let delegate = OverlayController(args: launchOpts, resolvedUrl: initialUrl)
app.delegate = delegate
app.run()
