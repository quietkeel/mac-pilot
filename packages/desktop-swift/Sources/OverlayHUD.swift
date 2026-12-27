import AppKit
import Foundation

private struct HUDStrings {
    let running: String
    let paused: String
    let btnPause: String
    let btnResume: String

    static func current() -> HUDStrings {
        let env = ProcessInfo.processInfo.environment
        let rawOverride = (env["MAC_PILOT_LANG"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let isZh: Bool
        if rawOverride.hasPrefix("zh") {
            isZh = true
        } else if rawOverride.hasPrefix("en") {
            isZh = false
        } else {
            let posix = (env["LC_ALL"] ?? env["LANG"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if posix.hasPrefix("zh") {
                isZh = true
            } else {
                isZh = (Locale.preferredLanguages.first?.lowercased() ?? "en").hasPrefix("zh")
            }
        }
        if isZh {
            return HUDStrings(
                running: "✦ MacPilot 运行中",
                paused: "⏸ 人工接管中",
                btnPause: "⏸ 暂停",
                btnResume: "▶ 继续"
            )
        }
        return HUDStrings(
            running: "✦ MacPilot Active",
            paused: "⏸ Manual Control",
            btnPause: "⏸ Pause",
            btnResume: "▶ Resume"
        )
    }
}

@MainActor
final class OverlayHUD {
    private let strings = HUDStrings.current()
    private var frameWindow: NSWindow?
    private var cursorWindow: NSWindow?
    private var pillWindow: NSWindow?
    private var pillButton: NSButton?
    private var pillLabel: NSTextField?
    private var fadeWork: DispatchWorkItem?
    private var cursorFadeWork: DispatchWorkItem?
    private(set) var isPaused: Bool = false

    private let enabled: Bool

    init() {
        self.enabled = ProcessInfo.processInfo.environment["MAC_PILOT_NO_OVERLAY"] != "1"
    }

    var windowCount: Int {
        [frameWindow, cursorWindow, pillWindow].compactMap { $0 }.count
    }

    private func primaryScreen() -> NSScreen? {
        NSScreen.screens.first ?? NSScreen.main
    }

    private func ensureWindows() {
        guard enabled, let screen = primaryScreen() else { return }
        let sf = screen.frame

        if frameWindow == nil {
            let fw = NSWindow(contentRect: sf, styleMask: .borderless, backing: .buffered, defer: false)
            fw.isOpaque = false
            fw.backgroundColor = .clear
            fw.ignoresMouseEvents = true
            fw.level = .statusBar
            fw.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
            let v = NSView(frame: NSRect(origin: .zero, size: sf.size))
            v.wantsLayer = true
            v.layer?.borderWidth = 3.0
            v.layer?.borderColor = NSColor(red: 217/255, green: 119/255, blue: 87/255, alpha: 0.78).cgColor
            v.layer?.cornerRadius = 10
            fw.contentView = v
            frameWindow = fw
        }

        if cursorWindow == nil {
            let cw = NSWindow(contentRect: NSRect(x: sf.midX, y: sf.midY, width: 150, height: 40), styleMask: .borderless, backing: .buffered, defer: false)
            cw.isOpaque = false
            cw.backgroundColor = .clear
            cw.ignoresMouseEvents = true
            cw.level = .statusBar
            cw.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
            let cv = NSView(frame: NSRect(x: 0, y: 0, width: 150, height: 40))
            cv.wantsLayer = true

            // Glowing warm-amber dot + AGY pill badge
            let glow = CALayer()
            glow.frame = CGRect(x: 2, y: 12, width: 22, height: 22)
            glow.cornerRadius = 11
            glow.backgroundColor = NSColor(red: 217/255, green: 119/255, blue: 87/255, alpha: 0.35).cgColor
            glow.shadowColor = NSColor(red: 217/255, green: 119/255, blue: 87/255, alpha: 0.95).cgColor
            glow.shadowRadius = 8
            glow.shadowOpacity = 1.0
            glow.shadowOffset = .zero
            cv.layer?.addSublayer(glow)

            let dot = CALayer()
            dot.frame = CGRect(x: 7, y: 17, width: 12, height: 12)
            dot.cornerRadius = 6
            dot.backgroundColor = NSColor.white.cgColor
            dot.borderWidth = 2.5
            dot.borderColor = NSColor(red: 217/255, green: 119/255, blue: 87/255, alpha: 1.0).cgColor
            cv.layer?.addSublayer(dot)

            let badge = NSTextField(labelWithString: "✦ MacPilot")
            badge.font = NSFont.systemFont(ofSize: 11, weight: .semibold)
            badge.textColor = .white
            badge.backgroundColor = NSColor(red: 217/255, green: 119/255, blue: 87/255, alpha: 0.95)
            badge.drawsBackground = true
            badge.wantsLayer = true
            badge.layer?.cornerRadius = 8
            badge.layer?.masksToBounds = true
            badge.alignment = .center
            badge.frame = NSRect(x: 26, y: 13, width: 74, height: 18)
            cv.addSubview(badge)

            cw.contentView = cv
            cursorWindow = cw
        }

        if pillWindow == nil {
            let pw = NSWindow(
                contentRect: NSRect(x: sf.maxX - 268, y: sf.minY + 24, width: 248, height: 36),
                styleMask: .borderless,
                backing: .buffered,
                defer: false
            )
            pw.isOpaque = false
            pw.backgroundColor = .clear
            pw.ignoresMouseEvents = false
            pw.level = .statusBar
            pw.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]

            let pv = NSView(frame: NSRect(x: 0, y: 0, width: 248, height: 36))
            pv.wantsLayer = true
            pv.layer?.backgroundColor = NSColor(red: 17/255, green: 24/255, blue: 39/255, alpha: 0.90).cgColor
            pv.layer?.cornerRadius = 18
            pv.layer?.borderWidth = 1
            pv.layer?.borderColor = NSColor(red: 217/255, green: 119/255, blue: 87/255, alpha: 0.65).cgColor

            let lbl = NSTextField(labelWithString: strings.running)
            lbl.font = NSFont.systemFont(ofSize: 11, weight: .medium)
            lbl.textColor = .white
            lbl.frame = NSRect(x: 12, y: 10, width: 142, height: 16)
            pv.addSubview(lbl)
            pillLabel = lbl

            let btn = NSButton(title: strings.btnPause, target: self, action: #selector(togglePause))
            btn.bezelStyle = .inline
            btn.font = NSFont.systemFont(ofSize: 11, weight: .semibold)
            btn.frame = NSRect(x: 156, y: 6, width: 82, height: 24)
            pv.addSubview(btn)
            pillButton = btn

            pw.contentView = pv
            pillWindow = pw
        }
    }

    @objc private func togglePause() {
        setPaused(!isPaused)
    }

    func setPaused(_ paused: Bool) {
        if paused { ensureWindows() }
        isPaused = paused
        pillLabel?.stringValue = paused ? strings.paused : strings.running
        pillButton?.title = paused ? strings.btnResume : strings.btnPause
        frameWindow?.contentView?.layer?.borderColor = (paused
            ? NSColor.systemOrange.withAlphaComponent(0.9)
            : NSColor(red: 217/255, green: 119/255, blue: 87/255, alpha: 0.78)
        ).cgColor
        if paused {
            fadeWork?.cancel()
            cursorFadeWork?.cancel()
            cursorWindow?.orderOut(nil)
            frameWindow?.orderFrontRegardless()
            pillWindow?.orderFrontRegardless()
        } else {
            scheduleHide()
        }
    }

    func show(logicalPoint: CGPoint? = nil, allowOverlay: Bool = true) {
        guard enabled && allowOverlay else { return }
        ensureWindows()
        frameWindow?.orderFrontRegardless()
        pillWindow?.orderFrontRegardless()

        if let pt = logicalPoint, let screen = primaryScreen(), let cw = cursorWindow {
            // Convert CG top-left logical coordinates to AppKit bottom-left coordinates
            let screenTop = screen.frame.maxY
            let appKitY = screenTop - pt.y - 24
            cw.setFrameOrigin(NSPoint(x: pt.x - 13, y: appKitY))
            cw.orderFrontRegardless()
            scheduleCursorHide()
        }
        scheduleHide()
    }

    private func scheduleCursorHide() {
        cursorFadeWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            self?.cursorWindow?.orderOut(nil)
        }
        cursorFadeWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2, execute: work)
    }

    private func scheduleHide() {
        fadeWork?.cancel()
        guard !isPaused else { return }
        let work = DispatchWorkItem { [weak self] in
            guard let self, !self.isPaused else { return }
            self.frameWindow?.orderOut(nil)
            self.cursorWindow?.orderOut(nil)
            self.pillWindow?.orderOut(nil)
        }
        fadeWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.0, execute: work)
    }
}
