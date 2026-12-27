import AppKit
import CoreGraphics
import Foundation
import ImageIO
import ScreenCaptureKit
import UniformTypeIdentifiers

let modFlags: [String: UInt64] = [
    "shift": CGEventFlags.maskShift.rawValue,
    "ctrl": CGEventFlags.maskControl.rawValue,
    "control": CGEventFlags.maskControl.rawValue,
    "alt": CGEventFlags.maskAlternate.rawValue,
    "option": CGEventFlags.maskAlternate.rawValue,
    "cmd": CGEventFlags.maskCommand.rawValue,
    "command": CGEventFlags.maskCommand.rawValue,
    "super": CGEventFlags.maskCommand.rawValue,
    "super_l": CGEventFlags.maskCommand.rawValue,
    "meta": CGEventFlags.maskCommand.rawValue,
]

let keyCodes: [String: CGKeyCode] = [
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7,
    "c": 8, "v": 9, "b": 11, "q": 12, "w": 13, "e": 14, "r": 15,
    "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22,
    "5": 23, "=": 24, "equal": 24, "9": 25, "7": 26, "-": 27, "minus": 27,
    "8": 28, "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34,
    "p": 35, "return": 36, "enter": 36, "l": 37, "j": 38, "'": 39,
    "k": 40, ";": 41, "\\": 42, ",": 43, "comma": 43, "/": 44, "slash": 44,
    "n": 45, "m": 46, ".": 47, "period": 47, "tab": 48, "space": 49,
    "`": 50, "grave": 50, "backspace": 51, "delete": 51, "escape": 53,
    "esc": 53, "f5": 96, "f6": 97, "f7": 98, "f3": 99, "f8": 100,
    "f9": 101, "f11": 103, "f10": 109, "f12": 111, "home": 115,
    "page_up": 116, "pageup": 116, "forward_delete": 117, "f4": 118,
    "end": 119, "f2": 120, "page_down": 121, "pagedown": 121, "f1": 122,
    "left": 123, "right": 124, "down": 125, "up": 126,
]

@MainActor
final class DesktopEngine {
    var logicalW: Int = 1920
    var logicalH: Int = 1080
    var lastImgW: Int = 896
    var lastImgH: Int = 504
    let ax = AXEngine()
    let hud = OverlayHUD()
    private var cachedDisplay: SCDisplay?
    private var cachedOwnWins: [SCWindow] = []
    private var cachedOwnWinCount: Int = -1
    private var cachedDisplayAt: Date = .distantPast
    private var isQueueBusy = false
    private var queueWaiters: [CheckedContinuation<Void, Never>] = []

    private func enqueue<T>(_ body: () async -> T) async -> T {
        if isQueueBusy {
            await withCheckedContinuation { cont in
                queueWaiters.append(cont)
            }
        }
        isQueueBusy = true
        defer {
            if !queueWaiters.isEmpty {
                let next = queueWaiters.removeFirst()
                next.resume()
            } else {
                isQueueBusy = false
            }
        }
        return await body()
    }

    init() {
        refreshLogicalSize()
        lastImgH = max(1, Int((Double(896) * Double(logicalH) / Double(logicalW)).rounded()))
    }

    func refreshLogicalSize() {
        let did = CGMainDisplayID()
        let w = CGDisplayPixelsWide(did)
        let h = CGDisplayPixelsHigh(did)
        if w > 0 && h > 0 {
            logicalW = w
            logicalH = h
        }
    }

    func toLogical(_ coord: [Double], space: String) throws -> CGPoint {
        guard coord.count == 2 else {
            throw NSError(domain: "mac-pilot", code: 1, userInfo: [NSLocalizedDescriptionKey: "Invalid coordinate"])
        }
        if space == "logical" { return CGPoint(x: coord[0], y: coord[1]) }
        return CGPoint(
            x: coord[0] * Double(logicalW) / Double(lastImgW),
            y: coord[1] * Double(logicalH) / Double(lastImgH)
        )
    }

