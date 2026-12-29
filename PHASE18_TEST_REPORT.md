# LAST SIGNAL: MUMBAI 2099 — Phase 18 Audio Test Report

## Status

**Implementation delivered; browser playback QA remains pending.** This phase is not marked fully complete because real browser audio playback and autoplay-unlock behaviour could not be verified in this execution environment.

## Implemented

- Independent Master, Music, BGM, SFX, Ambient and Dialogue gain channels.
- Audio Mute and Restore Audio Defaults controls.
- Percentage readouts for each volume slider.
- Audio preferences stored under `lastSignalMumbai2099.audio.v1`, separate from ending history and campaign state.
- One shared Web Audio context, unlocked from a user gesture and resumed when possible.
- Procedural theme loops for the main menu, opening, five stages, final decision and all three ending variants.
- Separate BGM scene pads and short cinematic cue layers.
- Procedural SFX for the existing interaction/puzzle feedback, menu feedback, scanner/Echo cues, jump/landing and footsteps.
- Ambient filtered-noise and drone bed; the existing Stage 3 water loop now routes through the Ambient bus.
- Optional NIVA dialogue using the browser/OS SpeechSynthesis API; subtitles remain available if speech is disabled or unsupported.
- Smooth fades on theme changes and visibility handling for suspended tabs.
- No external audio files, fake asset paths or new audio-library dependencies.

## Checks actually performed

| Check | Result |
|---|---|
| `node --check game.js` | Passed |
| HTML parse and duplicate-ID scan | Passed; no duplicate IDs |
| JavaScript literal DOM-reference scan | Passed; no missing literal IDs |
| CSS parser | Passed; zero top-level parse errors |
| Single AudioContext construction site | Passed; one site |
| Single Three.js animation loop | Passed; one existing renderer loop |
| Old single `#volume` control and references | Removed |
| Isolated mock-WebAudio integration checks | 27/27 passed |

The isolated mock test covered slider binding and percentages, independent settings, five category buses, mute/unmute, preference persistence, default restoration, music/BGM/ambient scene routing, duplicate-theme prevention, cinematic cue routing and SFX routing. It validates the integration logic against a mocked Web Audio API; it does **not** prove audible playback on real speakers.

## Runtime checks not completed

- Actual Chrome/Edge audio output and sound balance.
- Actual browser autoplay unlock after Start/Continue/Skip Intro.
- Actual system voice availability, language and pronunciation.
- Reload persistence in a real browser profile.
- Pause/resume and background-tab behaviour with real audio hardware.
- Android/mobile browser playback.

A headless Chromium attempt timed out before producing a usable browser test result. The project also continues to import Three.js from its existing jsDelivr import map; this environment could not resolve that CDN hostname. Therefore no full game/browser playtest is claimed.

## Manual test required before marking Phase 18 complete

1. Run the project from VS Code Live Server or another local HTTP server, with the existing Three.js CDN available.
2. Click or tap once on Start/Continue (or Skip Intro) to unlock audio.
3. Move each slider separately and confirm that only its category changes.
4. Test Mute, unmute and Restore Audio Defaults.
5. Reload the page and verify audio preferences return.
6. Play through each stage and confirm the music and ambient mood change.
7. Trigger a stage transition, fragment, puzzle result and final decision to hear BGM/SFX cues.
8. Test NIVA speech with Dialogue Volume and the NIVA System Voice toggle.
9. Pause, resume, switch tabs and test the same flows on Android Chrome.

## Audio limitations

- Music and effects are procedural electronic synth textures, not professionally recorded orchestral tracks.
- NIVA has no supplied recorded voice asset. When available, native browser/OS speech is used; voice quality and language depend on installed voices. Otherwise, communication tones and the existing dialogue text remain.
- Browser speech is not routed through the Web Audio graph; its volume is set using the native utterance volume (`Master × Dialogue`). Master and Dialogue changes restart an in-progress system utterance so the new level can apply.
- Audio preferences are stored locally in the current browser origin. Clearing site data or changing browser/profile removes those preferences.
