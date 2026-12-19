import { invokeCommand } from './tauri-bridge';

type Alarm = { title: string; body: string } & (
  { at: number } | { key: string; hour: number; minute: number }
);
const SESSION = 1700000000;
const COUNT = 'momentum.android.daily.count';
let queue = Promise.resolve();
const installed = new Map<number, string>();

function indexAlarms(plan: Alarm[]) {
  const desired = new Map<number, Alarm>();
  let count = 0;
  for (const alarm of plan) {
    if ('at' in alarm) {
      if (alarm.at > Date.now()) desired.set(SESSION, alarm);
    } else desired.set(SESSION + ++count, alarm);
  }
  return { desired, count };
}

// Serialize changes so a late native response cannot undo a pause or edit.
export function syncAndroidAlarms(plan: Alarm[]) {
  const apply = async () => {
    const { cancel, Schedule } =
      await import('@tauri-apps/plugin-notification');
    const { desired, count } = indexAlarms(plan);
    const oldCount = Math.min(10000, Number(localStorage.getItem(COUNT)) || 0);
    const obsolete: number[] = [];
    if (!desired.has(SESSION)) obsolete.push(SESSION);
    for (let i = count + 1; i <= oldCount; i++) obsolete.push(SESSION + i);
    if (obsolete.length) await cancel(obsolete);
    for (const id of obsolete) installed.delete(id);
    localStorage.setItem(COUNT, String(count));
    for (const [id, alarm] of desired) {
      const fingerprint = JSON.stringify(alarm);
      if (installed.get(id) === fingerprint) continue;
      const schedule =
        'at' in alarm
          ? Schedule.at(new Date(alarm.at), false, true)
          : Schedule.interval(
              { hour: alarm.hour, minute: alarm.minute, second: 0 },
              true,
            );
      // Await the native command, unlike the fire-and-forget Web Notification shim.
      await invokeCommand('plugin:notification|notify', {
        options: {
          id,
          title: alarm.title,
          body: alarm.body,
          autoCancel: true,
          schedule,
        },
      });
      installed.set(id, fingerprint);
    }
  };
  queue = queue.then(apply, apply);
  return queue;
}
