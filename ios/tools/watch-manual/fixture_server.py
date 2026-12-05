#!/usr/bin/env python3
"""Local weather server for the Apple Watch manual capture (ios/tools/watch-manual/run-watch-capture.sh, #3340).

It answers GET /weather/v000903/coord/<lat>,<long> with a corpus response from the Watch tests' own copy
(ios/Core/Tests/TWWatchTests/Corpus/inputs): vc-london for latitudes 45 to 60, kma-seoul otherwise. Any other path
gets 404. Only 127.0.0.1 is served; nothing is fetched from a provider or the legacy server.

The corpus was captured on 2026-11-08, and the Watch hides an observation older than three hours. So each response is
moved forward in time by a whole number of hours, chosen at start so that the response's anchor (the KMA station
observation, or the VC fetch time) falls within the last hour before the server started. The move is made on the UTC
time line: UTC stamps move by those hours, and local wall-clock stamps are read in the response's time zone, moved and
written back in that zone, so a daylight saving change between the corpus and the capture keeps them consistent.
KMA's 24:00 spelling stays where the source used it, and dates of daily rows (and their sun and moon times) move by
whole days, so a daily row stays on its civil date. Values, places and units are unchanged.

Each request is logged to <log> as its method, a fixed route name (`weather-coord` or `unknown`) and the status; no
path, query or coordinate is written. Only after the socket listens does the server write the applied shift to
<ready> (atomically, by rename); a port it cannot take ends it with status 2 and no <ready> file.

    fixture_server.py <port> <log> <ready>     serve until killed
"""
import json
import os
import re
import sys
import threading
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zoneinfo import ZoneInfo

CORPUS = Path(__file__).resolve().parents[2] / "Core/Tests/TWWatchTests/Corpus/inputs"
DAILY_LISTS = {"daily", "dailyData"}
COORD_ROUTE = re.compile(r"/weather/v000903/coord/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)")

FORMATS = [
    # (pattern, builder from match -> (date parts), formatter)
    (re.compile(r"^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$"), "{Y}-{m}-{d} {H}:{M}"),
    (re.compile(r"^(\d{4})\.(\d{2})\.(\d{2}) (\d{2}):(\d{2})$"), "{Y}.{m}.{d} {H}:{M}"),
    (re.compile(r"^(\d{4})\.(\d{2})\.(\d{2})\.(\d{2}):(\d{2})$"), "{Y}.{m}.{d}.{H}:{M}"),
    (re.compile(r"^(20\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$"), "{Y}{m}{d}{H}{M}"),
]
ISO = re.compile(r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})Z$")
DATE_ONLY = [
    (re.compile(r"^(20\d{2})(\d{2})(\d{2})$"), "{Y}{m}{d}"),
    (re.compile(r"^(20\d{2})-(\d{2})-(\d{2})$"), "{Y}-{m}-{d}"),
]


def _parse(y, mo, d, h=0, mi=0):
    base = datetime(int(y), int(mo), int(d))
    return base + timedelta(hours=int(h), minutes=int(mi))  # 24:00 becomes the next day's 00:00


def _format(fmt, when, use24):
    if use24 and when.hour == 0 and when.minute == 0:
        day = when - timedelta(days=1)
        return fmt.format(Y=f"{day.year:04d}", m=f"{day.month:02d}", d=f"{day.day:02d}", H="24", M="00")
    return fmt.format(Y=f"{when.year:04d}", m=f"{when.month:02d}", d=f"{when.day:02d}", H=f"{when.hour:02d}",
                      M=f"{when.minute:02d}")


