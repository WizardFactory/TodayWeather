import Foundation
import GoogleMobileAds
import os
import TWDomain
import UIKit

/// App Open's SDK side (#3260): the Google Mobile Ads App Open ad, the scenes that present it, the hand-offs the app
/// starts and the window that reports deliberate interactions. The rules and the owner live in `TWDomain`
/// (`AppOpenService`); `Monetization` holds the app's one owner.

/// A creative a scene presents over its top view controller.
@MainActor
protocol SceneAppOpenCreative: AppOpenCreative {
    /// Shows the ad over `root`; a throw (the SDK refuses `root`) is a presentation error.
    func present(from root: UIViewController, events: any AppOpenEvents) throws
}

/// Google's App Open ad, loaded with the request rule of `AdsPlatform.makeRequest()` and shown once.
@MainActor
final class GoogleAppOpenCreative: NSObject, SceneAppOpenCreative, FullScreenContentDelegate {
    private let ad: AppOpenAd
    private var events: (any AppOpenEvents)?
    /// Held while the ad is presented, so its delegate outlives the coordinator dropping the loaded ad.
    private var presentation: GoogleAppOpenCreative?

    init(ad: AppOpenAd) { self.ad = ad }

    func present(from root: UIViewController, events: any AppOpenEvents) throws {
        try ad.canPresent(from: root)
        self.events = events
        presentation = self
        ad.fullScreenContentDelegate = self
        ad.present(from: root)
    }

    // The delegate's calls come on the main actor (`NS_SWIFT_UI_ACTOR`).
    func adWillPresentFullScreenContent(_ ad: any FullScreenPresentingAd) { events?.showed() }
    func adDidRecordImpression(_ ad: any FullScreenPresentingAd) { events?.impression() }
    func adDidRecordClick(_ ad: any FullScreenPresentingAd) { events?.clicked() }

    func adDidDismissFullScreenContent(_ ad: any FullScreenPresentingAd) {
        events?.dismissed()
        presentation = nil
    }

    func ad(_ ad: any FullScreenPresentingAd, didFailToPresentFullScreenContentWithError error: any Error) {
        events?.failedToShow()
        presentation = nil
    }

    /// One load of `unitID` with the request `makeRequest` gives now (nil: no platform, no request). The SDK's request
    /// starts only if the owner still wants this load with every gate open at that moment (CODEX-3267-1); otherwise none
    /// starts and nothing is reported.
    static func request(unitID: String, makeRequest: @escaping @MainActor () -> Request?,
                        load: @escaping @MainActor (String, Request) async throws -> AppOpenAd = { unit, request in
                            try await AppOpenAd.load(with: unit, request: request)
                        }) -> AppOpenRequest {
        { stillWanted, loaded, failed in
            Task { @MainActor in
                guard stillWanted() else { return }
                guard let request = makeRequest() else { return failed(-1) }
                do {
                    let ad = try await load(unitID, request)
                    loaded(GoogleAppOpenCreative(ad: ad))
                } catch {
                    failed((error as NSError).code)
                }
            }
        }
    }
}

/// A scene as App Open's presenter while it is foreground-active. It holds its view controller source weakly: the owner
/// may keep its token after the scene is gone, never the scene.
@MainActor
final class ScenePresenter: AppOpenPresenter {
    struct NoRoot: Error {}

    let token: String
    private let root: @MainActor () -> UIViewController?
    private let log = Logger(subsystem: "net.wizardfactory.todayweather", category: "admob")

    /// `root`: the view controller the ad presents over, read at the present call.
    init(token: String, root: @escaping @MainActor () -> UIViewController?) {
        self.token = token
        self.root = root
    }

    /// The scene's top view controller: its key window's root and what that presents.
    convenience init(scene: UIWindowScene) {
        self.init(token: scene.session.persistentIdentifier) { [weak scene] in
            guard let scene else { return nil }
            var top = (scene.keyWindow ?? scene.windows.first)?.rootViewController
            while let presented = top?.presentedViewController, !presented.isBeingDismissed { top = presented }
            return top
        }
    }

