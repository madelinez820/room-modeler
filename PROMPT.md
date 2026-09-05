# Lot photo → house → cinematic walkthrough (reverse-engineered from Alex Albert's Fable 5.1 demo, 2026-09-01)

Source video: https://x.com/alexalbert__/status/2094860187743986169 ("using blender headless btw").
No prompt or code was published. Everything below is inferred from the 35 s video + Alex's
comments. Confidence notes at the bottom.

## Likely literal prompt (Alex's style: "a few vague, messy sentences")

> Here's a photo of an empty lot I'm looking at. Design a house for it — write up a proper
> architectural spec first, then actually model it in Blender (run it headless, you can pip
> install bpy), render it photoreal, and give me a cinematic walkthrough video like a real
> estate listing. Check your renders as you go. Take as long as you need.

## Engineered version (use this to actually recreate it)

```
Attached: a photo of an empty residential lot.

Goal: a ~35 s cinematic interior/exterior walkthrough video (1080p, 24 fps, mp4) of a
house you design for this lot, rendered in Blender running headless — no GUI, no MCP,
just Python driving bpy. Work fully autonomously; iterate until it looks like a real
estate listing video.

Phase 1 — site read + spec
- From the photo: estimate lot width/depth, orientation (sun direction), street side,
  neighbouring houses (roof form/colour), fences, existing trees, overhead wires.
- Write SPEC.md: program (bed/bath count), massing, plan with room dimensions, glazing
  strategy, materials palette, landscape, camera shot list.

Phase 2 — build scene (build_scene.py)
- pip install bpy (Blender-as-a-Python-module). Everything parametric from the spec:
  slab, walls with openings, roof, timber-framed sliding glass doors, stairs +
  balustrade, kitchen island, full-height bookshelf (procedural books), pendants,
  dining table + chairs, sofa, deck, timber fence, neighbours' houses as simple
  gabled boxes for context, one bare deciduous tree in the courtyard.
- Materials/textures + props: download CC0 from Poly Haven via api.polyhaven.com
  (oak floor, plaster, brick, timber, HDRI or Nishita sky). Never leave a default grey
  material.
- Lighting: sun at a low angle for long shadows + sky; interiors lit by daylight only.

Phase 3 — verify visually (the important loop)
- Render 6–8 low-res stills from the shot list, look at them, fix scale/z-fighting/
  missing textures/clipping, repeat. Do not proceed until every still passes.

Phase 4 — cinematography + render
- Camera on a Bezier path through: entry hall → living/bookshelf → kitchen → courtyard →
  dining pavilion → rear deck → pull back on the glazed façade. Follow-Path constraint,
  ease in/out, subtle noise on rotation for handheld feel, DoF f/2.8, motion blur on.
- Preview: 12 fps @ 480p, review the contact sheet, adjust. Final: Cycles, 128–256
  samples, denoise, 24 fps, then ffmpeg -> walkthrough.mp4. Light warm grade + vignette.

Deliverables: SPEC.md, build_scene.py, render.py, stills/, walkthrough.mp4, and a
short README of what you did and what you'd change with more time.
```

## What the video reveals (evidence)

- Real 3D render, not AI video: layout is consistent for 35 s (same bookshelf, table,
  chairs each pass), and the final shot's glass reflects the tree/fence/roofline that
  appeared earlier — physically correct reflections. Cycles-like soft GI.
- Camera: single continuous path, handheld wobble (noise modifier), shallow DoF, motion
  blur, slight dutch tilt at the end. 1280x720 @ 48 fps after X re-encode (likely
  rendered 24 fps).
- Design: two pavilions around a central courtyard, timber-framed sliding glazing on both
  sides, oak floor, plaster walls, brick feature wall in the dining pavilion, kitchen
  island with props (dish rack, cutting board, bowls, glasses), full-height bookshelf,
  black pendant lamps, stairs with black vertical balusters, rear deck, timber fence,
  bare tree, neighbours' blue-roofed house + power pole/wires for context.
- Materials/props are library-quality CC0 (Poly Haven-style) — beyond primitive geometry.
- Low sun, long shadows, cool sky → Nishita sky texture or a Poly Haven HDRI.

## Confidence

- High: Blender headless, Cycles-ish render, path-animated camera, procedural building
  from a spec, iterative render-and-look loop.
- Medium: `pip install bpy` as the "headless Blender library"; Poly Haven as the asset
  source; CPU render. (Third-party write-ups say the model "discovered and used a
  headless Blender library, took screenshots to verify, rendered on CPU" — not verified
  from Alex directly.)
- Low: exact prompt wording, sample counts, fps.

## Recreating on this Mac

- /Applications/Blender.app is 2.91 (2020) — too old. Either `pip install bpy` (Blender
  4.x; needs Python 3.11) or install Blender 4.x and run `blender -b -P build_scene.py`.
- Cost: ~850 frames. CPU Cycles @720p/128 spp/denoise ≈ 20–60 s per frame on an M-series
  → 5–14 h. Iterate at 12 fps/480p, run the final overnight, or use Eevee for a
  minutes-scale render.
