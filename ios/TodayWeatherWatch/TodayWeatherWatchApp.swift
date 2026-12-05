import SwiftUI
import TWWatch

@main
struct TodayWeatherWatchApp: App {
    @State private var model = TodayWatchModel()

    var body: some Scene {
        WindowGroup {
            TodayWatchView(model: model)
                .onOpenURL { url in
                    model.handleURL(url)
                }
        }
    }
}
