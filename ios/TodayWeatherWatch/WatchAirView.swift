import SwiftUI
import TWWatch

/// W3 air quality: PM2.5 and PM10 cards with the selected pollutant first. Each card shows its own
/// grade (in words), concentration, observation time and freshness; a missing pollutant never hides the other.
struct WatchAirView: View {
    let session: WatchAppSession
    let primaryPollutant: WatchPollutant

    private var presentation: WatchAirPresentation? {
        session.airPresentation(primaryPollutant: primaryPollutant)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                WatchPlaceHeader(session: session, placeName: presentation?.placeName)
                WatchRecoveryCard(session: session, metric: .air(primaryPollutant))
                content
                if session.recovery(for: .air(primaryPollutant)) == nil {
                    WatchRefreshRow(session: session)
                }
            }
            .padding(.horizontal, 4)
        }
        .navigationTitle("대기질")
    }

    @ViewBuilder
    private var content: some View {
        if let presentation {
            ForEach(presentation.orderedDetails) { detail in
                WatchAirCard(detail: detail)
            }
            if let metadata = metadataText(presentation) {
                Text(metadata)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        } else if session.isInitialLoading {
            HStack(spacing: 6) {
                ProgressView()
                Text("날씨 불러오는 중")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        } else {
            Text("대기질 자료 없음")
                .font(.headline)
        }
    }

    private func metadataText(_ presentation: WatchAirPresentation) -> String? {
        let parts = [presentation.stationText, presentation.sourceText, presentation.standardText].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}

private struct WatchAirCard: View {
    let detail: WatchAirPollutantDetail

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(detail.title)
                .font(.caption2)
                .foregroundStyle(.secondary)
            Text(detail.gradeText)
                .font(.title3.weight(.semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            if let concentration = detail.concentrationText {
                Text(concentration)
                    .font(.footnote.monospacedDigit())
            }
            HStack(spacing: 4) {
                if detail.freshnessLabel != nil {
                    Image(systemName: freshnessIcon)
                        .font(.caption2)
                        .accessibilityHidden(true)
                }
                Text(detail.observationTimeText)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(detail.voiceOverText)
    }

    private var freshnessIcon: String {
        switch detail.freshness {
        case .expired: "arrow.clockwise"
        case .unknownTime: "clock.badge.questionmark"
        case .dated, .normal: "clock"
        }
    }
}
