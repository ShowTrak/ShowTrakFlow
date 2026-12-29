# Developing ShowTrak Flow

The technical reference for building and working on ShowTrak Flow. For what it does and how to get it, see the [README](README.md) or [showtrak.co.uk](https://showtrak.co.uk).

## What This Project Is

ShowTrak Flow is a desktop app for shows an audience goes through in groups:
immersive and pulsed-entry shows, attractions. It holds the day's groups in a
queue, follows each one from scene to scene, and keeps the notes, flags and chat
the team needs along the way.

It is built on the same foundations as ShowTrak Server and ShowTrak Timers and
looks and behaves like them: the same title bar, bottom bar, menus, Preferences,
toasts, update flow and design tokens. It is still in development.

## Key Features

### Flows, the Queue and Scenes

- A **flow** is a saved list of groups for a kind of day ("Monday", "Bank
  Holiday"). There can be any number of them, in any order.
- **Loading a flow** copies its groups into the **queue** and starts the running
  show again from there. Changes made in the queue never reach the flow.
- **Scenes** are the parts of the show, in order. Each can have a length, a limit
  on how many groups fit at once, a chat room, and **milestones**: coloured
  markers on its progress bar for the moments that matter.
- **Load Next** moves the first group in the queue to the first scene. A group is
  moved between scenes by dragging it.
- A scene's timer is started from its card. It is worked out from when it was
  started, so it never drifts and carries on through a restart.
- The running show is kept in the show, so a crash or a restart loses nothing.

Everything a show is made of (flows, scenes, flags, users, colours, chat rooms)
is changed in EDIT mode. SHOW mode is for running it: the queue, the groups in
it, scene timers and chat work in both.

### Side Panels

The rail on the left opens one panel at a time beside the scenes:

- **Queue**: the groups still to come, in the order they will go in.
- **Flows**: the flows, and the groups of the one that is open.
- **Chat**: the show's rooms, and one for each scene that has one.
- **Show Settings**: the flags that can be put on a group, the remote users, the
  palette every colour choice offers, and the chat rooms.

### Alerts

The alert rules, their actions (a notification, a sound, OSC, HTTP and Discord),
the ALERTS switch and the alerts tray are ShowTrak Server's, and work. Nothing in
Flow raises an alert yet: `TRIGGER_CATALOG` (`src/Modules/AlertsManager`) is
empty, so the app says so and new rules cannot be made. Adding a trigger there,
and calling the manager's `Evaluate` where it happens, is all that is missing.

### Keyboard Shortcuts

| Keys                     | Action                             |
| ------------------------ | ---------------------------------- |
| `Ctrl/Cmd+1` / `2`       | SHOW / EDIT mode                   |
| `Ctrl/Cmd+N` / `O` / `S` | New / open / save the show file    |
| `Ctrl/Cmd+Shift+S`       | Save the show file as              |
| `Ctrl/Cmd+Y`             | Open or close the alerts           |
| `Ctrl/Cmd+U`             | Dismiss all alerts                 |
| `Ctrl/Cmd+T`             | Turn alert actions on or off       |
| `Ctrl/Cmd+,`             | Preferences                        |
| `Ctrl/Cmd+K`             | Keyboard shortcuts                 |
| `Escape`                 | Close the alerts or the open panel |

### Show Files

As in ShowTrak Server, a show is kept in a show file, here with the extension
`.showtrakflow`. New, Open, Save and Save As are in the show file menu (the file
icon in the bottom bar) and the macOS File menu. Autosave (Preferences, Machine
Settings) saves the open file every few minutes while it has changes, and when
the app closes.

Show files from 0.1 ended `.ShowTrak`, as ShowTrak Server's do, and carry
Server's file tag, so Flow tells them apart by the tables in them. They are
opened with Open Show File. A file saved by an older version is copied to the
`Backups` folder before it is upgraded, and one from a newer version that this
one cannot read is refused rather than opened and saved back without what it
does not know about.

Machine settings stay with the computer, so opening someone else's show never
changes them: updates, Auto Maximise, Stop Accidental Shutdowns, Autosave, and
the network settings (the OSC and Web UI ports and bind addresses, and the Web
UI's passcode, which is never saved into a show file).

### Web UI

A page for browsers on the network, served on port 4400 by default. For now it
only signs in: it is sent nothing about the show. As with ShowTrak Server's Web
UI it can be protected by a 4-digit passcode (Preferences, Web UI), entered on a
keypad. A browser that has entered it stays signed in (it keeps a sign-in token,
never the passcode) until the passcode is changed. The remote users in Show
Settings are not used by it yet.

### OSC Control

UDP port 3333 by default.

| Address               | Action                                                        |
| --------------------- | ------------------------------------------------------------- |
| `/API/Shutdown`       | Close ShowTrak Flow (asks if Stop Accidental Shutdowns is on) |
| `/API/Shutdown/Force` | Close ShowTrak Flow without asking                            |

The list in the app is under the menu, **OSC Reference**.

### Updates

As in ShowTrak Server: **Check for Updates** in the menu, a **Stable** or
**Beta** update channel (Beta also offers pre-releases), and optional
**Automatic Updates** that download in the background and install the next
time the app restarts. Updates never restart the app mid-show. Linux packages
(zip, deb, rpm) are updated by downloading the new version from GitHub
Releases.

## Tech Stack

[![Electron][Electronjs.org]][Electron-url] [![Bootstrap][Bootstrap.com]][Bootstrap-url] [![JQuery][JQuery.com]][JQuery-url]

Additional runtime components include Socket.IO, Express, SQLite, node-osc and
electron-updater.

## Requirements

- Node.js 24+ (CI uses Node 24)
- npm
- macOS, Windows, or Linux

## Local Development

```bash
git clone --recurse-submodules https://github.com/ShowTrak/ShowTrakFlow.git
npm ci
npm run start
```

`npm run start` builds once, then rebuilds only what each edit touches.
Renderer, markup and CSS edits reload the window in place; main-process edits
restart the app. Add `-- --no-app` to build and watch without launching
Electron.

### Useful Scripts

```bash
# Run app in development
npm run start

# Build distributables for current platform
npm run make

# Run test suite (builds first, then runs all tests against an empty
# sandboxed app-data directory, never your real shows)
npm run test

# Run one test file
npm test -- test/queue-manager.test.js

# Run tests with coverage report
npm run test:coverage

# Lint, format, typecheck
npm run lint
npm run format
npm run format:check
npm run typecheck

# Re-extract the styling shared with ShowTrak Server (see below)
npm run sync:server-css

# Cut a release (dispatches the Build workflow; see below)
npm run publish
```

### Styling Shared With ShowTrak Server

Every UI element Flow shares with ShowTrak Server takes its styling straight
from Server. `npm run sync:server-css` reads Server's stylesheet (from a
`ShowTrakServer` checkout beside this one) and writes only the rules Flow's
markup uses into `src/UI/css/parts/0*.css`. Flow's own styling lives in
`src/UI/css/parts/10-flow.css` and uses Server's design tokens. Re-run the sync
after Server's styling changes and review the diff.

Rounded corners are drawn as squircles, and the build does it: write plain
`border-radius` in the sources, with the radius a round corner would need.
The copy into `dist/` (`shared/scripts/lib/squircle-css.js`)
adds `corner-shape: squircle` and makes the radius larger by `--squircle-scale`,
so corners look as round as before and nested ones still fit. Circles, pills and
radii up to 3px stay as they are. A shape that must stay round, such as a thin
bar, says `corner-shape: round` in the same rule.

## Data and Storage

Application data root:

- Windows: `%APPDATA%/ShowTrakFlow`
- macOS: `~/Library/Application Support/ShowTrakFlow`
- Linux: `$XDG_DATA_HOME/ShowTrakFlow` or `~/.local/share/ShowTrakFlow`

Inside app data:

- `Logs/` (one file per day)
- `Storage/DB.sqlite` (the working copy of the open show)
- `state.json` (which show file is open, and whether it has unsaved changes)
- `Storage/install-settings.json` (the machine settings)
- `Backups/` (show files copied before an upgrade overwrote them)

Show files (`.showtrakflow`) live wherever you save them.

## Security Model (Desktop)

- Electron renderer isolation enabled, Node integration disabled, sandboxed
  renderer, strict Content-Security-Policy
- Navigation/window-open guards for external URLs
- IPC bridge allowlists exposed channels (`window.API`); every argument is
  validated in the main process
- The Web UI's socket accepts a sign-in and nothing else, and sends nothing about
  the show

## Build and Release Workflow

- `.github/workflows/ci.yml`: lint, format check and typecheck, then the test
  suite on Ubuntu, macOS and Windows, on every push and pull request.
- `.github/workflows/build-and-draft-release.yml`: waits for a green CI run on
  the commit, then builds on Ubuntu, macOS and Windows (macOS unsigned, signed,
  or signed + notarized), uploads the artifacts, generates `latest-mac.yml`, and
  drafts or publishes the GitHub release. A version with a pre-release part
  (`0.2.0-beta.1`) is published as a GitHub pre-release, offered only to the
  Beta channel.

Until Flow's first full release, the Stable channel has nothing to offer and
says the app is up to date, so testers need the Beta channel (Preferences,
Machine Settings). 0.1.1 has no channels and only ever sees full releases, so
its users install a beta by hand.

`npm run publish` checks the branch is pushed and CI has passed, dispatches the
Build workflow and waits for the release (`-- --draft` to stop at a draft).
Bump the version first with `npm version <x.y.z>`.

### App Icon

A version with a pre-release part (`3.39.0-beta01`) is a beta and has its own
icon. Nothing has to be switched: the files in `src/beta/` take the place of the
ones of the same name in `src/` when the app is built and packaged
(`shared/scripts/lib/beta-art.js`). They are the app icon and the pictures on the splash screen and in the About window.

The icons are made from the square artwork with
`python3 shared/scripts/make-app-icons.py <artwork folder> <folder with the app repositories>`,
which rounds them and leaves the corners transparent.

### macOS Signing/Notarization Environment Variables

Used by packaging and CI when signing/notarization is enabled:

- `APPLE_SIGN_IDENTITY`
- `APPLE_KEYCHAIN_PATH`
- `APPLE_API_KEY_PATH`
- `APPLE_API_KEY_ID`
- `APPLE_API_ISSUER_ID`

## Repository Layout

- `src/main.ts` - Electron main process and lifecycle orchestration
- `src/main/` - main-process wiring: IPC registrars, updater, services, shutdown
- `src/bridge_main.ts` - preload bridge and IPC channel allowlists
- `src/bridge_preloader.ts` - the splash window's preload bridge
- `src/common/` - scene timer maths, the show's defaults and the IPC channel
  allowlists, shared by every surface
- `src/Modules/` - the show's managers (flows, queue, scenes, show settings,
  chat, alerts), database, settings, OSC and the Web UI. `ListStore` is what each
  manager is built on: an ordered list held in memory, written through one
  transaction at a time
- `src/UI/` - desktop renderer UI, the splash window (`preloader.ts`), and the
  Web UI's script
- `src/WebUI/` - the Web UI page and its service worker
- `shared/` - `@showtrak/protocol` (git submodule): the types for everything
  that crosses a process or network boundary (`@showtrak/protocol/flow`), and
  the code shared with ShowTrak Server (see [Shared code](#shared-code))
- `test/` - Node test runner suite
- `forge.config.ts` - Electron Forge packaging/maker/signing configuration
- `eslint.config.ts` - lint rules (type-aware for the TypeScript: no `any`,
  explicit or implicit)

Everything under `src/` is TypeScript; the tests and build scripts are
JavaScript. Each surface is type-checked against its own environment by
`npm run typecheck`:

- `tsconfig.json` - the main process (compiled to `dist/` by `tsc`)
- `tsconfig.renderer.json` - the desktop renderer and the Web UI page
- `tsconfig.preloader.json` - the splash window, whose `window.API` is its own
- `tsconfig.service-worker.json` - the Web UI's service worker (no DOM)
- `tsconfig.tooling.json` - `forge.config.ts` and `eslint.config.ts`, which
  Forge and ESLint load through jiti

The browser-side code is bundled by esbuild (`scripts/build-renderer.js`).

### Types

Every type that crosses a process or network boundary is declared in the
protocol submodule's `@showtrak/protocol/flow` entry point, not in this repo:
the IPC channels (`InvokeMap`, `PushMap`), `window.API` (`FlowAPI`,
`PreloaderAPI`), the views the renderer is sent, the Web UI's socket
events, the show file's version stamps and the self-updater's status. Import
them with `import type`: the entry point has no runtime code. Types used inside
one process stay with the code that uses them, and `test/protocol-types.test.js`
fails on a type declared again here under a protocol name.

Both ends of every channel are typed by the same maps: the main process's
handlers (`src/main/rpc.ts`) and pushes (`src/main/renderer-bus.ts`), and the
preload's `invoke()` and `subscribe()` (`src/bridge_main.ts`), so a handler that
answers the wrong shape does not compile. The Web UI's Socket.IO server
and page are typed by the protocol's event maps the same way. The
channel lists themselves are runtime values in `src/common/api.ts`, inlined
again by the sandboxed preload, and both copies are checked against the
protocol's channel unions in both directions. To change a contract, change it
in ShowTrak-Protocol, then bump the `shared/` submodule.

ESLint lints the TypeScript with type information, and every typescript-eslint
`no-unsafe-*` rule is an error: a value typed `any` (an untyped `require()`,
`JSON.parse`, a third-party callback) cannot be used until it is given a type,
usually `unknown` narrowed with the guards `IsArray` and `IsRecord`
(`@showtrak/protocol/common`).

### Shared code

Code that ShowTrak Server runs too is not copied here: it comes from the
`shared/` submodule (its README's "Shared code" section describes each part),
whose TypeScript `npm run build:shared`, the first step of `npm run build`,
compiles:

- `@showtrak/protocol/runtime` - the logger, the process guards, durable file
  writes (`ReplaceFileSync`) and the update-channel rules
- `@showtrak/protocol/common` - the type guards and the lenient version order
- `@showtrak/protocol/electron-main` - the self-updater, show file
  associations, the window guards and zoom shortcuts, the first-paint signal,
  dev reload and the renderer push bus
- `@showtrak/protocol/ui/<module>` - the renderer kit: the Software Update
  modal, toasts and the confirmation dialog, the modal titlebar, release-notes
  Markdown, QR codes, the right-click menu's placement and type-to-search, the
  Preferences tabs, the HTML escaper and the error reporter
- `shared/scripts/` (plain JavaScript) - the build, dev, test and release
  tooling: the main and renderer bundles, asset and CSS builds, `npm start`,
  `npm test`, `npm run publish`, the Bootstrap Icons copy and the Electron
  locale trim. Each `scripts/<name>.js` here calls the shared one with Flow's
  settings (its bundles, asset folders and externals)

What is Flow's own (its name, release repository, file type, push channels,
filled icons, update-channel note) is passed in by a few lines of
configuration: `src/Modules/Logger`, `src/main/app-updater.ts`,
`src/main/file-associations.ts`, `src/main/renderer-bus.ts`,
`src/UI/js/app/lib/toasts.ts` and `src/UI/js/app/wire-app-updates.ts`. The
Web UI's page imports single modules (`@showtrak/protocol/common/guards`)
so that it carries nothing it does not use. A fix to the shared code is made in
ShowTrak-Protocol, then picked up by bumping the submodule.

## Support

- Discord: [ShowTrak Discord](https://discord.gg/DACmwsbSGW)
- Issues: [GitHub Issues](https://github.com/ShowTrak/ShowTrakFlow/issues)

## License

Licensed under AGPL-3.0-only. See [LICENSE](LICENSE).

[Electronjs.org]: https://img.shields.io/badge/Electron-563D7C?style=for-the-badge&logo=electron&logoColor=white
[Electron-url]: https://www.electronjs.org/
[Bootstrap.com]: https://img.shields.io/badge/Bootstrap-563D7C?style=for-the-badge&logo=bootstrap&logoColor=white
[Bootstrap-url]: https://getbootstrap.com
[JQuery.com]: https://img.shields.io/badge/jQuery-0769AD?style=for-the-badge&logo=jquery&logoColor=white
[JQuery-url]: https://jquery.com