    func present(_ ad: any AppOpenCreative, events: any AppOpenEvents) throws {
        guard let creative = ad as? SceneAppOpenCreative, let root = root() else { throw NoRoot() }
        try creative.present(from: root, events: events)
    }

    func presenting() { log.notice("app_open presenting over its scene") }

    func ended(failed: Bool) { log.notice("app_open ended in its scene failed=\(failed, privacy: .public)") }
}

/// The scene sessions App Open's hand-off marks name (CODEX-3267-8).
@MainActor
enum SceneTokens {
    /// The session of the scene `view` is in.
    static func of(_ view: UIView?) -> String? { view?.window?.windowScene?.session.persistentIdentifier }

}

/// The input the scenes' windows deliver (`InteractionWindow.delivery`): each deliberate interaction reaches App Open
/// (`onInteraction`), and the scene it happened in is kept as the scene the user acts in, which starts the action that
/// follows (a button's hand-off to the system, the privacy form). Actions run in the app's shared models, which hold no
/// view: the input event that triggered them names their window (CODEX-3267-8), never the key-window lookup.
@MainActor
final class InputScenes {
    static let shared = InputScenes(onInteraction: { Monetization.shared.userInteracted() })

    /// The scene session of the latest touch that began or key press; nil before any.
    private(set) var acting: String?
    private let onInteraction: @MainActor () -> Void

    init(onInteraction: @escaping @MainActor () -> Void) {
        self.onInteraction = onInteraction
    }

    /// A window of the scene `session` received an event of `type` (`began`: a touch began in it).
    func deliver(_ type: UIEvent.EventType, began: Bool, scene session: String?) {
        guard InteractionWindow.reports(type, began: began) else { return }
        if type != .scroll { acting = session }
        onInteraction()
    }
}

/// The hand-offs the app starts to the system (settings, the App Store, the browser, mail): the return is no App Open
/// entry (E-9), with the scene that started it (`from`). Each open is an operation of its own: a start that did not open
/// anything clears only its own mark (CODEX-3267-18).
@MainActor
enum HandOff {
    static func open(_ url: URL, from session: String?, entries: AppOpenEntries = Monetization.shared.appOpen.entries,
                     system: @escaping @MainActor (URL, @escaping @MainActor (Bool) -> Void) -> Void = { url, done in
                         UIApplication.shared.open(url) { opened in Task { @MainActor in done(opened) } }
                     }) {
        let operation = entries.expectReturn(session: session)
        system(url) { opened in
            if !opened { entries.cancelReturn(operation) }
        }
    }

    /// The system open of an action the user started in the scene of the latest input (`InputScenes.acting`).
    static func openFromInput(_ url: URL) {
        open(url, from: InputScenes.shared.acting)
    }
}

/// The window of a scene: each touch that begins, each key press and each pointer scroll is a deliberate interaction
/// for App Open (PR-4: the banner held for it returns; a cold launch's window ends), delivered with this window's scene
/// (`delivery`, `InputScenes`). VoiceOver activations reach the shell as tab changes (`Monetization.observeSelection`).
final class InteractionWindow: UIWindow {
    /// Where the input goes: the app's `InputScenes`; hosted tests give their own.
    var delivery: @MainActor (UIEvent.EventType, Bool, String?) -> Void = { type, began, scene in
        InputScenes.shared.deliver(type, began: began, scene: scene)
    }

    override func sendEvent(_ event: UIEvent) {
        delivery(event.type, event.allTouches?.contains { $0.phase == .began } == true,
                 windowScene?.session.persistentIdentifier)
        super.sendEvent(event)
    }

    /// An event of `type` is a deliberate interaction: a touch that `began`, a key press, a pointer scroll.
    static func reports(_ type: UIEvent.EventType, began: Bool) -> Bool {
        switch type {
        case .touches: began
        case .presses, .scroll: true
        default: false
        }
    }
}
