import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { nextReminderAt, parseReminderTime } from '../../domain/dailyReminder';
import { useSystemNotificationState } from '../../hooks/useSystemNotificationState';
import { useI18n } from '../../i18n';
import { systemNotificationService } from '../../services/platform/SystemNotificationService';
import type { ActiveSession, Chain } from '../../types';
import { fireAndForget } from '../../utils/fireAndForget';
import {
  getDailyReminderTimes,
  subscribeDailyReminderTimes,
} from '../../utils/local-preferences/dailyReminders';
import { syncAndroidAlarms } from '../../utils/androidAlarms';
import { isTauri, isTauriDesktop, isTauriMobile } from '../../utils/platform';
import { invokeCommand } from '../../utils/tauri-bridge';

interface ScheduledReminder {
  key: string;
  time: string;
  hour: number;
  minute: number;
  title: string;
  body: string;
}

/**
 * Runs this device's daily chain reminders. The desktop app hands the list
 * to Rust, which keeps time while the window is hidden; the web app keeps a
 * timer while the page is open. Android schedules notifications with the OS.
 */
export function useDailyReminderScheduler(
  chains: Chain[],
  enabled: boolean,
  session?: ActiveSession | null,
): void {
  const { t } = useI18n();
  const times = useSyncExternalStore(
    subscribeDailyReminderTimes,
    getDailyReminderTimes,
  );
  const notifications = useSystemNotificationState();
  const canNotify =
    notifications.enabled && notifications.permission === 'granted';

  const reminders = useMemo<ScheduledReminder[]>(
    () =>
      chains.flatMap((chain) => {
        const time = times[chain.id];
        const parsed = time ? parseReminderTime(time) : null;
        if (!time || !parsed || chain.deletedAt) return [];
        return [
          {
            key: chain.id,
            time,
            ...parsed,
            title: t('dailyReminder.notificationTitle', {
              chainName: chain.name,
            }),
            body: chain.trigger
              ? t('dailyReminder.notificationBody', { trigger: chain.trigger })
              : t('dailyReminder.notificationBodyPlain'),
          },
        ];
      }),
    [chains, times, t],
  );

  const android = isTauriMobile && /Android/i.test(navigator.userAgent);
  const active = session && chains.find((c) => c.id === session.chainId);
  const deadline =
    active &&
    session &&
    !active.isDurationless &&
    !session.isPaused &&
    session.duration > 0
      ? session.startedAt.getTime() +
        session.duration * 60000 +
        session.totalPausedTime
      : 0;
  const plan =
    android && enabled && notifications.initialized
      ? JSON.stringify(
          canNotify
            ? [
                ...reminders.map(({ key, hour, minute, title, body }) => ({
                  key,
                  hour,
                  minute,
                  title,
                  body,
                })),
                ...(deadline && active
                  ? [
                      {
                        at: deadline,
                        title: t('focusMode.sessionEndAlarm.title'),
                        body: t('focusMode.sessionEndAlarm.body', {
                          chainName: active.name,
                        }),
                      },
                    ]
                  : []),
              ]
            : [],
        )
      : '';
  useEffect(() => {
    if (plan)
      fireAndForget(syncAndroidAlarms(JSON.parse(plan)), {
        label: 'android-alarms',
      });
  }, [plan]);
  useEffect(() => {
    if (!android) return;
    const refresh = () => {
      if (!document.hidden)
        fireAndForget(systemNotificationService.init(true), {
          label: 'permission-refresh',
        });
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [android]);

  useEffect(() => {
    if (!isTauriDesktop || !enabled) return;
    const list = canNotify
      ? reminders.map(({ key, hour, minute, title, body }) => ({
          key,
          hour,
          minute,
          title,
          body,
        }))
      : [];
    fireAndForget(invokeCommand('set_daily_reminders', { reminders: list }), {
      label: 'daily-reminders',
    });
  }, [canNotify, enabled, reminders]);

  useEffect(() => {
    if (isTauri || !enabled || !canNotify || reminders.length === 0) return;
    let timer: ReturnType<typeof setTimeout>;
    const scheduleNext = () => {
      const now = new Date();
      const upcoming = reminders.map((reminder) => ({
        reminder,
        at: nextReminderAt(reminder.time, now)!.getTime(),
      }));
      const soonest = Math.min(...upcoming.map((item) => item.at));
      timer = setTimeout(() => {
        for (const { reminder, at } of upcoming)
          if (at === soonest)
            fireAndForget(
              systemNotificationService.notifyDailyReminder(
                reminder.title,
                reminder.body,
              ),
              { label: 'daily-reminder' },
            );
        scheduleNext();
      }, soonest - now.getTime());
    };
    scheduleNext();
    return () => clearTimeout(timer);
  }, [canNotify, enabled, reminders]);
}
