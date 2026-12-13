import { latestOnly } from "./library-view-model.ts";

type Point = [number, number];
type QuadPoint = {x: number; y: number; on_curve: boolean};
type PathCommand =
  | {op: "move" | "line"; to: Point}
  | {op: "quad"; control: Point; to: Point}
  | {op: "cubic"; first: Point; second: Point; to: Point}
  | {op: "close"};
type Component = {glyph: number; args: Point; matrix: [number, number, number, number]};
type Outline =
  | {kind: "empty" | "unavailable"}
  | {kind: "quadratic"; contours: QuadPoint[][]}
  | {kind: "cubic"; contours: PathCommand[][]}
  | {kind: "composite"; components: Component[]};

export type FontBatchView = {
  sha256: string;
  face: number;
  units_per_em: number;
  characters: Record<string, number>;
  glyphs: {id: number; name: string | null; advance: number; left_side_bearing: number; outline: Outline}[];
  pairs: {left: number; right: number; x_advance: number; lookup: number; subtable: number; features: string[]}[];
  conditional_pairs: {kind: "class" | "context" | "featureVariation"}[];
  positioning_unavailable: string | null;
};

type Frame = {kind: "loading"} | {kind: "ready"; view: FontBatchView} | {kind: "failed"; message: string};

export function createFontBatchInspector(inspect: (id: string) => Promise<FontBatchView>, present: (frame: Frame) => void) {
  const requests = latestOnly();
  return {
    async open(id: string) {
      const request = requests.begin();
      present({kind: "loading"});
      try {
        const view = await inspect(id);
        if (requests.current(request)) present({kind: "ready", view});
      } catch (error) {
        if (requests.current(request)) present({kind: "failed", message: error instanceof Error ? error.message : String(error)});
      }
    },
    close() { requests.begin(); },
  };
}

const point = ({x, y}: QuadPoint): Point => [x, y];
const midpoint = (a: QuadPoint, b: QuadPoint): Point => [(a.x + b.x) / 2, (a.y + b.y) / 2];

export function outlineCommands(outline: Outline): PathCommand[] {
  if (outline.kind === "cubic") return outline.contours.flat();
  if (outline.kind !== "quadratic") return [];
  return outline.contours.flatMap((contour): PathCommand[] => {
    if (!contour.length) return [];
    const first = contour[0]!, last = contour.at(-1)!;
    // Implied endpoints lie halfway between successive off-curve points.
    const start = first.on_curve ? point(first) : last.on_curve ? point(last) : midpoint(last, first);
    const commands: PathCommand[] = [{op: "move", to: start}];
    const from = first.on_curve ? 1 : 0;
    const end = last.on_curve && !first.on_curve ? contour.length - 1 : contour.length;
    for (let i = from; i < end; i++) {
      const current = contour[i]!, next = contour[(i + 1) % contour.length]!;
      if (current.on_curve) {
        commands.push({op: "line", to: point(current)});
      } else {
        commands.push({op: "quad", control: point(current), to: next.on_curve ? point(next) : midpoint(current, next)});
        if (next.on_curve) i++;
      }
    }
    commands.push({op: "close"});
    return commands;
  });
}

function drawOutline(canvas: HTMLCanvasElement, commands: PathCommand[], advance: number, unitsPerEm: number) {
  const context = canvas.getContext("2d");
  if (!context) return;
  let left = 0, right = Math.max(advance, unitsPerEm / 3), bottom = 0, top = unitsPerEm / 3;
  function include([x, y]: Point) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    bottom = Math.min(bottom, y);
    top = Math.max(top, y);
  }
  for (const segment of commands) {
    if (segment.op !== "close") include(segment.to);
    if (segment.op === "quad") include(segment.control);
    if (segment.op === "cubic") { include(segment.first); include(segment.second); }
  }
  const {width, height} = canvas;
  const scale = Math.min((width - 48) / (right - left), (height - 48) / (top - bottom));
  const x0 = (width - (left + right) * scale) / 2;
  const y0 = (height + (bottom + top) * scale) / 2;
  context.clearRect(0, 0, width, height);
  context.save();
  context.translate(x0, y0);
  context.scale(scale, -scale);
  context.lineWidth = 1 / scale;
  context.strokeStyle = "#758195";
  context.beginPath();
  context.moveTo(left, 0);
  context.lineTo(right, 0);
  context.stroke();
  context.beginPath();
  for (const segment of commands) {
    switch (segment.op) {
      case "move": context.moveTo(...segment.to); break;
      case "line": context.lineTo(...segment.to); break;
      case "quad": context.quadraticCurveTo(...segment.control, ...segment.to); break;
      case "cubic": context.bezierCurveTo(...segment.first, ...segment.second, ...segment.to); break;
      case "close": context.closePath(); break;
    }
  }
  context.fillStyle = getComputedStyle(canvas).color;
  context.fill();
  context.restore();
}

