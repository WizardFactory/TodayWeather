"""Offline behavior checks for the localized capture contract."""
from http.server import ThreadingHTTPServer
import json
import os
from pathlib import Path
import plistlib
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory
import textwrap
import unittest
from unittest.mock import patch
import zlib

from capture import (LOCALES, SHELL_OBSERVATION, SPRINGBOARD_ADD_LABELS, SYSTEM_OBSERVATION, WIDGET_OBSERVATION,
                     check_ios_place, dimensions, expected, fixture, fixture_string, ios_locale_preferences, ios_matrix, ios_state, serve,
                     verify_receipt, write_receipt)

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "client/fastlane"))
import compose_store_screenshots as composer

ANDROID_WIDGET_ORACLE = {
    "en-US": ("Seoul", "37°F", "50"),
    "es-ES": ("Seúl", "3,3°C", "40"),
    "ja-JP": ("ソウル", "3.3°C", "40"),
    "de-DE": ("Seoul", "3,3°C", "40"),
    "pt-BR": ("Seul", "3,3°C", "40"),
    "fr-FR": ("Séoul", "3,3°C", "40"),
    "ko-KR": ("서울", "3.3°C", "40"),
}
IOS_WIDGET_ORACLE = {
    "en-US": ("Seoul", "37°"),
    "es-ES": ("Seúl", "3,3°"),
    "ja-JP": ("ソウル", "3.3°"),
    "de-DE": ("Seoul", "3,3°"),
    "pt-BR": ("Seul", "3,3°"),
    "fr-FR": ("Séoul", "3,3°"),
    "ko-KR": ("서울", "3.3°"),
}


