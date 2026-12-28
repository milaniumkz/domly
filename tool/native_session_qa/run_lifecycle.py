#!/usr/bin/env python3
"""Run the alternate DomLY native debug APK/app on one dedicated emulator.

No production packages, servers, credentials, signing keys, or account data.
Each phase must return a fresh durable JSON receipt from real device storage.
"""
import argparse
import json
import pathlib
import re
import subprocess
import time

PACKAGE = "com.domly.nativeqa.customer"
MARKER = "domly-native-qa.json"
PHASES = [
    "fresh_orphan_guard_legacy_seeded",
    "legacy_migrated_refresh_outage_preserved",
    "restart_retry_same_proof_rotated",
    "restart_successor_logout_cleared",
    "logout_persisted_reseeded",
    "active_before_removal",
]


def command(*args, check=True):
    result = subprocess.run(args, text=True, capture_output=True, timeout=120)
    if check and result.returncode:
        raise RuntimeError(f"{args[0]} {args[1]} failed (code {result.returncode}): {result.stderr[-500:]}")
    return result


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--platform", choices=["android", "ios"], required=True)
    ap.add_argument("--device", required=True, help="Explicit emulator serial or dedicated iOS simulator UUID")
    ap.add_argument("--app", required=True, type=pathlib.Path)
    ap.add_argument("--report", required=True, type=pathlib.Path)
    args = ap.parse_args()
    if args.platform == "android":
        assert args.device.startswith("emulator-"), "refuse physical Android or non-emulator serial"
    else:
        assert re.fullmatch(r"[0-9a-fA-F-]{36}", args.device), "require explicit simulator UUID"
    app = args.app.resolve()
    assert app.exists()
    args.report.parent.mkdir(parents=True, exist_ok=True)
    report = {"platform": args.platform, "device": args.device, "package": PACKAGE,
              "scope": "debug simulator storage and synthetic API only", "steps": []}

    def adb(*cmd, check=True):
        return command("adb", "-s", args.device, *cmd, check=check)

    def sim(*cmd, check=True):
        return command("xcrun", "simctl", *cmd, check=check)

    def terminate():
        if args.platform == "android":
            adb("shell", "am", "force-stop", PACKAGE)
            assert not adb("shell", "pidof", PACKAGE, check=False).stdout.strip()
        else:
            sim("terminate", args.device, PACKAGE, check=False)

    def install():
        if args.platform == "android":
            adb("install", str(app))
        else:
            sim("install", args.device, str(app))

    def uninstall(check=True):
        if args.platform == "android":
            adb("uninstall", PACKAGE, check=check)
        else:
            sim("uninstall", args.device, PACKAGE, check=check)

    def marker_path():
        container = sim("get_app_container", args.device, PACKAGE, "data").stdout.strip()
        assert container, "no dedicated app data container"
        return pathlib.Path(container) / "Documents" / MARKER

    def remove_marker():
        if args.platform == "android":
            adb("shell", "run-as", PACKAGE, "rm", "-f", f"app_flutter/{MARKER}")
        else:
            marker_path().unlink(missing_ok=True)

    def read_marker():
        if args.platform == "android":
            r = adb("shell", "run-as", PACKAGE, "cat", f"app_flutter/{MARKER}", check=False)
            return r.stdout if not r.returncode else ""
        path = marker_path()
        return path.read_text() if path.exists() else ""

    previous_pid = None

    def launch(expect, cycle, phase):
        nonlocal previous_pid
        terminate()
        remove_marker()
        if args.platform == "android":
            adb("shell", "am", "start", "-W", "-n", f"{PACKAGE}/com.example.domly.MainActivity")
        else:
            sim("launch", args.device, PACKAGE)
        deadline = time.monotonic() + 120
        data = None
        while time.monotonic() < deadline:
            raw = read_marker()
            try:
                data = json.loads(raw) if raw else None
            except json.JSONDecodeError:
                data = None
            if data is not None:
                break
            time.sleep(0.7)
        assert data is not None, f"no fresh marker for {cycle}/{expect}"
        entry = {"cycle": cycle, "expected": expect, **data}
        report["steps"].append(entry)
        args.report.write_text(json.dumps(report, indent=2))
        assert data.get("status") == expect, f"{cycle}: expected {expect}; got {data}"
        assert data.get("phase") == phase and data.get("platform") == args.platform
        assert data.get("pid") != previous_pid, "not a new app process"
        previous_pid = data["pid"]
        print(f"{cycle} phase {phase}: {expect} (pid {previous_pid})", flush=True)

    try:
        # Never use an existing app process; package is QA-only.
        uninstall(check=False)
        install()
        for index, phase in enumerate(PHASES):
            launch(phase, "first_install", index)
        terminate()
        if args.platform == "android":
            r = adb("shell", "pm", "clear", PACKAGE)
            assert "Success" in r.stdout
            for index, phase in enumerate(PHASES):
                launch(phase, "clear_data", index)
            terminate()
        # At this point an active fixture exists durably. Reinstall must start
        # fresh even if iOS Keychain persists (observed boolean in report).
        uninstall()
        install()
        launch(PHASES[0], "uninstall_reinstall", 0)
        report["result"] = "PASS"
    except Exception as exc:
        report["result"] = "FAIL"
        report["error"] = str(exc)
        raise
    finally:
        args.report.write_text(json.dumps(report, indent=2))
        terminate()
        uninstall(check=False)


if __name__ == "__main__":
    main()
