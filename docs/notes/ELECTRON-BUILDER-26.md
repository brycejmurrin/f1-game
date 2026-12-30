# electron-builder 26 packaging notes (2026-09-29)

Summary: Desktop packaging on electron-builder 26 (pinned in `desktop/package.json`): the fetched docs behind the NSIS, `extraResources` and asar options, and why not the 27 alpha.

Task 25 / desktop packaging. Training-data memory of flags is not evidence;
these URLs were fetched this session.

- electron-builder overview + v26 vs v27 warning (do **not** use 27 alpha):
  https://www.electron.build/docs/
- NSIS options including `deleteAppDataOnUninstall` (one-click installer only
  in the docs; we still set it false with `oneClick: false`):
  https://www.electron.build/docs/nsis/
- Platform `extraResources` / `asar` (site outside asar, app code in asar):
  https://www.electron.build/electron-builder.interface.platformspecificbuildoptions
- Playwright `_electron` (existing spike smoke, not re-litigated here):
  https://playwright.dev/docs/api/class-electron
- Electron Range/`net.fetch` gap the protocol handler works around:
  https://github.com/electron/electron/issues/38749

Pinned in-tree: `desktop/package.json` `devDependencies` holds the current
`electron` and `electron-builder` versions (builder stays on 26, not 27).
