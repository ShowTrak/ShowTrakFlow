# Changelog

All notable changes to this project will be documented in this file.

The format is based on Keep a Changelog, and this project adheres to Semantic Versioning.

## [Unreleased]

## [0.2.0-beta.4] - 2026-12-29

### Changed

- The Software Update window has no Close button at the bottom any more: the X
  at the top right closes it. Its gaps are even, and the boxes and the changelog
  have no outlines.
- Beta versions have their own icon, so you can tell them from a full release:
  as the app's icon, on the loading screen and in the About window. It is in the
  app's own colour, with a white grid.
- The icon is rounded on every system. The Linux packages now install
  the app's own icon, where they used to install a general one.

## [0.2.0-beta.2] - 2026-12-27

### Changed

- Rounded corners are now squircles, in the window and the Web UI, as in the
  other ShowTrak apps. A browser that cannot draw them, such as Safari or
  Firefox, shows the corners it did before.

## [0.2.0-beta.1] - 2026-12-24

### Added

- Preferences for the Web UI and OSC ports and addresses. The Web UI passcode
  is entered on a keypad, and stays with the computer instead of the show file.
- A Stable and a Beta update channel, and automatic updates, off by default,
  that never restart the app mid-show.
- A copy of a show file is kept in the Backups folder before a newer version
  upgrades it.
- A Web UI window with the page's addresses and a QR code, and a list of
  keyboard shortcuts.

### Changed

- ShowTrak Flow is rebuilt on the same code as ShowTrak Server and ShowTrak
  Timers, and looks like them: the same title bar, bottom bar, menus,
  Preferences, windows, notifications and confirmations.
- Show files now end in .showtrakflow. Files from 0.1 (.ShowTrak) still open,
  from Open Show File.
- Flows, flags, users, colours and chat rooms can only be changed in Edit mode,
  as scenes already were. Groups in the queue and in the scenes can still be
  edited in both modes.
- Items are deleted from their editor.
- The Web UI is served on port 4400. It was 3000, which ShowTrak Server uses.

### Fixed

- Deleting a scene no longer loses the groups in it: they go back to the queue.
  Groups lost this way before are put back in the queue when the show is opened.
- ShowTrak Flow no longer announces itself on the network as a ShowTrak Server,
  which Clients could try to connect to.
- Show Colours that were deleted or renamed no longer come back when the app
  starts.

### Removed

- The windows and settings left over from ShowTrak Server that did nothing here,
  such as Wake on LAN and script editing.

[Unreleased]: https://github.com/ShowTrak/ShowTrakFlow/compare/v0.2.0-beta.4...HEAD
[0.2.0-beta.4]: https://github.com/ShowTrak/ShowTrakFlow/compare/v0.2.0-beta.2...v0.2.0-beta.4
[0.2.0-beta.2]: https://github.com/ShowTrak/ShowTrakFlow/compare/v0.2.0-beta.1...v0.2.0-beta.2
[0.2.0-beta.1]: https://github.com/ShowTrak/ShowTrakFlow/compare/v0.1.1...v0.2.0-beta.1
