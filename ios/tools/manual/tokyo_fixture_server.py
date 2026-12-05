#!/usr/bin/env python3
"""Loopback fixture server for ios/tools/manual/run-tokyo-footer-check.sh (#3313 SC-1).

GET /weather/v000903/coord/35.68,139.69 answers the Tokyo (JP) forecast that
ManualScenarioTests.koreanTokyoFooterAndWindResetAfterSavedCityChange() uses (24 degrees,
Asia/Tokyo, sustained wind without gusts, UV 0), with times relative to each request.
Its /warnings, /air-forecast and /pollen products and every other path answer 404, so no
warning banner hides the official-warnings footer. Every request (method, path, status,
Accept-Language) is written to <log>. Only 127.0.0.1 is served.

    tokyo_fixture_server.py <port> <log>
"""
import json
import sys
import threading
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PORT, LOG = int(sys.argv[1]), Path(sys.argv[2])
TOKYO = "/weather/v000903/coord/35.68,139.69"
requests = []
lock = threading.Lock()


def iso(moment):
    return moment.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def tokyo_body():
    """RegionalWeatherTests.weather(now, country: "JP") with the Tokyo timezone and UV-only details."""
    now = datetime.now(timezone.utc)
    at = iso(now + timedelta(hours=1))
    row = {"at": at, "time": 14, "fromToday": 0, "skyIcon": "sun", "t3h": 24, "t1h": 24, "sensorytem": 26,
           "temp_c": 24, "ftemp_c": 26, "windSpd_ms": 8, "wsd": 8, "reh": 60}
    daily = {"at": at, "fromToday": 0, "skyIcon": "sun", "pop": 70, "rn1": 5, "uvIndex": 8, "tmn": 21, "tmx": 29}
    body = {"country": "JP", "daily": [daily], "hourly": [row] * 10, "thisTime": [row, dict(row)], "air": [],
            "airForecastAvailable": False, "pollenForecastAvailable": False,
            "timezone": {"timezoneId": "Asia/Tokyo"}, "hourlyDetails": [{"at": at, "uvIndex": 0}]}
    return json.dumps(body, sort_keys=True).encode()


def answer_for(path):
    if path in (TOKYO, TOKYO + "/"):
        return 200, tokyo_body()
    return 404, b"{}"


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def answer(self):
        path = self.path.split("?")[0]
        status, payload = answer_for(path) if self.command == "GET" else (404, b"{}")
        with lock:
            requests.append({"method": self.command, "path": self.path, "status": status,
                             "acceptLanguage": self.headers.get("Accept-Language")})
            LOG.write_text(json.dumps(requests, ensure_ascii=False, indent=1) + "\n", "utf-8")
            if status == 200:
                LOG.with_name("tokyo-fixture-last.json").write_bytes(payload)
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    do_GET = do_POST = do_PUT = do_DELETE = answer


ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
