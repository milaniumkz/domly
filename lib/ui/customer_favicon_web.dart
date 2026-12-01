// ignore: deprecated_member_use, avoid_web_libraries_in_flutter
import 'dart:html' as html;

void setCustomerFavicon(bool enabled) {
  final icon = html.document.querySelector('link[rel="icon"]');
  final href = enabled ? 'icons/Icon-NewYear-192.png' : 'favicon.png';
  if (icon != null && icon.getAttribute('href') != href) {
    icon.setAttribute('href', href);
  }
}
