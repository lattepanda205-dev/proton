# Manual Smoke Checklist

1. Install the generated NSIS `.exe`, confirm Start Menu and desktop shortcuts, and launch the app.
2. Open the wrapper settings drawer from the sidebar control and with `Ctrl+,`, then verify the drawer closes with `Escape` and after tray restore.
3. Toggle `Enable notifications`, `Close to tray`, `Launch on login`, `Start minimized`, and `Handle mailto links` from the in-app drawer, quit, relaunch, and confirm the settings persist.
4. Add a second Proton account from the drawer, rename it inline, switch between accounts, remove the secondary account, and re-add it to confirm the Proton background-account lifecycle stays intact.
5. Run `npm run prepare:google-oauth` with the real Google Desktop OAuth client available in env, package the app, then connect a Gmail account from the drawer with `Continue with Google`, finish sign-in in the default browser, and confirm the Gmail workspace opens inside the app instead of the browser.
6. In the Gmail workspace, verify labels load, search works, a thread opens in the reader pane, reply and compose open, drafts save, send succeeds, and archive/star/read/unread/trash actions update the UI.
7. Sign in to Proton Mail, open the Proton app switcher, and confirm Mail stays in the main account window while supported Proton destinations open inside wrapper windows instead of the external browser.
8. Send or receive a Proton test email and a Gmail test email, then confirm the unread overlay badge, compact switcher badge, drawer unread badges, and tray tooltip update without leaking counts across accounts or providers.
9. Close the window and confirm the tray icon remains. Send another Proton or Gmail test email and confirm a grouped or single Windows notification appears while the app stays hidden.
10. Click a Proton notification and confirm the existing Proton account window restores and focuses. Click a Gmail notification and confirm the Gmail workspace restores and opens the correct thread. If shown, use the Gmail `Mark read` action and confirm the unread count drops.
11. Disconnect the network, confirm the drawer runtime status shows `Offline`, reconnect, and confirm it returns to `Online`.
12. Trigger a `mailto:` link from another app or the Run dialog and confirm the running app focuses and forwards the compose intent into the active provider workspace.
13. Download an attachment, upload a file into a draft, drag and drop an attachment into a draft, copy and paste content into a draft, open an external link, and verify each flow uses native Windows behavior.
14. Use `Clear app data` from the drawer, confirm Proton sessions, Gmail linkage, local drafts, and desktop state reset, then uninstall from Windows settings and verify the app entry is removed.
