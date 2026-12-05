#!/usr/bin/env python3
"""Offline store-capture fixture and receipt contract shared by the device runners and composer."""
import argparse
import hashlib
import io
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import plistlib
import re
from socketserver import TCPServer
import struct
import subprocess
import sys
import unicodedata
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[3]
CORPUS = ROOT / "android/core-domain/src/test/resources/corpus/inputs"
LOCALES = {
    # Device locale: App Store locale, viewed place, example comparison, example air summary.
    "en-US": ("en-US", "Seoul", "Mostly cloudy, 4° cooler than yesterday", "Air quality is good"),
    "es-ES": ("es-ES", "Seúl", "Muy nuboso, 2° menos que ayer", "Buena calidad del aire"),
    "ja-JP": ("ja", "ソウル", "曇り、昨日より2度低め", "空気はきれいです"),
    "de-DE": ("de-DE", "Seoul", "Stark bewölkt, 2° kühler als gestern", "Die Luftqualität ist gut"),
    "pt-BR": ("pt-BR", "Seul", "Muitas nuvens, 2° a menos que ontem", "A qualidade do ar está boa"),
    "fr-FR": ("fr-FR", "Séoul", "Très nuageux, 2° de moins qu’hier", "La qualité de l’air est bonne"),
    "ko-KR": ("ko", "서울", "어제보다 2° 낮고 구름이 많아요", "대기질이 좋아요"),
}
# Categorical prose in the recorded Seoul responses. These are fixture values;
# the native UI and its catalogs still supply labels, layout and accessibility.
SAMPLE_TERMS = ("좋음", "낮음", "보통", "관심", "강수량", "구름많음", "바람약함", "바람약간강함", "바람강함")
SAMPLE_PROSE = {
    "en-US": ("Good", "Low", "Moderate", "Caution", "Precipitation", "Mostly cloudy", "Light wind", "Breezy", "Strong wind"),
    "es-ES": ("Buena", "Bajo", "Moderado", "Precaución", "Precipitación", "Muy nuboso", "Viento flojo", "Viento moderado", "Viento fuerte"),
    "ja-JP": ("良好", "低い", "普通", "注意", "降水量", "曇り", "弱い風", "やや強い風", "強い風"),
    "de-DE": ("Gut", "Niedrig", "Mäßig", "Vorsicht", "Niederschlag", "Stark bewölkt", "Schwacher Wind", "Mäßiger Wind", "Starker Wind"),
    "pt-BR": ("Boa", "Baixo", "Moderado", "Atenção", "Precipitação", "Muitas nuvens", "Vento fraco", "Vento moderado", "Vento forte"),
    "fr-FR": ("Bonne", "Faible", "Modéré", "Attention", "Précipitations", "Très nuageux", "Vent faible", "Vent modéré", "Vent fort"),
    "ko-KR": SAMPLE_TERMS,
}
SIZES = {"android": (1080, 1920), "iphone69": (1320, 2868), "ipad13": (2064, 2752)}
APPLE_DEVICES = {"iphone69": "iPhone-17-Pro-Max", "ipad13": "iPad-Pro-13-inch-M5-12GB"}
APP_SCREENS = ("01-compare", "02-hourly", "03-daily", "04-air")
SPRINGBOARD_ADD_LABELS = {
    "es-ES": "Añadir widget",
    "ja-JP": "ウィジェットを追加",
    "de-DE": "Widget hinzufügen",
    "pt-BR": "Adicionar Widget",
    "fr-FR": "Ajouter un widget",
    "ko-KR": "위젯 추가",
}


def dimensions(device):
    return SIZES[device]


def ios_matrix(locales, targets=""):
    pairs = [(device, locale) for device in APPLE_DEVICES for locale in locales]
    if targets:
        selected = [tuple(item.strip().split(":")) for item in targets.split(",")]
        if len(set(selected)) != len(selected) or any(
            len(pair) != 2 or pair[0] not in APPLE_DEVICES or pair[1] not in LOCALES for pair in selected
        ):
            raise ValueError(f"Invalid or repeated iOS capture targets: {targets}")
        pairs = selected
    return {"include": [{"display": {"name": device, "type": APPLE_DEVICES[device]}, "locale": locale}
                        for device, locale in pairs]}


