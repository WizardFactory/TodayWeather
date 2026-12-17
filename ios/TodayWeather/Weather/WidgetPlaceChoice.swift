import SwiftUI

/// The choice after a widget tap whose place is gone (#3487): the enabled saved places, each opening as the tap asked,
/// and Close. The box follows the shell's Ionic popups (250 pt, white at 90 %, a 15 pt title over a 1 pt line).
struct WidgetPlaceChoice: View {
    struct Row: Identifiable, Equatable {
        /// The place's widget id (`WidgetSharing.id`).
        let id: String
        let label: String
    }

    let title: String
    let note: String
    let rows: [Row]
    let close: String
    /// The chosen row's id; nil for Close.
    let choose: (String?) -> Void

    var body: some View {
        VStack(spacing: 0) {
            Text(title).font(.system(size: 15, weight: .medium)).multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 10).padding(.top, 15)
            Color(white: 0.933).frame(height: 1).padding(.top, 15)
            Text(IonicPopupView.syllableBreaks(note)).font(.system(size: 14)).fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading).padding(10)
            ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                Button { choose(row.id) } label: {
                    Text(row.label).font(.system(size: 15)).lineLimit(2)
                        .frame(maxWidth: .infinity, minHeight: 45, alignment: .leading)
                        .padding(.horizontal, 16)
                        .background(index % 2 == 0 ? Color.black.opacity(0.05) : Color.clear)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("widget-place-choice-\(index)")
            }
            Button { choose(nil) } label: {
                Text(close).font(.system(size: 15, weight: .bold)).frame(maxWidth: .infinity, minHeight: 45)
                    .background(CssColor(0xF8F8F8).color).clipShape(RoundedRectangle(cornerRadius: 2))
            }
            .buttonStyle(.plain)
            .opacity(0.87)
            .padding(10)
            .accessibilityIdentifier("popup-button-0")
        }
        .foregroundStyle(.black)
        .frame(width: 250)
        .background(Color.white.opacity(0.9))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("popup")
    }
}
