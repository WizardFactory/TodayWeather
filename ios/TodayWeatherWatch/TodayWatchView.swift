import SwiftUI
import TWWatch

/// W1 Today screen (entry from Watch launcher or F1 complication tap).
struct TodayWatchView: View {
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Bindable var session: WatchAppSession

    var body: some View {
        NavigationStack(path: $session.navigationPath) {
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    WatchPlaceHeader(session: session, placeName: session.presentation?.placeName)
                    WatchRecoveryCard(session: session, metric: .departure)
                    primaryReadingSection
                    navigationRowsSection
                }
                .padding(.horizontal, 4)
            }
            .navigationTitle("오늘날씨")
            .navigationDestination(for: WatchAppDestination.self) { destination in
                switch destination {
                case .rain(let focusedIntervalID):
                    WatchRainView(session: session, focusedIntervalID: focusedIntervalID)
                case .air(let primaryPollutant):
                    WatchAirView(session: session, primaryPollutant: primaryPollutant)
                }
            }
            .navigationDestination(isPresented: $session.showPlaces) {
                WatchPlacesView(session: session)
            }
            .task {
                await session.startIfNeeded()
            }
            .onChange(of: scenePhase) { _, newPhase in
                if newPhase == .active {
                    session.handleScenePhaseActive()
                }
            }
        }
    }

    @ViewBuilder
    private var primaryReadingSection: some View {
        if session.isInitialLoading {
            VStack(spacing: 8) {
                ProgressView()
                Text("날씨 불러오는 중")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 12)
        } else if let presentation = session.presentation {
            VStack(alignment: .leading, spacing: 6) {
                if presentation.freshness == .expired {
                    Label("갱신 필요", systemImage: "arrow.clockwise")
                        .font(.title3.weight(.semibold))
                    Text(presentation.detailObservationTimeText)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                } else {
                    if let temp = presentation.detailTemperatureText {
                        if let skySymbol = presentation.detailSkySymbolName {
                            ViewThatFits(in: .horizontal) {
                                HStack(alignment: .center, spacing: 8) {
                                    Text(temp)
                                        .font(.system(.largeTitle, design: .rounded).weight(.semibold))
                                        .lineLimit(1)
                                        .fixedSize(horizontal: true, vertical: false)
                                    Spacer(minLength: 4)
                                    skyIconImage(skySymbol)
                                }
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(temp)
                                        .font(.system(.largeTitle, design: .rounded).weight(.semibold))
                                        .lineLimit(1)
                                        .minimumScaleFactor(0.75)
                                    skyIconImage(skySymbol)
                                }
                            }
                        } else {
                            Text(temp)
                                .font(.system(.largeTitle, design: .rounded).weight(.semibold))
                                .lineLimit(1)
                                .minimumScaleFactor(0.75)
                        }
                    } else {
                        Text("자료 없음")
                            .font(.title3.weight(.semibold))
                    }

                    if let comparison = presentation.detailComparisonText {
                        HStack(spacing: 4) {
                            comparisonIcon(presentation.comparisonDirection)
                            Text(comparison)
                                .font(.footnote)
                        }
                    }

                    Text(presentation.detailObservationTimeText)
                        .font(.caption2)
                        .foregroundStyle(.secondary)

                    if presentation.freshness == .unknownTime {
                        Label("관측 시각을 확인할 수 없어 페이스 현재 기온은 숨겨집니다.", systemImage: "clock.badge.questionmark")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                }

                if let range = presentation.detailRangeText {
                    Text(range)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12))
            .accessibilityElement(children: .combine)
            .accessibilityLabel(presentation.detailVoiceOverText)
        } else if session.recovery(for: .departure) == nil {
            VStack(alignment: .leading, spacing: 6) {
                Text("자료 없음")
                    .font(.headline)
                Text("현재 위치를 확인하거나 장소를 선택하세요.")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12))
        }
    }

    private var navigationRowsSection: some View {
        VStack(spacing: 6) {
            NavigationLink(value: WatchAppDestination.rain()) {
                Label("시간별 강수", systemImage: "cloud.rain")
                    .frame(maxWidth: .infinity, alignment: .leading)
            }

            NavigationLink(value: WatchAppDestination.air()) {
                Label("대기질", systemImage: "aqi.medium")
                    .frame(maxWidth: .infinity, alignment: .leading)
            }

            Button {
                session.showPlaces = true
            } label: {
                Label("장소 선택", systemImage: "list.bullet")
                    .frame(maxWidth: .infinity, alignment: .leading)
            }

            Button {
                session.perform(.retry)
            } label: {
                if session.isRefreshing {
                    HStack(spacing: 6) {
                        ProgressView()
                        Text("갱신 중")
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                } else {
                    Label("다시 시도", systemImage: "arrow.clockwise")
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .disabled(session.isRefreshing)
        }
    }

    private func skyIconImage(_ symbolName: String) -> some View {
        Image(systemName: symbolName)
            .symbolRenderingMode(.multicolor)
            .font(dynamicTypeSize.isAccessibilitySize ? .title3 : .title2)
            .accessibilityHidden(true)
    }

    @ViewBuilder
    private func comparisonIcon(_ direction: WatchTemperatureDirection?) -> some View {
        switch direction {
        case .warmer:
            Image(systemName: "arrow.up.right")
                .font(.caption2)
                .accessibilityHidden(true)
        case .colder:
            Image(systemName: "arrow.down.right")
                .font(.caption2)
                .accessibilityHidden(true)
        case .same:
            Image(systemName: "equal")
                .font(.caption2)
                .accessibilityHidden(true)
        case nil:
            EmptyView()
        }
    }
}

/// W4 place selector: 현재 위치 and the synced saved places, marking the active selection. A selected
/// place the phone removed is named explicitly and never marked active; an empty catalog explains how
/// to add places on the iPhone.
private struct WatchPlacesView: View {
    @Bindable var session: WatchAppSession

    var body: some View {
        List {
            if let notice = noticeText {
                Section {
                    Label(notice, systemImage: "exclamationmark.circle")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
            }

            Section {
                Button {
                    session.selectPlaceAndRefresh(.currentLocation)
                } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Label("현재 위치", systemImage: "location.fill")
                            if let locationNote {
                                Text(locationNote)
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                            }
                        }
                        Spacer()
                        if session.selection.isCurrentLocation {
                            Image(systemName: "checkmark")
                                .accessibilityLabel("선택됨")
                        }
                    }
                }
            }

            Section("저장된 장소") {
                if session.savedPlaces.isEmpty {
                    Text("동기화된 장소가 없습니다. 현재 위치를 사용하거나 iPhone 오늘날씨 앱에서 장소를 추가하세요.")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(session.savedPlaces, id: \.id) { place in
                        Button {
                            session.selectPlaceAndRefresh(place.selection)
                        } label: {
                            HStack {
                                Text(place.name)
                                Spacer()
                                if !session.isSelectionRemoved && session.selection.id == place.id {
                                    Image(systemName: "checkmark")
                                        .accessibilityLabel("선택됨")
                                }
                            }
                        }
                    }
                }
            }
        }
        .navigationTitle("장소 선택")
    }

    private var noticeText: String? {
        if let notice = session.unknownPlaceNotice { return notice }
        if session.isSelectionRemoved {
            return "선택한 장소 ‘\(session.selection.displayName)’이(가) iPhone 장소 목록에서 삭제되었습니다. 다른 장소를 선택하세요."
        }
        return nil
    }

    /// Explains a current-location failure beside the row that would retry it.
    private var locationNote: String? {
        guard session.selection.isCurrentLocation, let failure = session.failure else { return nil }
        switch failure {
        case .locationDenied, .locationRestricted, .locationServicesDisabled, .locationAuthorizationTimedOut, .locationNoFix:
            return failure.title
        case .networkUnavailable, .unconfiguredServer:
            return nil
        }
    }
}
