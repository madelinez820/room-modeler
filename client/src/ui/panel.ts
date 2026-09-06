import { CATEGORIES, DEFAULT_SIZE, SceneSchema, type Category, type Furniture } from "../../../shared/scene";
import { store } from "../state";
import { h } from "../util/dom";
import { downscaleImage } from "../util/image";
import { listVideos } from "../api";

export interface PanelActions {
  analyze(): Promise<void>;
  render(style: string, model?: string, resolution?: "1K" | "2K" | "4K"): Promise<void>;
  meshAll(): Promise<void>;
  addFromText(prompt: string, category: Category, label: string): Promise<void>;
  addFromPhoto(file: File, category: Category, label: string): Promise<void>;
  setPhotoView(on: boolean): void;
  setOverlayOpacity(v: number): void;
  setLabels(on: boolean): void;
  setPathTracing(on: boolean): void;
  pathTracingOn(): boolean;
  textureRoom(mode?: "mask" | "prompt"): Promise<string>;
  setTextured(on: boolean): void;
  texturedOn(): boolean;
  refitCamera(): Promise<string>;
  makeVideo(sourceUrl: string, opts: { clipCount: number; finish: "none" | "topaz" }, onProgress: (msg: string) => void): Promise<void>;
  labelsOn(): boolean;
  frameCamera(): void;
  loadSample(): Promise<void>;
}

