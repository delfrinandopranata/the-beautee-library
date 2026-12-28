# Accessibility checklist

The app follows the [checklist of the A11Y Project](https://www.a11yproject.com/checklist/) and aims at WCAG 2.2 AA. This page says how each part is met and which test looks after it. `checkPage` runs axe's WCAG 2.2 AA rules in the browser tests, and `tests/e2e/checklist.spec.ts` walks through the pages for guests and the team.

| Part | How the app meets it | Looked after by |
| --- | --- | --- |
| **Content** | Plain words in Indonesian and English. Buttons and links name what they do. Text is never justified | `packages/i18n` tests, `checklist.spec.ts` |
| **Global code** | `lang` follows the chosen language. Every page has its own title and one `main`. Zoom is never limited. No `autofocus` and no `title` tooltips | `checklist.spec.ts` |
| **Time limits** | A held time shows how long it lasts and can be chosen again. A team session ends by itself, and signing in returns to the same page | By hand |
| **Keyboard** | Visible focus everywhere, order as on the screen, no positive `tabindex`. Focus returns when a dialog closes | `layout.spec.ts`, `checklist.spec.ts` |
| **Images** | Service pictures are described. Decoration has an empty `alt` or is hidden from screen readers | `checkPage` |
| **Headings** | One `h1` on each page, and no level is left out | `checklist.spec.ts` |
| **Lists** | Lists are `ul`, `ol` or `dl` | `checkPage` |
| **Controls** | Links are `a`, actions are `button`. A skip link comes first on pages with navigation. A link that opens a new tab shows an arrow and says so | `checklist.spec.ts` |
| **Tables** | Real tables with a caption and `scope` on each heading | `checklist.spec.ts` |
| **Forms** | Every field has a label, groups have a legend, and personal fields have `autocomplete`. A mistake stands at its field in words, with an icon, tied to the field | `checkPage`, `checklist.spec.ts` |
| **Media** | Nothing plays by itself. The app has no audio and no video, except the picture of the camera while a code is scanned | `checklist.spec.ts` |
| **Appearance** | Works in forced colours, at a text size of 200% and without colour as the only sign | `layout.spec.ts` |
| **Animation** | Short, and switched off when the device asks for less motion | `styles.css` |
| **Colour contrast** | At least 4.5:1 for text and 3:1 for icons and borders, in light and dark | `checkPage` |
| **Mobile and touch** | Any orientation, no sideways scrolling from 320 pixels, controls of 44 pixels | `layout.spec.ts`, `phone-lists.spec.ts` |

## Where the app goes another way

- **List of mistakes above the form.** The checklist asks for one after a form is sent. The booking form, the care forms, a review, the waiting list form and the sheets that change many prices show it when more than one part is missing. With one mistake, and in every other form, the app moves to the first field with a mistake, where a screen reader reads the message, and marks every other one at its field.

## Not proven yet

- VoiceOver, TalkBack and NVDA have not been used on the app by a person.
- The tests run in Chromium, and the guest pages also in Firefox and WebKit on GitHub.
