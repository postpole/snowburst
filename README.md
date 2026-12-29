# Snowburst

An endless side-scrolling downhill escape built with **Three.js**. A powder-cloud avalanche (the "snowburst") chases a
snowboarder down a mountain. Jump rocks, young pines, fallen logs and glacier crevasses. Slow down or crash and the snow
swallows you.

## Run locally

```bash
npm install
npm start
# open http://127.0.0.1:8080
```

Use `PORT=xxxx npm start` to change the port. `npm run dev` restarts the server automatically when files change.

## Gameplay

Each run opens with a 4-second **side view** from just downhill of the rider, with the snowburst looming right behind them on the
slope. Then the camera swings round **behind the rider** (chase cam). The run is clear until the swing finishes.
Every game builds a brand-new random course with its own mix of rocks and trees, obstacle sizes, spacing and crevasse frequency.
Patterns include gates, slaloms, clusters, scattered hazards and logs. Rocks and pines then come at you across the run, often in gates with one gap you must
steer through, plus logs and crevasses to jump. The chase camera looks farther ahead as you gain speed.
Sustained high speed straightens newly generated canyons, with short, gentle bends on some approaches. Easing off brings back the usual curves in later sections. Hurdle spacing stays the same at any speed.

If the snowburst catches you, you are **engulfed**, not dead. The screen whites out but you can still faintly see the rider and the
run, and a bury meter starts filling. Hold **Shift** (BOOST on touch) to fight out: you get an emergency boost top-up the moment you
are caught, and boosting slows the meter. Break clear of the front for a +250 escape bonus. Stay in too long and you are swept away and buried: the rider tumbles inside the cloud and the screen goes fully white.

**Near misses:** skim past a rock or tree (or just clear its top) for points. The closer you pass, the more you score: NEAR MISS (under
2.2 m) 50, CLOSE CALL 90, RAZOR CLOSE 150, INSANE (under 0.35 m) 250. Each near miss within the draining combo timer raises the multiplier
×2, ×3, ×4 up to ×5, and an INSANE pass jumps it two steps. A crash ends the combo.

**Nitro:** rare glowing ⚡ canisters, roughly one every 700 m or more. Grab one for 3 seconds of a big speed surge and a full boost meter.

Score = metres travelled + trick points + near-miss points. Land tricks upright to bank points, get a speed burst and refill boost. Chain several in one
jump for a multiplier. Land mid-rotation and you bail.

## Controls

| Action | Keyboard | Touch |
| --- | --- | --- |
| Jump (hold for higher) | Space / ↑ / W | JUMP |
| Boost (hold, uses the boost meter) | Shift | BOOST |
| Steer (chase view) | ← → / A D | ◀ ▶ |
| Brake (on the snow) / drop fast (in the air) | ↓ / S | DROP |
| Backflip / Frontflip / 360 / Barrel roll (in the air) | Z / X / C / V | FLIP (cycles) |

## How it works

- `server.js`: an Express server that serves the static client and Three.js from `node_modules`, plus a small JSON leaderboard
  (`GET/POST /api/scores`, stored in `data/scores.json`).
- `public/js/course.js`: the deterministic endless course (slope that steepens with distance, crevasses with take-off lips, obstacles).
- `public/js/terrain.js`: streams 60 m terrain chunks with procedural snow PBR textures, glacier-blue crevasses, forest and boulders.
- `public/js/player.js`: the procedural snowboarder (IK legs and arms, physical materials, iridescent goggles) and the downhill physics.
- `public/js/avalanche.js`: the snowburst, made of about 1,100 instanced billboard powder puffs, a rolling snow core and flying clumps.
  Its pace is set just under a perfectly tucked rider's top speed, so you must keep tucking and avoid crashes.
- `public/js/mountains.js`, `particles.js`: parallax ranges, spray, and snowfall.
- `public/js/audio.js`, `audio-loop.js`: board carving, wind, and distance-based avalanche audio that fades out on the score screen.
- Adaptive resolution drops the pixel ratio automatically on slower GPUs.

The global leaderboard verifies submitted runs by replaying the seed and controls at 60 physics steps per second. It displays the top 10 of the top 50 saved ranks and shows mean score and distance across all verified submissions with recorded distance, including runs outside the top 50. Each replay counts once. Legacy scores keep their ranks. Shared submissions support up to four hours of simulation and a 1 MB JSON request.

To share the leaderboard with GitHub Pages, deploy the Express app to a public HTTPS server with a persistent score file. Set the GitHub Actions repository variable `LEADERBOARD_API_URL` to the server's full score endpoint (for example, `https://game.example.com/api/scores`) and rebuild Pages. The score API accepts requests from `https://postpole.github.io` by default. Set `LEADERBOARD_WEB_ORIGIN` on the server when serving Pages from another origin. A Pages build without the variable uses a device leaderboard.

Run `npm test` for the simulation and storage regressions. With Node 20+ and dev dependencies installed, run `npx playwright-core install chromium` followed by `npm run test:browser` for portrait controls, score submission, static hosting, and startup failure checks. Set `CHROME_BIN` to use an existing Chromium executable. The browser checks create a temporary leaderboard.

Add `?debug` to the URL to expose `window.game` for testing.

## Deploy to AWS Lightsail with Caddy (HTTPS)

1. Create a Lightsail instance (Ubuntu 22.04 or 24.04, $5 plan is fine) and attach a **static IP**.
2. In the Lightsail **Networking** tab, open ports **80** and **443** (HTTP/HTTPS).
3. Point your domain's **A record** at the static IP.
4. Copy the project to the instance (for example `scp -r snowburst ubuntu@IP:~/`, or use git, skipping `node_modules`).
5. On the instance:
   ```bash
   cd ~/snowburst
   DOMAIN=game.yourdomain.com bash deploy/setup-lightsail.sh
   ```
   This installs Node 24 and Caddy, sets the app up as a systemd service (`snowburst`) on `127.0.0.1:8080`, and configures
   Caddy to reverse-proxy your domain with automatic Let's Encrypt certificates.

Useful commands: `sudo systemctl status snowburst`, `journalctl -u snowburst -f`, `sudo systemctl reload caddy`.