def expected(device):
    widgets = ("05-widgets", "06-widgets") if device == "android" else ("05-widgets",)
    return APP_SCREENS + widgets


def fixture(locale):
    _, city, summary, air = LOCALES[locale]
    terms = dict(zip(SAMPLE_TERMS, SAMPLE_PROSE[locale], strict=True))

    def localize(value):
        if isinstance(value, list):
            return [localize(item) for item in value]
        if isinstance(value, dict):
            return {
                key: terms.get(item, item) if isinstance(item, str) and (key.endswith("Str") or key == "weather")
                else localize(item)
                for key, item in value.items()
            }
        return value
    name = "kma-seoul-imperial" if locale == "en-US" else "kma-seoul"
    body = localize(json.loads((CORPUS / f"{name}.json").read_bytes()))
    # Only replace example prose and place labels. The native app still decodes, lays out
    # and renders the observation, history, hourly/daily comparison and air values.
    body.update(name=city, address=city)
    body["current"].update(summaryWeather=summary, summary=summary, summaryAir=air)
    return body


def fixture_bytes(locale):
    return (json.dumps(fixture(locale), ensure_ascii=False, sort_keys=True) + "\n").encode()


def ios_state(locale):
    """Seed only a fresh capture simulator's app container using a migrated state fixture."""
    source = ROOT / "ios/tools/ads/state.json"
    state = json.loads(source.read_text())
    weather = fixture(locale)
    place = state["places"][state["placeIndex"]]
    place.update(name=weather["name"], address=weather["address"], location=weather["location"])
    state["settings"]["startupPage"] = "0"
    state["units"] = weather["units"]
    return state


def check_ios_place(locale, state_path):
    state = json.loads(state_path.read_text())
    places = state["places"]
    index = state.get("placeIndex")
    if type(index) is not int or not 0 <= index < len(places):
        raise ValueError(f"{locale}: invalid selected place index")
    place = places[index]
    weather = fixture(locale)
    if (place["disable"] or place["currentPosition"] or place["name"] != weather["name"]
            or place["country"] != "KR" or place["location"] != weather["location"]):
        raise ValueError(f"{locale}: the app did not retain the selected Seoul fixture place")


def ios_locale_preferences(locale, path, *, verify=False):
    language = locale.split("-")[0]
    region = locale.replace("-", "_")
    try:
        preferences = plistlib.loads(path.read_bytes())
    except FileNotFoundError:
        if verify:
            raise
        preferences = {}
    if verify:
        languages = preferences.get("AppleLanguages") or []
        if not languages or languages[0] not in (locale, language) or preferences.get("AppleLocale") != region:
            raise ValueError(f"{locale}: the Simulator did not retain its requested system language and region")
        return
    preferences.update(AppleLanguages=[locale], AppleLocale=region)
    path.parent.mkdir(parents=True, exist_ok=True)
    staged = path.with_suffix(".capture")
    staged.write_bytes(plistlib.dumps(preferences, fmt=plistlib.FMT_BINARY))
    staged.replace(path)


