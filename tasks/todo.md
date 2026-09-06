# Room Modeler — MVP todo

Plan: ~/.claude/plans/snazzy-napping-meerkat.md

- [x] 1. Scaffold (package.json, tsconfig, vite, .env.example, launch.json, tasks)
- [x] 2. shared/scene.ts zod schema + samples/living-room.scene.json
- [x] 3. Editor core: build.ts, proxies.ts, interact.ts, panel, state/localStorage, photo overlay — verified in browser on sample
- [x] 4. server/analyze.ts + /api/analyze + Analyze button (code done; 503 path verified)
  - [x] 4b. real photo: 69 s, $0.28, 10 items, sensible notes; overlay aligned after camera refit
- [x] 5. server/fal.ts + server/render.ts + snapshot.ts + Render button + gallery (code done; 503 path verified)
  - [x] 5b. photoreal stills: identical layout reproduced faithfully; layout B followed after camera fit + change list + labels (photo-first). Pro A/B run once
- [x] 6. server/mesh.ts (code done)
  - [x] 6b. plant GLB loads at the right scale/position; mesh is a relief because the crop kept the wall (needs bg removal) + furniture.ts: bbox crop -> image-to-3D -> GLB swap-in, cached
- [x] 7. Add item (code done): product photo -> 3D, text prompt -> 3D
- [x] 8. README
- [ ] 9. review section

## Review (2026-09-04)

Built and verified without API keys:
- Editor on the sample scene: walls with door/window cut-outs, cutaway walls in dollhouse view, proxy furniture, pendant + floor-lamp lights with shadows.
- Interactions verified in the browser: drag sofa, R rotate, click lamp → selects + toggles its light, Photo view (letterboxed, ceiling visible, camera at photo viewpoint), state persists across reload (localStorage).
- Server: /api/health, /api/analyze, /api/render, /api/mesh, /api/mesh/text; no-key → 503 with a clear message surfaced in the panel status.
- `npm run typecheck` clean, `npm run build` OK (700 kB bundle, three.js).

Real-photo verification (2026-09-04, ~$1.10 total):
- Analyze: 69 s, $0.28. Camera guess from the model was unusable; box-to-box pose fit from bboxes (poseFit.ts) fixed it (error 8.46 → 0.022).
- Render of the unchanged layout: near-identical to the photo (identity preservation works).
- Render of layout B (bed moved to back wall, fig to window, pouf removed): ignored until the camera fit + change-list prompt + labelled/lit mockup; then followed exactly. photo-first order beat mockup-first on the big move.
- Image-to-3D: works end to end but the crop's background becomes part of the mesh.

Next ideas: background removal before image-to-3D (fal birefnet); let the pose fit also adjust room depth; expose model/order in the panel;
re-run analysis with a scale hint to check dimension sensitivity; Blender export.

Known rough edges: TV proxy is a fixed 0.5 m above the floor; GLB orientation from image-to-3D is unknown (user rotates with R);
hunyuan Pro image-to-3D input field name unverified; panel re-render drops input focus on structural changes.

# Phase 2 — photo-textured shell + path tracing (2026-09-04)

- [x] P2.1 three ≥0.180 + three-gpu-pathtracer + three-mesh-bvh; typecheck; sample renders
- [x] P2.2 shell/surfaces.ts + walls as ShapeGeometry with holes
- [x] P2.3 sky.ts + render/pathtrace.ts + panel toggle; snapshot with 2D labels
- [x] P2.4 /api/erase (bria eraser, NB2 fallback) + mask + photoEmpty
- [x] P2.5 shell/bake.ts + textured builder + "Texture room from photo"
- [x] P2.6 render layout B from the new mockup; README + review

## Phase 2 review (2026-09-04, session total $1.90)

- Projective bake works: photo view reproduces the photo; orbiting keeps walls/floor textured where the photo saw them, base colour elsewhere (feathered).
- Masked eraser (bria) destroyed the floor; prompt-based erase (Nano Banana 2, two passes) gives a clean empty room incl. the fireplace nook.
- Path tracing: works (soft shadows, bounce light, sun patch); needed lights ×3.5 and a semi-transparent window pane so sun/sky enter. In a hidden browser pane rAF never runs, so verification used a debug snapshot endpoint and manual sample loops.
- Render regressions found and fixed: a textured/traced mockup made the image model keep the ORIGINAL arrangement; the flat mockup edit-mode success was ~1 in 3. New placement mode (empty photo + mockup + furniture crops) followed layout B exactly on the first try.
- Fixed along the way: base colour sRGB bug in the bake, cutaway tied to the rAF loop, layout load overwriting the camera, erase cache key ignoring pass count.

