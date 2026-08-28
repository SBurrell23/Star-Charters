# Star Charters

A peer-to-peer multiplayer space navigation game. Vanilla JavaScript, no build step, no server.

**Memorize the star lane. Fly it blind. Hit the wormhole.**

## How it plays

Up to **6 pilots** join a voyage with a 5-character code. Each leg runs the same way:

1. **Chart Uplink** — a curvy star lane is drawn from your home star on the left to the wormhole on the right. You get a few seconds to memorize it. Park your ship on the home star while you study; the star rings green when you're locked on.
2. **Dead Reckoning** — the lane vanishes. Only the star and the wormhole stay visible. Retrace the lane with your mouse, leaving a trail in your colour, and click the wormhole to dive through before the clock runs out.
3. **True Lane** — the real lane is revealed alongside the scoring corridor, and every pilot's flight replays simultaneously at 5x speed so you can see exactly where everyone drifted.

Highest total across all legs wins the voyage.

## Scoring

Each leg is worth up to **1250 points**:

| Component | Max | What it measures |
|---|---|---|
| Accuracy | 1000 | How closely your trail matches the true lane |
| Wormhole dive | 150 | Reaching the wormhole before time expires |
| Speed | 100 | Time left on the clock when you dive |

Accuracy blends three measures so that no single trick beats honest flying:

- **Coverage** — every point of the true lane wants a nearby flown point, so hugging one short stretch scores poorly.
- **Precision** — every flown point wants to be near the true lane, so wandering between waypoints costs you.
- **Efficiency** — flying much further than the lane is long is penalised, so scribbling over the whole stage (which would otherwise satisfy coverage) scores near zero.

Distance falls off sharply rather than linearly, which keeps a genuinely good flight clearly ahead of a sloppy one.

## Host settings

| Setting | Default | Range |
|---|---|---|
| Rounds | 5 | 1–12 |
| Chart time | 10s | 4–30s |
| Study time | 5s | 2–15s |
| Lane width | 10px | 4–40px |
| Difficulty | Pilot | Cadet · Pilot · Navigator · Voidwalker |

Lane width is authored against a 1280px-wide reference stage and scales to your window. It also drives the scoring tolerance — a thinner lane demands a more precise flight.

Difficulty controls how many waypoints the lane bends through, how sharply it swings, and how much fine wobble it carries. Harder lanes are harder to *remember*, which is the real challenge.

## Audio

Every sound effect is synthesized at runtime with the Web Audio API — no audio files for FX. Thrusters, wormhole dives, countdown blips and the victory fanfare are all oscillators, filtered noise and gain envelopes.

Background music is the supplied `New Planets` track, looped on its own gain bus. Music and effects have independent volume sliders in the **Ship Systems** panel, reachable from any screen via the speaker button, and the levels persist across sessions.

## Networking

PeerJS (WebRTC) in a star topology. The host is authoritative: it generates each lane, collects every pilot's flown trail, scores them all, and broadcasts the results — clients render and report but never compute their own score. This keeps every pilot's scoreboard identical and makes tampering pointless.

Game geometry lives in a normalized 0–1 space on a fixed 16:9 stage, so every pilot sees exactly the same lane regardless of window size.

There is no backend. Signalling uses the public PeerJS broker; gameplay traffic is direct peer-to-peer.

## Running locally

Any static file server works — ES modules need `http://`, not `file://`:

```bash
python -m http.server 8123
```

Then open `http://localhost:8123`. On localhost (or with `?debug=1`) the game exposes `window.StarCharters` for inspecting state from the console.

## Layout

```
index.html
css/style.css
js/
  main.js      game orchestrator + state machine
  net.js       PeerJS host/client transport
  path.js      lane generation + normalized geometry
  scoring.js   accuracy, bonuses, grades
  render.js    canvas play stage
  audio.js     synthesized FX bus + music bus
  ui.js        screens, toasts, audio console, starfield
assets/
  music/new-planets.mp3
```

## Deployment

Pushing to `main` publishes to GitHub Pages via `.github/workflows/deploy.yml`. The site is static, so the workflow uploads the repository as-is with no build step.
