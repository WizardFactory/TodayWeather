import SwiftUI
import TWWatch

@main
struct TodayWeatherWatchApp: App {
    @State private var model = TodayWatchModel()

    var body: some Scene {
        WindowGroup {
            #if DEBUG
            if let mode = WatchCaptureLaunch.complicationMode() {
                WatchCaptureComplicationPreviewView(mode: mode)
            } else {
                todayWatchRoot
            }
            #else
            todayWatchRoot
            #endif
        }
    }

    private var todayWatchRoot: some View {
        TodayWatchView(session: model.session)
            .onOpenURL { url in
                model.session.handleURL(url)
            }
            #if DEBUG
            .onAppear {
                if let url = WatchCaptureLaunch.route() {
                    model.session.handleURL(url)
                }
            }
            #endif
    }
}
