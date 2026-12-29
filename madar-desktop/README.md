# Madar desktop (Windows)

Opens the live Madar site in its own window, stays in the tray, and runs a new task across the screen above any open program.

- The site calls `window.madarDesktop.task(...)` for a new task (`madar-source/src/lib/desktop.ts`). The site must be live with that file for tasks to run.
- Updates to the site reach the program by themselves. Only changes in this folder need a new installer.
- `.github/workflows/desktop.yml` tests it on Windows and builds the installer (artifact `Madar-Setup`, and a draft release). It isn't code-signed.
- `npm start` runs it; `MADAR_URL` points it at another copy of the site (development only).
