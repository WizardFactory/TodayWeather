#!/usr/bin/env python3
"""Judges run-tab-switch-check.sh's evidence (#3263 criterion 1): the hosted test passed with its twelve switches, the
app requested the banner and nothing else (no App Open, native or interstitial request), and every Ads SDK request is a
banner. Writes <out>/summary.json.

    check_tab_switch.py <out-dir> <xcodebuild exit status>

test_check_tab_switch.py covers the judgement.
"""
import json
import re
import sys
from pathlib import Path


def judge(out: Path, status: int) -> dict:
    log = (out / "tab-switch.oslog").read_text(encoding="utf-8", errors="replace").splitlines()
    xcodebuild = (out / "xcodebuild.log").read_text(encoding="utf-8", errors="replace")
    retired = re.compile(r"\b(native|interstitial) (request|loaded|failed|impression|show)\b|"
                         r"GADAdLoader|GADNativeAd|GADInterstitialAd|NativeAdLoader|InterstitialAd\.load")
    count = lambda pattern: sum(1 for line in log if re.search(pattern, line))
    # The Ads SDK's own ad requests: WebKit's Safe Browsing lookup logs each `mads/gma` request URL (one or more lines per
    # request; distinct URLs counted). Its `format` names the format: `<w>x<h>_mb` a banner, `interstitial...` an
    # interstitial (App Open requests carry an App Open marker), a native format `native...` or native templates.
    urls = sorted({m.group(1) for line in log for m in [re.search(
        r"SafeBrowsing:Lookup\] Look up a url (https://googleads\.g\.doubleclick\.net/mads/gma\?\S+)", line)] if m})
    def sdk_format(url):
        fmt = (re.search(r"[?&]format=([^&]*)", url) or [None, ""])[1]
        if "native" in fmt or "native_templates=" in url:
            return "native"
        if re.fullmatch(r"\d+x\d+(_[a-z]+)?", fmt):
            return "banner"
        if fmt.startswith("interstitial"):
            return "app_open" if re.search(r"[?&](aot|app_open)=", url) else "interstitial"
        return "other:" + fmt
    sdk = {}
    for url in urls:
        sdk[sdk_format(url)] = sdk.get(sdk_format(url), 0) + 1
    summary = {
        "test_passed": status == 0 and "hourlyDailySwitchesRequestOnlyTheBanner" in xcodebuild
        and re.search(r"Test .*hourlyDailySwitchesRequestOnlyTheBanner.* passed", xcodebuild) is not None,
        "log_lines": len(log),
        "requests": {"banner": count(r"\bbanner request\b"), "app_open": count(r"\bapp_open request\b"),
                     "native": count(r"\bnative request\b"), "interstitial": count(r"\binterstitial request\b")},
        "banner_loaded": count(r"\bbanner loaded\b"),
        "sdk_requests": sdk,
        "retired_lines": [line.strip() for line in log if retired.search(line)][:20],
        "switches": len(re.findall(r"TAB-SWITCH \d+ ", xcodebuild)),
    }
    summary["passed"] = (summary["test_passed"] and summary["requests"]["banner"] > 0 and summary["switches"] == 12
                         and summary["requests"]["app_open"] == 0
                         and summary["requests"]["native"] == 0 and summary["requests"]["interstitial"] == 0
                         and sdk.get("banner", 0) > 0 and set(sdk) <= {"banner"} and not summary["retired_lines"])
    (out / "summary.json").write_text(json.dumps(summary, indent=1) + "\n", encoding="utf-8")
    return summary


if __name__ == "__main__":
    result = judge(Path(sys.argv[1]), int(sys.argv[2]))
    print(json.dumps(result, indent=1))
    sys.exit(0 if result["passed"] else 1)
