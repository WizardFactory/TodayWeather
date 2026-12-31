import Foundation
import TWDomain

/// The texts of the header search and the unsaved place (#3180, #3097), which the Cordova catalogs do not have: per
/// catalog code, with English as the fallback.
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
        case "es": LinkTexts(addFavorite: "Añadir a favoritos", addedFavorite: "Añadido a favoritos", search: "Buscar lugares",
                             widgetTitle: "Abrir otro lugar",
                             widgetPlaceGone: "El lugar de este widget ya no está entre tus lugares guardados. Elige un lugar para abrirlo.",
                             widgetNoPlaceFormat: "Añade un lugar o activa uno en %@ para abrirlo desde un widget.")
        case "fr": LinkTexts(addFavorite: "Ajouter aux favoris", addedFavorite: "Ajouté aux favoris", search: "Rechercher un lieu",
                             widgetTitle: "Ouvrir un autre lieu",
                             widgetPlaceGone: "Le lieu de ce widget ne figure plus dans vos lieux enregistrés. Choisissez un lieu à ouvrir.",
                             widgetNoPlaceFormat: "Ajoutez un lieu ou activez-en un dans %@ pour l’ouvrir depuis un widget.")
        case "pt": LinkTexts(addFavorite: "Adicionar aos favoritos", addedFavorite: "Adicionado aos favoritos", search: "Buscar locais",
                             widgetTitle: "Abrir outro local",
                             widgetPlaceGone: "O local deste widget não está mais entre seus locais salvos. Escolha um local para abrir.",
                             widgetNoPlaceFormat: "Adicione um local ou ative um em %@ para abri-lo por um widget.")
        default: LinkTexts(addFavorite: "Add to favorites", addedFavorite: "Added to favorites", search: "Search locations")
        }
    }
}

/// Native notification text shared with the Android app's `link_strings.xml`.
struct PushEntryTexts: Equatable {
    let placeGone: String
    let noPlace: String
    let deletePending: String
    let repairCurrent: String
    let placeUnavailable: String

