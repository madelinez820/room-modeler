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