def serve(locale, receipt, ready):
    body = fixture_bytes(locale)
    geocode = json.loads((ROOT / "ios/TodayWeatherTests/PlacesReference/places-geocode-seoul.input.json").read_bytes())
    language = locale.split("-")[0]

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            path = urlsplit(self.path).path
            header = self.headers.get("Accept-Language", "")
            if re.fullmatch(r"/weather/v000903/coord/[^/]+|/v000903/kma/addr/[^/]+", path):
                # Refuse English fallback. The UI test independently verifies native tab labels.
                response = body if re.split(r"[-_,;]", header.lower())[0] == language else None
                status = 200 if response else 406
            elif path.startswith("/geocode/v000903/"):
                response, status = json.dumps(geocode).encode(), 200
            else:
                response, status = None, 404
            with receipt.open("a", encoding="utf-8") as log:
                log.write(json.dumps({"path": path, "acceptLanguage": header, "status": status}) + "\n")
            response = response or b"{}"
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(response)))
            self.end_headers()
            self.wfile.write(response)

        def log_message(self, *_):
            pass

    class LoopbackServer(ThreadingHTTPServer):
        def server_bind(self):
            # HTTPServer normally does a hostname lookup after bind. The
            # offline Simulator fixture uses an IPv4 loopback literal.
            TCPServer.server_bind(self)
            self.server_name, self.server_port = self.server_address

    print("Binding the offline fixture to 127.0.0.1", file=sys.stderr, flush=True)
    with LoopbackServer(("127.0.0.1", 0), Handler) as server:
        ready.write_text(str(server.server_port))
        print("Offline fixture is listening", file=sys.stderr, flush=True)
        server.serve_forever()


SHELL_OBSERVATION = "store-shell-observation.json"
WIDGET_OBSERVATION = "store-widget-observation.json"
SYSTEM_OBSERVATION = "store-system-observation.json"


def localized_decimal(locale, value):
    return value.replace(".", ",") if locale in {"es-ES", "de-DE", "pt-BR", "fr-FR"} else value


def temperature(locale):
    # WidgetKit presents the selected unit with at most one localized fractional digit.
    value = format(fixture(locale)["current"]["t1h"], ".1f").removesuffix(".0")
    return localized_decimal(locale, value) + "°"


def android_widget_readings(locale):
    weather = fixture(locale)
    # The fixture already carries the requested units. The launcher uses the device's decimal separator.
    degrees = localized_decimal(locale, str(weather["current"]["t1h"]))
    unit = weather["units"]["temperatureUnit"]
    station = weather["airInfoList"][0]["last"]
    return f"{degrees}°{unit}", str(station["aqiValue"])


def observations(device, locale, raw):
    shell = json.loads((raw / SHELL_OBSERVATION).read_text())
    pages = json.loads((raw / WIDGET_OBSERVATION).read_text())
    city = LOCALES[locale][1]
    expected_tabs = {"search", "forecast", "dailyforecast"}
    if locale.endswith("-KR"):
        expected_tabs.add("air")
    tabs = shell["tabs"]
    if len(tabs) != len(expected_tabs) or set(tabs) != expected_tabs or shell.get("city") != city:
        raise ValueError(f"{raw}: wrong observed tabs or city")
    expected_widgets = ({"05-widgets": ["clock", "forecast"], "06-widgets": ["air", "current"]}
                        if device == "android" else {"05-widgets": ["weather", "weather"]})
    degrees, air_index = android_widget_readings(locale) if device == "android" else (temperature(locale), None)
    if set(pages) != set(expected_widgets):
        raise ValueError(f"{raw}: wrong observed widget pages")
    for page, kinds in expected_widgets.items():
        widgets = pages[page]
        if sorted(item["widget"] for item in widgets) != kinds:
            raise ValueError(f"{raw}: wrong observed widgets on {page}")
        for item in widgets:
            expected_reading = air_index if item["widget"] == "air" else degrees
            if item.get("city") != city or item.get("reading") != expected_reading:
                raise ValueError(f"{raw}: wrong city or missing weather on {page}")
    observed = {"tabs": tabs, "widgetPages": pages}
    if device != "android" and locale in SPRINGBOARD_ADD_LABELS:
        path = raw / SYSTEM_OBSERVATION
        if not path.is_file():
            raise ValueError(f"{raw}: missing SpringBoard locale observation")
        proof = json.loads(path.read_text())
        if not isinstance(proof, dict):
            raise ValueError(f"{raw}: malformed SpringBoard locale observation")
        label = proof.get("label")
        if (proof.get("application") != "com.apple.springboard" or proof.get("control") != "add-widget"
                or not isinstance(label, str)
                or unicodedata.normalize("NFC", label.strip()).casefold() != SPRINGBOARD_ADD_LABELS[locale].casefold()):
            raise ValueError(f"{raw}: wrong SpringBoard Add Widget label for {locale}: {label!r}")
        observed["systemUI"] = proof
    return observed


