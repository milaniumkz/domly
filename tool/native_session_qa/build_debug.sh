#!/usr/bin/env bash
# Disposable checkout ONLY. Build an isolated QA package; never use production signing.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
platform="${1:?android or ios}"
define=(--target tool/native_session_qa/main.dart --debug --dart-define=DOMLY_NATIVE_QA=true --dart-define=DOMLY_BACKEND_BASE_URL=http://127.0.0.1:9)
if [[ "$platform" == android ]]; then
  abi="${2:-x86_64}"
  case "$abi" in x86_64) target=android-x64;; arm64-v8a) target=android-arm64;; *) exit 2;; esac
  file=android/app/build.gradle.kts
  git diff --quiet -- "$file" || { echo "Refusing dirty build config"; exit 1; }
  tmp="$(mktemp)"
  cp "$file" "$tmp"
  trap 'cp "$tmp" "$file"; rm "$tmp"' EXIT
  python3 - "$file" "$abi" <<'PY'
import pathlib, sys
p = pathlib.Path(sys.argv[1])
s = p.read_text()
assert s.count('applicationId = "com.domly.customer"') == 1
assert s.count('abiFilters += listOf("arm64-v8a")') == 1
s = s.replace('applicationId = "com.domly.customer"', 'applicationId = "com.domly.nativeqa.customer"')
s = s.replace('abiFilters += listOf("arm64-v8a")', 'abiFilters += listOf("' + sys.argv[2] + '")')
p.write_text(s)
PY
  flutter build apk --flavor domly --target-platform "$target" "${define[@]}"
  test -f build/app/outputs/flutter-apk/app-domly-debug.apk
elif [[ "$platform" == ios ]]; then
  file=ios/Flutter/Debug.xcconfig
  git diff --quiet -- "$file" || { echo "Refusing dirty build config"; exit 1; }
  tmp="$(mktemp)"
  cp "$file" "$tmp"
  trap 'cp "$tmp" "$file"; rm "$tmp"' EXIT
  printf '\nPRODUCT_BUNDLE_IDENTIFIER = com.domly.nativeqa.customer\n' >> "$file"
  flutter build ios --simulator "${define[@]}"
  /usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' build/ios/iphonesimulator/Runner.app/Info.plist | grep -Fx com.domly.nativeqa.customer
else
  exit 2
fi
