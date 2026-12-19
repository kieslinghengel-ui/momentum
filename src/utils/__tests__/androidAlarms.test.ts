import { it, expect, vi } from 'vitest';
import { invoke as invokeCommand } from '@tauri-apps/api/core';
import { cancel } from '@tauri-apps/plugin-notification';
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/plugin-notification', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tauri-apps/plugin-notification')>()),
  cancel: vi.fn(async () => {}),
}));
it('arms a session and daily reminder, then cancels both without duplicates', async () => {
  Object.assign(window, { __TAURI_INTERNALS__: {} });
  const { syncAndroidAlarms } = await import('../androidAlarms');
  Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
  const at = Date.now() + 60000;
  const daily = {
    key: 'one',
    hour: 8,
    minute: 30,
    title: 'daily',
    body: 'start',
  };
  const session = { at, title: 'finish', body: 'done' };
  await syncAndroidAlarms([daily, session]);
  await syncAndroidAlarms([daily, session]);
  expect(invokeCommand).toHaveBeenCalledTimes(2);
  expect(invokeCommand).toHaveBeenCalledWith('plugin:notification|notify', {
    options: expect.objectContaining({
      id: 1700000001,
      schedule: {
        interval: {
          interval: { hour: 8, minute: 30, second: 0 },
          allowWhileIdle: true,
        },
      },
    }),
  });
  expect(invokeCommand).toHaveBeenCalledWith('plugin:notification|notify', {
    options: expect.objectContaining({
      id: 1700000000,
      schedule: {
        at: { date: new Date(at), repeating: false, allowWhileIdle: true },
      },
    }),
  });
  await syncAndroidAlarms([daily]);
  expect(cancel).toHaveBeenCalledWith([1700000000]);
  await syncAndroidAlarms([]);
  expect(cancel).toHaveBeenLastCalledWith([1700000000, 1700000001]);
});