def image_hashes(device, raw, *, native):
    size = dimensions(device)
    images, decoded = {}, {}
    if native:
        from PIL import Image
    for screen in expected(device):
        path = raw / f"store-{screen}.png"
        image = path.read_bytes()
        if (len(image) < 57 or image[:16] != b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR"
                or struct.unpack(">II", image[16:24]) != size
                or not image.endswith(b"\x00\x00\x00\x00IEND\xaeB\x60\x82")):
            raise ValueError(f"{path}: expected complete {size[0]}×{size[1]} PNG")
        images[path.name] = hashlib.sha256(image).hexdigest()
        if native:
            # Hash decoded RGBA and dimensions independently of the artifact bytes.
            # PNG metadata and lossless encoder choices cannot make a repeat unique.
            with Image.open(io.BytesIO(image)) as png:
                png.verify()
            with Image.open(io.BytesIO(image)) as png:
                pixels = hashlib.sha256(struct.pack(">II", *png.size))
                pixels.update(png.convert("RGBA").tobytes())
                decoded[path.name] = pixels.hexdigest()
    if len(set(decoded.values())) != len(decoded):
        raise ValueError(f"{raw}: repeated decoded pixels within the capture set")
    return images, decoded


def write_receipt(device, locale, raw, source, *, evidence=None):
    if evidence is None:
        record = {"mode": "synthetic-fixture"}
    else:
        observed = observations(device, locale, raw)
        record = {
            "mode": "native-offline-fixture", "deviceEvidence": evidence,
            "tabs": len(observed["tabs"]), "observed": observed,
            "fixtureSha256": hashlib.sha256(fixture_bytes(locale)).hexdigest(),
        }
    images, decoded = image_hashes(device, raw, native=evidence is not None)
    if evidence is not None:
        record["decodedPixels"] = decoded
    record.update({
        "schema": 3, "source": source, "device": device, "locale": locale,
        "region": locale.split("-")[1], "size": list(dimensions(device)), "images": images,
    })
    (raw / "capture.json").write_text(json.dumps(record, ensure_ascii=False, indent=2) + "\n")


def verify_receipt(device, locale, raw, source, seen_files, seen_pixels, *, synthetic=False):
    receipt = json.loads((raw / "capture.json").read_text())
    required = {
        "schema": 3, "source": source, "device": device, "locale": locale,
        "region": locale.split("-")[1], "size": list(dimensions(device)),
        "mode": "synthetic-fixture" if synthetic else "native-offline-fixture",
    }
    for key, value in required.items():
        if receipt.get(key) != value:
            raise ValueError(f"{raw}/capture.json: {key} must be {value!r}")
    if not synthetic:
        observed = observations(device, locale, raw)
        if receipt.get("observed") != observed or receipt.get("tabs") != len(observed["tabs"]):
            raise ValueError(f"{raw}: receipt differs from observed tabs or widgets")
        if not receipt.get("deviceEvidence") or receipt.get("fixtureSha256") != hashlib.sha256(fixture_bytes(locale)).hexdigest():
            raise ValueError(f"{raw}: missing device evidence or different weather fixture")
    images, decoded = image_hashes(device, raw, native=not synthetic)
    if not synthetic and receipt.get("decodedPixels") != decoded:
        raise ValueError(f"{raw}: changed decoded pixels")
    file_hashes = set(images.values())
    pixel_hashes = set(decoded.values())
    if receipt.get("images") != images or file_hashes & seen_files or len(file_hashes) != len(images):
        raise ValueError(f"{raw}: changed or repeated image")
    if pixel_hashes & seen_pixels:
        raise ValueError(f"{raw}: repeated decoded pixels across capture sets")
    seen_files.update(file_hashes)
    seen_pixels.update(pixel_hashes)
    return receipt


