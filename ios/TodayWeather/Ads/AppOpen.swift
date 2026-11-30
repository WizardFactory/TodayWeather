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

    /// One load of `unitID` with the request `makeRequest` gives now (nil: no platform, no request).
    static func request(unitID: String, makeRequest: @escaping @MainActor () -> Request?) -> AppOpenRequest {
        { loaded, failed in
            guard let request = makeRequest() else { return failed(-1) }
            Task { @MainActor in
                do {
                    let ad = try await AppOpenAd.load(with: unitID, request: request)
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

/// The hand-offs the app starts to the system (settings, the App Store, the browser, mail): the return is no App Open
/// entry (E-9). A start that did not open anything clears its mark.
@MainActor
enum HandOff {
    static func open(_ url: URL) {
        let entries = Monetization.shared.appOpen.entries
        entries.expectReturn()
        UIApplication.shared.open(url) { opened in
            guard !opened else { return }
            Task { @MainActor in entries.cancelReturn() }
        }
    }
}

/// The window of a scene: each touch that begins, each key press and each pointer scroll is a deliberate interaction
/// for App Open (PR-4: the banner held for it returns; a cold launch's window ends). VoiceOver activations reach the
/// shell as tab changes (`Monetization.observeSelection`).
final class InteractionWindow: UIWindow {
    override func sendEvent(_ event: UIEvent) {
        if Self.isInteraction(event) {
            MainActor.assumeIsolated { Monetization.shared.userInteracted() }
        }
        super.sendEvent(event)
    }

    static func isInteraction(_ event: UIEvent) -> Bool {
        switch event.type {
        case .touches: event.allTouches?.contains { $0.phase == .began } == true
        case .presses, .scroll: true
        default: false
        }
    }
}
