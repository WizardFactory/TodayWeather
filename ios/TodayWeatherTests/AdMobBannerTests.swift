import Foundation
import GoogleMobileAds
import Testing
import TWDomain
@testable import TodayWeather

extension HostedShellTests {
    @MainActor struct AdMobBannerTests {
        @Test func onlyGoogleNetworkErrorsAreRetryable() throws {
            let banner = AdMobBanner(unitID: AdsSettings.testBannerUnit, platform: AppOpenWiringTests.ReadyPlatform(),
                                     track: { _, _ in })
            let cases: [(String, Int, BannerLoadFailure)] = [
                (GADErrorDomain, RequestError.networkError.rawValue, .network),
                (GADErrorDomain, RequestError.noFill.rawValue, .noFill),
                (GADErrorDomain, RequestError.timeout.rawValue, .other),
                (GADErrorDomain, RequestError.internalError.rawValue, .other),
                (GADErrorDomain, 999, .other),
                ("mediation", RequestError.networkError.rawValue, .other),
                ("mediation", RequestError.noFill.rawValue, .other),
            ]
            for (domain, code, expected) in cases {
                let view = BannerView()
                var failures: [BannerLoadFailure] = []
                banner.adopt(view, onLoaded: { Issue.record("unexpected load") }, onFailed: { failures.append($0) })
                let delegate = try #require(view.delegate)
                let error = NSError(domain: domain, code: code)
                delegate.bannerView?(view, didFailToReceiveAdWithError: error)
                delegate.bannerView?(view, didFailToReceiveAdWithError: error)
                #expect(failures == [expected], "\(domain) \(code)")
                banner.destroy()
            }
        }

        @Test func refreshAndDestroyedViewCallbacksDoNotReportAnInitialFailure() throws {
            let banner = AdMobBanner(unitID: AdsSettings.testBannerUnit, platform: AppOpenWiringTests.ReadyPlatform(),
                                     track: { _, _ in })
            let view = BannerView()
            var loaded = 0
            let noFailure: @MainActor (BannerLoadFailure) -> Void = { Issue.record("unexpected initial failure: \($0)") }
            banner.adopt(view, onLoaded: { loaded += 1 }, onFailed: noFailure)
            let delegate = try #require(view.delegate)
            let error = NSError(domain: GADErrorDomain, code: RequestError.networkError.rawValue)
            delegate.bannerViewDidReceiveAd?(view)
            delegate.bannerView?(view, didFailToReceiveAdWithError: error)
            #expect(loaded == 1)

            let destroyed = BannerView()
            banner.adopt(destroyed, onLoaded: { Issue.record("destroyed view loaded") }, onFailed: noFailure)
            let destroyedDelegate = try #require(destroyed.delegate)
            banner.destroy()
            destroyedDelegate.bannerView?(destroyed, didFailToReceiveAdWithError: error)
            destroyedDelegate.bannerViewDidReceiveAd?(destroyed)
        }
    }
}
