import AppKit
import CoreGraphics
import ScreenCaptureKit

struct Screen: Codable, Equatable {
    let id: CGDirectDisplayID
    let x, y, width, height: Int

    init(_ id: CGDirectDisplayID) {
        let bounds = CGDisplayBounds(id)
        self.id = id
        x = Int(bounds.minX)
        y = Int(bounds.minY)
        width = Int(bounds.width)
        height = Int(bounds.height)
    }

    func contains(_ a: Int, _ b: Int) -> Bool {
        a >= 0 && b >= 0 && a < width && b < height
    }
}

struct TaskInput: Decodable {
    let op: String
    let scope: String?
    let points: [Int]?
    let display: Screen?
    let focus: pid_t?
    let expires: Double?
}

enum Stop: Error { case invalid }

@main struct Desktop {
    static func screens() throws -> [Screen] {
        var ids = [CGDirectDisplayID](repeating: 0, count: 32)
        var count: UInt32 = 0
        guard CGGetActiveDisplayList(UInt32(ids.count), &ids, &count) == .success, count > 0
        else { throw Stop.invalid }
        return ids.prefix(Int(count)).map(Screen.init)
    }

    @MainActor static func currentFocus() -> pid_t {
        NSWorkspace.shared.frontmostApplication?.processIdentifier ?? -1
    }

    @MainActor static func check(_ task: TaskInput, _ d: Screen) throws {
        let now = Date().timeIntervalSince1970 * 1000
        guard let expires = task.expires, expires > now, expires-now <= 10000,
              let focus = task.focus, focus > 0, focus == currentFocus(),
              try screens().contains(d) else { throw Stop.invalid }
    }

    @available(macOS 14.0, *)
    @MainActor static func capture(_ task: TaskInput, _ d: Screen, _ p: [Int]) async throws -> Data {
        guard CGPreflightScreenCaptureAccess(), p.count == 4, p[2] > 0, p[3] > 0,
              p[2] <= d.width-p[0], p[3] <= d.height-p[1] else { throw Stop.invalid }
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let screen = content.displays.first(where: { $0.displayID == d.id }) else { throw Stop.invalid }
        let filter = SCContentFilter(display: screen, excludingWindows: [])
        let config = SCStreamConfiguration()
        // The source rectangle is display-local. Keep one output pixel per logical point.
        config.sourceRect = CGRect(x: p[0], y: p[1], width: p[2], height: p[3])
        config.width = p[2]
        config.height = p[3]
        config.showsCursor = false
        try check(task,d)
        let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
        guard image.width == p[2], image.height == p[3] else { throw Stop.invalid }
        let rep = NSBitmapImageRep(cgImage: image)
        for quality in [0.91,0.74,0.54] {
            if let data = rep.representation(using: .jpeg, properties: [.compressionFactor: quality]),
               data.count < 6000000 { return data }
        }
        throw Stop.invalid
    }

    @MainActor static func post(_ task: TaskInput, _ d: Screen, _ p: [Int]) throws {
        guard CGPreflightPostEventAccess(), !CGEventSource.buttonState(.combinedSessionState, button: .left),
              !CGEventSource.buttonState(.combinedSessionState, button: .right),
              CGEventSource.flagsState(.combinedSessionState).intersection([.maskCommand,.maskControl,.maskAlternate,.maskShift]).isEmpty
        else { throw Stop.invalid }
        let start = CGPoint(x: d.x+p[0], y: d.y+p[1])
        let right = task.op == "right-click"
        func mouse(_ type: CGEventType, at point: CGPoint, count: Int64 = 1) throws -> CGEvent {
            guard let event = CGEvent(mouseEventSource: nil, mouseType: type,
                mouseCursorPosition: point, mouseButton: right ? .right : .left) else { throw Stop.invalid }
            event.setIntegerValueField(.mouseEventClickState, value: count)
            return event
        }
        try check(task,d)
        switch task.op {
        case "move" where p.count == 2:
            try mouse(.mouseMoved, at: start).post(tap: .cghidEventTap)
        case "scroll" where p.count == 3 && p[2] != 0 && abs(p[2]) <= 20:
            guard let wheel = CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 1,
                                      wheel1: Int32(p[2]), wheel2: 0, wheel3: 0) else { throw Stop.invalid }
            wheel.location = start
            wheel.post(tap: .cghidEventTap)
        case "click", "double-click", "right-click":
            guard p.count == 2 else { throw Stop.invalid }
            for count in 1...(task.op == "double-click" ? 2 : 1) {
                let down = try mouse(right ? .rightMouseDown : .leftMouseDown, at: start, count: Int64(count))
                let up = try mouse(right ? .rightMouseUp : .leftMouseUp, at: start, count: Int64(count))
                down.post(tap: .cghidEventTap)
                up.post(tap: .cghidEventTap)
                if count == 1 && task.op == "double-click" { usleep(60000) }
            }
        case "drag" where p.count == 4 && d.contains(p[2],p[3]):
            let end = CGPoint(x: d.x+p[2], y: d.y+p[3])
            let release = try mouse(.leftMouseUp, at: start)
            try mouse(.leftMouseDown, at: start).post(tap: .cghidEventTap)
            defer { release.post(tap: .cghidEventTap) }
            for i in 1...24 {
                let t = CGFloat(i)/24
                let point = CGPoint(x: start.x+(end.x-start.x)*t, y: start.y+(end.y-start.y)*t)
                usleep(12000)
                try mouse(.leftMouseDragged, at: point).post(tap: .cghidEventTap)
                release.location = point
            }
        default: throw Stop.invalid
        }
    }

    @MainActor static func run(_ task: TaskInput) async throws -> [String:Any] {
        if task.op == "authorize" {
            if task.scope == "capture" || task.scope == "all" {
                if !CGPreflightScreenCaptureAccess() { _ = CGRequestScreenCaptureAccess() }
            }
            if task.scope == "input" || task.scope == "all" {
                if !CGPreflightPostEventAccess() { _ = CGRequestPostEventAccess() }
            }
        }
        if task.op == "status" || task.op == "authorize" {
            let displays = try JSONSerialization.jsonObject(with: JSONEncoder().encode(screens()))
            return ["screens": displays, "focus": currentFocus(), "capture": CGPreflightScreenCaptureAccess(),
                    "input": CGPreflightPostEventAccess()]
        }
        guard let d = task.display, let p = task.points, (2...4).contains(p.count),
              p.allSatisfy({ (-99999...99999).contains($0) }), d.contains(p[0],p[1]) else { throw Stop.invalid }
        if task.op == "capture" {
            guard #available(macOS 14.0, *) else { throw Stop.invalid }
            return ["image": try await capture(task,d,p).base64EncodedString()]
        }
        try post(task,d,p)
        return ["posted": true]
    }

    @MainActor static func main() async {
        do {
            let task = try JSONDecoder().decode(TaskInput.self, from: FileHandle.standardInput.readDataToEndOfFile())
            let result = try await run(task)
            FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: result))
        } catch { exit(1) }
    }
}
