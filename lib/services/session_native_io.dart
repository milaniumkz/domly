import 'dart:io';

bool get nativeMobileSessionStorage => Platform.isAndroid || Platform.isIOS;
