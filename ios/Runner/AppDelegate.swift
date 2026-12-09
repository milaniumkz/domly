import FirebaseCore
import FirebaseMessaging
import Flutter
import GoogleMaps
import UIKit
import UserNotifications
import workmanager_apple

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    WorkmanagerPlugin.setPluginRegistrantCallback { registry in
      GeneratedPluginRegistrant.register(with: registry)
      if let registrar = registry.registrar(forPlugin: "DomlyBackgroundPush") {
        AppDelegate.configurePushChannel(registrar.messenger())
      }
    }
    WorkmanagerPlugin.registerLaunchHandlers()
    if let mapsKey = Bundle.main.object(forInfoDictionaryKey: "GMSApiKey") as? String,
      !mapsKey.isEmpty
    {
      GMSServices.provideAPIKey(mapsKey)
    }

    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  override func application(
    _ application: UIApplication,
    didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
  ) {
    if FirebaseApp.app() != nil {
      Messaging.messaging().apnsToken = deviceToken
    }
    super.application(application, didRegisterForRemoteNotificationsWithDeviceToken: deviceToken)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    Self.configurePushChannel(engineBridge.applicationRegistrar.messenger())
  }

  private static func configurePushChannel(_ messenger: FlutterBinaryMessenger) {
    let channel = FlutterMethodChannel(
      name: "domly/ios_push",
      binaryMessenger: messenger
    )
    channel.setMethodCallHandler { call, result in
      DispatchQueue.main.async {
        switch call.method {
        case "registerForRemoteNotifications":
          UIApplication.shared.registerForRemoteNotifications()
          result(nil)
        case "setBadgeCount":
          guard let count = call.arguments as? Int, count >= 0 else {
            result(FlutterError(code: "invalid_badge_count", message: nil, details: nil))
            return
          }
          if #available(iOS 16.0, *) {
            UNUserNotificationCenter.current().setBadgeCount(count) { error in
              DispatchQueue.main.async {
                if let error = error {
                  result(FlutterError(code: "badge_update_failed", message: error.localizedDescription, details: nil))
                } else {
                  result(nil)
                }
              }
            }
          } else {
            UIApplication.shared.applicationIconBadgeNumber = count
            result(nil)
          }
        default:
          result(FlutterMethodNotImplemented)
        }
      }
    }
  }
}