    static func of(_ catalog: String) -> PushEntryTexts {
        switch catalog {
        case "ko": PushEntryTexts(placeGone: "알림의 장소를 찾을 수 없습니다. 열 장소를 선택하세요.",
                           noPlace: "장소 목록에서 장소를 추가하거나 켜세요.",
                           deletePending: "이전 알림을 삭제하는 중입니다. 삭제를 다시 시도한 뒤 저장하세요.",
                           repairCurrent: "새 알림을 저장하기 전에 이전 현재 위치 알림을 삭제하시겠습니까?",
                           placeUnavailable: "이 장소를 사용할 수 없습니다. 알림 설정을 다시 열어 수정하세요.")
        case "de": PushEntryTexts(placeGone: "Der Ort der Mitteilung ist nicht verfügbar. Wähle einen gespeicherten Ort.",
                           noPlace: "Füge einen Ort hinzu oder aktiviere ihn in der Ortsliste.",
                           deletePending: "Die bisherigen Benachrichtigungen werden noch entfernt. Wiederhole den Vorgang und speichere erneut.",
                           repairCurrent: "Alte Benachrichtigungen für den aktuellen Standort vor dem Speichern entfernen?",
                           placeUnavailable: "Dieser Ort ist nicht mehr verfügbar. Öffne seine Benachrichtigungseinstellungen erneut.")
        case "ja": PushEntryTexts(placeGone: "通知の地点が見つかりません。保存済みの地点を選んでください。",
                           noPlace: "地点一覧で地点を追加するか、有効にしてください。",
                           deletePending: "以前の通知を削除中です。削除を再試行してから保存してください。",
                           repairCurrent: "新しい通知を保存する前に、現在地の以前の通知を削除しますか？",
                           placeUnavailable: "この地点は利用できません。通知設定を開き直してください。")
        case "es": PushEntryTexts(placeGone: "El lugar de la notificación no está disponible. Elige un lugar guardado.",
                           noPlace: "Añade o activa un lugar en la lista de lugares.",
                           deletePending: "Las alertas anteriores todavía se están eliminando. Reintenta la eliminación y vuelve a guardar.",
                           repairCurrent: "¿Eliminar las alertas anteriores de la ubicación actual antes de guardar las nuevas?",
                           placeUnavailable: "Este lugar ya no está disponible. Vuelve a abrir sus ajustes de alertas para editarlos.")
        case "fr": PushEntryTexts(placeGone: "Le lieu de la notification n’est pas disponible. Choisissez un lieu enregistré.",
                           noPlace: "Ajoutez ou activez un lieu dans la liste des lieux.",
                           deletePending: "Les alertes précédentes sont encore en cours de suppression. Relancez la suppression, puis enregistrez à nouveau.",
                           repairCurrent: "Supprimer les anciennes alertes de la position actuelle avant d’enregistrer les nouvelles ?",
                           placeUnavailable: "Ce lieu n’est plus disponible. Rouvrez ses réglages d’alerte pour les modifier.")
        case "pt": PushEntryTexts(placeGone: "O local da notificação não está disponível. Escolha um local salvo.",
                           noPlace: "Adicione ou ative um local na lista de locais.",
                           deletePending: "Os alertas anteriores ainda estão sendo removidos. Tente remover de novo e salve novamente.",
                           repairCurrent: "Remover os alertas antigos da localização atual antes de salvar os novos?",
                           placeUnavailable: "Este local não está mais disponível. Abra novamente as configurações de alerta para editá-las.")
        default: PushEntryTexts(placeGone: "The notified place is unavailable. Choose a saved place.",
                           noPlace: "Add or enable a place in Locations.",
                           deletePending: "The previous alerts are still being removed. Retry the removal, then save again.",
                           repairCurrent: "Remove the old current-location alerts before saving new ones?",
                           placeUnavailable: "This place is no longer available. Reopen its alert settings to edit them.")
        }
    }
}

/// The texts of a region opened from the nationwide pages and of its warning (#3486), shared with the Android app's
/// `link_strings.xml`; `%@` is the date, the city or the area. English is the fallback.
struct RegionalNavigationTexts: Equatable {
    let forecastDate: String
    let mapCurrent: String
    let dateUnavailableFormat: String
    let provinceAverage: String
    let representativeFormat: String
    let observation: String
    let warningUnverified: String
    let warningEnded: String
    let warningUnavailable: String
    /// The list's message when the reader's selected warning is not in the answer that replaced its own (#2613).
    let selectionUnavailable: String
    let affectedAreaFormat: String

    func dateUnavailable(_ date: String) -> String { dateUnavailableFormat.replacingOccurrences(of: "%@", with: date) }
    func affectedArea(_ area: String) -> String { affectedAreaFormat.replacingOccurrences(of: "%@", with: area) }

    /// What a region's reading stands for.
    func scope(_ reading: RegionalReading) -> String {
        switch reading.scope {
        case "province-average": provinceAverage
        case "representative-point": representativeFormat.replacingOccurrences(of: "%@", with: reading.city)
        default: observation
        }
    }

