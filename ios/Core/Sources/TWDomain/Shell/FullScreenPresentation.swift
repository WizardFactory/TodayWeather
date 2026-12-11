import Foundation

/// A listener for a full-screen ad's presentation over a scene (`FullScreenPresentation`).
@MainActor
public protocol FullScreenPresentationListener: AnyObject {
    /// A presentation started: the ad covers the scene from now on.
    func presentationStarted()

    /// It ended, dismissed or failed: the ad no longer covers the scene.
    func presentationEnded()
}

/// A full-screen ad's presentation over a scene (App Open, #3260, #3389), as its owner delivers it: `presenting` now,
/// and each start and end to a listener, synchronously on the main actor when they happen (the presentation's
/// reservation, and its dismissal or failure), not through a later frame. Port of the Android `FullScreenPresentation`.
@MainActor
public protocol FullScreenPresentation: AnyObject {
    /// A full-screen ad is presented over this scene now.
    var presenting: Bool { get }

    func addListener(_ listener: any FullScreenPresentationListener)

    func removeListener(_ listener: any FullScreenPresentationListener)
}
