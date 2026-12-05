import SwiftUI
import TWWatch

/// Place header shared by W2 and W3: location mode and the resolved place name.
struct WatchPlaceHeader: View {
    let session: WatchAppSession
    let placeName: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 4) {
                Image(systemName: session.selection.isCurrentLocation ? "location.fill" : "mappin.and.ellipse")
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

    private var modeText: String {
        if session.showsPreviousLocationLabel { return "이전 위치" }
        return session.selection.isCurrentLocation ? "현재 위치" : "저장된 장소"
    }

    private var displayName: String {
        if let placeName, !placeName.isEmpty { return placeName }
        return session.selection.displayName
    }
}

/// Failure banner with a refresh action, shown on W2/W3 while the last refresh failed.
struct WatchRecoveryBanner: View {
    let session: WatchAppSession

    var body: some View {
        if let failure = session.failure {
            VStack(alignment: .leading, spacing: 6) {
                Label(failure.title, systemImage: "exclamationmark.triangle")
                    .font(.footnote.weight(.semibold))
                Text(failure.detail)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                refreshButton
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.thinMaterial, in: RoundedRectangle(cornerRadius: 12))
        }
    }

    private var refreshButton: some View {
        Button {
            Task { await session.refresh() }
        } label: {
            if session.isRefreshing {
                HStack(spacing: 6) {
                    ProgressView()
                    Text("갱신 중")
                }
            } else {
                Label("다시 시도", systemImage: "arrow.clockwise")
            }
        }
        .disabled(session.isRefreshing)
        .font(.caption2)
    }
}

/// Refresh row at the end of W2/W3 when no failure banner already offers one.
struct WatchRefreshRow: View {
    let session: WatchAppSession

    var body: some View {
        Button {
            Task { await session.refresh() }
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
