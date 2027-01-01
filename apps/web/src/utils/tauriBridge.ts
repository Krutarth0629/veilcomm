/**
 * Safe runtime bridge for Tauri v2 Desktop & Android builds.
 * Falls back cleanly to standard Web/PWA APIs when running in a browser.
 */
export function isTauriRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    ('__TAURI_INTERNALS__' in window || '__TAURI__' in window)
  );
}

export async function saveBlobToDevice(
  blob: Blob,
  suggestedFileName: string,
): Promise<{ saved: boolean; method: 'tauri' | 'web' }> {
  if (isTauriRuntime()) {
    try {
      const dialog = await import('@tauri-apps/plugin-dialog');
      const fs = await import('@tauri-apps/plugin-fs');
      const targetPath = await dialog.save({
        defaultPath: suggestedFileName,
      });
      if (!targetPath) return { saved: false, method: 'tauri' };
      const bytes = new Uint8Array(await blob.arrayBuffer());
      await fs.writeFile(targetPath, bytes);
      return { saved: true, method: 'tauri' };
    } catch {
      // Fallback to browser download
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = suggestedFileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { saved: true, method: 'web' };
}

export async function sendNativeNotification(
  title: string,
  body: string,
): Promise<void> {
  if (isTauriRuntime()) {
    try {
      const notif = await import('@tauri-apps/plugin-notification');
      let granted = await notif.isPermissionGranted();
      if (!granted) {
        const perm = await notif.requestPermission();
        granted = perm === 'granted';
      }
      if (granted) {
        notif.sendNotification({ title, body });
      }
      return;
    } catch {
      // fallback to web notification
    }
  }

  if (typeof Notification !== 'undefined') {
    if (Notification.permission === 'granted') {
      new Notification(title, { body, icon: '/icons/icon-192.png' });
    } else if (Notification.permission === 'default') {
      const perm = await Notification.requestPermission().catch(() => 'denied');
      if (perm === 'granted') {
        new Notification(title, { body, icon: '/icons/icon-192.png' });
      }
    }
  }
}
