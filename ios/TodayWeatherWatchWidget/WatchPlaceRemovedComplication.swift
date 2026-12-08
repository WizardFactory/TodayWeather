import SwiftUI
import WidgetKit

/// F1/F2/F3 state when the phone catalog removed the Watch-selected saved place: no weather from the
/// removed place is shown as current, and the tap opens W4 (`todayweather-watch://places`).
struct WatchPlaceRemovedComplication: View {
    @Environment(\.widgetFamily) private var family
    let placeName: String

    var body: some View {
        Group {
            switch family {
            case .accessoryCircular:
                VStack(spacing: 1) {
                    Image(systemName: "mappin.slash")
                        .font(.caption.weight(.semibold))
                        .widgetAccentable()
                        .accessibilityHidden(true)
                    Text("장소")
                        .font(.caption2.weight(.semibold))
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                }
            default:
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(placeName) · 삭제됨")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                    Label("장소 선택 필요", systemImage: "mappin.slash")
                        .font(.headline)
                        .widgetAccentable()
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(placeName), 선택한 장소가 삭제됨, 장소 선택 필요.")
    }
}
