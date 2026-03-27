# Proton Mail Companion

Proton Mail Companion is an independent Windows desktop app that combines two mail experiences in one installed shell:

- Proton Mail and supported Proton web apps still run through persistent live web sessions.
- Gmail runs through a built-in dark 3-pane desktop workspace backed by Google OAuth and the Gmail API.

## Status

- Windows 10/11 only
- Manual install and manual updates
- Independent wrapper, not an official Proton release
- Proton credentials stay inside Proton's web client
- Gmail OAuth tokens are stored with OS-backed encryption

## Features

- Persistent Proton Chromium profiles plus provider-aware account switching
- Proton Mail plus supported Proton app-switcher destinations through `https://mail.proton.me`
- BlueMail-style dark Gmail workspace with folders, thread list, reader pane, compose, reply, draft save, send, archive, trash, star, read/unread, and attachments
- Gmail account connection with a single `Continue with Google` browser flow
- Single-instance behavior with `mailto:` handling
- Compact mixed-provider account switcher with an in-app settings drawer
- Tray icon, close-to-tray background residency, launch-on-login, and start minimized
- Background monitoring across Proton and Gmail accounts while the app stays hidden in the tray
- Provider-aware native notifications with sender, subject, snippet, dedupe, and burst grouping
- Unread count mirrored into the tray tooltip and Windows overlay badge
- Native clipboard shortcuts, file selection, and drag/drop-friendly wrapper behavior
- External links opened in the system browser

## Development

```powershell
npm install
npm run generate:assets
npm run dev
```

For Gmail, the app uses a browser-based `Continue with Google` flow. The app loads a bundled desktop OAuth client from [build/google-oauth.local.json](/D:/EXT/proton/build/google-oauth.local.json) during local packaging, then falls back to `PROTON_COMPANION_GOOGLE_CLIENT_ID` and `PROTON_COMPANION_GOOGLE_CLIENT_SECRET` for development automation.

## Build

```powershell
npm run dist
```

Before packaging for real Gmail sign-in, keep the tracked placeholder at [build/google-oauth.json](/D:/EXT/proton/build/google-oauth.json) untouched, export the real client through env vars, and run `npm run prepare:google-oauth`. That writes the ignored local file [build/google-oauth.local.json](/D:/EXT/proton/build/google-oauth.local.json), which is what packaging uses.

The installer is written to `release/`.

## Notification Behavior

Notifications are available only while the app process is signed in and still running. If the window is closed to the tray, notification delivery can continue across configured Proton and Gmail accounts.

- Proton notifications restore and focus the correct Proton account window.
- Gmail notifications restore the Gmail workspace and can mark the thread as read.
- If the app is fully quit, no background notification delivery is expected in v1.1.

## Manual Updates

This project does not ship automatic updates. Publish a new installer, then have users download and install the newer `.exe` over the existing installation.

## Legal Note

This project is an independent compatibility wrapper for Proton's web experience. It is not affiliated with, endorsed by, or distributed by Proton AG. Do not reuse Proton's official trademarks or exact application assets when redistributing this package publicly.
