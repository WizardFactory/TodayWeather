import Foundation

let arguments = CommandLine.arguments
guard arguments.count == 4, ["enabled", "disabled"].contains(arguments[2]),
      let bundle = Bundle(path: arguments[1]), let root = bundle.resourceURL else {
    fatalError("Usage: swift check_assistant_bundle.swift APP_BUNDLE enabled|disabled SOURCE_IOS")
}
let enabled = arguments[2] == "enabled"
let sources = URL(fileURLWithPath: arguments[3], isDirectory: true)
let base: Set<String> = ["en", "ja", "ko", "zh-Hans", "zh-Hant"]
let assistant: Set<String> = ["en", "ja", "ko", "es", "pt", "de", "fr"]
let expected = enabled ? base.union(assistant) : base
let actual = Set(bundle.localizations)
let folders = try FileManager.default.contentsOfDirectory(atPath: root.path)
let lproj = Set(folders.filter { $0.hasSuffix(".lproj") }.map { String($0.dropLast(6)) })

func require(_ condition: Bool, _ message: String) {
    if !condition {
        FileHandle.standardError.write(Data((message + "\n").utf8))
        exit(1)
    }
}

func plist(_ path: URL) throws -> [String: String] {
    let data = try Data(contentsOf: path)
    let object = try PropertyListSerialization.propertyList(from: data, format: nil)
    return object as? [String: String] ?? [:]
}

print("\(arguments[2]) localizations: \(actual.sorted().joined(separator: " "))")
require(actual == expected && lproj == expected,
        "Expected \(expected.sorted()) in Bundle.localizations and .lproj directories, found \(actual.sorted()) and \(lproj.sorted())")
require(bundle.developmentLocalization == "en", "The app's development localization must be English")

for lang in base {
    let name = "\(lang).lproj/InfoPlist.strings"
    let actual = try plist(root.appendingPathComponent(name))
    let expected = try plist(sources.appendingPathComponent("TodayWeather/" + name))
    require(actual == expected && actual["NSUserTrackingUsageDescription"]?.isEmpty == false,
            "Permission strings differ in \(lang)")
}
for (languages, expected) in [(["es-ES"], enabled ? "es" : "en"),
                              (["pt-BR"], enabled ? "pt" : "en"),
                              (["de-DE"], enabled ? "de" : "en"),
                              (["fr-FR", "ko-KR"], enabled ? "fr" : "ko")] {
    let resolved = Bundle.preferredLocalizations(from: bundle.localizations, forPreferences: languages).first
    require(resolved == expected, "Expected \(expected) for \(languages), found \(resolved ?? "none")")
    print("\(languages.joined(separator: ", ")) -> \(expected)")
}
require(bundle.object(forInfoDictionaryKey: "NSLocationWhenInUseUsageDescription") as? String != nil,
        "The app's location permission message is missing")

for lang in expected {
    for table in ["AppShortcuts", "Localizable"] {
        let name = "\(lang).lproj/\(table).strings"
        let file = root.appendingPathComponent(name)
        if enabled && assistant.contains(lang) {
            let contents = try plist(file)
            let inventory = try plist(sources.appendingPathComponent("Support/AssistantLocalizations/" + name))
            require(!inventory.isEmpty && contents == inventory, "Built assistant strings differ in \(name)")
        } else {
            require(!FileManager.default.fileExists(atPath: file.path), "Unexpected assistant strings in \(name)")
        }
    }
}
