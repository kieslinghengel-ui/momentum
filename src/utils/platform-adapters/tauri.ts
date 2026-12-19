import type { PlatformNotificationAdapter, NotificationPayload } from './types';
import { invokeCommand } from '../tauri-bridge';
import { isTauriMobile } from '../platform';

type PermissionState = 'default' | 'granted' | 'denied';

// The JS plugin can return the stale WebView Notification.permission after
// the user changes a grant in Android Settings. Query native state directly.
async function mobileGranted() {
  if (/Android/i.test(navigator.userAgent)) {
    return await invokeCommand<boolean>(
      'plugin:notification|is_permission_granted',
    );
  }
  return (
    await import('@tauri-apps/plugin-notification')
  ).isPermissionGranted();
}

let cachedPermissionState: PermissionState = 'default';

export const tauriNotificationAdapter: PlatformNotificationAdapter = {
  isSupported() {
    return true;
  },

  getCapabilities() {
    return {
      canRequestPermission: true,
      canShow: true,
    };
  },

  async getPermissionState(): Promise<PermissionState> {
    if (!isTauriMobile) {
      cachedPermissionState = 'granted';
      return 'granted';
    }

    const granted = await mobileGranted();
    if (granted) {
      cachedPermissionState = 'granted';
      return 'granted';
    }
    if (cachedPermissionState === 'granted') cachedPermissionState = 'denied';
    return cachedPermissionState;
  },

  async requestPermission(): Promise<PermissionState> {
    if (!isTauriMobile) {
      cachedPermissionState = 'granted';
      return 'granted';
    }

    const { requestPermission } =
      await import('@tauri-apps/plugin-notification');
    const granted = await mobileGranted();
    if (granted) {
      cachedPermissionState = 'granted';
      return 'granted';
    }

    const permission = await requestPermission();
    if (permission === 'granted') {
      cachedPermissionState = 'granted';
      return 'granted';
    }

    cachedPermissionState = permission === 'denied' ? 'denied' : 'default';
    return cachedPermissionState;
  },

  async show(options: NotificationPayload): Promise<void> {
    await invokeCommand('send_notification', {
      title: options.title,
      body: options.body,
    });
  },
};
