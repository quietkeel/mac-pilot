import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

struct WindowInfo {
    let windowId: UInt32
    let pid: Int32
    let app: String
    let bundleId: String
    let title: String
    let x: Double
    let y: Double
    let width: Double
    let height: Double
    let isFrontmost: Bool

    func toDict() -> [String: Any] {
        [
            "windowId": windowId,
            "pid": pid,
            "app": app,
            "bundleId": bundleId,
            "title": title,
            "bounds": ["x": x, "y": y, "width": width, "height": height],
            "isFrontmost": isFrontmost,
        ]
    }
}

struct CachedAXRef {
    let element: AXUIElement
    let pid: Int32
    let role: String
    let name: String
    let bounds: CGRect?
}

@MainActor
final class AXEngine {
    private var refs: [String: CachedAXRef] = [:]

    private static let roleMap: [String: String] = [
        kAXButtonRole as String: "button",
        kAXTextFieldRole as String: "textbox",
        kAXTextAreaRole as String: "textbox",
        "AXSearchField": "searchbox",
        kAXComboBoxRole as String: "combobox",
        kAXPopUpButtonRole as String: "combobox",
        kAXCheckBoxRole as String: "checkbox",
        kAXRadioButtonRole as String: "radio",
        kAXMenuItemRole as String: "menuitem",
        kAXMenuBarItemRole as String: "menuitem",
        "AXTab": "tab",
        "AXLink": "link",
        kAXSliderRole as String: "slider",
        kAXStaticTextRole as String: "StaticText",
        "AXHeading": "heading",
        kAXToolbarRole as String: "toolbar",
        kAXListRole as String: "list",
        kAXOutlineRole as String: "tree",
        kAXWindowRole as String: "window",
        kAXGroupRole as String: "group",
    ]

    private static let interactiveRoles: Set<String> = [
        "button", "textbox", "searchbox", "combobox", "checkbox",
        "radio", "menuitem", "tab", "link", "slider",
    ]

    func listWindows(appFilter: String? = nil) -> [WindowInfo] {
        let frontPid = NSWorkspace.shared.frontmostApplication?.processIdentifier ?? -1
        let appsByPid = Dictionary(
            uniqueKeysWithValues: NSWorkspace.shared.runningApplications.map { ($0.processIdentifier, $0) }
        )
        guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
            return []
        }

        let filterLow = appFilter?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        var out: [WindowInfo] = []

        for item in list {
            let layer = (item[kCGWindowLayer as String] as? Int) ?? 0
            if layer != 0 { continue }
            guard let wid = (item[kCGWindowNumber as String] as? NSNumber)?.uint32Value,
                  let pid = (item[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value else { continue }
            let owner = (item[kCGWindowOwnerName as String] as? String) ?? ""
            let title = (item[kCGWindowName as String] as? String) ?? ""
            let boundsDict = item[kCGWindowBounds as String] as? [String: Any]
            let x = (boundsDict?["X"] as? NSNumber)?.doubleValue ?? 0
            let y = (boundsDict?["Y"] as? NSNumber)?.doubleValue ?? 0
            let w = (boundsDict?["Width"] as? NSNumber)?.doubleValue ?? 0
            let h = (boundsDict?["Height"] as? NSNumber)?.doubleValue ?? 0
            if w < 40 || h < 40 { continue }

            let running = appsByPid[pid]
            let bundleId = running?.bundleIdentifier ?? ""
            if bundleId == "com.macpilot.desktop" || owner == "mac-pilot-desktop" { continue }

            if let f = filterLow, !f.isEmpty {
                let hay = "\(owner) \(bundleId) \(title)".lowercased()
                if !hay.contains(f) { continue }
            }

            out.append(WindowInfo(
                windowId: wid,
                pid: pid,
                app: owner,
                bundleId: bundleId,
                title: title,
                x: x, y: y, width: w, height: h,
                isFrontmost: pid == frontPid
            ))
        }
        return out
    }

    func resolveTargetApp(appName: String?, pid: Int32?) -> (pid: Int32, name: String)? {
        if let pid, pid > 0 {
            let name = NSRunningApplication(processIdentifier: pid)?.localizedName ?? "PID:\(pid)"
            return (pid, name)
        }
        if let appName, !appName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let q = appName.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            for app in NSWorkspace.shared.runningApplications {
                let n = (app.localizedName ?? "").lowercased()
                let b = (app.bundleIdentifier ?? "").lowercased()
                if n == q || b == q || n.contains(q) {
                    return (app.processIdentifier, app.localizedName ?? appName)
                }
            }
            return nil
        }
        if let front = NSWorkspace.shared.frontmostApplication {
            return (front.processIdentifier, front.localizedName ?? "Frontmost")
        }
        return nil
    }