def labels(locale):
    lang = locale.split("-")[0]
    catalog = ROOT / "ios/Core/Sources/TWResources/Client"

    def read(code):
        strings = (catalog / f"{code}.lproj/Localizable.strings").read_text()
        return dict(re.findall(r'^"([^"]+)" = ("(?:[^"\\]|\\.)*");$', strings, re.M))

    keys = ("LOC_SAVED_LOCATIONS", "LOC_HOURLY_FORECAST", "LOC_DAILY_FORECAST")
    local, english = read(lang), read("en")
    resolved = [json.loads(local[key]) for key in keys]
    if lang != "en" and all(local[key] == english[key] for key in keys):
        raise ValueError(f"{locale}: English tab labels")
    return resolved


def check_requests(locale, path):
    weather = [entry for line in path.read_text().splitlines() if
               (entry := json.loads(line))["path"].startswith(("/weather/v000903/coord/", "/v000903/kma/addr/"))]
    if not weather or any(entry["status"] != 200 for entry in weather):
        raise ValueError(f"{locale}: no successful localized weather path or fallback request in {path}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("locales")
    commands.add_parser("source")
    matrix = commands.add_parser("ios-matrix")
    matrix.add_argument("locale", nargs="+", choices=LOCALES)
    matrix.add_argument("--targets", default="")
    for command in ("fixture", "serve", "receipt", "synthetic-receipt", "labels", "city", "temperature",
                    "android-widget-readings", "springboard-label",
                    "ios-state", "ios-locale", "check-ios-place", "check-requests"):
        sub = commands.add_parser(command)
        sub.add_argument("locale", choices=LOCALES)
        if command == "check-requests":
            sub.add_argument("requests", type=Path)
        elif command == "check-ios-place":
            sub.add_argument("state", type=Path)
        elif command == "ios-locale":
            sub.add_argument("preferences", type=Path)
            sub.add_argument("--verify", action="store_true")
        elif command == "serve":
            sub.add_argument("requests", type=Path)
            sub.add_argument("ready", type=Path)
        elif command in ("receipt", "synthetic-receipt"):
            sub.add_argument("device", choices=SIZES)
            sub.add_argument("raw", type=Path)
            sub.add_argument("source")
            if command == "receipt":
                sub.add_argument("evidence")
    args = parser.parse_args()
    if args.command == "locales":
        print(" ".join(LOCALES))
    elif args.command == "ios-matrix":
        print(json.dumps(ios_matrix(args.locale, args.targets), separators=(",", ":")))
    elif args.command == "source":
        subprocess.run(["git", "diff", "--quiet", "HEAD", "--"], cwd=ROOT, check=True)
        print(subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip())
    elif args.command == "fixture":
        sys.stdout.buffer.write(fixture_bytes(args.locale))
    elif args.command == "ios-state":
        print(json.dumps(ios_state(args.locale), ensure_ascii=False))
    elif args.command == "labels":
        print(json.dumps(labels(args.locale), ensure_ascii=False))
    elif args.command == "city":
        print(LOCALES[args.locale][1])
    elif args.command == "temperature":
        print(temperature(args.locale))
    elif args.command == "android-widget-readings":
        print(*android_widget_readings(args.locale))
    elif args.command == "springboard-label":
        print(SPRINGBOARD_ADD_LABELS.get(args.locale, "Add Widget"))
    elif args.command == "check-requests":
        check_requests(args.locale, args.requests)
    elif args.command == "check-ios-place":
        check_ios_place(args.locale, args.state)
    elif args.command == "ios-locale":
        ios_locale_preferences(args.locale, args.preferences, verify=args.verify)
    elif args.command == "serve":
        serve(args.locale, args.requests, args.ready)
    else:
        write_receipt(args.device, args.locale, args.raw, args.source, evidence=getattr(args, "evidence", None))


if __name__ == "__main__":
    main()
