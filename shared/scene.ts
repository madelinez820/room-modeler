import { z } from "zod";

// Scene contract shared by server (Claude output) and client (editor).
// Rectangular room, metres, y-up. Origin = north-west corner.
//   x in [0, width]  west -> east
//   z in [0, depth]  north -> south
// Walls: north (z=0), south (z=depth), west (x=0), east (x=width).
// Opening `offset` runs along +x for north/south walls and +z for east/west walls.

export const CATEGORIES = [
  "sofa", "armchair", "chair", "table", "coffee_table", "desk", "bed", "nightstand",
  "dresser", "wardrobe", "bookshelf", "shelf", "tv", "tv_stand", "cabinet", "rug",
  "plant", "lamp_floor", "lamp_table", "other",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const WALLS = ["north", "south", "east", "west"] as const;
export type Wall = (typeof WALLS)[number];

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "hex colour like #a1b2c3");

export const Vec2 = z.object({ x: z.number(), z: z.number() });
export const Vec3 = z.object({ x: z.number(), y: z.number(), z: z.number() });
export const Size = z.object({ w: z.number().positive(), d: z.number().positive(), h: z.number().positive() });

/** Normalised photo-space box: x,y = top-left in [0,1], w,h in [0,1]. */
export const BBox = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().min(0).max(1),
  h: z.number().min(0).max(1),
});

export const OpeningSchema = z.object({
  id: z.string(),
  kind: z.enum(["door", "window"]),
  wall: z.enum(WALLS),
  offset: z.number().min(0).describe("distance along the wall to the opening's near edge"),
  width: z.number().positive(),
  height: z.number().positive(),
  sill: z.number().min(0).describe("height of the opening's bottom above the floor; 0 for doors"),
});

const FurnitureBase = z.object({
  id: z.string(),
  category: z.enum(CATEGORIES),
  label: z.string().describe("short human description, e.g. 'grey 3-seat sofa'"),
  size: Size.describe("footprint w (along local x) x d (along local z) x height, metres"),
  position: Vec2.describe("centre of the footprint on the floor"),
  rotation: z.number().describe("degrees around y; 0 = item's front faces south (+z)"),
  color: hex,
});

/** What Claude returns: every detected item carries its photo bbox. */
export const DetectedFurnitureSchema = FurnitureBase.extend({ bbox: BBox });

export const ModelRef = z.object({
  url: z.string(),
  source: z.enum(["photo", "text"]),
});

/** What the editor works with: bbox only for detected items, model once generated. */
export const FurnitureSchema = FurnitureBase.extend({
  bbox: BBox.optional(),
  model: ModelRef.optional(),
});

export const LightSchema = z.object({
  id: z.string(),
  kind: z.enum(["ceiling", "pendant", "floor", "table", "wall"]),
  position: Vec3,
  on: z.boolean(),
});

export const CameraSchema = z.object({
  position: Vec3,
  target: Vec3,
  fov: z.number().min(20).max(120).describe("vertical field of view, degrees"),
});

export const RoomSchema = z.object({
  width: z.number().positive(),
  depth: z.number().positive(),
  height: z.number().positive(),
  floor: z.object({ color: hex, material: z.string().describe("e.g. oak, tile, carpet") }),
  wall: z.object({ color: hex }),
});

const SceneBase = z.object({
  version: z.literal(1),
  units: z.literal("m"),
  room: RoomSchema,
  openings: z.array(OpeningSchema),
  lights: z.array(LightSchema),
  camera: CameraSchema.describe("where the photo was taken from"),
  notes: z.array(z.string()).describe("assumptions and uncertainties"),
});

/** Structured-output schema for the reconstruction call. */
export const DetectedSceneSchema = SceneBase.extend({ furniture: z.array(DetectedFurnitureSchema) });
export type DetectedScene = z.infer<typeof DetectedSceneSchema>;

/** Editor scene. A DetectedScene is a valid Scene. */
export const SceneSchema = SceneBase.extend({ furniture: z.array(FurnitureSchema) });
export type Scene = z.infer<typeof SceneSchema>;
export type Furniture = z.infer<typeof FurnitureSchema>;
export type Opening = z.infer<typeof OpeningSchema>;
export type Light = z.infer<typeof LightSchema>;

/** Default footprint per category, used for newly added items. */
export const DEFAULT_SIZE: Record<Category, { w: number; d: number; h: number }> = {
  sofa: { w: 2.1, d: 0.9, h: 0.85 },
  armchair: { w: 0.85, d: 0.85, h: 0.85 },
  chair: { w: 0.45, d: 0.5, h: 0.9 },
  table: { w: 1.6, d: 0.9, h: 0.75 },
  coffee_table: { w: 1.1, d: 0.6, h: 0.42 },
  desk: { w: 1.4, d: 0.7, h: 0.75 },
  bed: { w: 1.6, d: 2.05, h: 0.55 },
  nightstand: { w: 0.5, d: 0.4, h: 0.55 },
  dresser: { w: 1.2, d: 0.5, h: 0.85 },
  wardrobe: { w: 1.5, d: 0.6, h: 2.1 },
  bookshelf: { w: 0.9, d: 0.3, h: 2.0 },
  shelf: { w: 0.8, d: 0.25, h: 0.03 },
  tv: { w: 1.2, d: 0.05, h: 0.7 },
  tv_stand: { w: 1.5, d: 0.4, h: 0.5 },
  cabinet: { w: 1.0, d: 0.45, h: 0.9 },
  rug: { w: 2.0, d: 1.5, h: 0.01 },
  plant: { w: 0.4, d: 0.4, h: 1.2 },
  lamp_floor: { w: 0.35, d: 0.35, h: 1.6 },
  lamp_table: { w: 0.3, d: 0.3, h: 0.5 },
  other: { w: 0.6, d: 0.6, h: 0.6 },
};
