// Firebase can focus an existing tab without loading the notification URL.
self.addEventListener('notificationclick', (event) => {
  const message = event.notification.data?.FCM_MSG;
  const href = message?.fcmOptions?.link;
  if (message?.data?.adminSurface !== 'true' || !href) return;
  const url = new URL(href, self.location.origin);
  if (url.origin !== self.location.origin || url.pathname !== '/admin/') return;

  event.stopImmediatePropagation();
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
    const admin = windows.find((client) => new URL(client.url).pathname === '/admin/');
    if (admin && admin.url === url.href) return admin.focus();
    return self.clients.openWindow(url.href);
  })());
});

importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: 'AIzaSyATusQAZ4b14N8aUUPREx7AUU5X0dmbLw4',
  authDomain: 'domly-d0f91.firebaseapp.com',
  projectId: 'domly-d0f91',
  storageBucket: 'domly-d0f91.firebasestorage.app',
  messagingSenderId: '288330515337',
  appId: '1:288330515337:web:d894db4a58831b07cd9758',
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  // Firebase displays notification payloads itself and preserves fcmOptions.link
  // for notification clicks. A second manual notification loses that link.
  if (payload.notification) return;
  const notification = payload.notification || {};
  const data = payload.data || {};
  const title = notification.title || 'DomLY';
  const options = {
    body: notification.body || '',
    icon: '/icons/Icon-192.png',
    badge: '/icons/Icon-192.png',
    data,
  };
  self.registration.showNotification(title, options);
});
