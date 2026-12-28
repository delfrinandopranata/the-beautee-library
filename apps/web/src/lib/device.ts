/**
 * Everything the app asks of the device beyond drawing a page: sharing, the clipboard, the calendar
 * and alerts. Screens use only this module, so a native shell would replace this one file. Each call
 * says what happened instead of failing, because every screen needs another way when it is refused.
 */

/** Put text on the clipboard. False means the screen has to show it so the person can copy it. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Refused, or the browser has no clipboard for pages.
    return false;
  }
}

export const canShare = (): boolean => typeof navigator.share === 'function';

/** Open the share menu. Closing it is a choice, and only a refusal needs another way. */
export async function shareLink(url: string): Promise<'done' | 'closed' | 'refused'> {
  try {
    await navigator.share({ url });
    return 'done';
  } catch (e) {
    return e instanceof DOMException && e.name === 'AbortError' ? 'closed' : 'refused';
  }
}

/** Hand a file to the browser as a download. False when the browser refuses straight away. */
export function saveFile(name: string, content: Blob): boolean {
  try {
    const url = URL.createObjectURL(content);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return true;
  } catch {
    return false;
  }
}

/** Pass a visit to the calendar app. A browser never tells whether a calendar really took it. */
export const addToCalendar = (file: { name: string; ics: string }): boolean => saveFile(file.name, new Blob([file.ics], { type: 'text/calendar;charset=utf-8' }));

export type AlertState = NotificationPermission | 'unavailable';
export const alertState = (): AlertState => (typeof Notification === 'undefined' ? 'unavailable' : Notification.permission);

/** An iPhone or iPad in the browser. There, alerts only exist for an app on the Home Screen. An iPad calls itself a Mac. */
export const appleTouch = (): boolean =>
  (/iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) && !matchMedia('(display-mode: standalone)').matches;

/** Ask to show alerts. Call it only from a button that says so. */
export async function askForAlerts(): Promise<AlertState> {
  if (alertState() !== 'default') return alertState();
  try {
    return await Notification.requestPermission();
  } catch {
    return 'unavailable';
  }
}

/** Show an alert outside the page. `path` opens when it is pressed and no window of the app is left. */
export async function showAlert(title: string, body: string, path: string): Promise<void> {
  if (alertState() !== 'granted') return;
  const options = { body, tag: 'notice', icon: '/brand/icon-192.png', data: path };
  try {
    // Phones only allow alerts from the service worker.
    const worker = await navigator.serviceWorker?.getRegistration();
    if (worker?.active) return await worker.showNotification(title, options);
    const alert = new Notification(title, options);
    alert.onclick = () => {
      window.focus();
      alert.close();
    };
  } catch {
    // The notice itself stays in the app.
  }
}

/** The number on the icon of the installed app. Nothing happens where there is no such icon, or without permission. */
export function markIcon(count: number): void {
  void navigator.setAppBadge?.(count).catch(() => undefined);
}
