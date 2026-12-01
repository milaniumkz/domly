#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
IOS_FLUTTER_DIR="$ROOT_DIR/ios/Flutter"
FLUTTER_BIN=${FLUTTER_BIN:-flutter}
# Disable for the first regular release after the holidays.
export DOMLY_NEW_YEAR_ICON="${DOMLY_NEW_YEAR_ICON:-true}"


ICON_CATALOG=AppIconDomly
if [[ "$DOMLY_NEW_YEAR_ICON" == true ]]; then
  ICON_CATALOG=AppIconDomlyNewYear
fi

cat > "$IOS_FLUTTER_DIR/Release.xcconfig" <<CFG
#include? "Pods/Target Support Files/Pods-Runner/Pods-Runner.release.xcconfig"
#include "Generated.xcconfig"
PRODUCT_BUNDLE_IDENTIFIER = com.domly.customer
APP_DISPLAY_NAME = DOMLY
ASSETCATALOG_COMPILER_APPICON_NAME = $ICON_CATALOG
MAPS_API_KEY =
DOMLY_URL_SCHEME = domly
CODE_SIGN_ENTITLEMENTS = Runner/Runner.entitlements
APS_ENVIRONMENT = production
CFG

if [[ -n "${MAPS_API_KEY:-}" ]]; then
  echo "MAPS_API_KEY = ${MAPS_API_KEY}" >> "$IOS_FLUTTER_DIR/Release.xcconfig"
fi

cd "$ROOT_DIR"
"$FLUTTER_BIN" build ios \
  --release \
  ${MAPS_API_KEY:+--dart-define=MAPS_API_KEY=$MAPS_API_KEY} \
  --target lib/main_customer.dart
