import XCTest
@testable import TWStorage

final class AssistantSavedPlaceTests: XCTestCase {
    func testLifetimeIdentityAcrossReorderRenameDuplicateAndRecreation() throws {
        let home = Place(currentPosition: false, disable: false, name: "Synthetic home",
                         location: .init(lat: 37, long: 127))
        let work = Place(currentPosition: false, disable: false, name: "Synthetic work",
                         location: .init(lat: 35, long: 129))
        var state = AppState(places: [home, work], migration: .init(source: "fixture", migratedAtMillis: 1, keys: [:]))
        XCTAssertNil(state.assistantSavedPlace(key: String(repeating: "0", count: 64)))
        state.restorePushPlaces()
        let key = try XCTUnwrap(state.pushPlaces?.first?.key)
        let id = AppState.assistantEntityID(for: key)
        XCTAssertEqual(state.assistantSavedPlace(key: id), home)
        XCTAssertNil(state.assistantSavedPlace(key: key))
        XCTAssertEqual(try AppStateStore.decode(AppStateStore.encode(state)).assistantSavedPlace(key: id), home)

        var reorder = state
        reorder.places = [work, home]
        XCTAssertNil(reorder.assistantSavedPlace(key: id))
        reorder.followPushPlaces(from: state)
        XCTAssertEqual(reorder.assistantSavedPlace(key: id), home)

        var rename = reorder
        rename.places[1].name = "Renamed"
        rename.followPushPlaces(from: reorder)
        XCTAssertNil(rename.assistantSavedPlace(key: id))

        var duplicate = reorder
        duplicate.places.append(home)
        duplicate.followPushPlaces(from: reorder)
        XCTAssertNil(duplicate.assistantSavedPlace(key: id))
        for row in try XCTUnwrap(duplicate.pushPlaces).suffix(2) {
            XCTAssertNil(duplicate.assistantSavedPlace(key: AppState.assistantEntityID(for: row.key)))
        }

        var deletion = reorder
        deletion.places.removeLast()
        deletion.followPushPlaces(from: reorder)
        var recreation = deletion
        recreation.places.append(home)
        recreation.followPushPlaces(from: deletion)
        XCTAssertNil(recreation.assistantSavedPlace(key: id))
    }
}