function showView(content: HTMLElement, view: FontBatchView) {
  if (!view.glyphs.length) { content.textContent = "このフェイスに字形がありません。"; return; }
  content.innerHTML = `<label>グリフ ID <input type="number" min="0" step="1" inputmode="numeric"></label>
    <p data-font-batch-metrics aria-live="polite"></p>
    <canvas class="ktav-glyph-outline" width="760" height="360" role="img" aria-label="字形の輪郭と基線"></canvas>
    <p data-font-batch-outline></p>
    <details><summary>位置調整</summary><p data-font-batch-adjustment></p><ul data-font-batch-pairs></ul></details>`;
  const document = content.ownerDocument;
  const input = content.querySelector("input")!;
  const canvas = content.querySelector("canvas")!;
  const metrics = content.querySelector("[data-font-batch-metrics]")!;
  const outline = content.querySelector("[data-font-batch-outline]")!;
  const adjustment = content.querySelector("[data-font-batch-adjustment]")!;
  const pairs = content.querySelector("[data-font-batch-pairs]")!;
  const byId = new Map(view.glyphs.map(glyph => [glyph.id, glyph]));
  const mapped = new Map<number, string[]>();
  for (const [codepoint, glyph] of Object.entries(view.characters)) {
    const codes = mapped.get(glyph) ?? [];
    codes.push("U+" + Number(codepoint).toString(16).toUpperCase().padStart(4, "0"));
    mapped.set(glyph, codes);
  }
  input.max = String(view.glyphs[view.glyphs.length - 1]!.id);
  input.value = String(view.characters["65"] ?? view.glyphs[0]!.id);
  function renderGlyph() {
    const glyph = byId.get(input.valueAsNumber);
    canvas.hidden = !glyph;
    pairs.replaceChildren();
    outline.textContent = "";
    adjustment.textContent = "";
    if (!glyph) { metrics.textContent = "グリフ ID を指定してください。"; return; }
    const codes = mapped.get(glyph.id)?.join("、");
    metrics.textContent = [glyph.name, codes, `フェイス ${view.face}`, `UPM ${view.units_per_em}`,
      `送り幅 ${glyph.advance}`, `左サイドベアリング ${glyph.left_side_bearing}`].filter(Boolean).join(" · ");
    const glyphOutline = glyph.outline;
    canvas.hidden = glyphOutline.kind !== "cubic" && glyphOutline.kind !== "quadratic";
    if (!canvas.hidden) drawOutline(canvas, outlineCommands(glyphOutline), glyph.advance, view.units_per_em);
    if (glyphOutline.kind === "empty") outline.textContent = "輪郭がありません。";
    if (glyphOutline.kind === "unavailable") outline.textContent = "この形式の輪郭を表示できません。";
    if (glyphOutline.kind === "composite") {
      outline.textContent = glyphOutline.components.map(({glyph, args, matrix}) =>
        `グリフ ${glyph} · 引数 (${args.join(", ")}) · 行列 [${matrix.join(", ")}]`).join(" / ");
    }
    const selectedPairs = view.pairs.filter(pair => pair.left === glyph.id || pair.right === glyph.id);
    adjustment.textContent = view.positioning_unavailable ??
      [selectedPairs.length ? "" : "この字形に個別ペアはありません。",
        view.conditional_pairs.length ? `書体にはクラス、文脈、可変軸による調整条件が ${view.conditional_pairs.length} 件あります。` : ""].filter(Boolean).join(" ");
    pairs.replaceChildren(...selectedPairs.map(pair => {
      const item = document.createElement("li");
      item.textContent = `${pair.left} → ${pair.right} · xAdvance ${pair.x_advance} · lookup ${pair.lookup} / subtable ${pair.subtable}` +
        (pair.features.length ? ` · ${pair.features.join(", ")}` : "");
      return item;
    }));
  }
  input.oninput = renderGlyph;
  renderGlyph();
}

/** Mounts the viewer once per library pane so a specimen redraw does not close it. */
export function mountFontBatchInspector(root: HTMLElement, inspect: (id: string) => Promise<FontBatchView>) {
  const dialog = root.ownerDocument.createElement("dialog");
  dialog.className = "resource-library-dialog ktav-glyph-dialog";
  dialog.setAttribute("aria-label", "字形");
  dialog.innerHTML = `<h3>字形</h3><div data-font-batch-content aria-live="polite"></div>
    <form method="dialog"><button type="submit">閉じる</button></form>`;
  root.append(dialog);
  const heading = dialog.querySelector("h3")!;
  const content = dialog.querySelector<HTMLElement>("[data-font-batch-content]")!;
  const inspector = createFontBatchInspector(inspect, frame => {
    if (frame.kind === "ready") showView(content, frame.view);
    else content.textContent = frame.kind === "loading" ? "字形を読み込んでいます…" : frame.message;
  });
  dialog.addEventListener("close", () => { if (!dialog.open) inspector.close(); });
  return {
    open(id: string, title: string) {
      heading.textContent = title;
      if (!dialog.open) dialog.showModal();
      void inspector.open(id);
    },
    close() {
      inspector.close();
      if (dialog.open) dialog.close();
    },
  };
}
