#!/usr/bin/env bash
set -euo pipefail

FLUTTER_BIN=${FLUTTER_BIN:-flutter}
# Disable for the first regular release after the holidays.
export DOMLY_NEW_YEAR_ICON="${DOMLY_NEW_YEAR_ICON:-true}"

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"


cd "$PROJECT_DIR"
"$FLUTTER_BIN" build apk --release --target lib/main_customer.dart --flavor domly \
  --dart-define=FIREBASE_API_KEY_ANDROID=AIzaSyAzPWe_eZjvjRlJ3BvqT2c9y0L6nSQSIw8 \
  --dart-define=FIREBASE_MESSAGING_SENDER_ID=288330515337 \
  --dart-define=FIREBASE_APP_ID_ANDROID_CUSTOMER=1:288330515337:android:272dcba306b05783cd9758

echo "✓ Built: build/app/outputs/flutter-apk/app-domly-release.apk"
