import ObjectiveC
import SwiftRs
import Tauri
import UIKit
import UserNotifications
import WebKit

struct OpenHandlerArgs: Decodable {
  let handler: Channel
}

struct AwakeArgs: Decodable {
  let on: Bool
}

struct ShareArgs: Decodable {
  let text: String
  let url: String
}

/// The phone apps' native side on iOS: turn notifications through Apple's push service, the
/// screen kept on, and the system's share sheet.
class PhonePlugin: Plugin, UNUserNotificationCenterDelegate {
  private var openHandler: Channel?
  private var openedRoom: String?

  // The delegate must be set before the app finishes launching, or a tap that launches it is lost
  // (Apple, UNUserNotificationCenterDelegate). Tauri makes its plugins before UIApplicationMain,
  // and makes the web view, which calls load(webview:), only later.
  override init() {
    super.init()
    UNUserNotificationCenter.current().delegate = self
  }

  override func load(webview: WKWebView) {
    NotificationCenter.default.addObserver(
      self, selector: #selector(willEnterForeground),
      name: UIApplication.willEnterForegroundNotification, object: nil)
    TokenWaiter.shared.install()
  }

  @objc func willEnterForeground() {
    UNUserNotificationCenter.current().removeAllDeliveredNotifications()
  }

  // A tapped notification carries its room; it waits for the handler if the app is starting.
  func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    if let room = response.notification.request.content.userInfo["room"] as? String {
      openedRoom = room
      sendOpened()
    }
    completionHandler()
  }

  // A notification that arrives while the game is on screen shows nothing.
  func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    completionHandler([])
  }

  private func sendOpened() {
    guard let handler = openHandler, let room = openedRoom else { return }
    openedRoom = nil
    handler.send(["room": room] as JsonObject)
  }

  @objc public func setOpenHandler(_ invoke: Invoke) throws {
    openHandler = try invoke.parseArgs(OpenHandlerArgs.self).handler
    sendOpened()
    invoke.resolve()
  }

  private func resolveState(_ invoke: Invoke) {
    UNUserNotificationCenter.current().getNotificationSettings { settings in
      let state: String
      switch settings.authorizationStatus {
      case .authorized, .provisional, .ephemeral: state = "granted"
      case .denied: state = "denied"
      default: state = "prompt"
      }
      invoke.resolve(["state": state])
    }
  }

  @objc public func notificationState(_ invoke: Invoke) {
    resolveState(invoke)
  }

  @objc public func requestNotifications(_ invoke: Invoke) {
    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in
      self.resolveState(invoke)
    }
  }

  @objc public func notificationTarget(_ invoke: Invoke) {
    TokenWaiter.shared.wait(seconds: 10) { result in
      switch result {
      case .success(let token): invoke.resolve(["token": token])
      case .failure(let error): invoke.reject(error.localizedDescription)
      }
    }
    DispatchQueue.main.async {
      UIApplication.shared.registerForRemoteNotifications()
    }
  }

  @objc public func openSettings(_ invoke: Invoke) {
    DispatchQueue.main.async {
      if let url = URL(string: UIApplication.openSettingsURLString) {
        UIApplication.shared.open(url)
      }
      invoke.resolve()
    }
  }

  @objc public func keepAwake(_ invoke: Invoke) throws {
    let on = try invoke.parseArgs(AwakeArgs.self).on
    DispatchQueue.main.async {
      UIApplication.shared.isIdleTimerDisabled = on
      invoke.resolve()
    }
  }

  @objc public func share(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(ShareArgs.self)
    DispatchQueue.main.async {
      guard let view = self.manager.viewController else {
        invoke.reject("No window to share from.")
        return
      }
      var items: [Any] = [args.text]
      if let url = URL(string: args.url) {
        items.append(url)
      }
      let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
      // On the iPad the sheet is a popover, which needs a place to point at.
      sheet.popoverPresentationController?.sourceView = view.view
      sheet.popoverPresentationController?.sourceRect = CGRect(
        x: view.view.bounds.midX, y: view.view.bounds.midY, width: 0, height: 0)
      sheet.popoverPresentationController?.permittedArrowDirections = []
      view.present(sheet, animated: true)
      invoke.resolve()
    }
  }
}

/// Apple's push service gave no device token in time, so the lobby says notifications failed.
struct NoDeviceToken: LocalizedError {
  let seconds: Int
  var errorDescription: String? {
    "Apple's push service didn't answer within \(seconds) seconds."
  }
}

/// The device token for Apple's push service, which iOS hands only to the app's delegate. The
/// delegate is Tauri's, so its class gains the two methods that receive the token or the error.
final class TokenWaiter {
  static let shared = TokenWaiter()
  private var waiting: [UUID: (Result<String, Error>) -> Void] = [:]
  private var installed = false

  /// Answers with the token or the error, or with NoDeviceToken once `seconds` pass without
  /// either, since iOS may never answer: without a network, for one.
  func wait(seconds: Int, _ answer: @escaping (Result<String, Error>) -> Void) {
    DispatchQueue.main.async {
      let id = UUID()
      self.waiting[id] = answer
      DispatchQueue.main.asyncAfter(deadline: .now() + .seconds(seconds)) {
        self.waiting.removeValue(forKey: id)?(.failure(NoDeviceToken(seconds: seconds)))
      }
    }
  }

  private func answer(_ result: Result<String, Error>) {
    let answers = waiting.values
    waiting = [:]
    answers.forEach { $0(result) }
  }

  func install() {
    DispatchQueue.main.async {
      guard !self.installed, let delegate = UIApplication.shared.delegate else { return }
      self.installed = true
      let type: AnyClass = object_getClass(delegate)!
      let registered: @convention(block) (AnyObject, UIApplication, Data) -> Void = { _, _, token in
        TokenWaiter.shared.answer(.success(token.map { String(format: "%02x", $0) }.joined()))
      }
      let failed: @convention(block) (AnyObject, UIApplication, Error) -> Void = { _, _, error in
        TokenWaiter.shared.answer(.failure(error))
      }
      class_addMethod(
        type,
        #selector(UIApplicationDelegate.application(_:didRegisterForRemoteNotificationsWithDeviceToken:)),
        imp_implementationWithBlock(registered), "v@:@@")
      class_addMethod(
        type,
        #selector(UIApplicationDelegate.application(_:didFailToRegisterForRemoteNotificationsWithError:)),
        imp_implementationWithBlock(failed), "v@:@@")
    }
  }
}

@_cdecl("init_plugin_phone")
func initPlugin() -> Plugin {
  return PhonePlugin()
}