    private func axString(_ el: AXUIElement, _ attr: CFString) -> String? {
        var val: AnyObject?
        guard AXUIElementCopyAttributeValue(el, attr, &val) == .success else { return nil }
        if let s = val as? String { return s }
        return nil
    }

    private func axBool(_ el: AXUIElement, _ attr: CFString) -> Bool? {
        var val: AnyObject?
        guard AXUIElementCopyAttributeValue(el, attr, &val) == .success else { return nil }
        if let b = val as? Bool { return b }
        if let n = val as? NSNumber { return n.boolValue }
        return nil
    }

    private func axBounds(_ el: AXUIElement) -> CGRect? {
        var posVal: AnyObject?
        var sizeVal: AnyObject?
        guard AXUIElementCopyAttributeValue(el, kAXPositionAttribute as CFString, &posVal) == .success,
              AXUIElementCopyAttributeValue(el, kAXSizeAttribute as CFString, &sizeVal) == .success,
              let pv = posVal, let sv = sizeVal,
              CFGetTypeID(pv) == AXValueGetTypeID(),
              CFGetTypeID(sv) == AXValueGetTypeID() else { return nil }
        var pt = CGPoint.zero
        var sz = CGSize.zero
        guard AXValueGetValue(pv as! AXValue, .cgPoint, &pt),
              AXValueGetValue(sv as! AXValue, .cgSize, &sz) else { return nil }
        if sz.width <= 0 || sz.height <= 0 { return nil }
        return CGRect(origin: pt, size: sz)
    }

    private func axChildren(_ el: AXUIElement) -> [AXUIElement] {
        var val: AnyObject?
        guard AXUIElementCopyAttributeValue(el, kAXChildrenAttribute as CFString, &val) == .success,
              let arr = val as? [AXUIElement] else { return [] }
        return arr
    }

    func snapshot(appName: String?, pid: Int32?, maxNodes: Int = 120) throws -> [String: Any] {
        guard AXIsProcessTrusted() else {
            throw NSError(
                domain: "mac-pilot",
                code: 20,
                userInfo: [NSLocalizedDescriptionKey: "Accessibility permission required (System Settings -> Privacy & Security -> Accessibility)"]
            )
        }
        guard let target = resolveTargetApp(appName: appName, pid: pid) else {
            throw NSError(
                domain: "mac-pilot",
                code: 21,
                userInfo: [NSLocalizedDescriptionKey: "Running application not found: \(appName ?? "frontmost")"]
            )
        }

        refs.removeAll()
        let appEl = AXUIElementCreateApplication(target.pid)
        var lines: [String] = []
        var refSeq = 1

        var rootEl = appEl
        var winVal: AnyObject?
        if AXUIElementCopyAttributeValue(appEl, kAXFocusedWindowAttribute as CFString, &winVal) == .success,
           let fw = winVal,
           CFGetTypeID(fw) == AXUIElementGetTypeID() {
            rootEl = (fw as! AXUIElement)
        }

        // BFS traversal up to depth 15 so shallow interactive controls across panels are never starved
        var queue: [(el: AXUIElement, depth: Int)] = [(rootEl, 0)]
        var head = 0
        while head < queue.count && lines.count < maxNodes {
            let (el, depth) = queue[head]
            head += 1
            if depth > 15 { continue }

            let rawRole = axString(el, kAXRoleAttribute as CFString) ?? ""
            let subrole = axString(el, kAXSubroleAttribute as CFString) ?? ""
            let mappedRole = Self.roleMap[rawRole] ?? ""

            let title = axString(el, kAXTitleAttribute as CFString)
            let desc = axString(el, kAXDescriptionAttribute as CFString)
            let isSecure = (subrole == "AXSecureTextField")
            let valStr = isSecure ? nil : axString(el, kAXValueAttribute as CFString)
            let placeholder = axString(el, "AXPlaceholderValue" as CFString)
            let labelRaw = [title, desc, placeholder].compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }.first { !$0.isEmpty } ?? ""
            let label = String(labelRaw.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).prefix(80))