export function mountPanel(el: HTMLElement, actions: PanelActions) {
  const status = h("div", { class: "status", hidden: true });
  let busy = false;

  function setStatus(msg: string, kind: "" | "error" | "ok" = "") {
    status.textContent = msg;
    status.className = `status ${kind}`;
    status.hidden = !msg;
  }
  async function run(label: string, fn: () => Promise<void>) {
    if (busy) return;
    busy = true;
    setStatus(`${label}…`);
    try { await fn(); setStatus(`${label} done`, "ok"); }
    catch (err) { setStatus(`${label} failed: ${(err as Error).message}`, "error"); }
    finally { busy = false; render(); }
  }

  function render() {
    const p = store.project;
    const s = store.scene;
    el.replaceChildren(...[
      h("h1", {}, "Room Modeler"),
      h("div", { class: "muted small" }, "Drag furniture · ", h("kbd", {}, "R"), " rotate · ", h("kbd", {}, "⌫"), " delete · arrows nudge · click a lamp to toggle"),
      status,
      photoSection(p.photo, p.hint ?? ""),
      viewSection(),
      roomSection(),
      itemsSection(s.furniture),
      addSection(),
      lightsSection(),
      layoutsSection(),
      renderSection(),
      videoSection(),
      notesSection(s.notes),
      dataSection(),
    ].filter((n): n is HTMLElement => n !== null));
  }

  function photoSection(photo: string | undefined, hint: string) {
    const file = h("input", { type: "file", accept: "image/*" });
    const hintInput = h("input", { type: "text", value: hint, placeholder: "scale hint, e.g. room is 4 × 5 m, sofa is 2.2 m wide" });
    hintInput.addEventListener("change", () => store.setPhoto(store.project.photo, hintInput.value));
    file.addEventListener("change", async () => {
      const f = file.files?.[0];
      if (!f) return;
      const dataUrl = await downscaleImage(f, 2400);
      store.setPhoto(dataUrl, hintInput.value);
    });
    return h("section", {},
      h("h2", {}, "1 · Photo"),
      photo ? h("img", { class: "thumb", src: photo }) : h("div", { class: "muted small" }, "Upload a photo of the room."),
      h("div", { class: "row" }, file),
      h("div", { class: "row" }, hintInput),
      h("div", { class: "row" },
        h("button", { class: "primary", disabled: !photo || busy, onclick: () => run("Analyze", actions.analyze) }, "Analyze photo → 3D"),
        h("button", { disabled: busy, onclick: () => run("Load sample", actions.loadSample) }, "Load sample"),
      ),
    );
  }

  function viewSection() {
    const labelsCb = h("input", { type: "checkbox", checked: actions.labelsOn() });
    const ptCb = h("input", { type: "checkbox", checked: actions.pathTracingOn() });
    ptCb.addEventListener("change", () => actions.setPathTracing(ptCb.checked));
    const texCb = h("input", { type: "checkbox", checked: actions.texturedOn() });
    texCb.addEventListener("change", () => actions.setTextured(texCb.checked));
    labelsCb.addEventListener("change", () => actions.setLabels(labelsCb.checked));
    const opacity = h("input", { type: "range", min: 0, max: 1, step: 0.05, value: 0.5 });
    opacity.addEventListener("input", () => actions.setOverlayOpacity(Number(opacity.value)));
    return h("section", {},
      h("h2", {}, "View"),
      h("div", { class: "row" },
        h("button", { class: store.photoView ? "primary" : "", onclick: () => actions.setPhotoView(!store.photoView) }, store.photoView ? "Exit photo view" : "Photo view"),
        h("button", { onclick: () => actions.frameCamera() }, "Frame room"),
        store.project.detected ? h("button", { disabled: busy, title: "Fit the photo viewpoint to the detected furniture", onclick: () => run("Refit camera", async () => { setStatus(await actions.refitCamera(), "ok"); }) }, "Refit camera") : null,
      ),
      store.photoView ? h("div", { class: "row" }, h("label", {}, "overlay"), opacity) : null,
      h("div", { class: "row" }, h("label", {}, labelsCb, " labels"), h("label", {}, ptCb, " path tracing"),
        store.project.photoEmpty ? h("label", {}, texCb, " textured") : null),
      store.project.detected && store.project.photo
        ? h("div", { class: "row" }, h("button", { disabled: busy, title: "Erase the furniture from the photo (~$0.16, once) and project it onto walls and floor", onclick: () => run("Texture room", async () => { setStatus(await actions.textureRoom(), "ok"); }) }, store.project.photoEmpty ? "Re-bake textures" : "Texture room from photo (~$0.16)"))
        : null,
    );
  }

  function num(value: number, onchange: (v: number) => void, step = 0.05, min = 0.05) {
    const i = h("input", { type: "number", value: round(value), step, min });
    i.addEventListener("change", () => { const v = Number(i.value); if (Number.isFinite(v) && v >= min) onchange(v); });
    return i;
  }
  function color(value: string, onchange: (v: string) => void) {
    const i = h("input", { type: "color", value });
    i.addEventListener("change", () => onchange(i.value));
    return i;
  }

  function roomSection() {
    const r = store.scene.room;
    return h("section", {},
      h("h2", {}, "Room"),
      h("div", { class: "row" },
        h("label", {}, "W × D × H"),
        num(r.width, (v) => store.mutate((s) => { s.room.width = v; }), 0.1, 1),
        num(r.depth, (v) => store.mutate((s) => { s.room.depth = v; }), 0.1, 1),
        num(r.height, (v) => store.mutate((s) => { s.room.height = v; }), 0.05, 2),
      ),
      h("div", { class: "row" },
        h("label", {}, "floor"), color(r.floor.color, (v) => store.mutate((s) => { s.room.floor.color = v; })),
        h("label", {}, "walls"), color(r.wall.color, (v) => store.mutate((s) => { s.room.wall.color = v; })),
      ),
    );
  }

  function itemsSection(items: Furniture[]) {
    const list = h("div", { class: "items" }, ...items.map(itemRow));
    return h("section", {},
      h("h2", {}, `Furniture (${items.length})`),
      items.length ? list : h("div", { class: "muted small" }, "No furniture yet."),
      items.some((f) => f.bbox && !f.model)
        ? h("div", { class: "row" }, h("button", { disabled: busy, onclick: () => run("Generate 3D", actions.meshAll) }, "Generate 3D for detected items"),
            h("span", { class: "muted small" }, `${items.filter((f) => f.bbox && !f.model).length} to go`))
        : null,
    );
  }

  function itemRow(item: Furniture) {
    const label = h("input", { type: "text", value: item.label });
    label.addEventListener("change", () => store.mutate((s) => { const f = s.furniture.find((x) => x.id === item.id); if (f) f.label = label.value; }));
    label.addEventListener("click", (e) => e.stopPropagation());
    const row = h("div", { class: `item ${store.selectedId === item.id ? "selected" : ""}`, onclick: () => store.select(item.id) },
      h("div", {}, h("span", { class: "swatch", style: `background:${item.color}` }), label),
      h("div", {}, h("span", { class: "badge" }, item.category), item.model ? h("span", { class: "badge", title: item.model.url }, "3D") : null),
      h("div", { class: "meta" },
        h("span", { class: "muted small" }, "w"), num(item.size.w, (v) => store.mutate((s) => { s.furniture.find((x) => x.id === item.id)!.size.w = v; })),
        h("span", { class: "muted small" }, "d"), num(item.size.d, (v) => store.mutate((s) => { s.furniture.find((x) => x.id === item.id)!.size.d = v; })),
        h("span", { class: "muted small" }, "h"), num(item.size.h, (v) => store.mutate((s) => { s.furniture.find((x) => x.id === item.id)!.size.h = v; }), 0.05, 0.01),
        color(item.color, (v) => store.mutate((s) => { s.furniture.find((x) => x.id === item.id)!.color = v; })),
        h("button", { class: "danger", title: "delete", onclick: (e: Event) => { e.stopPropagation(); store.removeItem(item.id); } }, "✕"),
      ),
    );
    row.querySelectorAll("input").forEach((i) => i.addEventListener("click", (e) => e.stopPropagation()));
    return row;
  }

  function addSection() {
    const cat = h("select", {}, ...CATEGORIES.map((c) => h("option", { value: c }, c)));
    cat.value = "armchair";
    const label = h("input", { type: "text", placeholder: "label, e.g. green velvet armchair" });
    const prompt = h("input", { type: "text", placeholder: "describe it for text → 3D" });
    const file = h("input", { type: "file", accept: "image/*" });
    const category = () => cat.value as Category;
    const name = () => label.value || cat.value.replace("_", " ");
    return h("section", {},
      h("h2", {}, "Add item"),
      h("div", { class: "row" }, cat, label),
      h("div", { class: "row" },
        h("button", { onclick: () => addProxy(category(), name()) }, "Add placeholder"),
      ),
      h("div", { class: "row" }, prompt, h("button", { disabled: busy, onclick: () => prompt.value && run("Text → 3D", () => actions.addFromText(prompt.value, category(), name())) }, "Text → 3D")),
      h("div", { class: "row" }, file, h("button", { disabled: busy, onclick: () => { const f = file.files?.[0]; if (f) run("Photo → 3D", () => actions.addFromPhoto(f, category(), name())); } }, "Photo → 3D")),
    );
  }

  function addProxy(category: Category, label: string) {
    const id = `${category}_${Date.now().toString(36)}`;
    const { width, depth } = store.scene.room;
    store.mutate((s) => s.furniture.push({ id, category, label, size: { ...DEFAULT_SIZE[category] }, position: { x: width / 2, z: depth / 2 }, rotation: 0, color: "#8d8d8d" }));
    store.select(id);
  }

  function lightsSection() {
    const lights = store.scene.lights;
    return h("section", {},
      h("h2", {}, "Lights"),
      lights.length ? null : h("div", { class: "muted small" }, "No lights detected."),
      ...lights.map((l) => {
        const cb = h("input", { type: "checkbox", checked: l.on });
        cb.addEventListener("change", () => store.toggleLight(l.id));
        return h("div", { class: "row" }, h("label", {}, cb, ` ${l.kind} `, h("span", { class: "muted small" }, l.id)));
      }),
    );
  }

  function layoutsSection() {
    const name = h("input", { type: "text", placeholder: "layout name", value: `Layout ${store.project.layouts.length + 1}` });
    return h("section", {},
      h("h2", {}, "Layouts"),
      h("div", { class: "row" }, name, h("button", { onclick: () => name.value && store.saveLayout(name.value) }, "Save")),
      ...store.project.layouts.map((l) => h("div", { class: "row" },
        h("span", { style: "flex:1" }, l.name),
        h("button", { onclick: () => store.loadLayout(l.name) }, "Load"),
        h("button", { class: "danger", onclick: () => store.deleteLayout(l.name) }, "✕"),
      )),
      store.project.detected ? h("div", { class: "row" }, h("button", { onclick: () => store.resetToDetected() }, "Reset to detected")) : null,
    );
  }

  const RENDER_MODELS: [string, string][] = [
    ["", "Auto (Pro for placement, NB2 for edits)"],
    ["fal-ai/nano-banana-pro/edit", "Nano Banana Pro — ~30 s, $0.15"],
    ["openai/gpt-image-2/edit", "GPT Image 2 — ~2 min, ~$0.20, most faithful"],
    ["fal-ai/nano-banana-2/edit", "Nano Banana 2 — ~15 s, $0.08"],
  ];
  let renderModel = "";
  function renderSection() {
    const style = h("input", { type: "text", placeholder: "optional style note, e.g. evening, warm lamps" });
    const res = h("select", { title: "render output size" }, h("option", { value: "1K" }, "1K"), h("option", { value: "2K", selected: true }, "2K"), h("option", { value: "4K" }, "4K"));
    const model = h("select", {}, ...RENDER_MODELS.map(([v, l]) => h("option", { value: v }, l)));
    model.value = renderModel;
    model.addEventListener("change", () => { renderModel = model.value; });
    const renders = store.project.renders;
    return h("section", {},
      h("h2", {}, "Photoreal render"),
      h("div", { class: "muted small" }, store.project.photoEmpty
        ? "Placement mode: empty-room photo + mockup + crops of your furniture (~$0.17 per render). Always framed like your photo, whatever view you're in."
        : "Renders are framed like your photo. Texture the room first for the more reliable placement mode."),
      h("div", { class: "row" }, style),
      h("div", { class: "row" }, h("label", {}, "model"), model),
      h("div", { class: "row" }, res, h("button", { class: "primary", disabled: busy || !store.project.photo, onclick: () => run("Render", () => actions.render(style.value, renderModel || undefined, res.value as "1K" | "2K" | "4K")) }, "Render this layout")),
      renders.length ? h("div", { class: "gallery" }, ...renders.map((r) => h("img", { src: r.url, title: `${r.layout} · ${new Date(r.at).toLocaleString()}`, onclick: () => window.open(r.url, "_blank") }))) : null,
    );
  }

  let videoSource: string | null = null;
  let serverVideos: { url: string; master?: string; at: number; layout: string; source?: string }[] = [];
  listVideos().then((v) => { serverVideos = v; render(); }).catch(() => { /* server offline */ });
  function videoSection() {
    const renders = store.project.renders;
    const known = new Set(store.project.videos.map((v) => v.url));
    const videos = [...store.project.videos, ...serverVideos.filter((v) => !known.has(v.url))].sort((a, b) => b.at - a.at);
    if (!videoSource || !renders.some((r) => r.url === videoSource)) videoSource = renders[0]?.url ?? null;
    const length = h("select", {},
      h("option", { value: "6" }, "30 s · ad cut, 6 clips (~$2.50)"),
      h("option", { value: "4" }, "20 s · 4 clips (~$1.80)"));
    const topaz = h("input", { type: "checkbox" });
    const picker = renders.length
      ? h("div", { class: "gallery" }, ...renders.slice(0, 6).map((r) => {
          const img = h("img", { src: r.url, title: `${r.layout} · ${new Date(r.at).toLocaleString()}`, class: r.url === videoSource ? "picked" : "" });
          img.addEventListener("click", () => { videoSource = r.url; picker.querySelectorAll("img").forEach((i) => i.classList.toggle("picked", i === img)); });
          return img;
        }))
      : h("div", { class: "muted small" }, "Render a layout first — the video is built from a render.");
    return h("section", {},
      h("h2", {}, "Walkthrough video"),
      h("div", { class: "muted small" }, "Ad-style cut from the chosen render: the still is extended to 16:9, Claude picks the close-ups, then opener → object details → sweeping reveal, with film grade."),
      picker,
      h("div", { class: "row" }, length,
        h("button", { class: "primary", disabled: busy || !videoSource, onclick: () => {
          if (!videoSource) return;
          run("Walkthrough", () => actions.makeVideo(videoSource!, { clipCount: Number(length.value), finish: topaz.checked ? "topaz" : "none" }, (m) => setStatus(m)));
        } }, "Make walkthrough")),
      h("div", { class: "row small" }, h("label", {}, topaz, " Topaz 4K / 48 fps finish (+$1): crisper edges, but can streak soft textures")),
      ...videos.slice(0, 3).map((v) => h("div", {},
        h("video", { src: v.url, controls: true, playsinline: true, style: "width:100%;border-radius:4px;border:1px solid var(--line);margin-top:6px" }),
        h("div", { class: "row small muted" }, h("span", { style: "flex:1" }, `${v.layout} · ${new Date(v.at).toLocaleString()}`), h("a", { href: v.url, target: "_blank", download: "" }, "download 1080p"), v.master && v.master !== v.url ? h("a", { href: v.master, target: "_blank" }, "master") : null),
      )),
    );
  }

  function notesSection(notes: string[]) {
    if (!notes.length) return null;
    return h("section", {}, h("h2", {}, "Model notes"), h("ul", { class: "notes small" }, ...notes.map((n) => h("li", {}, n))));
  }

  function dataSection() {
    const file = h("input", { type: "file", accept: "application/json" });
    file.addEventListener("change", async () => {
      const f = file.files?.[0];
      if (!f) return;
      const parsed = SceneSchema.safeParse(JSON.parse(await f.text()));
      if (parsed.success) store.replaceScene(parsed.data); else setStatus(`Invalid scene: ${parsed.error.issues[0]?.message}`, "error");
    });
    return h("section", {},
      h("h2", {}, "Data"),
      h("div", { class: "row" },
        h("button", { onclick: exportScene }, "Export scene.json"),
        file,
      ),
      h("div", { class: "row" }, h("button", { class: "danger", onclick: () => { if (confirm("Clear photo, scene, layouts and renders?")) store.clear(); } }, "Clear project")),
    );
  }

  function exportScene() {
    const blob = new Blob([JSON.stringify(store.scene, null, 2)], { type: "application/json" });
    const a = h("a", { href: URL.createObjectURL(blob), download: "scene.json" });
    a.click();
    URL.revokeObjectURL(a.href);
  }

  store.on("scene", render);
  store.on("project", render);
  store.on("selection", () => {
    el.querySelectorAll(".item").forEach((row, i) => {
      row.classList.toggle("selected", store.scene.furniture[i]?.id === store.selectedId);
    });
  });
  render();
  return { setStatus };
}

function round(v: number) { return Math.round(v * 100) / 100; }
