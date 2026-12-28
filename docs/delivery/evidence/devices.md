# Browsers and devices

What has run where, kept apart from what only looks ready. Update a row only after the run itself, with its date and revision.

## Browser engines

| Browser | How it is tested | Result |
| --- | --- | --- |
| Chromium, desktop and Pixel 7 emulation | `pnpm e2e`, all specs that match each project | Runs locally and in CI. See the evidence review for results |
| Firefox | `E2E_BROWSERS=all pnpm e2e`, guest flow in `site.spec.ts`. CI installs and runs it | **Passed**, 7 of 7, 24 December 2026 at 870665f, [GitHub run 51681530564](https://github.com/delfrinandopranata/the-beautee-library/actions/runs/51681530564) |
| WebKit, desktop and iPhone 15 emulation | The same | **Passed**, 14 of 14, in the same run |
| Edge | Same engine as Chromium. No separate project | **Not run** |
| Safari on a Mac | By hand. Playwright's WebKit is close to Safari but is not Safari | **Not run** |

These engines passed in both attempts of that run. One Chromium test (TBL-070) failed in the first attempt, and the second attempt passed as a whole. A failure in Firefox or WebKit is a finding, not a reason to remove a project. Offline use and updates are tested in Chromium only, because Playwright drives service workers only there.

## Real devices

None of these has been tested. An emulated phone in Chromium does not count.

| Device check | State |
| --- | --- |
| Install from Safari on an iPhone, open from the home screen, safe areas, keyboard | **Not tested**, needs an iPhone |
| Install from Chrome on an Android phone, open from the home screen, back button | **Not tested**, needs an Android phone |
| Calendar file opens in Apple Calendar and in Google Calendar | **Not tested**. The file and the copy fallback are tested in Chromium |
| Share menu, including closing it and refusing it | **Not tested**. Tests stand in for the answers of the device |
| Alerts drawn by the system, and pressing one | **Not tested**. The headless browser refuses every alert, so tests stand in for the permission and check what the app asks for |
| VoiceOver and TalkBack | **Not tested** |

## Native builds

There is no native build for iOS or Android, so none was tested, signed or submitted. The product is the installable web app. A native build is a separate decision that needs real devices, developer accounts and signing.

Everything that a native shell would replace is in `apps/web/src/lib/device.ts`: sharing, the clipboard, the calendar handoff, downloads and alerts. Safe areas are handled in CSS with `env(safe-area-inset-*)`.

## When the device says no

| Request | What the person still has |
| --- | --- |
| Clipboard | The link, code or details stay on the screen and can be selected |
| Share menu | The link is copied instead. Without a share menu only Copy is shown |
| Calendar file | The visit written out, with a button to copy it. It is also offered after a file was sent, because a browser never tells whether a calendar opened |
| Alerts | Every notice stays in the app. After a yes, the server also alerts the device while the app is closed, within about five minutes. Where the browser or the server cannot do that, alerts come while the app is open in the background, and the page says so |

Tests: `tests/e2e/site-gap-device.spec.ts` and `tests/e2e/site-gap-offline.spec.ts`.
