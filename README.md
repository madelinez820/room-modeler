# Room Modeler

Photo of a room → editable 3D reconstruction (furniture is draggable, lights toggle) → photoreal renders of alternative layouts. Fully web: browser + a small Node server.

```
photo ──► Claude Fable 5.1 ──► scene.json ──► Three.js editor ──► "Render" ──► fal image edit ──► photoreal still
            (vision)            (contract)      drag / rotate /       (snapshot + photo)   (Nano Banana 2)
                                                delete / lights /
                                                add items
```

## Result

One photo of a room → its furniture is detected and movable → a photoreal render of the new layout → a Claude-directed 30-second walkthrough.

![photo → 3D mockup → render](docs/pipeline.jpg)

*Left: the photo. Middle: the reconstructed room in the editor, armchair and pouf moved to the right, lamp and basket to the left. Right: the 4K render of that layout.*

https://github.com/madelinez820/room-modeler/raw/main/docs/walkthrough-720p.mp4

![walkthrough contact sheet](docs/walkthrough-contact.jpg)

*The walkthrough, every 2.5 s: opener → lamp and basket → pampas → rattan mirrors → armchair and macramé → reveal. Six Kling clips from the render, directed by Claude, graded and sharpened with ffmpeg, Topaz 4K finish. About $3.50 and 20 minutes per video.*

## Run

```bash
cp .env.example .env     # add ANTHROPIC_API_KEY and FAL_KEY
npm install
npm run dev              # client http://localhost:5173, server :3001
```

Restart `npm run dev` after editing `.env` (it is read once at startup). Without keys the editor still works on the sample scene (**Load sample**); Analyze / Render / 3D show a clear error.

## Use

1. **Photo** – upload a photo, optionally give a scale hint ("room is 4 × 5 m"), **Analyze photo → 3D**.
2. **Edit** – drag furniture on the floor; `R` / `Shift+R` rotate; arrows nudge; `⌫` delete; click a lamp to toggle its light; edit sizes/colours in the panel; **Add item** as a placeholder, from a text prompt (text → 3D) or a product photo (photo → 3D).
3. **Texture room from photo** – erases the furniture from the photo (two Nano Banana passes, ~$0.16, once) and projects the empty-room photo onto walls and floor through the fitted camera, so the live 3D view shows your brick wall, prints, window view and floorboards. **textured** toggles it; **path tracing** (on by default) progressively path-traces the view whenever you stop interacting — soft shadows, bounce light, sun through the window.
4. **Photo view** – camera jumps to where the photo was taken and the photo is overlaid, so you can judge the reconstruction and fix it. Renders match the photo's framing from this view. The viewpoint is fitted from the detected items' photo bboxes (**Refit camera** re-runs it) — the model's own camera guess is not reliable. **labels** shows item names in the 3D view (always included in render snapshots).
5. **Layouts** – save/load named arrangements; **Reset to detected** restores the reconstruction.
6. **Render this layout** – once the room is textured, uses *placement mode*: the empty-room photo + a flat labelled mockup + background-stripped crops of your actual furniture go to **Nano Banana Pro** ($0.15) with "place these pieces as arranged here" plus a list of what moved. Before texturing it falls back to editing the original photo with Nano Banana 2 ($0.08). Results land in the gallery and in `data/renders/` beside the snapshot, prompt, request and crops used.
7. **Generate 3D for detected items** – crops each detected item from the photo and turns it into a GLB (cached in `data/models/`), replacing the placeholder.

## Walkthrough video

Under **Walkthrough video**, pick one of your renders and click **Make walkthrough**. The server chains four image-to-video clips (Kling 2.6 Pro on fal, audio off): each clip starts on the previous clip's last frame and the final clip ends back on the render, so the camera pushes in, pans to the window, glides past the wall and pulls back to where it started. Clips are crossfaded, graded and encoded with ffmpeg; the deliverable is `walkthrough-social.mp4` — a crisp 1080p high-bitrate cut (supersampled from the 4K master when Topaz ran, denoised, contrast-adaptive sharpened) ready to post, with the full-resolution master kept beside it (`data/videos/<job>/walkthrough.mp4`, with `shots.json` beside it). 20 s ≈ $1.40, 40 s ≈ $2.80; a job takes 4–8 minutes and the panel shows clip progress. Requires `ffmpeg`/`ffprobe` on PATH.

