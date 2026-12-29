# Visual identity and shadcn/ui

The open-book mark forms a flower in the center. Use [the supplied brand materials](../../assets/README.md) and a calm editorial layout. Set titles in Petrona and forms, durations and amounts in Figtree. No other site of the owner uses these two, so keep them here. A rich plum primary action sits on a warm paper background. Use blush for selection and border contrast for separation. Use text or icons as well as color for booking status. Staff views should prioritize clear timing and legible prices over large photography.

## Implementation

Map [theme.css](../../assets/brand/theme.css) to the project's CSS variables and [shadcn/ui](https://ui.shadcn.com/docs) components. Add semantic success, attention and destructive roles with checked contrast. Use the 4 px grid, 16 px body type, 44 px design touch target and a mix of 8–16 px radii. Reserve pills for selected options and short actions. Use tabular figures for totals. Include light, dark, contrast, disabled, loading and error states.

| Component | Behavior and evidence |
|---|---|
| Service selector | Radio-like single selection, time, professional and full price or qualified range |
| Slot picker | Local date, zone and duration. Label unavailable choices and expose closest alternative |
| Appointment summary | Show every service, deposit terms, cancellation rules and total before confirmation |
| Resource calendar | Lanes by staff or station. Provide agenda list and keyboard move controls |
| Intake panel | Required and optional items separate, versioned acknowledgement, restricted fields |
| Payment drawer | Distinguish verified, pending, deposit, tip and remaining. Prevent repeat submission |
| Report table | Scoped filters, definitions, as-of time, pagination and accessible data alternative |

Customer home has direct entry to services and upcoming appointments. Use a persistent bottom action on small screens without covering content. A desk user needs date, search, new booking and exception queue immediately available. The business console groups business, team, inventory, finance and settings. Avoid duplicate navigation and decorative metrics.

## Guest pages

Guest pages are an open book. From 1024 px the title, price and main action keep the left page and stay in view, and the content runs down the right page, on the same edges as the home page (`Spread` in `apps/web/src/components/page.tsx`). Below that they are one column, and a service keeps its booking button at the bottom of a phone. The home photograph settles once. Nothing else moves by itself.
