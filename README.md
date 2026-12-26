# Driftmaster

A browser driving game with two modes on the same track: slide for points in **Drift**, or chase your own ghost in **Race**. Built with Three.js and TypeScript. The car, track and sound are all generated in code, so there are no asset files.

## Run it

```sh
npm install
npm run dev      # play locally, open the address it prints
npm test         # physics, track, lap timing, scoring and engine sound
npm run build    # production build in dist/
```

## Controls

These are the defaults. Change them under **Settings and controls**, in the garage or the pause menu; every action can have two keys.

| Key | Action |
|---|---|
| Arrows / W A S D | Drive |
| Space | Handbrake |
| E / Q | Shift up / down (manual gearbox) |
| G | Automatic / manual |
| R | Reset the car |
| T | Restart the session |
| C | Camera: near, far, hood, cockpit |
| M | Sound |
| F | FPS display |
| Esc | Pause menu (can't be changed) |

In the garage, drag to look around the car and scroll to zoom. Paint, settings and records are saved in the browser. If the game runs slowly, choose a lower quality in the settings.

## Where things are

| File | Contents |
|---|---|
| `src/cars.ts` | All handling values for both modes |
| `src/track.ts` | Track layout: a list of corners with radius and height |
| `src/physics.ts` | Tires, engine, gearbox, weight transfer (120 steps per second) |
| `src/lap.ts`, `src/score.ts` | Lap timing and drift scoring |
| `src/carModel.ts` | Car body, wheels and paint |
| `src/cockpit.ts` | Interior for the cockpit camera |
| `src/world.ts`, `src/grass.ts` | Scenery, light, grass and the quality levels |
| `src/keys.ts`, `src/settings.ts` | Key bindings and the settings window |
| `src/engine-worklet.js`, `src/audio.ts` | Engine, tire and wind sound |
| `src/main.ts` | Game loop, input, camera and HUD |