## Config (`.env`)

| Var | Default | Notes |
|---|---|---|
| `ANALYZE_MODEL` | `claude-fable-5-1` | `claude-opus-5` is ~half the price |
| `RENDER_MODEL` | `fal-ai/nano-banana-2/edit` | edit mode (before texturing); also per request via `model` in `/api/render` |
| `PLACEMENT_MODEL` | `fal-ai/nano-banana-pro/edit` | placement mode; NB2 followed the layout but redrew the room in testing |
| `CROP_BG_REMOVE` | `true` | strip backgrounds from furniture crops (BiRefNet, $0.01/crop, cached) so references carry no location |
| `RENDER_ORDER` | `photo-first` | `mockup-first` sends the 3D snapshot as image 1; photo-first followed big moves better in testing |
| `RENDER_RESOLUTION` | `1K` | `0.5K` / `1K` / `2K` / `4K` (×0.75 / ×1 / ×1.5 / ×2 price) |
| `MESH_MODEL` | `fal-ai/hunyuan3d/v2/mini` | input field `input_image_url`; check the field name before switching to a Pro endpoint |
| `MESH_TEXTURED` | `true` | textured mesh costs ~3× a white mesh |
| `TEXT_MESH_MODEL` | `fal-ai/hunyuan-3d/v3.1/pro/text-to-3d` | |
| `VIDEO_MODEL` | `fal-ai/kling-video/v2.6/pro/image-to-video` | `…/v2.5-turbo/pro/image-to-video` also supported |

Measured on a real room: analysis $0.28 (69 s) · erase $0.16 (2 × 45 s, once) · textured 3D item $0.30 (5 min queue) · render $0.08 (12 s). Whole session so far: $1.90. Every call is logged as `[cost] …` in the server console and appended to `data/cost.jsonl`; `GET /api/health` shows the running total.

## What makes renders follow the layout (learned the hard way)

1. **Camera must match the photo** — fitted from bboxes (`client/src/poseFit.ts`, box-to-box reprojection, Nelder–Mead). With the model's raw camera guess the mockup framed only the bed and the render ignored the move.
2. **Placement, not editing** — editing the original photo with a change list worked about 1 in 3 times for a big move (the photo's own arrangement is a strong prior). Starting from the *erased* photo and handing the model background-stripped crops of each piece as references, with an explicit "what moved" list, removes the prior. A free-standing bed (the hardest case: models want beds against walls) worked with Nano Banana Pro; Nano Banana 2 moved the bed but hallucinated a different room.
3. **Flat, labelled mockup** — the mockup sent to the image model is the untextured raster frame with name labels. A photo-textured or path-traced mockup looks like the original photo and the model keeps the original arrangement.

## Live-view realism (phase 2)

- `client/src/shell/bake.ts` projects the erased photo onto each shell surface through the fitted camera (box-to-box projective texturing, feathered where the photo ends; ceiling keeps the photo's tone instead — camera-height ambiguity paints wall pixels onto it).
- `client/src/render/pathtrace.ts` wraps three-gpu-pathtracer: raster while interacting, progressive tracing when idle, BVH rebuilt after edits, lights boosted 3.5× for the tracer (its units differ from the rasteriser's).
- Erase is prompt-based (`server/erase.ts`, two passes). The masked `bria/eraser` mode is kept (`mode: "mask"`) but turned the floor into a flat void on the test photo.

Known limits: image-to-3D from a photo crop bakes in the background (needs background removal first); the room depth behind the camera is a guess; the camera fit assumes a rectangular room.

## Layout

```
shared/scene.ts        zod schema shared by server and client (the contract)
server/                express: /api/analyze (Claude), /api/render, /api/mesh, /api/mesh/text (fal)
client/src/            Three.js editor: scene/ (room, proxies, furniture), editor/ (interaction), ui/ (panel)
samples/               hand-written scene for offline dev
data/                  generated renders/models (gitignored)
```

`window.__rm` exposes `{ scene, camera, controls, store, tracer, api, snapshotForRender, refitCamera, textureRoom, furnitureCrops }` in the browser console; `POST /api/debug/snapshot {image, name}` saves a data URL to `data/debug/` for inspecting frames without a visible window.