class Shift:
    """Moves one response by `hours` on the UTC time line. Local stamps are read in `zone`; `days` is the civil-day
    change of the anchor, used for daily rows."""

    def __init__(self, response, hours, days, zone, anchor_date):
        self.hours, self.days, self.zone, self.anchor_date = hours, days, zone, anchor_date
        self.use24 = set()
        self._find_24(response, None)

    def _find_24(self, value, key):
        if isinstance(value, dict):
            if value.get("time") == 24 or value.get("time") == "2400":
                self.use24.add("time")
            for k, v in value.items():
                self._find_24(v, k)
        elif isinstance(value, list):
            for v in value:
                self._find_24(v, key)
        elif isinstance(value, str) and key and re.search(r"(?:\s|\.|\d{8})24:?00$", value):
            self.use24.add(key)

    def local(self, when, daily):
        """A naive local wall-clock time, moved: by whole days for daily rows, else by `hours` through UTC."""
        if daily:
            return when + timedelta(days=self.days)
        aware = when.replace(tzinfo=self.zone)
        return (aware.astimezone(timezone.utc) + timedelta(hours=self.hours)).astimezone(self.zone).replace(tzinfo=None)

    def string(self, key, value, daily):
        for pattern, fmt in FORMATS:
            m = pattern.match(value)
            if m:
                try:
                    when = _parse(*m.groups())
                except ValueError:
                    return value
                return _format(fmt, self.local(when, daily), key in self.use24)
        m = ISO.match(value)
        if m:
            y, mo, d, h, mi, s, ms = m.groups()
            delta = timedelta(days=self.days) if daily else timedelta(hours=self.hours)
            when = datetime(int(y), int(mo), int(d), int(h), int(mi), int(s)) + delta
            return when.strftime("%Y-%m-%dT%H:%M:%S.") + ms + "Z"
        for pattern, fmt in DATE_ONLY:
            m = pattern.match(value)
            if m:
                try:
                    when = _parse(*m.groups())
                except ValueError:
                    return value
                return _format(fmt, when + timedelta(days=self.days), False)
        if key == "liveTime" and re.fullmatch(r"\d{4}", value):
            # A time of day without a date: read it on the anchor's local date.
            when = datetime.combine(self.anchor_date, datetime.min.time()) + timedelta(
                hours=int(value[:2]), minutes=int(value[2:]))
            return self.local(when, daily).strftime("%H%M")
        return value

    def pair(self, row, daily):
        """A row with `date` (YYYYMMDD) and `time` (an hour number, or HHMM text)."""
        date, time = row["date"], row["time"]
        if not (isinstance(date, str) and re.fullmatch(r"20\d{6}", date)):
            return None
        if isinstance(time, int) and 0 <= time <= 24:
            when = self.local(_parse(date[:4], date[4:6], date[6:], time), daily)
            if "time" in self.use24 and when.hour == 0:
                day = when - timedelta(days=1)
                return day.strftime("%Y%m%d"), 24
            return when.strftime("%Y%m%d"), when.hour
        if isinstance(time, str) and re.fullmatch(r"\d{4}", time):
            when = self.local(_parse(date[:4], date[4:6], date[6:], time[:2], time[2:]), daily)
            if "time" in self.use24 and when.hour == 0 and when.minute == 0:
                day = when - timedelta(days=1)
                return day.strftime("%Y%m%d"), "2400"
            return when.strftime("%Y%m%d"), when.strftime("%H%M")
        return None

    def apply(self, value, key=None, daily=False):
        if isinstance(value, dict):
            out = {}
            moved = self.pair(value, daily) if "date" in value and "time" in value else None
            for k, v in value.items():
                if moved and k == "date":
                    out[k] = moved[0]
                elif moved and k == "time":
                    out[k] = moved[1]
                else:
                    out[k] = self.apply(v, k, daily or k in DAILY_LISTS)
            return out
        if isinstance(value, list):
            return [self.apply(v, key, daily) for v in value]
        if isinstance(value, str):
            return self.string(key, value, daily)
        return value


def anchor(response):
    """The response's own clock: the KMA station observation, or the VC fetch time, as an aware datetime."""
    current = response.get("current") or {}
    stamp = current.get("stnDateTime")
    if isinstance(stamp, str) and re.fullmatch(r"\d{4}\.\d{2}\.\d{2}\.\d{2}:\d{2}", stamp):
        return datetime.strptime(stamp, "%Y.%m.%d.%H:%M").replace(tzinfo=ZoneInfo("Asia/Seoul")), ZoneInfo("Asia/Seoul")
    zone = ZoneInfo(response["timezone"]["timezoneId"])
    fetched = datetime.strptime(response["pubDate"]["VC"], "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=timezone.utc)
    return fetched.astimezone(zone), zone


def shifted(response, now):
    """`response` moved so its anchor lies within the hour before `now`; returns (response, hours, days)."""
    start, zone = anchor(response)
    hours = int((now - start).total_seconds() // 3600)
    moved = (start.astimezone(timezone.utc) + timedelta(hours=hours)).astimezone(zone)
    days = (moved.date() - start.date()).days
    return Shift(response, hours, days, zone, start.date()).apply(response), hours, days


def load(name):
    return json.loads((CORPUS / f"{name}.json").read_text(encoding="utf-8"))


def route(path):
    """The logged name of a request path: never the path itself, which carries the coordinates."""
    return "weather-coord" if COORD_ROUTE.fullmatch(path) else "unknown"


def answer(target, bodies):
    """(status, body, log entry) for a GET of `target` (path and query)."""
    path = target.split("?", 1)[0]
    m = COORD_ROUTE.fullmatch(path)
    if m is None:
        return 404, b"{}", {"method": "GET", "route": route(path), "status": 404}
    name = "vc-london" if 45 <= float(m.group(1)) <= 60 else "kma-seoul"
    return 200, bodies[name], {"method": "GET", "route": route(path), "status": 200}


def write_atomically(path, text):
    tmp = path.with_name(path.name + ".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def main():
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    port, log, ready = int(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
    ready.unlink(missing_ok=True)
    now = datetime.now(timezone.utc)
    bodies, record = {}, {"started": now.isoformat(timespec="seconds"), "responses": {}, "requests": []}
    for name in ("kma-seoul", "vc-london"):
        body, hours, days = shifted(load(name), now)
        bodies[name] = json.dumps(body, ensure_ascii=False).encode("utf-8")
        record["responses"][name] = {"hours": hours, "days": days}
    lock = threading.Lock()

    def save():
        write_atomically(log, json.dumps(record, ensure_ascii=False, indent=1) + "\n")

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            status, payload, entry = answer(self.path, bodies)
            with lock:
                record["requests"].append(entry)
                save()
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

    try:
        server = ThreadingHTTPServer(("127.0.0.1", port), Handler)  # binds and listens
    except OSError as error:
        print(f"fixture server: cannot listen on 127.0.0.1:{port}: {error.strerror}", file=sys.stderr)
        return 2
    save()
    write_atomically(ready, json.dumps(record["responses"]) + "\n")
    server.serve_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main())