    func postMouse(_ type: CGEventType, point: CGPoint, button: CGMouseButton = .left, clickState: Int64? = nil) {
        guard let ev = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: button) else { return }
        if let cs = clickState { ev.setIntegerValueField(.mouseEventClickState, value: cs) }
        ev.post(tap: .cghidEventTap)
    }

    func move(_ pt: CGPoint) {
        postMouse(.mouseMoved, point: pt)
    }

    func click(_ pt: CGPoint, button: String, clicks: Int) {
        move(pt)
        Thread.sleep(forTimeInterval: 0.01)
        let (down, up, btn): (CGEventType, CGEventType, CGMouseButton) = {
            switch button {
            case "right": return (.rightMouseDown, .rightMouseUp, .right)
            case "middle": return (.otherMouseDown, .otherMouseUp, .center)
            default: return (.leftMouseDown, .leftMouseUp, .left)
            }
        }()
        for n in 1...clicks {
            postMouse(down, point: pt, button: btn, clickState: Int64(n))
            Thread.sleep(forTimeInterval: 0.015)
            postMouse(up, point: pt, button: btn, clickState: Int64(n))
            if n < clicks { Thread.sleep(forTimeInterval: 0.03) }
        }
    }

    func drag(from start: CGPoint, to end: CGPoint, steps: Int = 10) {
        move(start)
        Thread.sleep(forTimeInterval: 0.015)
        postMouse(.leftMouseDown, point: start, button: .left, clickState: 1)
        for i in 1...steps {
            let t = Double(i) / Double(steps)
            let p = CGPoint(x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t)
            postMouse(.leftMouseDragged, point: p, button: .left)
            Thread.sleep(forTimeInterval: 0.01)
        }
        postMouse(.leftMouseUp, point: end, button: .left, clickState: 1)
    }

    func scroll(direction: String, amount: Int32, at pt: CGPoint?) throws {
        if let pt {
            move(pt)
            Thread.sleep(forTimeInterval: 0.01)
        }
        let amt = max(1, amount)
        var dy: Int32 = 0, dx: Int32 = 0
        switch direction {
        case "up": dy = amt
        case "down": dy = -amt
        case "left": dx = amt
        case "right": dx = -amt
        default:
            throw NSError(domain: "mac-pilot", code: 2, userInfo: [NSLocalizedDescriptionKey: "Unknown scroll_direction: \(direction)"])
        }
        if let ev = CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 2, wheel1: dy, wheel2: dx, wheel3: 0) {
            ev.post(tap: .cghidEventTap)
        }
    }

    func sendKey(_ combo: String) throws {
        let parts = combo.split(separator: "+").map { $0.trimmingCharacters(in: .whitespaces).lowercased() }.filter { !$0.isEmpty }
        var flags: UInt64 = 0
        var mainKey: String?
        for p in parts {
            if let f = modFlags[p] { flags |= f }
            else { mainKey = p }
        }
        guard let k = mainKey, let kc = keyCodes[k] else {
            throw NSError(domain: "mac-pilot", code: 3, userInfo: [NSLocalizedDescriptionKey: "Unsupported key: \(combo)"])
        }
        for isDown in [true, false] {
            if let ev = CGEvent(keyboardEventSource: nil, virtualKey: kc, keyDown: isDown) {
                if flags != 0 { ev.flags = CGEventFlags(rawValue: flags) }
                ev.post(tap: .cghidEventTap)
            }
            Thread.sleep(forTimeInterval: 0.008)
        }
    }

    func typeText(_ text: String) async throws {
        let pb = NSPasteboard.general
        let savedItems: [[NSPasteboard.PasteboardType: Data]] = (pb.pasteboardItems ?? []).compactMap { item in
            var dict: [NSPasteboard.PasteboardType: Data] = [:]
            for t in item.types {
                if let d = item.data(forType: t) { dict[t] = d }
            }
            return dict.isEmpty ? nil : dict
        }

        let transient = NSPasteboard.PasteboardType("org.nspasteboard.TransientType")
        let concealed = NSPasteboard.PasteboardType("org.nspasteboard.ConcealedType")
        let item = NSPasteboardItem()
        item.setString(text, forType: .string)
        item.setData(Data(), forType: transient)
        item.setData(Data(), forType: concealed)
        pb.clearContents()
        pb.writeObjects([item])

        try sendKey("cmd+v")
        try await Task.sleep(for: .milliseconds(120))

        if !savedItems.isEmpty {
            pb.clearContents()
            let restored: [NSPasteboardItem] = savedItems.map { dict in
                let ni = NSPasteboardItem()
                for (t, d) in dict { ni.setData(d, forType: t) }
                return ni
            }
            pb.writeObjects(restored)
        } else {
            pb.clearContents()
        }
    }

    func captureJPEG(maxWidth: Int, quality: Double, region: [Double]?, space: String, windowId: UInt32?, appName: String?) async throws -> [String: Any] {
        refreshLogicalSize()
        let maxW = max(320, min(3840, maxWidth))

        let filter: SCContentFilter
        let config = SCStreamConfiguration()
        config.showsCursor = true

        var srcW = Double(logicalW)
        var srcH = Double(logicalH)
        var targetWindowDesc: String? = nil

        let resolvedWid: UInt32?
        if let windowId {
            resolvedWid = windowId
        } else if let appName {
            guard let found = ax.listWindows(appFilter: appName).first?.windowId else {
                throw NSError(domain: "mac-pilot", code: 15, userInfo: [NSLocalizedDescriptionKey: "No visible window found for app '\(appName)'"])
            }
            resolvedWid = found
        } else {
            resolvedWid = nil
        }

        if let wid = resolvedWid {
            let content: SCShareableContent
            do {
                content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
            } catch {
                throw NSError(
                    domain: "mac-pilot",
                    code: 4,
                    userInfo: [NSLocalizedDescriptionKey: "ScreenCaptureKit failed (check macOS Screen Recording permission): \(error.localizedDescription)"]
                )
            }
            guard let scWin = content.windows.first(where: { $0.windowID == wid }) else {
                throw NSError(domain: "mac-pilot", code: 15, userInfo: [NSLocalizedDescriptionKey: "Window not found for ScreenCaptureKit (wid=\(wid))"])
            }
            filter = SCContentFilter(desktopIndependentWindow: scWin)
            srcW = max(1, scWin.frame.width)
            srcH = max(1, scWin.frame.height)
            targetWindowDesc = "\(scWin.owningApplication?.applicationName ?? "Window")#\(wid)"
            let outW = min(maxW, Int(srcW.rounded()))
            let outH = max(1, Int((Double(outW) * srcH / srcW).rounded()))
            config.width = outW
            config.height = outH
        } else {
            let currentHudWins = hud.windowCount
            if cachedDisplay == nil || currentHudWins != cachedOwnWinCount || Date().timeIntervalSince(cachedDisplayAt) > 10.0 {
                let content: SCShareableContent
                do {
                    content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
                } catch {
                    throw NSError(
                        domain: "mac-pilot",
                        code: 4,
                        userInfo: [NSLocalizedDescriptionKey: "ScreenCaptureKit failed (check macOS Screen Recording permission): \(error.localizedDescription)"]
                    )
                }
                guard let display = content.displays.first else {
                    throw NSError(domain: "mac-pilot", code: 5, userInfo: [NSLocalizedDescriptionKey: "No active display found"])
                }
                let myPid = ProcessInfo.processInfo.processIdentifier
                cachedDisplay = display
                cachedOwnWins = content.windows.filter { $0.owningApplication?.processID == myPid }
                cachedOwnWinCount = currentHudWins
                cachedDisplayAt = Date()
            }
            filter = SCContentFilter(display: cachedDisplay!, excludingWindows: cachedOwnWins)
            if let region, region.count == 4 {
                var rx = region[0], ry = region[1], rw = region[2], rh = region[3]
                if space != "logical" {
                    let sx = Double(logicalW) / Double(lastImgW)
                    let sy = Double(logicalH) / Double(lastImgH)
                    rx *= sx; ry *= sy; rw *= sx; rh *= sy
                }
                let rect = CGRect(x: rx, y: ry, width: max(1, rw), height: max(1, rh))
                config.sourceRect = rect
                let outW = min(maxW, max(1, Int(rect.width.rounded())))
                let outH = max(1, Int((Double(outW) * rect.height / rect.width).rounded()))
                config.width = outW
                config.height = outH
            } else {
                let outW = min(maxW, logicalW)
                let outH = max(1, Int((Double(outW) * Double(logicalH) / Double(logicalW)).rounded()))
                config.width = outW
                config.height = outH
            }
        }

        let cgImage: CGImage
        do {
            cgImage = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
        } catch {
            cachedDisplay = nil
            throw error
        }
        let data = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else {
            throw NSError(domain: "mac-pilot", code: 6, userInfo: [NSLocalizedDescriptionKey: "Failed to create JPEG encoder"])
        }
        CGImageDestinationAddImage(dest, cgImage, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(dest) else {
            throw NSError(domain: "mac-pilot", code: 7, userInfo: [NSLocalizedDescriptionKey: "Failed to finalize JPEG"])
        }

        if region == nil && targetWindowDesc == nil {
            lastImgW = cgImage.width
            lastImgH = cgImage.height
        }

        let b64 = (data as Data).base64EncodedString()
        let meta: String
        if let wDesc = targetWindowDesc {
            meta = "window=\(wDesc) image=\(cgImage.width)x\(cgImage.height) bytes=\(data.length)"
        } else if region != nil {
            meta = "region_image=\(cgImage.width)x\(cgImage.height) full_image=\(lastImgW)x\(lastImgH) bytes=\(data.length)"
        } else {
            let scale = Double(logicalW) / Double(max(1, lastImgW))
            meta = "image=\(cgImage.width)x\(cgImage.height) logical=\(logicalW)x\(logicalH) scale=\(String(format: "%.3f", scale)) bytes=\(data.length)"
        }

        return [
            "data": b64,
            "mimeType": "image/jpeg",
            "width": cgImage.width,
            "height": cgImage.height,
            "logicalWidth": logicalW,
            "logicalHeight": logicalH,
            "bytes": data.length,
            "meta": meta,
        ]
    }

    private func waitIfPaused() async throws {
        if hud.isPaused {
            throw NSError(
                domain: "mac-pilot",
                code: 30,
                userInfo: [
                    NSLocalizedDescriptionKey:
                        "Desktop control is paused by Overlay HUD. Call set_paused(paused=false) or click Resume to continue."
                ]
            )
        }
    }

    func executeSingle(_ args: [String: Any]) async throws -> (text: String, image: [String: Any]?, defaultSnap: Bool, extra: [String: Any]) {
        let action = args["action"] as? String ?? ""
        let space = args["coordinate_space"] as? String ?? "image"
        let allowOverlay = (args["overlay"] as? Bool) ?? true

        switch action {
        case "list_windows":
            let wins = ax.listWindows(appFilter: args["app"] as? String)
            let arr = wins.map { $0.toDict() }
            let jsonStr = (try? String(data: JSONSerialization.data(withJSONObject: arr), encoding: .utf8)) ?? "[]"
            return (jsonStr, nil, false, ["windows": arr])

        case "snapshot":
            let appName = args["app"] as? String
            let pid = (args["pid"] as? NSNumber)?.int32Value
            let maxNodes = (args["maxNodes"] as? NSNumber)?.intValue ?? 120
            let snap = try ax.snapshot(appName: appName, pid: pid, maxNodes: maxNodes)
            hud.show(allowOverlay: allowOverlay)
            return (snap["tree"] as? String ?? "", nil, false, snap)

        case "click_ref":
            try await waitIfPaused()
            guard let ref = args["ref"] as? String, !ref.isEmpty else {
                throw NSError(domain: "mac-pilot", code: 24, userInfo: [NSLocalizedDescriptionKey: "'ref' is required"])
            }
            let res = try ax.clickRef(ref) { pt in
                self.hud.show(logicalPoint: pt, allowOverlay: allowOverlay)
                self.click(pt, button: "left", clicks: 1)
            }
            if let b = res["bounds"] as? [String: Double], let x = b["x"], let y = b["y"] {
                hud.show(logicalPoint: CGPoint(x: x, y: y), allowOverlay: allowOverlay)
            }
            let txt = (try? String(data: JSONSerialization.data(withJSONObject: res), encoding: .utf8)) ?? "ok"
            return (txt, nil, false, res)

        case "type_ref":
            try await waitIfPaused()
            guard let ref = args["ref"] as? String, !ref.isEmpty else {
                throw NSError(domain: "mac-pilot", code: 24, userInfo: [NSLocalizedDescriptionKey: "'ref' is required"])
            }
            guard let text = args["text"] as? String else {
                throw NSError(domain: "mac-pilot", code: 12, userInfo: [NSLocalizedDescriptionKey: "'text' is required"])
            }
            let clear = (args["clear"] as? Bool) ?? false
            let res = try await ax.typeRef(ref, text: text, clear: clear) { txt, pt in
                if let pt {
                    self.hud.show(logicalPoint: pt, allowOverlay: allowOverlay)
                    self.click(pt, button: "left", clicks: 1)
                }
                if clear { try self.sendKey("cmd+a") }
                try await self.typeText(txt)
            }
            let txt = (try? String(data: JSONSerialization.data(withJSONObject: res), encoding: .utf8)) ?? "ok"
            return (txt, nil, false, res)

        case "set_paused":
            let paused = (args["paused"] as? Bool) ?? false
            hud.setPaused(paused)
            return ("paused=\(paused)", nil, false, ["paused": paused])

        case "overlay_status":
            return ("paused=\(hud.isPaused)", nil, false, ["paused": hud.isPaused])

        case "screenshot":
            let maxW = (args["max_width"] as? NSNumber)?.intValue ?? 896
            let region = (args["region"] as? [NSNumber])?.map { $0.doubleValue }
            let wid = (args["window_id"] as? NSNumber)?.uint32Value
            let appName = args["app"] as? String
            let shot = try await captureJPEG(maxWidth: maxW, quality: 0.52, region: region, space: space, windowId: wid, appName: appName)
            return (shot["meta"] as? String ?? "", shot, false, [:])

        case "cursor_position":
            let ev = CGEvent(source: nil)
            let pt = ev?.location ?? .zero
            let ix = Int((pt.x * Double(lastImgW) / Double(logicalW)).rounded())
            let iy = Int((pt.y * Double(lastImgH) / Double(logicalH)).rounded())
            return ("image=[\(ix), \(iy)] logical=[\(String(format: "%.1f", pt.x)), \(String(format: "%.1f", pt.y))]", nil, false, [:])

        case "wait":
            let dur = max(0.05, min(10.0, (args["duration"] as? NSNumber)?.doubleValue ?? 0.5))
            try await Task.sleep(for: .seconds(dur))
            return ("waited \(String(format: "%.2f", dur))s", nil, false, [:])

        case "focus_app":
            guard let app = (args["app"] as? String) ?? (args["text"] as? String), !app.isEmpty else {
                throw NSError(domain: "mac-pilot", code: 8, userInfo: [NSLocalizedDescriptionKey: "'app' is required for focus_app"])
            }
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: "/usr/bin/open")
            proc.arguments = ["-a", app]
            let status: Int32 = await withCheckedContinuation { cont in
                proc.terminationHandler = { p in
                    cont.resume(returning: p.terminationStatus)
                }
                do {
                    try proc.run()
                } catch {
                    proc.terminationHandler = nil
                    cont.resume(returning: -1)
                }
            }
            if status != 0 {
                throw NSError(
                    domain: "mac-pilot",
                    code: 8,
                    userInfo: [NSLocalizedDescriptionKey: "Failed to focus app '\(app)' (exit \(status))"]
                )
            }
            hud.show(allowOverlay: allowOverlay)
            return ("focused \(app)", nil, true, [:])

        case "left_click", "right_click", "middle_click", "double_click", "triple_click":
            try await waitIfPaused()
            guard let coord = (args["coordinate"] as? [NSNumber])?.map({ $0.doubleValue }) else {
                throw NSError(domain: "mac-pilot", code: 9, userInfo: [NSLocalizedDescriptionKey: "'coordinate' is required"])
            }
            let pt = try toLogical(coord, space: space)
            hud.show(logicalPoint: pt, allowOverlay: allowOverlay)
            let btn = action == "right_click" ? "right" : (action == "middle_click" ? "middle" : "left")
            let clicks = action == "double_click" ? 2 : (action == "triple_click" ? 3 : 1)
            click(pt, button: btn, clicks: clicks)
            return ("\(action) at logical=(\(String(format: "%.1f", pt.x)), \(String(format: "%.1f", pt.y)))", nil, true, [:])

        case "mouse_move":
            try await waitIfPaused()
            guard let coord = (args["coordinate"] as? [NSNumber])?.map({ $0.doubleValue }) else {
                throw NSError(domain: "mac-pilot", code: 10, userInfo: [NSLocalizedDescriptionKey: "'coordinate' is required"])
            }
            let pt = try toLogical(coord, space: space)
            hud.show(logicalPoint: pt, allowOverlay: allowOverlay)
            move(pt)
            return ("mouse_move to logical=(\(String(format: "%.1f", pt.x)), \(String(format: "%.1f", pt.y)))", nil, false, [:])

        case "left_click_drag":
            try await waitIfPaused()
            guard let sCoord = (args["start_coordinate"] as? [NSNumber])?.map({ $0.doubleValue }),
                  let eCoord = (args["coordinate"] as? [NSNumber])?.map({ $0.doubleValue }) else {
                throw NSError(domain: "mac-pilot", code: 11, userInfo: [NSLocalizedDescriptionKey: "'start_coordinate' and 'coordinate' are required"])
            }
            let s = try toLogical(sCoord, space: space)
            let e = try toLogical(eCoord, space: space)
            hud.show(logicalPoint: e, allowOverlay: allowOverlay)
            drag(from: s, to: e)
            return ("drag logical=(\(String(format: "%.1f", s.x)), \(String(format: "%.1f", s.y))) -> (\(String(format: "%.1f", e.x)), \(String(format: "%.1f", e.y)))", nil, true, [:])

        case "scroll":
            try await waitIfPaused()
            let coord = (args["coordinate"] as? [NSNumber])?.map { $0.doubleValue }
            let pt = try coord.map { try toLogical($0, space: space) }
            if let pt { hud.show(logicalPoint: pt, allowOverlay: allowOverlay) }
            let dir = args["scroll_direction"] as? String ?? "down"
            let amt = (args["scroll_amount"] as? NSNumber)?.int32Value ?? 5
            try scroll(direction: dir, amount: amt, at: pt)
            return ("scroll \(dir) x\(amt)", nil, true, [:])

        case "type":
            try await waitIfPaused()
            guard let txt = args["text"] as? String else {
                throw NSError(domain: "mac-pilot", code: 12, userInfo: [NSLocalizedDescriptionKey: "'text' is required"])
            }
            try await typeText(txt)
            return ("typed \(txt.count) chars", nil, true, [:])

        case "key":
            try await waitIfPaused()
            guard let txt = args["text"] as? String, !txt.isEmpty else {
                throw NSError(domain: "mac-pilot", code: 13, userInfo: [NSLocalizedDescriptionKey: "'text' is required"])
            }
            try sendKey(txt)
            return ("pressed \(txt)", nil, true, [:])

        default:
            throw NSError(domain: "mac-pilot", code: 14, userInfo: [NSLocalizedDescriptionKey: "Unsupported action: \(action)"])
        }
    }

    func handle(_ args: [String: Any]) async -> [String: Any] {
        let action = args["action"] as? String ?? ""
        if action == "set_paused" || action == "overlay_status" {
            do {
                let res = try await executeSingle(args)
                var out: [String: Any] = ["ok": true, "text": res.text]
                for (k, v) in res.extra { out[k] = v }
                return out
            } catch {
                return ["ok": false, "error": error.localizedDescription]
            }
        }
        return await enqueue {
            do {
                let settleMs = max(0, min(3000, (args["settle_ms"] as? NSNumber)?.intValue ?? 50))
            let maxW = (args["max_width"] as? NSNumber)?.intValue ?? 896
            let maxNodes = (args["maxNodes"] as? NSNumber)?.intValue ?? 120
            let wid = (args["window_id"] as? NSNumber)?.uint32Value
            let appName = args["app"] as? String
            let pid = (args["pid"] as? NSNumber)?.int32Value
            let wantSnap = (args["snapshot_after"] as? Bool) ?? false

            if action == "batch" {
                guard let subs = args["actions"] as? [[String: Any]], !subs.isEmpty else {
                    return ["ok": false, "error": "'actions' must be a non-empty array"]
                }
                var logs: [String] = []
                for (idx, rawSub) in subs.enumerated() {
                    var sub = rawSub
                    if sub["app"] == nil, let appName { sub["app"] = appName }
                    if sub["pid"] == nil, let pid { sub["pid"] = pid }
                    let res = try await executeSingle(sub)
                    logs.append("\(idx + 1). \(res.text)")
                    if idx < subs.count - 1 { try await Task.sleep(for: .milliseconds(25)) }
                }
                let wantShot = (args["screenshot_after"] as? Bool) ?? !wantSnap
                var shot: [String: Any]?
                var snapTree: String?
                if (wantShot || wantSnap) && settleMs > 0 {
                    try await Task.sleep(for: .milliseconds(settleMs))
                }
                if wantSnap {
                    let snap = try ax.snapshot(appName: appName, pid: pid, maxNodes: maxNodes)
                    snapTree = snap["tree"] as? String
                }
                if wantShot {
                    shot = try await captureJPEG(maxWidth: maxW, quality: 0.42, region: nil, space: "image", windowId: wid, appName: appName)
                }
                if let snapTree { logs.append(snapTree) }
                var out: [String: Any] = ["ok": true, "text": logs.joined(separator: "\n")]
                if let snapTree { out["snapshot"] = snapTree }
                if let shot { out["image"] = shot }
                return out
            }

            let res = try await executeSingle(args)
            var out: [String: Any] = ["ok": true, "text": res.text]
            for (k, v) in res.extra { out[k] = v }
            if let img = res.image {
                out["image"] = img
            } else {
                let wantShot = (args["screenshot_after"] as? Bool) ?? (wantSnap ? false : res.defaultSnap)
                if (wantShot || wantSnap) && settleMs > 0 {
                    try await Task.sleep(for: .milliseconds(settleMs))
                }
                if wantSnap {
                    let snap = try ax.snapshot(appName: appName, pid: pid, maxNodes: maxNodes)
                    if let tree = snap["tree"] as? String {
                        out["snapshot"] = tree
                        out["text"] = res.text + "\n" + tree
                    }
                }
                if wantShot {
                    out["image"] = try await captureJPEG(maxWidth: maxW, quality: 0.42, region: nil, space: "image", windowId: wid, appName: appName)
                }
            }
                return out
            } catch {
                return ["ok": false, "error": error.localizedDescription]
            }
        }
    }
}

