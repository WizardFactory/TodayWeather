import SwiftUI
import TWWatch

@main
struct TodayWeatherWatchApp: App {
    @State private var model = TodayWatchModel()

    var body: some Scene {
        WindowGroup {
            TodayWatchView(session: model.session)
                .onOpenURL { url in
                    model.session.handleURL(url)
                }
        }
    }
}