Next ideas: expose placement/edit mode + model in the panel; background removal for image-to-3D; let the pose fit adjust room depth; retire the ceiling hack once geometry is better; evaluate render consistency over N seeds.

- Free-standing bed test (2026-09-04): NB2 placement → bed moved, room redrawn (fail). Pro placement → bed moved, room intact (pass). Placement default = Pro; crops background-stripped via BiRefNet; change list added to placement prompt. Session total ≈ $3.07.

# Phase 3 — walkthrough video (2026-09-04)

- [x] P3.1 server/video.ts: chained Kling clips + ffmpeg last-frame/xfade assembly; async job routes; synthetic-clip test
- [x] P3.2 client: Walkthrough section (source still, duration, progress, player) + persisted videos
- [x] P3.3 real 20 s run (job mto5iux5-abx81, 18.7 s, $1.40, 18 min): clips 1–2 faithful, clip 3 (glide left) hallucinated an armchair/nightstand → shots re-anchored to the hero every other clip; re-run done (job mto6byy3-21w27, 18.75 s, $1.40, 19 min): no drift in any clip — anchored shots are the default
- [x] P3.4 README + review

Phase 3 review: image-to-video from the placement still works and keeps the room identity for ~10 s per excursion; drift appears when the camera leaves the photographed view (clip 3). Mitigation shipped: every other clip ends on the hero still. Kling queue time dominated (clip 4 took 11 min). Server-side /api/videos lists finished videos so they survive a cleared project.

- [x] P3.5 cinematic style: Bria 16:9 expand + continuous steadicam shots (2 × 10 s) + film post (push-in, handheld drift, tmix motion blur, warm grade, vignette, grain). Job mto8hznw-aa506: 19.7 s 1080p, $1.44, 9.5 min. Minor drift in clip 2 (a dresser appears at the far left where the outpaint had a door). 720p share copy produced alongside the master.

- [x] P3.6 ad cut (default, style selector removed): Bria 16:9 expand (cached) → Claude-directed close-ups (server/director.ts, $0.10) → AuraSR-upscaled crops → 6 × 5 s gimbal clips → xfade + film grade → minterpolate 48 fps master + 720p copy. Job mtopitif-otx7y: 28.5 s, $2.36 incl. director/upscales, ~25 min (fal queue). Five object beats, no drift.

- [x] P3.7 4K path: AuraSR the 16:9 still to 3840×2160 before cropping close-ups; frame-mix blur + grain removed; Topaz 2×/48 fps made optional (off by default) after a 1:1 comparison showed streaky brick/fabric texture. Job mtora582-mwlo8: $3.24, 28 min. Best output = 1080p 24 fps cut from the 4K crops.

- [x] P3.8 full flow on a second photo (open-plan living room, Unsplash): analyze $0.26 (camera fit 0.108→0.020), erase, renders — first two came out portrait → fixed by pinning aspect_ratio to the photo's ratio (was "auto"); alt layout "sofa floated" rendered faithfully (model mis-oriented the partition; watermark propagates). Video A no-Topaz $2.24/37 min, video B Topaz $3.24/42 min. On soft fabrics Topaz is a modest gain (no streaking), unlike brick.

- [x] P3.9 blur root cause: renders were 1K (1008 px) then expanded at 1080p + AuraSR. Now: per-render resolution select (default 2K, 4K for video sources), upload cap 2400 px, Bria expand on a 3840×2160 canvas for ≥1900 px renders (no synthetic upscale), director accepts any close-up count (trimmed). Boho living room: 4K renders $0.30 each, video $2.24/10.5 min — visibly sharper than the bedroom cut.

- [x] P3.10 boho room Topaz variant (job mtq7lun0-r37ks, $3.24, 17 min): clean on plaster/fabric/pampas, no streaking; comparison confounded by fresh clips (different director plan). A like-for-like test would be Topaz on the existing 24 fps master ($1) — not run.

- [x] P3.11 social cut is the pipeline deliverable: walkthrough-social.mp4 (1080p, lanczos supersample from 4K when present, hqdn3d + cas + unsharp, crf 20 slow, high profile); job.url points to it, job.master to the full-res file; panel shows "download 1080p" + "master".
