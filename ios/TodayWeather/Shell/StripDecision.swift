import TWDomain

/// The shell's one decision about the banner strip (#3261, #3383; specs/issue-3246.md BA-3 to BA-7): from what a body of
/// `ShellFrame` lays out, what the banner hears (`ShellBanner.place`) and the strip the reservation is asked for
/// (`StripReservation.target`).
///
/// One synchronous call, made outside SwiftUI's update with the latest body's inputs (`ShellWindowProbe`, from UIKit's
/// layout), decides everything; nothing it produces waits for another update to become final (CODEX-3387-6). It tells
/// the banner of the window's slot, reads back at once whether the banner wants a strip of that width (`wants`: the
/// no-fill history is the banner's), gives the reservation that one target, and tells the banner what became of the
/// strip, until nothing changes: a request the banner makes inside its report can fail inside it, the banner then wants
/// no strip of that width, and the strip is released in the same call.
///
/// The settled state follows from the inputs given, the banner's own state and the reservation's timing (a strip is
/// reserved or released only at a stable transition, BA-5), not from the bodies delivered before: a body superseded
/// before its layout need not arrive, and one settled again changes nothing. What the decision keeps is what was said
/// already: the last report (the banner hears a change once, and the report again after a withdrawal) and the last
/// target (asking the reservation again for the same strip while content scrolls would restart its quiet period).
///
/// A body whose menu measurement is another layout's (`Inputs.measured` false: the text size or the menu's width
/// changed and the new layout's height is still to come) gives no slot of its own: the reservation keeps what it has,
/// and the banner hears that no strip is laid out, so nothing is requested or shown from that body (CODEX-3387-3).
/// The banner hears of a reserved strip as laid out only from a body that lays it out (BA-3: a request waits for a
/// strip on screen); a release needs no layout and is told in the same call.
@MainActor
final class StripDecision {
    /// What one body of `ShellFrame` gives.
    struct Inputs: Equatable {
        var window: WindowSize
        /// The menu block's measured height, and whether the layout that measured it was made with what this body gives
        /// the menu (`ShellFrame.MenuMeasure`).
        var menuBlock: Double
        var measured: Bool
        /// BA-6: what hides the banner in the tab's own plan.
        var hidden: Bool
        /// That, or a page over the tabs (#3383).
        var covered: Bool
        /// The strip's width in this window and the adaptive banner's height for it.
        var stripWidth: Int
        var bannerHeight: Int
        /// The reserved strip as this body read it: the one it lays out.
        var reserved: Strip?
        /// The banner's `wanted` and `shown` as this body read them. The decision reads the banner itself; a change of
        /// either gives a new body, whose inputs arrive like any other's.
        var wanted: Bool
        var shown: Bool

        /// Whether a report made from `self` stands for `next` too: the same layout and the same cover. The banner's
        /// `wanted` and `shown` are its own answers, which the decision reads from it.
        func reportStands(for next: Inputs) -> Bool {
            var next = next
            next.wanted = wanted
            next.shown = shown
            return next == self
        }
    }

    /// A report to the banner, and the owner it went to.
    private struct Told: Equatable {
        var generation: Int
        var slot: Strip?
        var laid: Strip?
        var covered: Bool
    }

    /// The window geometry a plan belongs to (#3389): a change while an App Open ad covers the scene ends the hold so
    /// the new window's plan applies by BA-5 / BA-7.
    struct StripWindow: Hashable, Sendable {
        var window: WindowSize
        var menuBlock: Double
        var stripWidth: Int
        var bannerHeight: Int
    }

    /// More rounds than one call needs: the reservation changes at most once for a target, and the target changes
    /// again only when the banner stops wanting the width it was just told of.
    static let rounds = 6

    private var told: Told?
    /// The slot of the last body that had its own menu measurement.
    private var slot: Strip?
    /// The last target and window given, and the reservation they were given to (none yet: the first is always given).
    private var given: Strip?
    private var givenWindow: StripWindow?
    private weak var givenTo: StripReservation?

    func settle(_ inputs: Inputs, banner: ShellBanner?, reservation: StripReservation) {
        guard let banner else {
            // No banner in this window: no strip.
            told = nil
            slot = nil
            reservation.follow(nil)
            return give(nil, window: nil, to: reservation)
        }
        reservation.follow(banner.presentation)
        guard inputs.measured else {
            return tell(banner, slot: slot, laid: nil, covered: inputs.covered)
        }
        let height = inputs.bannerHeight
        let slot = BottomArea.plan(inputs.window, menuBlock: inputs.menuBlock, bannerHeight: { _ in height }, wanted: true,
                                   hidden: false, candidateWidth: inputs.stripWidth).slot
        self.slot = slot
        let stripWindow = StripWindow(window: inputs.window, menuBlock: inputs.menuBlock, stripWidth: inputs.stripWidth,
                                      bannerHeight: height)
        for _ in 0..<Self.rounds {
            let reserved = reservation.reserved
            // A strip this body does not lay out (reserved or released since it read the reservation) is not on screen.
            tell(banner, slot: slot, laid: inputs.reserved == reserved ? reserved : nil, covered: inputs.covered)
            give(banner.wants() && !inputs.hidden ? slot : nil, window: stripWindow, to: reservation)
            if reservation.reserved == reserved { return }
        }
    }

    /// The banner's last report no longer stands (CODEX-3387-8, #3394): another body's inputs arrived, the strip's
    /// quiet task changed `reserved` outside a body, the view left its window, or its scene left the foreground, and
    /// the layout that settles them is still to come. The banner hears it at once (`ShellBanner.withdraw`: nothing is
    /// decided in that call), and nothing is requested or shown on that report; the next settle, in an attached
    /// foreground-active layout, tells it again even when it is the same.
    func withdraw(_ banner: ShellBanner?) {
        told = nil
        banner?.withdraw()
    }

    private func tell(_ banner: ShellBanner, slot: Strip?, laid: Strip?, covered: Bool) {
        let report = Told(generation: banner.generation, slot: slot, laid: laid, covered: covered)
        guard report != told else { return }
        told = report
        banner.place(slot, laid, covered)
    }

    private func give(_ target: Strip?, window: StripWindow?, to reservation: StripReservation) {
        if givenTo === reservation, given == target, givenWindow == window { return }
        givenTo = reservation
        given = target
        givenWindow = window
        reservation.target(target, window: window)
    }
}