func writeJSONLine(_ obj: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: obj),
       let str = String(data: data, encoding: .utf8) {
        print(str)
        fflush(stdout)
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    let engine = DesktopEngine()
    let isStdio: Bool
    let oneShotData: Data?

    init(isStdio: Bool, oneShotData: Data?) {
        self.isStdio = isStdio
        self.oneShotData = oneShotData
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        if isStdio {
            let eng = engine
            let t = Thread {
                while let line = readLine() {
                    let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
                    if trimmed.isEmpty { continue }
                    guard let data = trimmed.data(using: .utf8) else { continue }
                    Task { @MainActor in
                        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                            writeJSONLine(["ok": false, "error": "Invalid JSON"])
                            return
                        }
                        let id = obj["id"]
                        let payload = (obj["args"] as? [String: Any]) ?? obj
                        var resp = await eng.handle(payload)
                        if let id { resp["id"] = id }
                        writeJSONLine(resp)
                    }
                }
                DispatchQueue.main.async {
                    NSApp.terminate(nil)
                }
            }
            t.start()
        } else if let data = oneShotData {
            let eng = engine
            Task { @MainActor in
                guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                    writeJSONLine(["ok": false, "error": "Invalid JSON argument"])
                    exit(1)
                }
                let resp = await eng.handle(obj)
                writeJSONLine(resp)
                exit((resp["ok"] as? Bool) == true ? 0 : 1)
            }
        }
    }
}

@main
@MainActor
struct Main {
    static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        let args = CommandLine.arguments
        let isStdio = args.contains("--stdio")
        var oneShotData: Data? = nil

        if !isStdio {
            let jsonArg = args.dropFirst().first ?? "{\"action\":\"cursor_position\"}"
            guard let data = jsonArg.data(using: .utf8),
                  (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) != nil else {
                writeJSONLine(["ok": false, "error": "Invalid JSON argument"])
                exit(1)
            }
            oneShotData = data
        }

        let delegate = AppDelegate(isStdio: isStdio, oneShotData: oneShotData)
        app.delegate = delegate
        app.run()
    }
}
