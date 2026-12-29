/* Notification click handler loaded by Workbox service worker */
self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  const targetUrl =
    (event.notification.data && typeof event.notification.data.url === 'string' && event.notification.data.url) ||
    '/';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(function (clientList) {
        for (let i = 0; i < clientList.length; i += 1) {
          const client = clientList[i];
          if ('focus' in client) {
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});
