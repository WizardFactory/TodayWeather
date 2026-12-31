#if TW_WEATHER_ASSISTANT
import AppIntents
import Observation
import SwiftUI
import TWDomain
import UIKit

struct AssistantSnippet: View {
    let text: String
    let token: String?
    let preview: URL?
    let opensLatest: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(verbatim: text)
                .font(.callout)
            if let token {
                Button(intent: OpenAssistantDetailIntent(token: token)) {
                    Label("Assistant Show Details", systemImage: "arrow.up.right.square")
                }
            }
            if opensLatest {
                Button(intent: OpenLatestAssistantDetailIntent()) {
                    Label("Assistant Show Latest Details", systemImage: "arrow.up.right.square")
                }
            }
            if let preview {
                Link(destination: preview) {
                    Label("Assistant Public Preview", systemImage: "safari")
                }
            }
        }
        .padding()
    }
}

struct OpenAssistantDetailIntent: AppIntent {
    static let title: LocalizedStringResource = "Assistant Show Details"
    static let isDiscoverable = false
    static let openAppWhenRun = true
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication
    @Parameter(title: "Weather detail") var token: String

    init() {}
    init(token: String) { self.token = token }

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        if let detail = AssistantRuntime.shared.consumeDetail(token) {
            AssistantDetailPresentation.shared.show(detail)
            return .result(dialog: IntentDialog("Assistant Detail Opened"))
        }
        return .result(dialog: IntentDialog("Assistant Detail Expired"))
    }
}

struct OpenLatestAssistantDetailIntent: AppIntent {
    static let title: LocalizedStringResource = "Assistant Show Latest Details"
    static let openAppWhenRun = true
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        // UIKit can report inactive briefly while the foreground presentation is attaching.
        for _ in 0..<10 where UIApplication.shared.applicationState != .active {
            try await Task.sleep(for: .milliseconds(100))
        }
        guard let detail = AssistantRuntime.shared.consumeLatestPrivate() else {
            return .result(dialog: IntentDialog("Assistant Detail Expired"))
        }
        AssistantDetailPresentation.shared.show(detail)
        return .result(dialog: IntentDialog("Assistant Detail Opened"))
    }
}

@MainActor
@Observable
final class AssistantDetailPresentation {
    struct Preview: Identifiable {
        let id = UUID()
        let result: AssistantRuntime.PendingDetail
    }

    static let shared = AssistantDetailPresentation()
    var preview: Preview?

    func show(_ result: AssistantRuntime.PendingDetail) {
        preview = .init(result: result)
    }
}

struct AssistantSceneRoot<Content: View>: View {
    @State private var presentation = AssistantDetailPresentation.shared
    @Environment(\.scenePhase) private var scenePhase
    let content: Content

    var body: some View {
        content.sheet(item: $presentation.preview) { preview in
            TimelineView(.periodic(from: .now, by: 1)) { _ in
                if scenePhase == .active && AssistantRuntime.shared.validDetail(preview.result) {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 16) {
                            Text(verbatim: preview.result.title).font(.headline)
                            Text(verbatim: preview.result.text).textSelection(.disabled)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding()
                    }
                    .privacySensitive()
                } else {
                    Text("Assistant Detail Expired")
                }
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.protectedDataWillBecomeUnavailableNotification)) { _ in
            presentation.preview = nil
        }
    }
}
#endif
