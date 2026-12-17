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

/// Native notification text shared with the Android app's `link_strings.xml`.
struct PushEntryTexts: Equatable {
    let view: String
    let placeGone: String
    let noPlace: String
    let deletePending: String
    let repairCurrent: String
    let placeUnavailable: String

    static func of(_ catalog: String) -> PushEntryTexts {
        switch catalog {
        case "ko": PushEntryTexts(view: "보기",
                           placeGone: "알림의 장소를 찾을 수 없습니다. 열 장소를 선택하세요.",
                           noPlace: "장소 목록에서 장소를 추가하거나 켜세요.",
                           deletePending: "이전 알림을 삭제하는 중입니다. 삭제를 다시 시도한 뒤 저장하세요.",
                           repairCurrent: "새 알림을 저장하기 전에 이전 현재 위치 알림을 삭제하시겠습니까?",
                           placeUnavailable: "이 장소를 사용할 수 없습니다. 알림 설정을 다시 열어 수정하세요.")
        case "de": PushEntryTexts(view: "Ansehen",
                           placeGone: "Der Ort der Mitteilung ist nicht verfügbar. Wähle einen gespeicherten Ort.",
                           noPlace: "Füge einen Ort hinzu oder aktiviere ihn in der Ortsliste.",
                           deletePending: "Die bisherigen Benachrichtigungen werden noch entfernt. Wiederhole den Vorgang und speichere erneut.",
                           repairCurrent: "Alte Benachrichtigungen für den aktuellen Standort vor dem Speichern entfernen?",
                           placeUnavailable: "Dieser Ort ist nicht mehr verfügbar. Öffne seine Benachrichtigungseinstellungen erneut.")
        case "ja": PushEntryTexts(view: "表示",
                           placeGone: "通知の地点が見つかりません。保存済みの地点を選んでください。",
                           noPlace: "地点一覧で地点を追加するか、有効にしてください。",
                           deletePending: "以前の通知を削除中です。削除を再試行してから保存してください。",
                           repairCurrent: "新しい通知を保存する前に、現在地の以前の通知を削除しますか？",
                           placeUnavailable: "この地点は利用できません。通知設定を開き直してください。")
        case "zh-CN": PushEntryTexts(view: "查看",
                           placeGone: "找不到通知中的地点。请选择已保存的地点。",
                           noPlace: "请在地点列表中添加或启用地点。",
                           deletePending: "仍在删除旧通知。请重试删除，然后再次保存。",
                           repairCurrent: "要先删除当前位置的旧通知，再保存新通知吗？",
                           placeUnavailable: "此地点已不可用。请重新打开通知设置后编辑。")
        case "zh-TW": PushEntryTexts(view: "查看",
                           placeGone: "找不到通知中的地點。請選擇已儲存的地點。",
                           noPlace: "請在地點列表中新增或啟用地點。",
                           deletePending: "仍在刪除舊通知。請重試刪除，再重新儲存。",
                           repairCurrent: "要先刪除目前位置的舊通知，再儲存新通知嗎？",
                           placeUnavailable: "此地點已無法使用。請重新開啟通知設定後編輯。")
        default: PushEntryTexts(view: "View",
                           placeGone: "The notified place is unavailable. Choose a saved place.",
                           noPlace: "Add or enable a place in Locations.",
                           deletePending: "The previous alerts are still being removed. Retry the removal, then save again.",
                           repairCurrent: "Remove the old current-location alerts before saving new ones?",
                           placeUnavailable: "This place is no longer available. Reopen its alert settings to edit them.")
        }
    }
}
