import GoogleMobileAds
import os
import SwiftUI
import TWDomain
import UIKit

/// The AdMob banner (IN-15, #2964): the emi plugin's banner with `size: 'adaptive'` and `autoShow: false`, the
/// current-orientation anchored adaptive size for the inner width of the shell's banner strip (#3261), the unit of
/// `AdsSettings`. Each request applies
/// the #2945 rule to the live ATT status and TCF values: personalized only when allowed, otherwise `npa=1` with the
/// publisher first-party ID off. It reports `ad_lifecycle` request, loaded, failed and impression, and `ad_load_error`
/// with the SDK's numeric code only (the message can carry ad unit IDs). `BannerSlot` shows it.
@MainActor
@Observable
final class AdMobBanner: NSObject, BannerAdapter, BannerViewDelegate {
    /// The loaded or loading banner.
    private(set) var view: BannerView?

    @ObservationIgnored private let unitID: String
    @ObservationIgnored private let platform: any AdsPlatform
    @ObservationIgnored private let track: @MainActor (String, [String: AnalyticsValue]) -> Void
    @ObservationIgnored private let log = Logger(subsystem: "net.wizardfactory.todayweather", category: "admob")
    @ObservationIgnored private var onLoaded: (@MainActor () -> Void)?
    @ObservationIgnored private var onFailed: (@MainActor (BannerLoadFailure) -> Void)?
    /// App Open's entries (#3260, E-10): a click marks the next return of the app as a hand-off return, whether or not
    /// it left the app.
    @ObservationIgnored private let handoffs: AppOpenEntries?

    init(unitID: String, platform: any AdsPlatform, track: @escaping @MainActor (String, [String: AnalyticsValue]) -> Void,
         handoffs: AppOpenEntries? = nil) {
        self.unitID = unitID
        self.platform = platform
        self.track = track
        self.handoffs = handoffs
    }

    /// The anchored adaptive banner's height in whole points for a strip `width` points wide: the shell reserves the
    /// strip at this height before the request (#3261, BA-3).
    static func height(forWidth width: Int) -> Int {
        Int(currentOrientationAnchoredAdaptiveBanner(width: CGFloat(width)).size.height.rounded(.up))
    }

    /// A banner for the strip's inner width (#3261, BA-2); the strip's container gives it the view controller of the
    /// window it is in (`BannerHost`).
    func create(width: Int, onLoaded: @escaping @MainActor () -> Void,
                onFailed: @escaping @MainActor (BannerLoadFailure) -> Void) {
        destroy()
        let root = GoogleAdsPlatform.topViewController()
        let banner = BannerView(adSize: currentOrientationAnchoredAdaptiveBanner(width: CGFloat(width)))
        banner.adUnitID = unitID
        banner.rootViewController = root
        adopt(banner, onLoaded: onLoaded, onFailed: onFailed)
        lifecycle("request")
        banner.load(platform.makeRequest())
    }

    /// `banner` becomes the banner whose delegate calls count (hosted tests adopt one without loading it).
    func adopt(_ banner: BannerView, onLoaded: (@MainActor () -> Void)? = nil,
               onFailed: (@MainActor (BannerLoadFailure) -> Void)? = nil) {
        self.onLoaded = onLoaded
        self.onFailed = onFailed
        banner.delegate = self
        view = banner
    }

    func destroy() {
        onLoaded = nil
        onFailed = nil
        view?.delegate = nil
        view?.removeFromSuperview()
        view = nil
    }

    // The delegate's calls come on the main actor (`NS_SWIFT_UI_ACTOR`); a banner replaced since is ignored.

    func bannerViewDidReceiveAd(_ bannerView: BannerView) {
        guard bannerView === view else { return }
        lifecycle("loaded")
        let done = onLoaded
        onLoaded = nil
        onFailed = nil
        done?()
    }

    func bannerView(_ bannerView: BannerView, didFailToReceiveAdWithError error: any Error) {
        guard bannerView === view else { return }
        lifecycle("failed")
        let error = error as NSError
        let code = error.code
        let known = (0...999).contains(code)
        let text = known ? String(code) : "\"unavailable\""
        log.notice("""
            {"component":"admob","operation":"banner_load","cause":"load_failed","error_code":\(text, privacy: .public),"result":"failed"}
            """)
        if known { track("ad_load_error", ["ad_format": .text("banner"), "error_code": .number(Double(code))]) }
        let done = onFailed
        onLoaded = nil
        onFailed = nil
        done?(Self.classifyLoadFailure(error))
    }

    private static func classifyLoadFailure(_ error: NSError) -> BannerLoadFailure {
        guard error.domain == GADErrorDomain else { return .other }
        switch error.code {
        case RequestError.networkError.rawValue: return .network
        case RequestError.noFill.rawValue: return .noFill
        // Internal, timeout and other errors do not establish a retryable network failure.
        default: return .other
        }
    }

    func bannerViewDidRecordImpression(_ bannerView: BannerView) {
        guard bannerView === view else { return }
        lifecycle("impression")
    }

    func bannerViewDidRecordClick(_ bannerView: BannerView) {
        guard bannerView === view else { return }
        handoffs?.clickedThrough()
    }

    private func lifecycle(_ action: String) {
        log.notice("banner \(action, privacy: .public)")
        track("ad_lifecycle", ["action": .text(action), "ad_format": .text("banner")])
    }

    /// The banner's height in points (0 without a banner).
    var height: CGFloat { view?.adSize.size.height ?? 0 }
}

/// The banner in the shell's strip (#3261): the ad at its own size, centered in the box the strip reserved for it.
struct BannerSlot: View {
    let banner: AdMobBanner

    var body: some View {
        if let view = banner.view {
            BannerHost(view: view)
                .frame(width: view.adSize.size.width, height: view.adSize.size.height)
                .accessibilityIdentifier("admob-banner")
        }
    }
}

private struct BannerHost: UIViewRepresentable {
    let view: BannerView

    func makeUIView(context: Context) -> UIView {
        let container = Container()
        container.backgroundColor = .clear
        attach(to: container)
        return container
    }

    func updateUIView(_ container: UIView, context: Context) {
        attach(to: container)
    }

    /// CODEX-3211-6: the banner presents its full-screen content from the window it is in, which can differ from the key
    /// window when several iPad windows are open.
    private final class Container: UIView {
        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard let banner = subviews.first as? BannerView, var top = window?.rootViewController else { return }
            while let presented = top.presentedViewController { top = presented }
            banner.rootViewController = top
        }

        override func didAddSubview(_ subview: UIView) {
            super.didAddSubview(subview)
            if window != nil { didMoveToWindow() }
        }
    }

    private func attach(to container: UIView) {
        guard view.superview !== container else { return }
        container.subviews.forEach { $0.removeFromSuperview() }
        view.removeFromSuperview()
        view.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(view)
        NSLayoutConstraint.activate([
            view.centerXAnchor.constraint(equalTo: container.centerXAnchor),
            view.centerYAnchor.constraint(equalTo: container.centerYAnchor),
        ])
    }
}