            if !mappedRole.isEmpty {
                let isInteractive = Self.interactiveRoles.contains(mappedRole)
                let shouldEmit = isInteractive || (mappedRole == "StaticText" && label.count >= 2) || (mappedRole == "heading" && !label.isEmpty)
                if shouldEmit {
                    var attrs: [String] = []
                    if isInteractive {
                        let ref = "d\(refSeq)"
                        refSeq += 1
                        let bounds = axBounds(el)
                        refs[ref] = CachedAXRef(element: el, pid: target.pid, role: mappedRole, name: label, bounds: bounds)
                        attrs.append("ref=\(ref)")
                    }
                    if let v = valStr, !v.isEmpty, mappedRole != "StaticText" {
                        let clipped = String(v.prefix(40)).replacingOccurrences(of: "\"", with: "\\\"")
                        attrs.append("value=\"\(clipped)\"")
                    }
                    if axBool(el, kAXEnabledAttribute as CFString) == false {
                        attrs.append("disabled=true")
                    }
                    if axBool(el, kAXFocusedAttribute as CFString) == true {
                        attrs.append("focused=true")
                    }
                    let labelPart = label.isEmpty ? "" : " \"\(label.replacingOccurrences(of: "\"", with: "\\\""))\""
                    let attrPart = attrs.isEmpty ? "" : " [\(attrs.joined(separator: " "))]"
                    lines.append("- \(mappedRole)\(labelPart)\(attrPart)")
                }
            }

            if depth < 15 && lines.count < maxNodes {
                for child in axChildren(el) {
                    queue.append((child, depth + 1))
                }
            }
        }

        let header = "app=\(target.name) pid=\(target.pid) refs=\(refs.count)"
        let tree = ([header] + lines).joined(separator: "\n")
        return [
            "app": target.name,
            "pid": target.pid,
            "refCount": refs.count,
            "tree": tree,
        ]
    }

    func clickRef(_ ref: String, fallbackClick: (CGPoint) -> Void) throws -> [String: Any] {
        guard let entry = refs[ref] else {
            throw NSError(domain: "mac-pilot", code: 22, userInfo: [NSLocalizedDescriptionKey: "Unknown desktop ref '\(ref)'. Call snapshot first."])
        }
        let err = AXUIElementPerformAction(entry.element, kAXPressAction as CFString)
        if err == .success {
            return [
                "ref": ref,
                "mode": "ax_background",
                "role": entry.role,
                "name": entry.name,
                "bounds": entry.bounds.map { ["x": $0.midX, "y": $0.midY] } as Any,
            ]
        }
        if let b = entry.bounds ?? axBounds(entry.element) {
            let pt = CGPoint(x: b.midX, y: b.midY)
            fallbackClick(pt)
            return [
                "ref": ref,
                "mode": "cgevent_fallback",
                "role": entry.role,
                "name": entry.name,
                "logical": [pt.x, pt.y],
            ]
        }
        throw NSError(domain: "mac-pilot", code: 23, userInfo: [NSLocalizedDescriptionKey: "Failed to press ref '\(ref)' (AXError \(err.rawValue))"])
    }

    func typeRef(_ ref: String, text: String, clear: Bool, fallbackType: (String, CGPoint?) async throws -> Void) async throws -> [String: Any] {
        guard let entry = refs[ref] else {
            throw NSError(domain: "mac-pilot", code: 22, userInfo: [NSLocalizedDescriptionKey: "Unknown desktop ref '\(ref)'. Call snapshot first."])
        }
        let focusErr = AXUIElementSetAttributeValue(entry.element, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        let nextVal = clear ? text : ((axString(entry.element, kAXValueAttribute as CFString) ?? "") + text)
        let valErr = AXUIElementSetAttributeValue(entry.element, kAXValueAttribute as CFString, nextVal as CFTypeRef)
        if valErr == .success {
            return [
                "ref": ref,
                "mode": "ax_background",
                "typedLength": text.count,
                "focused": focusErr == .success,
            ]
        }
        let pt = (entry.bounds ?? axBounds(entry.element)).map { CGPoint(x: $0.midX, y: $0.midY) }
        try await fallbackType(text, pt)
        return [
            "ref": ref,
            "mode": "cgevent_fallback",
            "typedLength": text.count,
        ]
    }
}