    static func of(_ catalog: String) -> RegionalNavigationTexts {
        switch catalog {
        case "ko": RegionalNavigationTexts(
            forecastDate: "예보 날짜",
            mapCurrent: "지도는 현재 관측값을 표시합니다.",
            dateUnavailableFormat: "%@ 예보를 제공할 수 없습니다.",
            provinceAverage: "시·도 평균",
            representativeFormat: "대표 관측 지점 · %@",
            observation: "지역 관측",
            warningUnverified: "현재 발효 여부 미확인",
            warningEnded: "종료된 특보",
            warningUnavailable: "현재 특보 정보 없음",
            selectionUnavailable: "선택한 특보를 최신 목록에서 찾을 수 없습니다.",
            affectedAreaFormat: "대상 지역: %@")
        case "ja": RegionalNavigationTexts(
            forecastDate: "予報日",
            mapCurrent: "地図には現在の観測値を表示しています。",
            dateUnavailableFormat: "%@の予報はありません。",
            provinceAverage: "道・市の平均",
            representativeFormat: "代表観測地点 · %@",
            observation: "地域の観測",
            warningUnverified: "現在の発表状況は未確認",
            warningEnded: "解除された警報・注意報",
            warningUnavailable: "現在の警報・注意報の情報なし",
            selectionUnavailable: "選択した警報・注意報は最新の一覧に見つかりません。",
            affectedAreaFormat: "対象地域: %@")
        case "de": RegionalNavigationTexts(
            forecastDate: "Vorhersagedatum",
            mapCurrent: "Die Karte zeigt aktuelle Messwerte.",
            dateUnavailableFormat: "Keine Vorhersage für %@ verfügbar.",
            provinceAverage: "Provinzdurchschnitt",
            representativeFormat: "Repräsentativer Messpunkt · %@",
            observation: "Regionale Messung",
            warningUnverified: "Aktueller Status nicht bestätigt",
            warningEnded: "Warnung beendet",
            warningUnavailable: "Aktuelle Warnung nicht verfügbar",
            selectionUnavailable: "Die ausgewählte Warnung wurde in der aktuellen Liste nicht gefunden.",
            affectedAreaFormat: "Betroffenes Gebiet: %@")
        case "es": RegionalNavigationTexts(
            forecastDate: "Fecha del pronóstico",
            mapCurrent: "El mapa muestra las observaciones actuales.",
            dateUnavailableFormat: "No hay pronóstico para el %@.",
            provinceAverage: "Promedio provincial",
            representativeFormat: "Medición representativa · %@",
            observation: "Observación regional",
            warningUnverified: "Estado actual sin verificar",
            warningEnded: "Aviso finalizado",
            warningUnavailable: "Aviso actual no disponible",
            selectionUnavailable: "No se encontró el aviso seleccionado en la lista más reciente.",
            affectedAreaFormat: "Zona afectada: %@")
        case "fr": RegionalNavigationTexts(
            forecastDate: "Date des prévisions",
            mapCurrent: "La carte affiche les observations actuelles.",
            dateUnavailableFormat: "Prévisions indisponibles pour le %@.",
            provinceAverage: "Moyenne provinciale",
            representativeFormat: "Mesure représentative · %@",
            observation: "Observation régionale",
            warningUnverified: "État actuel non vérifié",
            warningEnded: "Alerte terminée",
            warningUnavailable: "Alerte actuelle indisponible",
            selectionUnavailable: "L’alerte sélectionnée est introuvable dans la dernière liste.",
            affectedAreaFormat: "Zone concernée : %@")
        case "pt": RegionalNavigationTexts(
            forecastDate: "Data da previsão",
            mapCurrent: "O mapa mostra as observações atuais.",
            dateUnavailableFormat: "Previsão indisponível para %@.",
            provinceAverage: "Média provincial",
            representativeFormat: "Medição representativa · %@",
            observation: "Observação regional",
            warningUnverified: "Estado atual não verificado",
            warningEnded: "Alerta encerrado",
            warningUnavailable: "Alerta atual indisponível",
            selectionUnavailable: "O alerta selecionado não foi encontrado na lista mais recente.",
            affectedAreaFormat: "Área afetada: %@")
        default: RegionalNavigationTexts(
            forecastDate: "Forecast date",
            mapCurrent: "Map values show current observations.",
            dateUnavailableFormat: "Forecast unavailable for %@.",
            provinceAverage: "Province average",
            representativeFormat: "Representative reading · %@",
            observation: "Regional observation",
            warningUnverified: "Current status unverified",
            warningEnded: "Warning ended",
            warningUnavailable: "Current warning unavailable",
            selectionUnavailable: "The selected warning was not found in the latest list.",
            affectedAreaFormat: "Affected area: %@")
        }
    }
}
