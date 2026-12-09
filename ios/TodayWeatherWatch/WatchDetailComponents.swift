import SwiftUI
import TWWatch

/// Place header shared by W1, W2 and W3: location mode and the resolved place name.
struct WatchPlaceHeader: View {
    let session: WatchAppSession
    let placeName: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 4) {
                Image(systemName: iconName)
                    .font(.caption2)
                    .accessibilityHidden(true)
                Text(modeText)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
            Text(displayName)
                .font(.headline)
                .lineLimit(2)
        }
        .accessibilityElement(children: .combine)
    }

    private var iconName: String {
        if session.isSelectionRemoved { return "mappin.slash" }
        return session.selection.isCurrentLocation ? "location.fill" : "mappin.and.ellipse"
    }

    private var modeText: String {
        if session.isSelectionRemoved { return "삭제된 장소" }
        if session.showsPreviousLocationLabel { return "이전 위치" }
        return session.selection.isCurrentLocation ? "현재 위치" : "저장된 장소"
    }

    private var displayName: String {
        if let placeName, !placeName.isEmpty { return placeName }
        return session.selection.displayName
    }
}

/// W5 recovery card shown in place on W1, W2 and W3, so recovering keeps the metric being viewed.
/// States the actual place, and the source and reference time of `metric`'s own cached record (the
/// temperature observation on W1, the rain issue time on W2, the pollutant observation on W3), and
/// offers one primary action plus the applicable alternatives.
struct WatchRecoveryCard: View {
    let session: WatchAppSession
    let metric: WatchRecoveryMetric

    var body: some View {
        if let recovery = session.recovery(for: metric) {
            VStack(alignment: .leading, spacing: 6) {
                VStack(alignment: .leading, spacing: 4) {
                    Label(recovery.title, systemImage: iconName(recovery.kind))
                        .font(.footnote.weight(.semibold))
                    if let placeLine = recovery.placeLine {
                        Text(placeLine)
                            .font(.caption2.weight(.semibold))
                            .lineLimit(2)
                    }
                    if let sourceTimeLine = recovery.sourceTimeLine {
                        Text(sourceTimeLine)
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                    Text(recovery.detail)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                    if let guidance = recovery.guidance {
                        Text(guidance)
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(recovery.voiceOverText)

                actionButton(recovery.primaryAction, prominent: true)
                ForEach(recovery.secondaryActions, id: \.self) { action in
                    actionButton(action, prominent: false)
                }
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.thinMaterial, in: RoundedRectangle(cornerRadius: 12))
        }
    }

    @ViewBuilder
    private func actionButton(_ action: WatchRecoveryAction, prominent: Bool) -> some View {
        let button = Button {
            session.perform(action)
        } label: {
            if action == .retry && session.isRefreshing {
                HStack(spacing: 6) {
                    ProgressView()
                    Text("갱신 중")
                }
                .frame(maxWidth: .infinity)
            } else {
                Label(action.title, systemImage: iconName(action))
                    .frame(maxWidth: .infinity)
            }
        }
        .font(.caption2)
        .disabled(action == .retry && session.isRefreshing)

        if prominent {
            button.buttonStyle(.borderedProminent)
        } else {
            button.buttonStyle(.bordered)
        }
    }

    private func iconName(_ action: WatchRecoveryAction) -> String {
        switch action {
        case .retry: "arrow.clockwise"
        case .choosePlace: "list.bullet"
        case .useCurrentLocation: "location.fill"
        }
    }

    private func iconName(_ kind: WatchRecoveryKind) -> String {
        switch kind {
        case .placeRemoved: "mappin.slash"
        case .locationDenied, .locationRestricted, .locationServicesDisabled, .locationAuthorizationTimedOut:
            "location.slash"
        case .locationNoFix: "location.magnifyingglass"
        case .offlineCached: "tray.full"
        case .offlineOutOfCoverage: "calendar.badge.clock"
        case .offlineExpired: "clock.arrow.circlepath"
        case .offlineNoCache: "wifi.slash"
        case .unconfiguredServer: "exclamationmark.triangle"
        }
    }
}

/// Refresh and place rows at the end of W2/W3 when no recovery card already offers them.
struct WatchRefreshRow: View {
    let session: WatchAppSession

    var body: some View {
        VStack(spacing: 6) {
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

            Button {
                session.perform(.choosePlace)
            } label: {
                Label("장소 선택", systemImage: "list.bullet")
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }
}
