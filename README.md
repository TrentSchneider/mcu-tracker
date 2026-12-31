# MCU Tracker

A standalone MCU release checklist using IndexedDB for persistent progress.

## Files

- `index.html` — page markup
- `styles.css` — visual design
- `data.js` — editable MCU catalog
- `app.js` — IndexedDB, filters, progress UI

## Sorting

The UI supports three sort modes:

- **Release date** — theatrical/streaming premiere date.
- **Chronological / story order** — editable `storyOrder` for in-universe viewing order.
- **Phase order** — MCU phase followed by the item's release-list order within the phase.

The story-order values are intentionally stored as data rather than hard-coded in the UI, so they can be corrected as Marvel updates its official chronology.

## Updating the catalog

Edit `data.js`. Each entry has:

- `id`: permanent unique identifier. Keep an existing ID unchanged so saved progress survives updates.
- `title`
- `year`
- `phase`
- `type`: `movie`, `show`, `oneshot`, or `special`
- `order`: stable catalog order
- `releaseDate`: ISO date (`YYYY-MM-DD`) used by Release Date sorting and to determine release status
- `storyOrder`: numeric in-universe ordering used by Chronological / Story sorting
- `phaseOrder`: generated from phase + catalog order for Phase sorting
- `phaseLabel` (optional): display label, including `Legacy` for the older shows excluded by the Legacy setting
- `imdbId` (optional): verified IMDb title ID, such as `tt0371746`
- `imdbSeason` (optional): verified IMDb season number for a show entry; omit it to link to the series page

Add future titles by appending an object with a new ID.

Titles become released on their release date in the viewer's local time zone.
Upcoming titles are excluded from progress totals and Continue Watching, and
their title and episode progress controls are disabled. Existing saved progress
for an upcoming title is preserved and becomes visible again when it is released.
Progress totals reflect the current type and search filters, but not status
filters. Continue Watching is independent of those filters.

## IMDb links

Each title includes an IMDb link. Verified titles open their IMDb pages; show
entries with a verified season number open that season's episode list. Titles
without a verified IMDb ID link to an IMDb search instead. Verify a title's
identity before adding its ID; do not guess based on a similar name.

The links need no API key or backend. They remain visible when the app is
offline, but opening IMDb requires an internet connection. The app does not
fetch, cache, or automatically refresh IMDb metadata.

## Settings and storage

Open the header's settings menu to include or exclude Legacy titles from the list, progress totals, and Continue Watching. Legacy titles are included by default; hiding them preserves their saved progress. The setting is stored locally and does not change the behavior of the type, status, or search filters.

The **Show unreleased titles** setting is enabled by default. When enabled, upcoming titles appear in the list and titles-shown count, but not progress totals or Continue Watching. When disabled, they are hidden until their local release date. This preference is stored locally.

The info button beside the setting explains Legacy titles; hover over it or activate it with a tap, click, or keyboard.

The **App icon badge** checkbox is off by default and appears only when the browser supports app badging. Unsupported platforms do not update a badge or change the saved preference. When enabled in a supported installed app, choose completed titles, remaining titles (including in-progress titles), or rounded completion percentage for the current type, status, and search filters. Turning it off hides the selection and clears the badge but retains the selected option. Legacy visibility also applies, and unreleased titles are excluded. A zero value or an empty view clears the badge. The badge refreshes while the app is open or when it returns to the foreground; it does not update in the background when the app is closed. On iPhone and iPad, notification permission and the app's badge setting must be enabled in system settings.

**Released today banner & button** (on by default) shows a dismissible banner the first time the app is opened on a release day, and adds a "Released today" button to the progress card (hidden when nothing releases that day) that opens a list; picking a title scrolls to it.

**Calendar reminders** opens instructions and a **Choose titles** button for a checklist of upcoming titles (respecting the Legacy setting). Create a calendar named "MCU Tracker" in the Calendar app first, then add the selected titles; the app generates an `.ics` offline with a 9:00 AM event and alert per title and remembers what was added. Events use stable IDs so re-importing updates them. A PWA cannot delete calendar events, so delete the "MCU Tracker" calendar to remove them all. The experimental cancellation file cancels previously added titles, but Apple Calendar may ignore it for plain imports.

The settings menu also lets you reset all saved progress. The reset requires confirmation and leaves filter, sorting, Legacy, unreleased-title, and badge preferences unchanged.

Progress is stored in the browser's IndexedDB database named `mcu-tracker`, in the `progress` object store. It is local to the browser/origin and requires no account or server.

## Scope

The checklist includes released MCU feature films, shows at the season/series level, all eight Marvel One-Shots, and the Special Presentations. One-Shots and specials have their own type filters and each uses a standalone completion marker. The two seasons of I Am Groot shorts are tracked as shows. Alternate-universe series such as Your Friendly Neighborhood Spider-Man are outside this catalog's scope.

The catalog was assembled against Marvel's MCU movie/TV listings and timeline. Release dates and MCU continuity can change; `data.js` is deliberately separated so the list can be maintained without touching the UI.

## App icon

The site includes a custom icon in `favicon.svg` for browser tabs and `apple-touch-icon.png`
(180×180) for iPhone/iPad Home Screen bookmarks. The Apple touch icon is explicitly linked
so iOS uses it instead of falling back to the first letter of the page title.

## Expanded show coverage

The **Legacy** label covers Agent Carter, Agents of SHIELD, Inhumans, Runaways, and Cloak & Dagger: older Marvel Television shows not listed in [Marvel's published MCU timeline](https://www.marvel.com/articles/movies/mcu-timeline-order-disney-plus). Their absence does not settle their continuity status. The timeline includes all seasons of the Netflix/Defenders Saga and I Am Groot, so they are not Legacy. Defenders Saga seasons use that label rather than an official phase label; their phase sort placement follows their release era.

### Chronological sorting note

Legacy television seasons often span multiple MCU film events, so their story-order positions are intentionally approximate at the season level. For an episode-by-episode viewing order, the catalog would need to split seasons into episode ranges around the relevant films.

## PWA

The tracker includes a Web App Manifest, install icons, locally bundled variable fonts, and a service worker with versioned application-shell caching. The current application-shell cache is `mcu-tracker-v46`.

The service worker uses a network-first strategy for navigation so an available newer `index.html` can be picked up, while the versioned cache provides the complete app shell for offline use. Installing a new application version does not affect the `mcu-tracker` IndexedDB database or saved progress.

## v21 loading screen

The initial splash screen is rendered from critical inline styles before the main stylesheet loads. It stays visible while the application restores IndexedDB progress/settings and renders the list, then fades away. A 12-second fail-open timeout prevents a stuck overlay if initialization fails.

### v22 splash subtitle

The splash-screen subtitle now has clearer word spacing and a constrained width so “Marvel Cinematic Universe” can wrap cleanly across words on narrow screens.

### v23 iOS startup images

Added eight static portrait startup images and matching `apple-touch-startup-image` declarations for common iPhone screen sizes. These images are intended to display during the iOS Home Screen app launch phase before the HTML splash and application code render. The startup images are also included in the v23 service-worker app-shell cache for offline availability. The existing HTML splash remains in place to cover app initialization after the page begins rendering.

Startup-image selection depends on iOS and the installed Home Screen web app. If the installed app continues to show its previous launch appearance, test the updated site in Safari first. Avoid removing/reinstalling the Home Screen app until saved progress has been backed up, because deleting an installed web app may affect its local browser storage.
