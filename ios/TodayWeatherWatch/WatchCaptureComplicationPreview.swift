#if DEBUG
import Foundation
import SwiftUI
import TWWatch

/// Debug builds only: Release and TestFlight builds do not compile this file (#3340).
///
/// Renders production `WatchDepartureFormatter`, `WatchRainFormatter` and `WatchAirFormatter`
/// values, copy and SF Symbols inside illustrative dark Modular-style slots using the cached local
/// `fixture_server.py` snapshots in `WatchSnapshotStore.shared`. Explanatory headers, slot names,
/// tap hints and the sample removed-place card are manual-preview chrome only (separate from the
/// live WidgetKit extension, where `WatchDepartureComplicationView` uses `ViewThatFits`,
/// `WatchPlaceRemovedComplication` renders removed places, and actual colors/wrapping vary by
/// watch face and tint).
struct WatchCaptureComplicationPreviewView: View {
    let mode: WatchCaptureComplicationMode

    @State private var kmaSnapshot: WatchWeatherSnapshot?
    @State private var londonSnapshot: WatchWeatherSnapshot?
    @State private var referenceNow = Date()

    private let store = WatchSnapshotStore.shared

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            VStack(alignment: .leading, spacing: 5) {
                headerView
                contentView
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 6)
            .padding(.top, 2)
            .padding(.bottom, 4)
        }
        .task {
            await loadSnapshots()
        }
    }

    private var headerView: some View {
        Text(headerTitle)
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(Color.cyan)
            .lineLimit(1)
            .minimumScaleFactor(0.8)
    }

    private var headerTitle: String {
        switch mode {
        case .f1Departure: "기온 · 어제 비교"
        case .f2Rain: "시간별 강수"
        case .f3Air: "대기질 (PM2.5 · PM10)"
        case .staleExpired: "이전 관측 · 만료"
        case .unknownRemoved: "시각 미상 · 삭제됨"
        }
    }

    @ViewBuilder
    private var contentView: some View {
        switch mode {
        case .f1Departure:
            f1DeparturePreview
        case .f2Rain:
            f2RainPreview
        case .f3Air:
            f3AirPreview
        case .staleExpired:
            staleExpiredPreview
        case .unknownRemoved:
            unknownRemovedPreview
        }
    }

    // MARK: - 1. F1 Departure (rectangular + circular, normal)

    @ViewBuilder
    private var f1DeparturePreview: some View {
        if let snapshot = kmaSnapshot {
            let evalNow = normalReferenceTime(observedAt: snapshot.departure.temperatureObservedAt)
            let presentation = WatchDepartureFormatter.format(snapshot: snapshot, now: evalNow)
            VStack(alignment: .leading, spacing: 6) {
                slotCaption("넓은 직사각형 칸")
                rectangularSlot {
                    departureRectangular(presentation)
                }
                HStack(spacing: 8) {
                    circularSlot(diameter: 54) {
                        departureCircular(presentation)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text("원형 칸")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(.primary)
                        Text("기온 + 어제 대비")
                            .font(.system(size: 10))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                        Text("탭 → 오늘 화면")
                            .font(.system(size: 10))
                            .foregroundStyle(Color.cyan)
                            .lineLimit(1)
                    }
                    Spacer(minLength: 0)
                }
            }
        } else {
            loadingView
        }
    }

    // MARK: - 2. F2 Rain (rectangular only + circular unsupported notice)

    @ViewBuilder
    private var f2RainPreview: some View {
        if let snapshot = kmaSnapshot {
            let presentation = WatchRainFormatter.format(
                snapshot: snapshot,
                now: referenceNow,
                fromPersistedCache: true
            )
            VStack(alignment: .leading, spacing: 6) {
                slotCaption("넓은 직사각형 칸 전용")
                rectangularSlot {
                    rainRectangular(presentation)
                }
                HStack(spacing: 8) {
                    ZStack {
                        Circle()
                            .stroke(style: StrokeStyle(lineWidth: 1.2, dash: [3, 3]))
                            .foregroundStyle(Color.white.opacity(0.35))
                            .frame(width: 50, height: 50)
                        VStack(spacing: 1) {
                            Image(systemName: "slash.circle")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            Text("미지원")
                                .font(.system(size: 9, weight: .semibold))
                                .foregroundStyle(.secondary)
                        }
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text("원형 칸 미지원")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(.primary)
                        Text("넓은 칸에서만 선택")
                            .font(.system(size: 10))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                        Text("탭 → 시간별 강수")
                            .font(.system(size: 10))
                            .foregroundStyle(Color.cyan)
                            .lineLimit(1)
                    }
                    Spacer(minLength: 0)
                }
            }
        } else {
            loadingView
        }
    }

    // MARK: - 3. F3 Air (PM2.5 default & PM10 option, rectangular + circular)

    @ViewBuilder
    private var f3AirPreview: some View {
        if let snapshot = kmaSnapshot {
            let evalNow = normalReferenceTime(observedAt: snapshot.air?.pm25?.observedAt)
            let pm25 = WatchAirFormatter.format(snapshot: snapshot, primaryPollutant: .pm25, now: evalNow)
            let pm10 = WatchAirFormatter.format(snapshot: snapshot, primaryPollutant: .pm10, now: evalNow)
            VStack(alignment: .leading, spacing: 4) {
                rectangularSlot(verticalPadding: 5) {
                    airRectangular(pm25)
                }
                rectangularSlot(verticalPadding: 5) {
                    airRectangular(pm10)
                }
                HStack(spacing: 10) {
                    Spacer(minLength: 0)
                    VStack(spacing: 2) {
                        circularSlot(diameter: 46) {
                            airCircular(pm25)
                        }
                        Text("PM2.5 기본")
                            .font(.system(size: 9))
                            .foregroundStyle(.secondary)
                    }
                    VStack(spacing: 2) {
                        circularSlot(diameter: 46) {
                            airCircular(pm10)
                        }
                        Text("PM10 선택")
                            .font(.system(size: 9))
                            .foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 0)
                }
            }
        } else {
            loadingView
        }
    }

    // MARK: - 4. Freshness states: Dated (>1h..3h) vs Expired (>3h)

    @ViewBuilder
    private var staleExpiredPreview: some View {
        if let snapshot = kmaSnapshot {
            let anchor = snapshot.departure.temperatureObservedAt ?? snapshot.fetchedAt
            let dated = WatchDepartureFormatter.format(
                snapshot: snapshot,
                now: anchor.addingTimeInterval(2 * 3_600)
            )
            let expired = WatchDepartureFormatter.format(
                snapshot: snapshot,
                now: anchor.addingTimeInterval(4 * 3_600)
            )
            VStack(alignment: .leading, spacing: 3) {
                slotCaption("이전 관측 (1시간 초과–3시간)")
                rectangularSlot(verticalPadding: 4) {
                    departureRectangular(dated, compact: true)
                }
                slotCaption("만료 (3시간 초과)")
                rectangularSlot(verticalPadding: 4) {
                    departureRectangular(expired, compact: true)
                }
                HStack(spacing: 8) {
                    Spacer(minLength: 0)
                    HStack(spacing: 4) {
                        circularSlot(diameter: 36) {
                            departureCircular(dated)
                        }
                        Text("이전 관측")
                            .font(.system(size: 9.5, weight: .medium))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .fixedSize(horizontal: true, vertical: false)
                    }
                    HStack(spacing: 4) {
                        circularSlot(diameter: 36) {
                            departureCircular(expired)
                        }
                        Text("만료")
                            .font(.system(size: 9.5, weight: .medium))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .fixedSize(horizontal: true, vertical: false)
                    }
                    Spacer(minLength: 0)
                }
                .padding(.top, 1)
            }
        } else {
            loadingView
        }
    }

    // MARK: - 5. Overseas Unknown Observation Time (London) + Removed Place (광화문)

    @ViewBuilder
    private var unknownRemovedPreview: some View {
        if let london = londonSnapshot {
            let unknownPresentation = WatchDepartureFormatter.format(snapshot: london, now: referenceNow)
            VStack(alignment: .leading, spacing: 5) {
                slotCaption("해외 · 관측 시각 미상 (런던)")
                HStack(spacing: 5) {
                    rectangularSlot(verticalPadding: 5) {
                        departureRectangular(unknownPresentation, compact: true)
                    }
                    circularSlot(diameter: 44) {
                        departureCircular(unknownPresentation)
                    }
                }
                slotCaption("iPhone에서 삭제된 장소")
                HStack(spacing: 5) {
                    rectangularSlot(verticalPadding: 5) {
                        placeRemovedRectangular(placeName: "광화문")
                    }
                    circularSlot(diameter: 44) {
                        placeRemovedCircular()
                    }
                }
            }
        } else {
            loadingView
        }
    }

    // MARK: - Mirrored Complication Layouts

    private func departureRectangular(
        _ presentation: WatchDeparturePresentation,
        compact: Bool = false
    ) -> some View {
        VStack(alignment: .leading, spacing: 1.5) {
            if let secondary = presentation.rectangularSecondary {
                Text(secondary)
                    .font(.system(size: compact ? 9.5 : 10.5))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
            }
            HStack(alignment: .top, spacing: 4) {
                departureIcon(for: presentation)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(accentColor(for: presentation.freshness))
                    .padding(.top, 1)
                Text(presentation.rectangularPrimary)
                    .font(.system(size: compact ? 12 : 13, weight: .semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(2)
                    .minimumScaleFactor(0.75)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func departureCircular(_ presentation: WatchDeparturePresentation) -> some View {
        let compact = presentation.compactCircular
        return VStack(spacing: 0.5) {
            if compact.isRefreshIndicator {
                Image(systemName: presentation.freshness == .unknownTime ? "clock.badge.questionmark" : "arrow.clockwise")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(accentColor(for: presentation.freshness))
                Text(compact.value)
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
            } else {
                Text(compact.label)
                    .font(.system(size: 9))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                Text(compact.value)
                    .font(.system(size: 14, weight: .bold, design: .rounded))
                    .foregroundStyle(Color.cyan)
                    .lineLimit(1)
                    .minimumScaleFactor(0.65)
                if let delta = compact.deltaIndicator {
                    Text(delta)
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                        .minimumScaleFactor(0.65)
                }
            }
        }
    }

    private func departureIcon(for presentation: WatchDeparturePresentation) -> Image {
        switch presentation.freshness {
        case .expired:
            Image(systemName: "arrow.clockwise")
        case .unknownTime:
            Image(systemName: "clock.badge.questionmark")
        case .normal, .dated:
            switch presentation.comparisonDirection {
            case .warmer:
                Image(systemName: "arrow.up.right")
            case .colder:
                Image(systemName: "arrow.down.right")
            case .same:
                Image(systemName: "equal")
            case nil:
                Image(systemName: "thermometer.medium")
            }
        }
    }

    private func rainRectangular(_ presentation: WatchRainPresentation) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            if let secondary = presentation.rectangularSecondary {
                Text(secondary)
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
            }
            HStack(spacing: 4) {
                Image(systemName: rainIcon(for: presentation))
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Color.cyan)
                Text(presentation.rectangularPrimary)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(2)
                    .minimumScaleFactor(0.75)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func rainIcon(for presentation: WatchRainPresentation) -> String {
        switch presentation.status {
        case .normal where presentation.highlightedIntervalID == nil: "list.bullet"
        case .normal: "umbrella"
        case .empty: "cloud"
        case .outOfCoverage: "questionmark.circle"
        case .expired: "arrow.clockwise"
        }
    }

    private func airRectangular(_ presentation: WatchAirPresentation) -> some View {
        VStack(alignment: .leading, spacing: 1.5) {
            if let secondary = presentation.rectangularSecondary {
                Text(secondary)
                    .font(.system(size: 10.5))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
            }
            HStack(spacing: 4) {
                Image(systemName: airIcon(for: presentation))
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(accentColor(for: presentation.freshness))
                Text(presentation.rectangularPrimary)
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func airCircular(_ presentation: WatchAirPresentation) -> some View {
        let compact = presentation.compactCircular
        return VStack(spacing: 0.5) {
            Text(compact.label)
                .font(.system(size: 9))
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
            if compact.isRefreshIndicator {
                Image(systemName: presentation.freshness == .unknownTime ? "clock.badge.questionmark" : "arrow.clockwise")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(accentColor(for: presentation.freshness))
                Text(compact.value)
                    .font(.system(size: 10, weight: .semibold))
                    .lineLimit(1)
            } else {
                Text(compact.value)
                    .font(.system(size: 13.5, weight: .bold, design: .rounded))
                    .foregroundStyle(Color.cyan)
                    .lineLimit(1)
                    .minimumScaleFactor(0.55)
            }
        }
    }

    private func airIcon(for presentation: WatchAirPresentation) -> String {
        switch presentation.freshness {
        case .expired: "arrow.clockwise"
        case .unknownTime: "clock.badge.questionmark"
        case .normal, .dated: presentation.suppressesLiveValue ? "aqi.low" : "aqi.medium"
        }
    }

    private func placeRemovedRectangular(placeName: String) -> some View {
        VStack(alignment: .leading, spacing: 1.5) {
            Text("\(placeName) · 삭제됨")
                .font(.system(size: 10))
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .minimumScaleFactor(0.75)
            HStack(alignment: .top, spacing: 4) {
                Image(systemName: "mappin.slash")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Color.orange)
                    .padding(.top, 1)
                Text("장소 선택 필요")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(2)
                    .minimumScaleFactor(0.75)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func placeRemovedCircular() -> some View {
        VStack(spacing: 1) {
            Image(systemName: "mappin.slash")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(Color.orange)
            Text("장소")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(.primary)
                .lineLimit(1)
        }
    }

    // MARK: - Modular Slot Chrome & Helpers

    private func slotCaption(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 9.5, weight: .medium))
            .foregroundStyle(.secondary)
            .lineLimit(1)
            .minimumScaleFactor(0.8)
    }

    private func rectangularSlot<Content: View>(
        verticalPadding: CGFloat = 7,
        @ViewBuilder content: () -> Content
    ) -> some View {
        content()
            .padding(.horizontal, 8)
            .padding(.vertical, verticalPadding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(Color.white.opacity(0.14))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .stroke(Color.white.opacity(0.18), lineWidth: 0.75)
            )
    }

    private func circularSlot<Content: View>(
        diameter: CGFloat,
        @ViewBuilder content: () -> Content
    ) -> some View {
        ZStack {
            Circle()
                .fill(Color.white.opacity(0.14))
                .overlay(
                    Circle()
                        .stroke(Color.white.opacity(0.18), lineWidth: 0.75)
                )
            content()
                .padding(3)
        }
        .frame(width: diameter, height: diameter)
    }

    private func accentColor(for freshness: WatchFreshness) -> Color {
        switch freshness {
        case .normal: Color.cyan
        case .dated: Color.yellow
        case .expired, .unknownTime: Color.orange
        }
    }

    private var loadingView: some View {
        VStack(spacing: 6) {
            ProgressView()
            Text("미리보기 준비 중")
                .font(.caption2)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    /// Debug-preview helper: pins the normal-state preview within `WatchFreshness.normalMaxAge`
    /// even if a capture run occurs before :39 past the hour.
    private func normalReferenceTime(observedAt: Date?) -> Date {
        guard let observedAt else { return referenceNow }
        let age = referenceNow.timeIntervalSince(observedAt)
        if age >= 0, age <= WatchFreshness.normalMaxAge {
            return referenceNow
        }
        return observedAt.addingTimeInterval(39 * 60)
    }

    /// Debug-preview helper: reads the already-cached local fixture snapshots from
    /// `WatchSnapshotStore.shared`, falling back to refreshing the capture catalog's `capture-london`
    /// entry against the local `TWServerURL` if invoked standalone.
    private func loadSnapshots() async {
        referenceNow = Date()
        var loadedKMA = store.snapshot(for: WatchPlaceSelection.currentLocationID)
        var loadedLondon = store.snapshot(for: "capture-london")

        if loadedLondon == nil,
           let baseURL = WatchWeatherClient.serverURL(in: .main),
           let londonPlace = store.savedPlaces().first(where: { $0.id == "capture-london" }) {
            let coordinator = WatchRefreshCoordinator(
                client: WatchWeatherClient(baseURL: baseURL),
                store: store
            )
            loadedLondon = try? await coordinator.refresh(
                selection: londonPlace.selection,
                coordinate: londonPlace.selection.savedCoordinate,
                units: store.units()
            )
        }

        if loadedKMA == nil {
            loadedKMA = store.snapshot(for: WatchPlaceSelection.currentLocationID)
        }

        kmaSnapshot = loadedKMA
        londonSnapshot = loadedLondon
    }
}
#endif
