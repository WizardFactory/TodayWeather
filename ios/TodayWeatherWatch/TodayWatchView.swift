import SwiftUI
import TWWatch

/// W1 Today screen (entry from Watch launcher or F1 complication tap).
struct TodayWatchView: View {
    @Environment(\.scenePhase) private var scenePhase
    @Bindable var model: TodayWatchModel

    var body: some View {
        NavigationStack(path: $model.navigationPath) {
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    headerSection
                    primaryReadingSection
                    if let failure = model.failure {
                        recoverySection(failure)
                    }
                    navigationRowsSection
                }
                .padding(.horizontal, 4)
            }
            .navigationTitle("오늘날씨")
            .navigationDestination(for: WatchAppDestination.self) { destination in
                switch destination {
                case .rain:
                    WatchSlicePlaceholderView(
                        title: "강수",
                        subtitle: "시간대별 강수 확률 (W2)은 다음 단계에서 제공됩니다."
                    )
                case .air:
                    WatchSlicePlaceholderView(
                        title: "대기질",
                        subtitle: "초미세먼지·미세먼지 상세 (W3)는 다음 단계에서 제공됩니다."
                    )
                }
            }
            .navigationDestination(isPresented: $model.showPlaces) {
                WatchPlacesView(model: model)
            }
            .task {
                await model.startIfNeeded()
            }
            .onChange(of: scenePhase) { _, newPhase in
                if newPhase == .active {
                    model.handleScenePhaseActive()
                }
            }
        }
    }

    private var headerSection: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 4) {
                Image(systemName: model.selection.isCurrentLocation ? "location.fill" : "mappin.and.ellipse")
                    .font(.caption2)
                    .accessibilityHidden(true)
                Text(model.showsPreviousLocationLabel ? "이전 위치" : (model.selection.isCurrentLocation ? "현재 위치" : "저장된 장소"))
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
            Text(displayPlaceName)
                .font(.headline)
                .lineLimit(2)
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private var primaryReadingSection: some View {
        if model.isInitialLoading {
            VStack(spacing: 8) {
                ProgressView()
                Text("날씨 불러오는 중")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 12)
        } else if let presentation = model.presentation {
            VStack(alignment: .leading, spacing: 6) {
                if presentation.freshness == .expired {
                    Label("갱신 필요", systemImage: "arrow.clockwise")
                        .font(.title3.weight(.semibold))
                    Text(presentation.detailObservationTimeText)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                } else {
                    if let temp = presentation.detailTemperatureText {
                        Text(temp)
                            .font(.system(.largeTitle, design: .rounded).weight(.semibold))
                            .minimumScaleFactor(0.75)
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
        } else if model.failure == nil {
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

    private func recoverySection(_ failure: WatchAppFailureState) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Label(failure.title, systemImage: "exclamationmark.triangle")
                .font(.footnote.weight(.semibold))
            Text(failure.detail)
                .font(.caption2)
                .foregroundStyle(.secondary)
            HStack(spacing: 6) {
                Button("다시 시도") {
                    Task { await model.refresh() }
                }
                .buttonStyle(.borderedProminent)
                .font(.caption2)

                Button("장소 선택") {
                    model.showPlaces = true
                }
                .buttonStyle(.bordered)
                .font(.caption2)
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.thinMaterial, in: RoundedRectangle(cornerRadius: 12))
    }

    private var navigationRowsSection: some View {
        VStack(spacing: 6) {
            NavigationLink(value: WatchAppDestination.rain) {
                Label("강수 예보", systemImage: "cloud.rain")
                    .frame(maxWidth: .infinity, alignment: .leading)
            }

            NavigationLink(value: WatchAppDestination.air) {
                Label("미세먼지", systemImage: "aqi.medium")
                    .frame(maxWidth: .infinity, alignment: .leading)
            }

            Button {
                model.showPlaces = true
            } label: {
                Label("장소 선택", systemImage: "list.bullet")
                    .frame(maxWidth: .infinity, alignment: .leading)
            }

            Button {
                Task { await model.refresh() }
            } label: {
                if model.isRefreshing {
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
            .disabled(model.isRefreshing)
        }
    }

    private var displayPlaceName: String {
        if let name = model.snapshot?.resolvedName, !name.isEmpty {
            return name
        }
        return model.selection.displayName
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

/// W4 Place selector allowing switch between Current Location and synced saved places.
private struct WatchPlacesView: View {
    @Bindable var model: TodayWatchModel

    var body: some View {
        List {
            if let notice = model.unknownPlaceNotice {
                Section {
                    Label(notice, systemImage: "exclamationmark.circle")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
            }

            Section {
                Button {
                    model.selectPlace(.currentLocation)
                } label: {
                    HStack {
                        Label("현재 위치", systemImage: "location.fill")
                        Spacer()
                        if model.selection.isCurrentLocation {
                            Image(systemName: "checkmark")
                                .accessibilityLabel("선택됨")
                        }
                    }
                }
            }

            Section("저장된 장소") {
                if model.savedPlaces.isEmpty {
                    Text("동기화된 장소가 없습니다. 현재 위치를 사용하거나 iPhone 오늘날씨에서 장소를 동기화하세요.")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(model.savedPlaces, id: \.id) { place in
                        Button {
                            model.selectPlace(place.selection)
                        } label: {
                            HStack {
                                Text(place.name)
                                Spacer()
                                if model.selection.id == place.id {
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
}

private struct WatchSlicePlaceholderView: View {
    let title: String
    let subtitle: String

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(.headline)
            Text(subtitle)
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
        .padding()
        .navigationTitle(title)
    }
}
