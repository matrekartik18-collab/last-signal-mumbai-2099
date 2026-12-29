# LAST SIGNAL: MUMBAI 2099 — Phase 18 Audio Upgrade

## Files

- `index.html` — the existing UI with the six independent audio sliders, mute, voice toggle and defaults button.
- `style.css` — premium audio-settings styling.
- `game.js` — centralized Web Audio manager and gameplay/music/dialogue integration.
- `AUDIO_ASSET_MANIFEST.json` — exact audio asset paths and generated-audio details.
- `PHASE18_TEST_REPORT.md` — checks performed and tests still required.

## Run

Keep `index.html`, `style.css` and `game.js` together in one folder. Run the folder through VS Code Live Server or another local HTTP server. The game's existing Three.js import map still requires access to its jsDelivr CDN. Audio itself does not require additional audio files or external audio services.

Browser autoplay rules require a user gesture. Click/tap Start, Continue, Skip Intro or another menu control to unlock the Web Audio context.

## Important QA note

The implementation has passed syntax, static integration and mocked audio-routing tests. It has not passed real browser/speaker testing yet. See `PHASE18_TEST_REPORT.md` before treating the phase as complete.
