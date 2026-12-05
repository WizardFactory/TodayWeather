import SwiftUI
import TWWatch

/// W2 hourly rain: probability by forecast interval for the next six hours in the place's time zone.
/// Keeps irregular source spacing, shows uncovered spans as 예보 범위 밖 and distinguishes 0% from 자료 없음.
struct WatchRainView: View {
    let session: WatchAppSession
    let focusedIntervalID: String?

    private var presentation: WatchRainPresentation? {
        session.rainPresentation(focusedIntervalID: focusedIntervalID)
    }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    WatchPlaceHeader(session: session, placeName: presentation?.placeName)
                    WatchRecoveryCard(session: session, metric: .rain)
                    content
                    if session.recovery(for: .rain) == nil {
                        WatchRefreshRow(session: session)
                    }
                }
                .padding(.horizontal, 4)
            }
            .onAppear { scrollToFocus(proxy) }
            .onChange(of: presentation?.focusedSlotID) { _, _ in scrollToFocus(proxy) }
        }
        .navigationTitle("시간별 강수")
    }

    @ViewBuilder
    private var content: some View {
        if let presentation {
            Text("\(presentation.windowText) · \(presentation.detailIssueTimeText)")
                .font(.caption2)
                .foregroundStyle(.secondary)
            if presentation.status == .normal {
                VStack(spacing: 4) {
                    ForEach(presentation.slots) { slot in
                        WatchRainRow(slot: slot)
                            .id(slot.id)
                    }
                }
            } else {
                statusCard(presentation)
            }
        } else if session.isInitialLoading {
            HStack(spacing: 6) {
                ProgressView()
                Text("날씨 불러오는 중")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        } else {
            Text("강수 자료 없음")
                .font(.headline)
        }
    }

    private func statusCard(_ presentation: WatchRainPresentation) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Label(presentation.rectangularPrimary, systemImage: statusIcon(presentation.status))
                .font(.headline)
            Text(statusDetail(presentation.status))
                .font(.caption2)
                .foregroundStyle(.secondary)
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12))
        .accessibilityElement(children: .combine)
        .accessibilityLabel(presentation.detailVoiceOverText)
    }

    private func statusIcon(_ status: WatchRainStatus) -> String {
        switch status {
        case .expired: "arrow.clockwise"
        case .outOfCoverage: "questionmark.circle"
        case .empty, .normal: "cloud"
        }
    }

    private func statusDetail(_ status: WatchRainStatus) -> String {
        switch status {
        case .expired: "강수 예보가 만료되었습니다. 다시 시도하세요."
        case .outOfCoverage: "다음 6시간은 받은 예보의 범위 밖입니다."
        case .empty, .normal: "강수 예보를 받지 못했습니다. 비가 오지 않는다는 뜻은 아닙니다."
        }
    }

    private func scrollToFocus(_ proxy: ScrollViewProxy) {
        guard let target = presentation?.focusedSlotID else { return }
        proxy.scrollTo(target, anchor: .center)
    }
}

private struct WatchRainRow: View {
    let slot: WatchRainSlot

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: slot.isFocused ? "arrowtriangle.right.fill" : "circle.fill")
                .font(.system(size: slot.isFocused ? 9 : 4))
                .foregroundStyle(slot.isFocused ? Color.accentColor : Color.secondary)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 0) {
                Text(slot.timeLabel)
                    .font(.footnote.monospacedDigit())
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
                if let aggregation = slot.aggregationText {
                    Text(aggregation)
                        .font(.caption2.monospacedDigit())
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                }
                // Shown only when the listed rows come from different (or unknown) issue times.
                if let issue = slot.issueText {
                    Text(issue)
                        .font(.caption2.monospacedDigit())
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                }
            }
            Spacer(minLength: 4)
            if slot.kind == .outOfCoverage {
                Image(systemName: "questionmark.circle")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .accessibilityHidden(true)
            }
            Text(slot.valueText)
                .font(slot.isFocused ? .footnote.weight(.bold) : .footnote)
                .foregroundStyle(slot.kind == .outOfCoverage || slot.kind == .unavailable ? .secondary : .primary)
                .lineLimit(1)
                .minimumScaleFactor(0.75)
        }
        .padding(.vertical, 4)
        .padding(.horizontal, 6)
        .background(
            RoundedRectangle(cornerRadius: 8)
                .strokeBorder(slot.isFocused ? Color.accentColor : Color.clear, lineWidth: 1.5)
        )
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(slot.isFocused ? "\(slot.voiceOverText), 선택한 구간" : slot.voiceOverText)
    }
}
