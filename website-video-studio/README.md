# Website Video Studio

Render a SaaS-style product demo from real browser captures and a timed storyboard. The PARAGON project uses public scenes from the campus publication. The studio runs as a separate Node project and requires no service deployment or application changes.

## Quick start

Run these commands from `website-video-studio` with Node.js 22 and npm. On Windows with script execution restricted, use `npm.cmd` and `npx.cmd`.

Remotion offers a free license for qualifying individuals and teams. Check the license for your situation before rendering. [Remotion license terms](https://www.remotion.dev/docs/terms)

```sh
npm ci
npx playwright install chromium
npm run capture
npm run narrate
npm run preview
```

Capture needs browser access to the public site. Set `STUDIO_BROWSER_CHANNEL=msedge` to capture with an installed Microsoft Edge. Playwright also needs its FFmpeg component for browser recordings. The capture command writes PNG stills, `workflow.mp4`, and `manifest.json` into `public/captures`. Use `npm run capture -- --stills-only` when a storyboard uses stills exclusively. `STUDIO_CAPTURE_URL` overrides the public origin for a PARAGON-compatible site. Use a trusted public or demo origin where the approved workflow can run anonymously.

Narration uses local Windows speech. The same command generates an original synthetic click sound with FFmpeg. Music is off by default. The storyboard can use licensed audio supplied in `public/audio`, or render silently when no mix is configured.

Generate and review the proof before starting the full render.

```sh
npm run typecheck
npm run proof
npm run render
```

The production target is a 1920×1080 H.264 MP4 at 60 fps with 4,500 frames over 75 seconds. The proof covers frames 0–779, or 13 seconds. Both render commands verify the export after encoding. For an independent check, pass the output file and expected frame count explicitly.

```sh
npm run verify -- out/PARAGON-launch-demo.mp4 4500
npm run verify -- out/PARAGON-motion-proof.mp4 780
```

Append `--require-audio` when a mix must be present. Verification checks the container, codec, resolution, frame rate, duration, and exact frame count, then decodes the file with FFmpeg. Set `FFMPEG_PATH` and `FFPROBE_PATH` to absolute executable paths to use your own binaries.

## The PARAGON storyboard

| Time | Scene | Source |
| --- | --- | --- |
| 00:00–00:08 | Introduce the campus publication | Project branding and public homepage |
| 00:08–00:23 | Discover a featured article and open it | Captured public homepage and article interaction |
| 00:23–00:34 | Read the story and inspect article details | Public article and captured scroll |
| 00:34–00:46 | Browse special issues | Public special issues page |
| 00:46–00:58 | Show how the publication adapts across screen sizes | Captures at desktop, tablet, and phone viewports |
| 00:58–01:08 | Animate the reported facts from the featured story | Public story data with attribution |
| 01:08–01:15 | Close with the publication name and public address | Project branding and public URL |

The animated chart is an editorial overlay sourced from the featured story. It compares 12 interns in the initial deployment with 100 scheduled afterward. The special-issues scene uses the public collection, which displayed *Wanderlust* at capture time. A future staff or dashboard scene needs actual captures from a demo environment or a redacted export approved for release.

## Customize a project

- Use `project.paragon.json` as the starting point for branding, typography, scene timing, camera paths, easing, animation intensity, and audio references. Times are authored against a 60 fps timeline.
- Edit the default configuration for Remotion Studio preview. To render an alternate project JSON file, pass its path after `--`, for example `npm run proof -- path/to/project.json` or `npm run render -- path/to/project.json`.
- Put captured media under `public/captures` and optional audio under `public/audio`. Keep original capture and audio sources so the render can be reproduced locally.
- Use only assets you have permission to include in the output. Keep attribution and audio license information with the project. The included PARAGON cut uses the public publication footage and local narration.

Scene IDs are unique and scene frame counts must total 4,500. The available templates are `intro`, `workflow`, `feature`, `devices`, `insights`, and `outro`. Camera endpoints use `[x, y, scale]`. Pointer positions use normalized `[x, y]`, and click and audio offsets are frame numbers relative to their scene. After recapture, check the workflow position and timestamp in `manifest.json` against the storyboard cursor and click effect. For chart bars set `visual` to `bar` and supply the same explicit `unit` for each metric. Use separate metric cards when units differ.

For audio, set `music` at the project level using `{ "src": "audio/track.wav", "volume": 0.12 }`. Set `audio` within a scene using `{ "src": "audio/narration.wav", "startFrame": 30 }`, or add `effects` entries such as `{ "src": "audio/click.wav", "volume": 0.2, "frame": 180 }`.

The capture stage validates public page state before saving media. During rendering, Remotion reads local assets, calculates motion from the current frame, and passes the result to the H.264 encoder. This lets the project preview and re-render from saved media without opening a live site. Freeze the capture assets and use the same installed fonts, browser, and dependencies for reproducible typography and timing. Optional licensed audio belongs in the timeline with its own timing and volume settings.

Set `STUDIO_BROWSER` to an absolute browser executable path to override the rendering browser. `STUDIO_CONCURRENCY` sets the number of parallel rendering pages and defaults to two. Use one if memory is constrained.

Start with the proof and inspect the opening, UI legibility, click and scroll timing, and narration against the footage. Review each scene boundary and the final playback after the metadata and decode check succeed.
