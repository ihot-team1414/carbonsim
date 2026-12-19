// Carbon's optional macOS helper for the wired Xbox Series X|S controller.
// No input reports, no arbitrary HID writes. Only a bounded hit strength
// from the production sim over loopback. See README for build and use.
import AppKit
import IOKit.hid
import Network

final class Xbox {
    private let manager = IOHIDManagerCreate(kCFAllocatorDefault, 0)
    private var last = -1.0
    private var active: IOHIDDevice?
    private var timer: Timer?

    init() {
        let match: [String: Any] = [
            "VendorID": 0x045e, "ProductID": 0x0b12, "Transport": "USB",
            "PrimaryUsagePage": 1, "PrimaryUsage": 5,
        ]
        IOHIDManagerSetDeviceMatching(manager, match as CFDictionary)
        IOHIDManagerScheduleWithRunLoop(manager, CFRunLoopGetMain(), CFRunLoopMode.commonModes.rawValue)
        IOHIDManagerOpen(manager, 0)
    }

    // Apple's Xbox USB driver expects output report ID 1 with the complete
    // 13-byte GIP command starting at byte zero (SDL_hidapi_xboxone.c).
    private func write(_ pad: IOHIDDevice, _ strength: UInt8) -> Bool {
        let packet: [UInt8] = [
            0x09, 0, 0, 0x09, 0, 0x0f, 0, 0, strength, UInt8(Int(strength) * 3 / 4),
            strength > 0 ? 24 : 0, 0, 0,
        ]
        return IOHIDDeviceSetReport(pad, kIOHIDReportTypeOutput, 1, packet, packet.count) == kIOReturnSuccess
    }

    func stop() {
        timer?.invalidate()
        if let pad = active { _ = write(pad, 0) }
        active = nil
    }

    func command(_ strength: UInt8) -> String {
        guard let pads = IOHIDManagerCopyDevices(manager) as? Set<IOHIDDevice>,
              let pad = pads.first else { return "missing" }
        guard pads.count == 1 else { return "multiple" }
        guard strength > 0 else { return "ready" }
        let now = ProcessInfo.processInfo.systemUptime
        guard now - last >= 0.1 else { return "busy" }
        last = now
        stop()
        guard write(pad, strength) else { return "error" }
        active = pad
        let interval = 0.08 + Double(strength) * 0.0014
        let t = Timer(timeInterval: interval, repeats: false) { [weak self] _ in self?.stop() }
        RunLoop.main.add(t, forMode: .common)
        timer = t
        return "pulse"
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
item.button?.image = NSImage(systemSymbolName: "gamecontroller.fill", accessibilityDescription: "Carbon Xbox rumble")
item.button?.toolTip = "Carbon Xbox rumble"
let menu = NSMenu()
let status = menu.addItem(withTitle: "Starting Carbon rumble…", action: nil, keyEquivalent: "")
menu.addItem(withTitle: "Quit Carbon Xbox rumble", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
item.menu = menu
let xbox = Xbox()
let proto = "carbon-rumble-v1"
let ws = NWProtocolWebSocket.Options()
ws.maximumMessageSize = 16
ws.autoReplyPing = true
ws.setClientRequestHandler(.main) { protocols, headers in
    let origins = headers.filter { $0.name.lowercased() == "origin" }.map { $0.value }
    guard origins == ["https://carbon.ihot1414.com"], protocols == [proto] else {
        return .init(status: .reject, subprotocol: nil)
    }
    return .init(status: .accept, subprotocol: proto)
}
let params = NWParameters.tcp
params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: 31414)
params.defaultProtocolStack.applicationProtocols.insert(ws, at: 0)
let listener = try NWListener(using: params)

func listen(_ client: NWConnection) {
    client.receiveMessage { data, context, _, error in
        guard error == nil,
              let meta = context?.protocolMetadata(definition: NWProtocolWebSocket.definition) as? NWProtocolWebSocket.Metadata,
              meta.opcode == .binary, let data, data.count == 1, let value = data.first, value <= 100 else {
            client.cancel()
            return
        }
        let response = xbox.command(value)
        let text = NWProtocolWebSocket.Metadata(opcode: .text)
        let reply = NWConnection.ContentContext(identifier: "status", metadata: [text])
        client.send(content: Data(response.utf8), contentContext: reply, isComplete: true, completion: .contentProcessed { error in
            if error == nil { listen(client) } else { client.cancel() }
        })
    }
}
listener.newConnectionHandler = { client in
    client.start(queue: .main)
    listen(client)
}
listener.stateUpdateHandler = { state in
    switch state {
    case .ready: status.title = "Carbon Xbox rumble · Ready"
    case .failed: status.title = "Carbon rumble · Port 31414 unavailable"
    default: break
    }
}
listener.start(queue: .main)
NotificationCenter.default.addObserver(forName: NSApplication.willTerminateNotification,
                                        object: nil, queue: .main) { _ in xbox.stop() }
app.run()
