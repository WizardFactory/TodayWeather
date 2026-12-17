import Foundation

/// The texts of the header search and the unsaved place (#3180, #3097), which the Cordova catalogs do not have: per
/// catalog code, the same wording as the Android app's `link_strings.xml`, English otherwise.
struct LinkTexts: Equatable {
    /// The star's label (`link_add_favorite`).
    let addFavorite: String
    /// The short notice after the star saved the place (`link_added_favorite`).
    let addedFavorite: String
    /// The search button's label (`header_search`).
    let search: String

    /// The title of the choice after a widget tap whose place is gone (#3487, `widget_entry_title`).
    var widgetTitle: String = "Open another place"
    /// The choice's note (`widget_entry_place_gone`).
    var widgetPlaceGone: String = "This widget's place is no longer in your saved places. Choose a place to open."
    /// The note with no enabled place (`widget_entry_no_place`); `%@` is the Locations tab's label.
    var widgetNoPlaceFormat: String = "Add a place or turn one on in %@ to open it from a widget."

    func widgetNoPlace(_ locations: String) -> String {
        widgetNoPlaceFormat.replacingOccurrences(of: "%@", with: locations)
    }

    static func of(_ catalog: String) -> LinkTexts {
        switch catalog {
        case "ko": LinkTexts(addFavorite: "즐겨찾기 추가", addedFavorite: "즐겨찾기에 추가했습니다", search: "지역 검색",
                             widgetTitle: "다른 장소 열기", widgetPlaceGone: "이 위젯의 장소가 저장된 장소에 없습니다. 열 장소를 선택하세요.",
                             widgetNoPlaceFormat: "위젯에서 열려면 %@에서 장소를 추가하거나 켜세요.")
        case "ja": LinkTexts(addFavorite: "お気に入りに追加", addedFavorite: "お気に入りに追加しました", search: "地域を検索",
                             widgetTitle: "別の地点を開く", widgetPlaceGone: "このウィジェットの地点は保存済みの地点にありません。開く地点を選択してください。",
                             widgetNoPlaceFormat: "ウィジェットから開くには、%@で地点を追加するか、オンにしてください。")
        case "de": LinkTexts(addFavorite: "Zu Favoriten hinzufügen", addedFavorite: "Zu den Favoriten hinzugefügt", search: "Orte suchen",
                             widgetTitle: "Anderen Ort öffnen",
                             widgetPlaceGone: "Der Ort dieses Widgets ist nicht mehr unter Ihren gespeicherten Orten. Wählen Sie einen Ort zum Öffnen.",
                             widgetNoPlaceFormat: "Fügen Sie unter %@ einen Ort hinzu oder schalten Sie einen ein, um ihn über ein Widget zu öffnen.")
        case "zh-CN": LinkTexts(addFavorite: "添加到收藏", addedFavorite: "已添加到收藏", search: "搜索地点",
                                widgetTitle: "打开其他地点", widgetPlaceGone: "此小组件的地点已不在已保存的地点中。请选择要打开的地点。",
                                widgetNoPlaceFormat: "请在%@中添加或开启一个地点，以便从小组件打开。")
        case "zh-TW": LinkTexts(addFavorite: "加入收藏", addedFavorite: "已加入收藏", search: "搜尋地點",
                                widgetTitle: "開啟其他地點", widgetPlaceGone: "此小工具的地點已不在已儲存的地點中。請選擇要開啟的地點。",
                                widgetNoPlaceFormat: "請在%@中新增或開啟一個地點，以便從小工具開啟。")
        default: LinkTexts(addFavorite: "Add to favorites", addedFavorite: "Added to favorites", search: "Search locations")
        }
    }
}