class CaptureTest(unittest.TestCase):
    def test_hosted_scope_rejects_invalid_single_smoke_locale_before_emitting_a_matrix(self):
        root = Path(__file__).resolve().parents[3]
        workflow = (root / ".github/workflows/localized-store-capture-smoke.yml").read_text()
        self.assertIn("SMOKE_LOCALE: ${{ inputs.smoke_locale || 'ko-KR' }}", workflow)
        # Exercise the actual Bash step without loading a workflow or starting GitHub jobs.
        step = workflow.split("      - id: scope\n", 1)[1]
        scope = textwrap.dedent(step.split("        run: |\n", 1)[1].split("\n\n  ", 1)[0])
        for invalid in ("ko-KR en-US", "ko-KR\ten-US", " ko-KR ", "", "es-MX", "--help"):
            with self.subTest(locale=invalid), TemporaryDirectory() as work:
                output = Path(work) / "output"
                result = subprocess.run(
                    ["bash", "-e", "-o", "pipefail", "-c", scope], cwd=root,
                    env=os.environ | {
                        "SHA": "1" * 40, "FINAL": "false", "ANDROID_ONLY": "false", "IPHONE_ONLY": "false",
                        "SMOKE_LOCALE": invalid, "APPLE_TARGETS": "", "GITHUB_OUTPUT": str(output),
                        "GITHUB_STEP_SUMMARY": str(Path(work) / "summary"),
                    },
                    capture_output=True, text=True, timeout=15,
                )
                self.assertEqual(result.returncode, 2, result.stderr)
                self.assertIn("argument locale: invalid choice", result.stderr)
                self.assertFalse(output.exists())

    def test_explicit_ios_targets_are_validated_without_expanding_the_matrix(self):
        complete = ios_matrix(LOCALES)["include"]
        self.assertEqual(len(complete), 14)
        self.assertEqual(len(ios_matrix(["ko-KR"])["include"]), 2)
        targets = ios_matrix(["ko-KR"], "iphone69:ja-JP,ipad13:es-ES")["include"]
        self.assertEqual([(row["display"]["name"], row["locale"]) for row in targets],
                         [("iphone69", "ja-JP"), ("ipad13", "es-ES")])
        for invalid in ("iphone69:ja-JP,iphone69:ja-JP", "android:es-ES", "ipad13:es-MX", "ipad13"):
            with self.subTest(targets=invalid), self.assertRaises(ValueError):
                ios_matrix(["ko-KR"], invalid)

    def test_ios_widget_reading_cli_and_native_receipt_match_seven_locale_oracle(self):
        self.assertEqual(set(IOS_WIDGET_ORACLE), set(LOCALES))
        helper = Path(__file__).with_name("capture.py")
        for locale, (city, temperature) in IOS_WIDGET_ORACLE.items():
            with self.subTest(locale=locale), TemporaryDirectory() as work:
                result = subprocess.run([sys.executable, str(helper), "temperature", locale],
                                        capture_output=True, text=True, timeout=5)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(result.stdout.strip(), temperature)
                raw, source = Path(work), "a" * 40
                device = "iphone69" if locale in ("en-US", "es-ES", "ja-JP") else "ipad13"
                fake_pngs(device, raw)
                tabs = ["search", "forecast", "dailyforecast"] + (["air"] if locale == "ko-KR" else [])
                (raw / SHELL_OBSERVATION).write_text(json.dumps({"tabs": tabs, "city": city}))
                if locale in SPRINGBOARD_ADD_LABELS:
                    (raw / SYSTEM_OBSERVATION).write_text(json.dumps({
                        "application": "com.apple.springboard", "control": "add-widget",
                        "label": SPRINGBOARD_ADD_LABELS[locale],
                    }))
                widget = {"widget": "weather", "city": city, "reading": temperature}
                widgets = raw / WIDGET_OBSERVATION
                pages = {"05-widgets": [widget, widget]}
                widgets.write_text(json.dumps(pages))
                write_receipt(device, locale, raw, source, evidence="device")
                receipt = verify_receipt(device, locale, raw, source, set(), set())
                self.assertEqual(receipt["observed"]["widgetPages"], pages)

                wrong_separator = temperature.translate(str.maketrans(".,", ",.")) if locale != "en-US" else "37,0°"
                old_integer = "3°" if locale != "en-US" else "3.3°"
                for index in range(2):
                    for invalid in (wrong_separator, old_integer, "1" + temperature, temperature + "C", temperature[:-1], "–"):
                        with self.subTest(index=index, invalid=invalid):
                            altered = [widget, widget]
                            altered[index] = widget | {"reading": invalid}
                            widgets.write_text(json.dumps({"05-widgets": altered}))
                            with self.assertRaisesRegex(ValueError, "wrong city or missing weather"):
                                write_receipt(device, locale, raw, source, evidence="device")
                            with self.assertRaisesRegex(ValueError, "wrong city or missing weather"):
                                verify_receipt(device, locale, raw, source, set(), set())

    def test_android_widget_reading_cli_and_native_receipt_match_seven_locale_oracle(self):
        self.assertEqual(set(ANDROID_WIDGET_ORACLE), set(LOCALES))
        helper = Path(__file__).with_name("capture.py")
        for locale, (city, temperature, aqi) in ANDROID_WIDGET_ORACLE.items():
            with self.subTest(locale=locale), TemporaryDirectory() as work:
                result = subprocess.run([sys.executable, str(helper), "android-widget-readings", locale],
                                        capture_output=True, text=True, timeout=5)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(result.stdout.strip(), f"{temperature} {aqi}")
                raw, source = Path(work), "a" * 40
                fake_pngs("android", raw)
                tabs = ["search", "forecast", "dailyforecast"] + (["air"] if locale == "ko-KR" else [])
                (raw / SHELL_OBSERVATION).write_text(json.dumps({"tabs": tabs, "city": city}))
                pages = {"05-widgets": [{"widget": role, "city": city, "reading": temperature}
                                        for role in ("forecast", "clock")],
                         "06-widgets": [{"widget": "current", "city": city, "reading": temperature},
                                        {"widget": "air", "city": city, "reading": aqi}]}
                widgets = raw / WIDGET_OBSERVATION
                widgets.write_text(json.dumps(pages))
                write_receipt("android", locale, raw, source, evidence="device")
                observed = verify_receipt("android", locale, raw, source, set(), set())["observed"]
                self.assertEqual(observed["widgetPages"], pages)

                wrong_separator = temperature.translate(str.maketrans(".,", ",.")) if locale != "en-US" else "37,0°F"
                for page, index, field, invalid in (
                    ("05-widgets", 0, "reading", wrong_separator),
                    ("05-widgets", 1, "reading", "1" + temperature),
                    ("06-widgets", 0, "reading", temperature[:-1] + ("C" if locale == "en-US" else "F")),
                    ("06-widgets", 1, "reading", aqi + "0"),
                    ("06-widgets", 0, "city", city + "?")
                ):
                    with self.subTest(page=page, index=index, invalid=invalid):
                        tampered = json.loads(json.dumps(pages))
                        tampered[page][index][field] = invalid
                        widgets.write_text(json.dumps(tampered))
                        with self.assertRaisesRegex(ValueError, "wrong city or missing weather"):
                            write_receipt("android", locale, raw, source, evidence="device")
                        with self.assertRaisesRegex(ValueError, "wrong city or missing weather"):
                            verify_receipt("android", locale, raw, source, set(), set())

    def test_ios_place_cli_bounds_the_integer_index(self):
        helper = Path(__file__).with_name("capture.py")
        for locale in ("ko-KR", "fr-FR"):
            for index in (1, -1, True, 2, 1.0, "1"):
                with self.subTest(locale=locale, index=index), TemporaryDirectory() as work:
                    state = ios_state(locale)
                    state["placeIndex"] = index
                    path = Path(work) / "app_state.json"
                    path.write_text(json.dumps(state))
                    result = subprocess.run([sys.executable, str(helper), "check-ios-place", locale, str(path)],
                                            capture_output=True, text=True, timeout=5)
                    if type(index) is int and index == 1:
                        self.assertEqual(result.returncode, 0, result.stderr)
                    else:
                        self.assertNotEqual(result.returncode, 0)
                        self.assertIn("invalid selected place index", result.stderr)

    def test_native_ios_receipt_requires_a_localized_springboard_control(self):
        with TemporaryDirectory() as work:
            raw = Path(work)
            source, locale = "a" * 40, "fr-FR"
            fake_pngs("iphone69", raw)
            (raw / SHELL_OBSERVATION).write_text(json.dumps({"tabs": ["search", "forecast", "dailyforecast"], "city": "Séoul"}))
            widget = {"widget": "weather", "city": "Séoul", "reading": "3,3°"}
            (raw / WIDGET_OBSERVATION).write_text(json.dumps({"05-widgets": [widget, widget]}))
            proof_path = raw / SYSTEM_OBSERVATION
            proof = {"application": "com.apple.springboard", "control": "add-widget", "label": "Ajouter un widget"}

            with self.assertRaisesRegex(ValueError, "SpringBoard"):
                write_receipt("iphone69", locale, raw, source, evidence="device")
            for invalid in (proof | {"label": "Add Widget"}, proof | {"label": "Widget hinzufügen"},
                            proof | {"application": "net.wizardfactory.todayweather"}):
                proof_path.write_text(json.dumps(invalid))
                with self.assertRaisesRegex(ValueError, "SpringBoard"):
                    write_receipt("iphone69", locale, raw, source, evidence="device")

            proof_path.write_text(json.dumps(proof))
            write_receipt("iphone69", locale, raw, source, evidence="device")
            receipt = verify_receipt("iphone69", locale, raw, source, set(), set())
            self.assertEqual(receipt["observed"]["systemUI"], proof)
            proof_path.write_text(json.dumps(proof | {"label": "Add Widget"}))
            with self.assertRaisesRegex(ValueError, "SpringBoard"):
                verify_receipt("iphone69", locale, raw, source, set(), set())
            proof_path.write_text(json.dumps(proof))
            receipt["observed"].pop("systemUI")
            (raw / "capture.json").write_text(json.dumps(receipt))
            with self.assertRaisesRegex(ValueError, "receipt differs from observed"):
                verify_receipt("iphone69", locale, raw, source, set(), set())

    def test_simulator_locale_readback_preserves_other_preferences_and_rejects_fallback(self):
        with TemporaryDirectory() as work:
            path = Path(work) / ".GlobalPreferences.plist"
            path.write_bytes(plistlib.dumps({"AppleLanguages": ["en-US"], "AppleMetricUnits": True}))
            ios_locale_preferences("fr-FR", path)
            self.assertEqual(plistlib.loads(path.read_bytes()),
                             {"AppleLanguages": ["fr-FR"], "AppleLocale": "fr_FR", "AppleMetricUnits": True})
            ios_locale_preferences("fr-FR", path, verify=True)
            with self.assertRaisesRegex(ValueError, "did not retain its requested system language and region"):
                ios_locale_preferences("en-US", path, verify=True)

    def test_ios_saved_place_readback_rejects_an_untranslated_or_unselected_city(self):
        state = ios_state("fr-FR")
        with TemporaryDirectory() as work:
            path = Path(work) / "app_state.json"
            path.write_text(json.dumps(state))
            check_ios_place("fr-FR", path)
            state["placeIndex"] = 0
            path.write_text(json.dumps(state))
            with self.assertRaisesRegex(ValueError, "did not retain the selected Seoul fixture place"):
                check_ios_place("fr-FR", path)
            state["placeIndex"] = 1
            state["places"][1]["name"] = "서울"
            path.write_text(json.dumps(state))
            with self.assertRaisesRegex(ValueError, "did not retain the selected Seoul fixture place"):
                check_ios_place("fr-FR", path)

    def test_fixture_publishes_its_loopback_port_without_dns(self):
        def fake_server_init(server, address, handler):
            self.assertEqual(address, ("127.0.0.1", 0))
            server.server_address = ("127.0.0.1", 8123)
            server.server_bind()

        with TemporaryDirectory() as work:
            ready = Path(work) / "ready"
            with (patch.object(ThreadingHTTPServer, "__init__", fake_server_init),
                  patch.object(ThreadingHTTPServer, "__exit__"),
                  patch.object(ThreadingHTTPServer, "serve_forever"),
                  patch("socketserver.TCPServer.server_bind") as bind,
                  patch("socket.getfqdn", side_effect=AssertionError("loopback fixture attempted name resolution"))):
                serve("ko-KR", Path(work) / "requests", ready)
            bind.assert_called_once()
            self.assertEqual(ready.read_text(), "8123")

    def test_device_matrix(self):
        self.assertEqual(list(LOCALES), ["en-US", "es-ES", "ja-JP", "de-DE", "pt-BR", "fr-FR", "ko-KR"])
        self.assertEqual(set(SPRINGBOARD_ADD_LABELS), set(LOCALES) - {"en-US"})
        self.assertEqual(len({label.casefold() for label in SPRINGBOARD_ADD_LABELS.values()} | {"add widget"}), len(LOCALES))
        self.assertEqual(dimensions("iphone69"), (1320, 2868))
        self.assertEqual(dimensions("ipad13"), (2064, 2752))
        self.assertEqual(sum(len(expected(device)) for device in ("android", "iphone69", "ipad13")) * len(LOCALES), 112)

    def test_offline_weather_has_localized_summary_and_preserves_numbers(self):
        bodies = [fixture(locale) for locale in LOCALES]
        self.assertEqual(len({d["current"]["summaryWeather"] for d in bodies}), 7)
        metric = bodies[1:]
        self.assertEqual(len({d["current"]["t1h"] for d in metric}), 1)
        self.assertEqual(bodies[0]["units"]["temperatureUnit"], "F")
        self.assertTrue(all(d["units"]["temperatureUnit"] == "C" for d in metric))
        self.assertTrue(all(d["current"]["yesterday"]["comparisonAvailable"] for d in bodies))
        self.assertEqual(fixture("fr-FR")["current"]["arpltn"]["aqiStr"], "Bonne")
        self.assertEqual(fixture("fr-FR")["current"]["ultrvStr"], "Normal")
        self.assertEqual(fixture("ko-KR")["current"]["arpltn"]["aqiStr"], "좋음")

    def test_server_strings_equal_server1_catalogs(self):
        strings = json.loads((Path(__file__).with_name("server-strings.json")).read_text(encoding="utf-8"))["strings"]
        locales = Path(__file__).resolve().parents[3] / "server/locales"
        for language in ("en", "es", "ja", "de", "pt", "fr", "ko"):
            catalog = json.loads((locales / f"{language}.json").read_text(encoding="utf-8"))
            for key, values in strings.items():
                self.assertEqual(values[language], catalog[key], f"{language} {key}")

    def test_fixture_returns_server1_strings_for_each_request_language(self):
        # Server1's own output for the recorded grades in each catalog language (CAP-FIX-01).
        cases = {
            "en-US": ("ENE", "Good", "Moderate", "Normal", "Light wind", "Attention", "Precipitation", "Mostly cloudy",
                      "No worries about outdoor activities", "-5˚ from yesterday, Mostly cloudy", "Air quality is good"),
            "es-ES": ("N", "Buena", "Buena", "Normal", "Viento flojo", "Atención", "Precipitación", "Mayormente nublado",
                      "Puedes hacer actividades al aire libre.", "-2° respecto a ayer, Mayormente nublado",
                      "Aire de buena calidad"),
            "ja-JP": ("北", "よい", "よい", "普通", "弱い風", "関心", "降水量", "雲の多い", "屋外活動心配ありません。",
                      "昨日より -2˚, 雲の多い", "大気の状態が良いです"),
            "de-DE": ("N", "Gut", "Gut", "Normal", "Wind, leicht", "Interesse", "Niederschlag", "Viel Wolken",
                      "Keine Sorgen über Outdoor-Aktivitäten.", "-2˚ als gestern, Viel Wolken",
                      "Die Luftqualität wird als gut bewertet"),
            "pt-BR": ("N", "Boa", "Boa", "Normal", "Vento fraco", "Atenção", "Precipitação", "Predomínio de nuvens",
                      "Você pode fazer atividades ao ar livre.", "-2° em relação a ontem, Predomínio de nuvens",
                      "Qualidade do ar boa"),
            "fr-FR": ("N", "Bonne", "Bonne", "Normal", "Vent faible", "Attention", "Précipitations", "Très nuageux",
                      "Vous pouvez pratiquer des activités en plein air.", "-2° par rapport à hier, Très nuageux",
                      "Bonne qualité de l’air"),
            "ko-KR": ("북", "좋음", "좋음", "보통", "바람약함", "관심", "강수량", "구름많음", "실외활동 걱정 없어요",
                      "어제보다 -2˚, 구름많음", "대기상태가 좋아요"),
        }
        for locale, (wdd, good, hourly_peak, uv, wind, fsn, pty, weather, guide, summary, air) in cases.items():
            body = fixture(locale)
            current, station = body["current"], body["airInfoList"][0]
            hourly = [item["str"] for item in station["pollutants"]["aqi"]["hourly"] if "grade" in item]
            peak = max(hourly, key=lambda text: text != good)
            self.assertEqual((current["wdd"], current["arpltn"]["aqiStr"], peak, current["ultrvStr"], current["wsdStr"]),
                             (wdd, good, hourly_peak, uv, wind), locale)
            self.assertEqual({item["str"] for item in station["pollutants"]["pm25"]["daily"] if "str" in item}, {good})
            self.assertEqual({day["fsnStr"] for day in body["midData"]["dailyData"] if "fsnStr" in day}, {fsn})
            self.assertEqual({item["ptyStr"] for item in body["short"] if "ptyStr" in item}, {pty})
            self.assertEqual((current["weather"], station["last"]["aqiActionGuide"]), (weather, guide), locale)
            self.assertEqual((current["summaryWeather"], current["summary"], current["summaryAir"]),
                             (summary, summary, air), locale)
            self.assertEqual({item["dsplsStr"] for item in body["short"]},
                             {fixture_string("LOC_LOW", locale.split("-")[0])})

    def test_fixture_keeps_only_korean_that_server1_returns_untranslated(self):
        # Station, address and KMA/KECO source text are Korean in every server1 response.
        untranslated = {
            ".airInfoList[].last.mangName", ".airInfoList[].last.stationName", ".cityName", ".current.addr",
            ".current.arpltn.mangName", ".current.arpltn.stationName", ".current.cityHourAws.stnName",
            ".current.cityHourAws.weather", ".current.cityMinAws.addr", ".current.cityMinAws.stnName",
            ".current.nearStnName", ".current.stnName", ".historyStatus.mapping.stationName",
            ".midData.dailyData[].dustForecast.pm10Str", ".midData.dailyData[].dustForecast.pm25Str",
            ".midData.dailyData[].dustForecast.sido", ".midData.dailyData[].locationName", ".midData.dailyData[].wfAm",
            ".midData.dailyData[].wfPm", ".midData.forecast.wfsv", ".regionName", ".townName",
        }

        def korean(value, path=""):
            if isinstance(value, dict):
                return set().union(*(korean(item, f"{path}.{key}") for key, item in value.items()))
            if isinstance(value, list):
                return set().union(*(korean(item, path + "[]") for item in value))
            return {path} if isinstance(value, str) and any("가" <= char <= "힣" for char in value) else set()

        for locale in LOCALES:
            if locale != "ko-KR":
                self.assertEqual(korean(fixture(locale)), untranslated, locale)

    def test_french_ios_fixture_saves_the_localized_city_before_launch(self):
        state = ios_state("fr-FR")
        self.assertEqual(state["placeIndex"], 1)
        self.assertEqual(state["places"][0], {"currentPosition": True, "disable": True})
        self.assertEqual(state["places"][1]["name"], "Séoul")
        self.assertEqual(state["places"][1]["location"], {"lat": 37.56, "long": 126.98})
        self.assertEqual(state["places"][1]["country"], "KR")
        self.assertEqual(state["settings"]["startupPage"], "0")
        self.assertEqual(ios_state("ko-KR")["places"][1]["name"], "서울")

    def test_german_marketing_frame_uses_the_local_brand(self):
        self.assertEqual(composer.LOCALIZED_TEXT["de-DE"][1], "HeuteWetter")

    def test_receipt_rejects_mislabeled_stale_duplicate_and_modified_capture(self):
        with TemporaryDirectory() as temp:
            raw = Path(temp)
            source = "a" * 40
            fake_pngs("iphone69", raw)
            write_receipt("iphone69", "ja-JP", raw, source)
            good = verify_receipt("iphone69", "ja-JP", raw, source, set(), set(), synthetic=True)
            self.assertNotIn("tabs", good)
            self.assertNotIn("observed", good)
            with self.assertRaisesRegex(ValueError, "mode"):
                verify_receipt("iphone69", "ja-JP", raw, source, set(), set())
            with self.assertRaisesRegex(ValueError, "locale"):
                verify_receipt("iphone69", "de-DE", raw, source, set(), set(), synthetic=True)
            with self.assertRaisesRegex(ValueError, "source"):
                verify_receipt("iphone69", "ja-JP", raw, "b" * 40, set(), set(), synthetic=True)
            with self.assertRaisesRegex(ValueError, "repeated"):
                verify_receipt("iphone69", "ja-JP", raw, source, set(good["images"].values()), set(), synthetic=True)
            path = raw / "store-01-compare.png"
            data = path.read_bytes()
            path.write_bytes(data[:24])
            with self.assertRaisesRegex(ValueError, "complete"):
                verify_receipt("iphone69", "ja-JP", raw, source, set(), set(), synthetic=True)
            path.write_bytes(data[:33] + b"changed" + data[33:])
            with self.assertRaisesRegex(ValueError, "changed"):
                verify_receipt("iphone69", "ja-JP", raw, source, set(), set(), synthetic=True)

    def test_native_receipt_requires_observed_tabs_and_both_widget_pages(self):
        with TemporaryDirectory() as temp:
            raw = Path(temp)
            source, locale = "a" * 40, "fr-FR"
            fake_pngs("android", raw)
            with self.assertRaises(FileNotFoundError):
                write_receipt("android", locale, raw, source, evidence="device")
            shell = {"tabs": ["search", "forecast", "dailyforecast"], "city": "Séoul"}
            forecast, clock, current, air = [
                {"widget": kind, "city": "Séoul", "reading": "40" if kind == "air" else "3,3°C"}
                for kind in ("forecast", "clock", "current", "air")
            ]
            pages = {"05-widgets": [forecast, clock], "06-widgets": [current, air]}
            (raw / SHELL_OBSERVATION).write_text(json.dumps(shell))
            widgets = raw / WIDGET_OBSERVATION
            widgets.write_text(json.dumps(pages))
            write_receipt("android", locale, raw, source, evidence="device")
            verified = verify_receipt("android", locale, raw, source, set(), set())
            self.assertEqual(verified["tabs"], 3)
            self.assertEqual(verified["observed"]["widgetPages"], pages)
            self.assertEqual(len(set(verified["decodedPixels"].values())), 6)
            (raw / SHELL_OBSERVATION).write_text(json.dumps(shell | {"tabs": shell["tabs"] + ["air"]}))
            with self.assertRaisesRegex(ValueError, "wrong observed tabs"):
                verify_receipt("android", locale, raw, source, set(), set())
            (raw / SHELL_OBSERVATION).write_text(json.dumps(shell))
            widgets.write_text(json.dumps(pages | {"06-widgets": [forecast, clock]}))
            with self.assertRaisesRegex(ValueError, "wrong observed widgets"):
                verify_receipt("android", locale, raw, source, set(), set())
            for wrong in (current | {"city": "서울"}, current | {"reading": "–"}):
                widgets.write_text(json.dumps(pages | {"06-widgets": [wrong, air]}))
                with self.assertRaisesRegex(ValueError, "wrong city or missing weather"):
                    verify_receipt("android", locale, raw, source, set(), set())

    def test_native_receipt_rejects_repeated_decoded_pixels_despite_metadata(self):
        with TemporaryDirectory() as temp:
            raw = Path(temp)
            source, locale = "a" * 40, "fr-FR"
            fake_pngs("android", raw, duplicate_pixels=True)
            self.assertEqual(len({path.read_bytes() for path in raw.glob("*.png")}), 6)
            (raw / SHELL_OBSERVATION).write_text(json.dumps({"tabs": ["search", "forecast", "dailyforecast"], "city": "Séoul"}))

            def widget(kind):
                return {"widget": kind, "city": "Séoul", "reading": "40" if kind == "air" else "3,3°C"}

            (raw / WIDGET_OBSERVATION).write_text(json.dumps({
                "05-widgets": [widget("forecast"), widget("clock")],
                "06-widgets": [widget("current"), widget("air")],
            }))
            with self.assertRaisesRegex(ValueError, "repeated decoded pixels"):
                write_receipt("android", locale, raw, source, evidence="device")
            fake_pngs("android", raw)
            write_receipt("android", locale, raw, source, evidence="device")
            self.assertEqual(len(set(verify_receipt("android", locale, raw, source, set(), set())["decodedPixels"].values())), 6)
            fake_pngs("android", raw, duplicate_pixels=True)
            with self.assertRaisesRegex(ValueError, "repeated decoded pixels"):
                verify_receipt("android", locale, raw, source, set(), set())

    def test_composer_rejects_repeated_pixels_across_locales_before_output(self):
        class RendererReached(Exception):
            pass

        with TemporaryDirectory() as temp:
            root = Path(temp)
            source = "a" * 40
            locales = {tag: LOCALES[tag] for tag in ("de-DE", "fr-FR")}

            def prepare(device, locale, color):
                city = locales[locale][1]
                raw = root / device / locale
                if device != "android":
                    raw /= "raw"
                raw.mkdir(parents=True, exist_ok=True)
                fake_pngs(device, raw, pixel_offset=color, metadata=locale.encode())
                (raw / SHELL_OBSERVATION).write_text(json.dumps({"tabs": ["search", "forecast", "dailyforecast"], "city": city}))

                def widget(kind):
                    return {"widget": kind, "city": city, "reading": {"air": "40", "weather": "3,3°"}.get(kind, "3,3°C")}

                pages = ({"05-widgets": [widget("clock"), widget("forecast")],
                          "06-widgets": [widget("air"), widget("current")]}
                         if device == "android" else {"05-widgets": [widget("weather"), widget("weather")]})
                (raw / WIDGET_OBSERVATION).write_text(json.dumps(pages))
                if device != "android":
                    (raw / SYSTEM_OBSERVATION).write_text(json.dumps({
                        "application": "com.apple.springboard", "control": "add-widget",
                        "label": SPRINGBOARD_ADD_LABELS[locale],
                    }))
                write_receipt(device, locale, raw, source, evidence="generated test input")
                return json.loads((raw / "capture.json").read_text())

            for device in ("android", "ipad13"):
                prepare(device, "de-DE", 10)
                prepare(device, "fr-FR", 20)
            german = prepare("iphone69", "de-DE", 10)
            french = prepare("iphone69", "fr-FR", 10)
            self.assertEqual(len(set(german["images"].values()) | set(french["images"].values())), 10)
            self.assertEqual(len(set(german["decodedPixels"].values()) | set(french["decodedPixels"].values())), 5)
            (root / "android/device.txt").write_text(
                "google/device/product:16/build/rev:userdebug/test-keys\n"
                "Physical size: 1080x1920\nPhysical density: 420\nads: off\n"
            )
            output = root / "new-output" / "package"
            argv = ["compose", "--localized", "--out", str(output), "--android", str(root / "android"),
                    "--iphone", str(root / "iphone69"), "--ipad", str(root / "ipad13"),
                    "--chromium", "unused", "--crop-top", "106", "--crop-bottom", "63",
                    "--commit", source, "--capture-commit", source, "--captured-on", "2026-12-04"]
            with (patch.object(composer, "LOCALES", locales), patch.object(sys, "argv", argv),
                  patch.object(composer, "renderer", side_effect=RendererReached) as renderer):
                with self.assertRaisesRegex(ValueError, "repeated decoded pixels"):
                    composer.main()
                renderer.assert_not_called()
                self.assertFalse(output.parent.exists())
                prepare("iphone69", "fr-FR", 20)
                with self.assertRaises(RendererReached):
                    composer.main()
                self.assertFalse(output.exists())


def fake_pngs(device, raw, *, duplicate_pixels=False, pixel_offset=0, metadata=b""):
    def chunk(name, data):
        return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))

    w, h = dimensions(device)
    header = struct.pack(">IIBBBBB", w, h, 8, 0, 0, 0, 0)
    for index, screen in enumerate(expected(device)):
        pixel = pixel_offset + (0 if duplicate_pixels else index)
        pixels = zlib.compress(bytes([0, pixel]) + bytes((w + 1) * h - 2))
        (raw / f"store-{screen}.png").write_bytes(
            b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"tEXt", b"proof\0" + screen.encode() + metadata)
            + chunk(b"IDAT", pixels) + chunk(b"IEND", b"")
        )
