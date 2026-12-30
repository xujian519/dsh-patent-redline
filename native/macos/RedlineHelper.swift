// dsh-redline macOS helper (M0 spike).
// Single-file ScreenCaptureKit helper:
//   RedlineHelper permission
//   RedlineHelper request-permission
//   RedlineHelper list
//   RedlineHelper capture --window <id> --out <png path>
// Prints one JSON object per invocation on stdout.

import Foundation
import AppKit
import ScreenCaptureKit

// MARK: - JSON output

func emit(_ object: [String: Any]) -> Never {
  if let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]),
     let text = String(data: data, encoding: .utf8) {
    print(text)
  } else {
    print("{\"ok\":false,\"error\":\"could not encode json\"}")
  }
  exit(0)
}

func fail(_ code: String, _ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  emit(["ok": false, "error": code, "message": message])
}

func monotonicMs() -> UInt64 {
  // Continuous clock in milliseconds since boot, independent of wall clock changes.
  return UInt64(ProcessInfo.processInfo.systemUptime * 1000.0)
}

// MARK: - Commands

@available(macOS 14.0, *)
func listWindows() async -> Never {
  do {
    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
    let windows: [[String: Any]] = content.windows.map { window in
      let frame = window.frame
      let ownerName: String = window.owningApplication?.applicationName ?? ""
      let bundleId: String = window.owningApplication?.bundleIdentifier ?? ""
      let titleText: String = window.title ?? ""
      let layer: Int = window.windowLayer
      let frameDict: [String: Double] = [
        "x": Double(frame.origin.x), "y": Double(frame.origin.y),
        "width": Double(frame.width), "height": Double(frame.height),
      ]
      let entry: [String: Any] = [
        "windowId": window.windowID,
        "owner": ownerName,
        "bundleId": bundleId,
        "title": titleText,
        "layer": layer,
        "frame": frameDict,
      ]
      return entry
    }
    emit([
      "ok": true,
      "tMs": monotonicMs(),
      "displayCount": content.displays.count,
      "windows": windows,
    ])
  } catch {
    fail("shareable-content-failed", error.localizedDescription)
  }
}

@available(macOS 14.0, *)
func capture(windowId: CGWindowID, outPath: String) async -> Never {
  do {
    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
    guard let window = content.windows.first(where: { $0.windowID == windowId }) else {
      fail("window-not-found", "no shareable window with id \(windowId)")
    }
    let filter = SCContentFilter(desktopIndependentWindow: window)
    let configuration = SCStreamConfiguration()
    configuration.showsCursor = false
    configuration.captureResolution = .best
    configuration.width = Int(window.frame.width * 2)
    configuration.height = Int(window.frame.height * 2)
    let requestedAtMs = monotonicMs()
    let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: configuration)
    let capturedAtMs = monotonicMs()
    let rep = NSBitmapImageRep(cgImage: image)
    guard let png = rep.representation(using: .png, properties: [:]) else {
      fail("encode-failed", "NSBitmapImageRep could not encode PNG")
    }
    let url = URL(fileURLWithPath: outPath)
    try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try png.write(to: url)
    emit([
      "ok": true,
      "windowId": window.windowID,
      "tMs": capturedAtMs,
      "requestedAtMs": requestedAtMs,
      "captureLatencyMs": capturedAtMs - requestedAtMs,
      "pixelWidth": image.width,
      "pixelHeight": image.height,
      "pointWidth": window.frame.width,
      "pointHeight": window.frame.height,
      "out": outPath,
      "bytes": png.count,
    ])
  } catch {
    fail("capture-failed", error.localizedDescription)
  }
}

// MARK: - Entry

// Initialize the connection to WindowServer before any ScreenCaptureKit call.
_ = NSApplication.shared
let args = Array(CommandLine.arguments.dropFirst())
guard let command = args.first else {
  fail("usage", "usage: RedlineHelper permission | request-permission | list | capture --window <id> --out <path>")
}

switch command {
case "permission":
  // Preflight only: never prompts, reports the TCC answer for the responsible app.
  emit(["ok": true, "granted": CGPreflightScreenCaptureAccess(), "tMs": monotonicMs()])
case "request-permission":
  // Prompts macOS and registers the current code signature with TCC; required
  // after an ad-hoc rebuild invalidates the previous requirement.
  _ = CGRequestScreenCaptureAccess()
  emit(["ok": true, "granted": CGPreflightScreenCaptureAccess(), "tMs": monotonicMs()])
case "list":
  if #available(macOS 14.0, *) {
    await listWindows()
  } else {
    fail("unsupported-os", "ScreenCaptureKit screenshot APIs require macOS 14 or later")
  }
case "capture":
  var windowId: CGWindowID?
  var outPath: String?
  var index = 1
  while index < args.count {
    switch args[index] {
    case "--window":
      index += 1
      if index < args.count { windowId = CGWindowID(args[index]) }
    case "--out":
      index += 1
      if index < args.count { outPath = args[index] }
    default:
      break
    }
    index += 1
  }
  guard let windowId, let outPath else {
    fail("usage", "usage: RedlineHelper capture --window <id> --out <path>")
  }
  if #available(macOS 14.0, *) {
    await capture(windowId: windowId, outPath: outPath)
  } else {
    fail("unsupported-os", "ScreenCaptureKit screenshot APIs require macOS 14 or later")
  }
default:
  fail("usage", "unknown command: \(command)")
}
