/// <reference lib="dom" />
// 3D book binding preview DOM view (shem ADR 0111, Aleph ADR 0285).
import type { Binding } from "./book.ts";
import {
  type BookLayout,
  type BookLayoutInput,
  type BookPageFrame,
  type CoverPanel,
  layoutBookPreview,
  type SpreadPage,
} from "./book-layout.ts";
import type { PreviewPage } from "./book-pdf.ts";
import type { PaperColorXyz, PaperStock, PaperThicknessSource } from "./paper.ts";

export type CoverCandidate = Readonly<{ label: string; path: string }>;

export type BookPreviewInput = Omit<BookLayoutInput, "pages" | "cover"> & {
  pages: readonly PreviewPage[];
  cover?: PreviewPage;
  coverCandidates?: readonly CoverCandidate[];
  openCoverBytes?: (bytes: Uint8Array) => Promise<{ page: PreviewPage; close(): void }>;
  loadCoverPath?: (path: string) => Promise<Uint8Array>;
};

type View = "closed" | "open" | "cover" | "spread";
type RectMm = { x: number; y: number; width: number; height: number };

const faceName: Record<CoverPanel["role"], string> = {
  front: "表1",
  back: "表4",
  spine: "背",
};

const thicknessSourceLabel: Record<PaperThicknessSource, string> = {
  measured: "実測",
  manufacturer: "製品仕様",
  "estimated-from-bulk": "かさ推定",
  "estimated-default-bulk": "仮のかさ推定",
  unset: "未設定",
};

function div(style: Partial<CSSStyleDeclaration> = {}, className?: string): HTMLDivElement {
  const node = document.createElement("div");
  if (className) node.className = className;
  Object.assign(node.style, style);
  return node;
}

function labeled(text: string, control: HTMLElement): HTMLLabelElement {
  const label = document.createElement("label");
  label.append(text, " ", control);
  return label;
}

function range(min: number, max: number, value: number): HTMLInputElement {
  const control = document.createElement("input");
  control.type = "range";
  control.min = String(min);
  control.max = String(max);
  control.value = String(value);
  return control;
}

function numberInput(placeholder: string, min = "0", value = ""): HTMLInputElement {
  const control = document.createElement("input");
  control.type = "number";
  control.min = min;
  control.step = "any";
  control.placeholder = placeholder;
  control.value = value;
  control.style.width = "4.6em";
  return control;
}

function optionalPositive(value: string, label: string): number | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new RangeError(`${label} は 0 より大きい有限の数値で指定してください。`);
  }
  return parsed;
}

function optionalNonNegative(value: string, label: string): number | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new RangeError(`${label} は 0 以上の有限の数値で指定してください。`);
  }
  return parsed;
}

/** Approximate CSS background from CIE XYZ (D50) paper white for preview surfaces. */
function paperCssColor(xyz?: PaperColorXyz): string {
  if (!xyz) return "#faf8f1";
  const [x, y, z] = xyz;
  // Bradford-adapted D50->D65 linear sRGB approximation.
  const r = 3.1338561 * x - 1.6168667 * y - 0.4906146 * z;
  const g = -0.9787684 * x + 1.9161415 * y + 0.033454 * z;
  const b = 0.0719453 * x - 0.2289914 * y + 1.4052427 * z;
  const encode = (c: number) => {
    const clamped = Math.max(0, Math.min(1, c));
    const srgb = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
    return Math.round(Math.max(0, Math.min(255, srgb * 255)));
  };
  return `rgb(${encode(r)}, ${encode(g)}, ${encode(b)})`;
}

function surface(width: number, height: number, paperBg: string, label?: string) {
  const node = div({
    position: "absolute",
    top: "0",
    left: "0",
    width: `${width}px`,
    height: `${height}px`,
    transformOrigin: "center center",
    overflow: "hidden",
    background: paperBg,
    boxShadow: "inset 0 0 0 1px #958e7c",
  });
  if (label) node.setAttribute("aria-label", label);
  return node;
}

function nameFace(face: HTMLElement, text: string) {
  const label = div({
    position: "absolute",
    inset: "40% 0 auto",
    textAlign: "center",
    color: "#50493c",
    fontSize: "12px",
  });
  label.textContent = text;
  face.append(label);
}

function guide(parent: HTMLElement, x: number, width: number, style: "band" | "line") {
  const mark = div({
    position: "absolute",
    top: "0",
    bottom: "0",
    left: `${x}px`,
    width: `${width}px`,
    pointerEvents: "none",
    background: style === "line" ? "#a61f26" : "#cb44365c",
    borderLeft: "1px solid #a61f26",
    boxSizing: "border-box",
  });
  mark.dataset.guide = style;
  parent.append(mark);
}

function paint(
  face: HTMLElement,
  rendered: CanvasImageSource,
  frame: BookPageFrame,
  artwork: RectMm,
  region: RectMm,
  scale: number,
) {
  const x = Math.max(artwork.x, region.x);
  const y = Math.max(artwork.y, region.y);
  const width = Math.min(artwork.x + artwork.width, region.x + region.width) - x;
  const height = Math.min(artwork.y + artwork.height, region.y + region.height) - y;
  if (!(width > 0 && height > 0)) return;
  const { image } = frame;
  const mmToX = image.width / artwork.width;
  const mmToY = image.height / artwork.height;
  const bitmap = document.createElement("canvas");
  Object.assign(bitmap.style, {
    position: "absolute",
    left: `${(x - region.x) * scale}px`,
    top: `${(y - region.y) * scale}px`,
    width: `${width * scale}px`,
    height: `${height * scale}px`,
  });
  bitmap.width = Math.max(1, Math.ceil(width * scale * 2));
  bitmap.height = Math.max(1, Math.ceil(height * scale * 2));
  const context = bitmap.getContext("2d");
  if (!context) throw new Error("Canvas is unavailable.");
  context.drawImage(
    rendered,
    image.x + (x - artwork.x) * mmToX,
    image.y + (y - artwork.y) * mmToY,
    width * mmToX,
    height * mmToY,
    0,
    0,
    bitmap.width,
    bitmap.height,
  );
  face.append(bitmap);
}

type PaperInputs = {
  root: HTMLElement;
  read(): PaperStock | undefined;
};

function createPaperInputs(title: string, initial?: PaperStock): PaperInputs {
  const root = div({ display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }, "book3d-paper");
  const heading = document.createElement("span");
  heading.textContent = title + ":";
  heading.style.fontWeight = "600";

  const thicknessUm = numberInput("µm", "0", initial?.thickness ? String(initial.thickness.micrometers) : "");
  thicknessUm.setAttribute("aria-label", `${title} 紙厚（µm）`);
  const grammage = numberInput("g/m²", "0", initial?.grammageGsm ? String(initial.grammageGsm) : "");
  grammage.setAttribute("aria-label", `${title} 坪量（g/m²）`);
  const bulk = numberInput("cm³/g", "0", initial?.bulkCm3PerG ? String(initial.bulkCm3PerG) : "");
  bulk.setAttribute("aria-label", `${title} かさ（cm³/g）`);

  const whitePreset = document.createElement("select");
  whitePreset.setAttribute("aria-label", `${title} 紙白`);
  whitePreset.add(new Option("紙白: 未指定", "unset"));
  whitePreset.add(new Option("紙白: クリーム紙", "cream"));
  whitePreset.add(new Option("紙白: 上質白", "white"));
  whitePreset.add(new Option("紙白: 明示 XYZ", "custom"));

  const xyzInputs = div({ display: "inline-flex", gap: "3px", alignItems: "center" });
  const xIn = numberInput("X", "0", initial?.colorXyzD50 ? String(initial.colorXyzD50[0]) : "0.92");
  const yIn = numberInput("Y", "0", initial?.colorXyzD50 ? String(initial.colorXyzD50[1]) : "0.90");
  const zIn = numberInput("Z", "0", initial?.colorXyzD50 ? String(initial.colorXyzD50[2]) : "0.72");
  xIn.style.width = yIn.style.width = zIn.style.width = "3.6em";
  xyzInputs.append("X", xIn, "Y", yIn, "Z", zIn);
  xyzInputs.hidden = true;
  if (initial?.colorXyzD50) {
    whitePreset.value = "custom";
    xyzInputs.hidden = false;
  }

  whitePreset.addEventListener("change", () => {
    xyzInputs.hidden = whitePreset.value !== "custom";
  });

  root.append(
    heading,
    labeled("紙厚(µm)", thicknessUm),
    labeled("坪量", grammage),
    labeled("かさ", bulk),
    whitePreset,
    xyzInputs,
  );

  function read(): PaperStock | undefined {
    const tUm = optionalPositive(thicknessUm.value, `${title}の紙厚`);
    const gsm = optionalPositive(grammage.value, `${title}の坪量`);
    const bk = optionalPositive(bulk.value, `${title}のかさ`);
    let colorXyzD50: PaperColorXyz | undefined;
    if (whitePreset.value === "cream") {
      colorXyzD50 = [0.92, 0.90, 0.72];
    } else if (whitePreset.value === "white") {
      colorXyzD50 = [0.9642, 1.0, 0.8249];
    } else if (whitePreset.value === "custom") {
      const x = optionalPositive(xIn.value, `${title}の紙白 X`);
      const y = optionalPositive(yIn.value, `${title}の紙白 Y`);
      const z = optionalPositive(zIn.value, `${title}の紙白 Z`);
      if (x === undefined || y === undefined || z === undefined) {
        throw new RangeError(`${title}の紙白 XYZ をすべて入力してください。`);
      }
      colorXyzD50 = [x, y, z];
    }
    if (tUm === undefined && gsm === undefined && bk === undefined && !colorXyzD50) {
      return undefined;
    }
    return {
      ...(tUm !== undefined ? { thickness: { micrometers: tUm, source: "measured" as const } } : {}),
      ...(gsm !== undefined ? { grammageGsm: gsm } : {}),
      ...(bk !== undefined ? { bulkCm3PerG: bk } : {}),
      ...(colorXyzD50 ? { colorXyzD50 } : {}),
    };
  }

  return { root, read };
}

/** Mount a non-destructive 3D book preview view. Caller keeps ownership of the body PDF. */
export function mountBookPreview(host: HTMLElement, input: BookPreviewInput) {
  let coverPage = input.cover;
  let ownedCoverClose: (() => void) | null = null;
  let binding: Binding = input.binding;

  const book = div({}, "book3d");
  const controls = div({}, "book3d-controls");
  const paperControls = div({}, "book3d-papers");

  const selector = document.createElement("select");
  selector.setAttribute("aria-label", "視点");
  for (const [value, text] of [
    ["closed", "閉じた本"],
    ["open", "開いた本"],
    ["cover", "展開表紙"],
    ["spread", "平面見開き"],
  ] as const) {
    selector.add(new Option(text, value));
  }

  const direction = document.createElement("select");
  direction.setAttribute("aria-label", "綴じ方向");
  direction.add(new Option("左綴じ", "left"));
  direction.add(new Option("右綴じ", "right"));
  direction.value = binding;

  const yaw = range(-180, 180, binding === "left" ? -35 : 35);
  const angle = range(0, 180, input.openingDegrees ?? 110);
  angle.step = "any";
  const spread = range(1, Math.max(1, Math.ceil(input.pages.length / 2) + 1), 1);
  const guides = document.createElement("input");
  guides.type = "checkbox";
  guides.checked = true;

  const spineInput = numberInput("推定", "0", input.spineMm !== undefined ? String(input.spineMm) : "");
  const leftGutterInput = numberInput("mm", "0", input.gutterMm?.left !== undefined ? String(input.gutterMm.left) : "");
  const rightGutterInput = numberInput("mm", "0", input.gutterMm?.right !== undefined ? String(input.gutterMm.right) : "");

  // Cover PDF selector (project candidates + file picker + clear).
  const coverSelect = document.createElement("select");
  coverSelect.setAttribute("aria-label", "表紙 PDF");
  coverSelect.add(new Option("展開表紙: なし", ""));
  for (const c of input.coverCandidates ?? []) {
    coverSelect.add(new Option(`プロジェクト: ${c.label}`, c.path));
  }
  const coverFile = document.createElement("input");
  coverFile.type = "file";
  coverFile.accept = ".pdf,application/pdf";
  coverFile.style.display = "none";
  const coverPickBtn = document.createElement("button");
  coverPickBtn.type = "button";
  coverPickBtn.className = "btn small";
  coverPickBtn.textContent = "表紙 PDF を選ぶ…";
  const coverClearBtn = document.createElement("button");
  coverClearBtn.type = "button";
  coverClearBtn.className = "btn small";
  coverClearBtn.textContent = "表紙解除";
  coverClearBtn.hidden = !coverPage;

  const bodyPaperInputs = createPaperInputs("本文用紙", input.bodyPaper ?? { thickness: { micrometers: 100, source: "estimated-default-bulk" as unknown as "measured" } });
  const coverPaperInputs = createPaperInputs("表紙用紙", input.coverPaper ?? { thickness: { micrometers: 200, source: "estimated-default-bulk" as unknown as "measured" } });
  // Ensure default UI shows clean µm values when not explicitly passed.
  if (!input.bodyPaper) {
    const first = bodyPaperInputs.root.querySelector("input");
    if (first) first.value = "100";
  }
  if (!input.coverPaper) {
    const first = coverPaperInputs.root.querySelector("input");
    if (first) first.value = "200";
  }

  const scene = div({}, "book3d-scene");
  scene.setAttribute("role", "region");
  scene.setAttribute("aria-label", "製本 3D プレビュー");
  const status = div({ fontVariantNumeric: "tabular-nums" }, "book3d-status");
  status.setAttribute("role", "status");

  const viewLabel = labeled("視点", selector);
  const yawLabel = labeled("回転", yaw);
  const angleLabel = labeled("開き角", angle);
  const turnLabel = labeled("見開き", spread);
  const guidesLabel = labeled("ガイド", guides);
  const spineLabel = labeled("背幅(mm)", spineInput);
  const leftGutterLabel = labeled("左ノド(mm)", leftGutterInput);
  const rightGutterLabel = labeled("右ノド(mm)", rightGutterInput);

  controls.append(
    viewLabel,
    labeled("綴じ", direction),
    yawLabel,
    angleLabel,
    turnLabel,
    guidesLabel,
    spineLabel,
    leftGutterLabel,
    rightGutterLabel,
    coverSelect,
    coverPickBtn,
    coverClearBtn,
    coverFile,
  );
  paperControls.append(bodyPaperInputs.root, coverPaperInputs.root);
  book.append(controls, paperControls, scene, status);
  host.replaceChildren(book);

  const cache = new Map<string, Promise<CanvasImageSource>>();
  let generation = 0;
  let closed = false;
  let currentLayout: BookLayout | undefined;

  function stockKey(stock?: PaperStock): string {
    return stock?.colorXyzD50 ? stock.colorXyzD50.join(",") : "";
  }

  function picture(
    key: number | "cover",
    page: PreviewPage,
    stock?: PaperStock,
  ): Promise<CanvasImageSource> {
    const fullKey = `${key}:${stockKey(stock)}`;
    let pending = cache.get(fullKey);
    if (pending) {
      cache.delete(fullKey);
    } else {
      pending = Promise.resolve().then(() => page.image(stock));
      pending.catch(() => {
        if (cache.get(fullKey) === pending) cache.delete(fullKey);
      });
    }
    cache.set(fullKey, pending);
    if (cache.size > 6) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    return pending;
  }

  function layers(width: number, height: number, transform: string) {
    return div({
      position: "absolute",
      top: "50%",
      left: "50%",
      width: `${width}px`,
      height: `${height}px`,
      transformStyle: "preserve-3d",
      transform: `translate(-50%, -50%) ${transform}`,
    });
  }

  function closedBook(
    layout: BookLayout,
    scale: number,
    rendered: CanvasImageSource | undefined,
    coverBg: string,
    bodyBg: string,
  ) {
    const { widthMm: w, heightMm: h } = layout;
    const sw = layout.spineMm ?? 0;
    const body = layout.bodyThicknessMm ?? sw;
    const skin = layout.coverThicknessMm ?? 0;
    const full = (body || sw) + 2 * skin;
    const book3d = layers(w * scale, h * scale, `rotateX(-16deg) rotateY(${yaw.value}deg)`);
    const spineOnLeft = binding === "left";
    const frame = layout.coverFrame;
    const art = layout.coverArtwork;
    let panels = layout.coverPanels;
    if (!panels) {
      panels = [
        { role: spineOnLeft ? "back" : "front", widthMm: w, xMm: 0 },
        { role: spineOnLeft ? "front" : "back", widthMm: w, xMm: w },
      ];
    }
    for (const panel of panels) {
      const face = surface(panel.widthMm * scale, h * scale, coverBg, faceName[panel.role]);
      face.dataset.face = panel.role;
      face.style.backfaceVisibility = "hidden";
      if (panel.role === "spine") {
        const side = spineOnLeft ? 0 : w * scale;
        face.style.left = `${side - panel.widthMm * scale / 2}px`;
        face.style.transform = `rotateY(${spineOnLeft ? -90 : 90}deg)`;
      } else {
        const z = (panel.role === "back" ? -full : full) * scale / 2;
        face.style.transform = panel.role === "back" ? `translateZ(${z}px) rotateY(180deg)` : `translateZ(${z}px)`;
      }
      if (rendered && frame && art && layout.coverPanels) {
        paint(
          face,
          rendered,
          frame,
          { x: art.xMm, y: art.yMm, width: art.widthMm, height: art.heightMm },
          { x: panel.xMm, y: 0, width: panel.widthMm, height: h },
          scale,
        );
      } else {
        nameFace(face, faceName[panel.role]);
      }
      book3d.append(face);
    }

    const foreEdge = surface(body * scale, h * scale, bodyBg, "小口");
    foreEdge.style.left = `${(spineOnLeft ? w : 0) * scale - body * scale / 2}px`;
    foreEdge.style.transform = `rotateY(${spineOnLeft ? 90 : -90}deg)`;
    foreEdge.style.background = `repeating-linear-gradient(90deg,${bodyBg} 0 2px,#d8d1be 2px 3px)`;
    book3d.append(foreEdge);
    for (const side of [-1, 1]) {
      const edge = surface(w * scale, body * scale, bodyBg, side === -1 ? "天" : "地");
      edge.style.top = `${(side === -1 ? 0 : h) * scale - body * scale / 2}px`;
      edge.style.transform = `rotateX(${side === -1 ? 90 : -90}deg)`;
      edge.style.background = `repeating-linear-gradient(0deg,${bodyBg} 0 2px,#d8d1be 2px 3px)`;
      book3d.append(edge);
    }
    if (skin > 0) {
      for (const side of [-1, 1]) {
        const edge = surface(skin * scale, h * scale, coverBg, "表紙小口");
        edge.style.left = `${(spineOnLeft ? w : 0) * scale - skin * scale / 2}px`;
        edge.style.transform = `translateZ(${side * (body + skin) * scale / 2}px) rotateY(${spineOnLeft ? 90 : -90}deg)`;
        edge.style.background = "#bdb5a1";
        book3d.append(edge);
      }
    }
    return book3d;
  }

  function flatCover(layout: BookLayout, scale: number, rendered: CanvasImageSource | undefined, coverBg: string) {
    const { widthMm: w, heightMm: h } = layout;
    const frame = layout.coverFrame;
    const art = layout.coverArtwork;
    const planWidth = layout.coverWidthMm ?? frame?.widthMm ?? 2 * w;
    const originX = Math.min(0, art?.xMm ?? 0);
    const originY = Math.min(0, art?.yMm ?? 0);
    const endX = Math.max(planWidth, (art?.xMm ?? 0) + (art?.widthMm ?? 0));
    const endY = Math.max(h, (art?.yMm ?? 0) + (art?.heightMm ?? 0));
    const strip = layers((endX - originX) * scale, (endY - originY) * scale, "");
    const plane = surface((endX - originX) * scale, (endY - originY) * scale, coverBg);
    if (rendered && frame && art) {
      paint(
        plane,
        rendered,
        frame,
        { x: art.xMm, y: art.yMm, width: art.widthMm, height: art.heightMm },
        { x: originX, y: originY, width: endX - originX, height: endY - originY },
        scale,
      );
    }
    const panels = div({
      position: "absolute",
      left: `${-originX * scale}px`,
      top: `${-originY * scale}px`,
      width: `${planWidth * scale}px`,
      height: `${h * scale}px`,
      pointerEvents: "none",
    });
    if (guides.checked && layout.coverPanels) {
      panels.style.outline = "1px solid #a61f26";
      for (const panel of layout.coverPanels) {
        if (panel.xMm > 0) guide(panels, panel.xMm * scale, 1, "line");
        const label = div({
          position: "absolute",
          left: `${panel.xMm * scale}px`,
          width: `${panel.widthMm * scale}px`,
          bottom: "-1.5em",
          textAlign: "center",
          whiteSpace: "nowrap",
          fontSize: "11px",
        });
        label.textContent = faceName[panel.role];
        panels.append(label);
      }
    }
    plane.style.overflow = "visible";
    plane.append(panels);
    strip.append(plane);
    return strip;
  }

  function spreadView(
    layout: BookLayout,
    scale: number,
    view: "open" | "spread",
    spreadIndex: number,
    left: CanvasImageSource | undefined,
    right: CanvasImageSource | undefined,
    bodyBg: string,
  ) {
    const { widthMm: w, heightMm: h } = layout;
    const open = view === "open";
    const bookOpen = layers(2 * w * scale, h * scale, open ? "rotateX(13deg)" : "");
    const slant = (180 - angle.valueAsNumber) / 2;
    for (const [side, rendered] of [["left", left], ["right", right]] as const) {
      const item = layout.spreads[spreadIndex]?.[side];
      if (!item) continue;
      const face = surface(w * scale, h * scale, bodyBg, item.blank ? "白面" : `ページ ${item.page}`);
      face.dataset.page = item.blank ? "blank" : String(item.page);
      face.dataset.side = side;
      const onLeft = side === "left";
      face.style.left = onLeft ? "0" : `${w * scale}px`;
      face.style.transformOrigin = onLeft ? "right center" : "left center";
      if (open) face.style.transform = `rotateY(${onLeft ? slant : -slant}deg)`;
      if (rendered) {
        const rect = { x: 0, y: 0, width: w, height: h };
        paint(face, rendered, layout.frames[item.index], rect, rect, scale);
      }
      const inner = item.gutterEdge === "right";
      const band = (item.gutterMm ?? 0) * scale;
      if (guides.checked) {
        if (band > 0) guide(face, inner ? w * scale - band : 0, band, "band");
        guide(face, inner ? w * scale - 1 : 0, 1, "line");
      }
      bookOpen.append(face);
    }
    return bookOpen;
  }

  function describe(layout: BookLayout, view: View, index: number): string {
    const mm = (n: number) => `${n.toLocaleString(undefined, { maximumFractionDigits: 3 })} mm`;
    const { bodyThicknessMm, spineMm, coverDifferenceMm, coverFrame } = layout;
    const values = [
      `判型 ${mm(layout.widthMm)} × ${mm(layout.heightMm)}（${layout.leaves} 葉）`,
      bodyThicknessMm === null
        ? "本文厚み 未設定"
        : `本文 ${mm(bodyThicknessMm)}（${thicknessSourceLabel[layout.bodyThicknessSource]}）`,
      spineMm === null
        ? "背幅 未設定"
        : `背幅 ${mm(spineMm)}（${layout.spineSource === "specified" ? "指定" : "推定"}）`,
    ];
    if ((view === "closed" || view === "cover") && coverFrame) {
      values.push(`表紙 ${coverFrame.boxSource}`);
      if (coverDifferenceMm && (coverDifferenceMm.width || coverDifferenceMm.height)) {
        values.push(`表紙寸法差 ${mm(coverDifferenceMm.width)} × ${mm(coverDifferenceMm.height)}（倍率 1）`);
      }
    }
    if (view === "open" || view === "spread") {
      const sides = layout.spreads[index];
      const pageName = (entry: SpreadPage | null) =>
        !entry ? "なし" : entry.blank ? "白面" : `${entry.page} ページ（${layout.frames[entry.index].boxSource}）`;
      values.push(`左: ${pageName(sides?.left ?? null)} / 右: ${pageName(sides?.right ?? null)}`);
      if (view === "open") values.push(`開き角 ${angle.value}°`);
    }
    return values.join(" · ");
  }

  async function draw() {
    const current = ++generation;
    const view = selector.value as View;
    yawLabel.hidden = view !== "closed";
    angleLabel.hidden = view !== "open";
    turnLabel.hidden = view === "closed" || view === "cover";
    guidesLabel.hidden = view === "closed";
    leftGutterLabel.hidden = view === "closed" || view === "cover";
    rightGutterLabel.hidden = view === "closed" || view === "cover";
    coverClearBtn.hidden = !coverPage;

    try {
      binding = direction.value as Binding;
      const bodyPaper = bodyPaperInputs.read();
      const coverPaper = coverPaperInputs.read();
      const spineMm = optionalPositive(spineInput.value, "背幅");
      const leftGutter = optionalNonNegative(leftGutterInput.value, "左ノド注意帯");
      const rightGutter = optionalNonNegative(rightGutterInput.value, "右ノド注意帯");
      const layout = layoutBookPreview({
        pages: input.pages.map(({ geometry }) => geometry),
        cover: coverPage?.geometry,
        bodyPaper,
        coverPaper,
        binding,
        spineMm,
        gutterMm: { left: leftGutter, right: rightGutter },
        openingDegrees: angle.valueAsNumber,
      });
      currentLayout = layout;
      spread.max = String(layout.spreads.length);
      if (spread.valueAsNumber > layout.spreads.length) spread.value = String(layout.spreads.length);
      const index = Math.max(0, Math.min(layout.spreads.length - 1, spread.valueAsNumber - 1));

      const isCoverView = view === "closed" || view === "cover";
      const pair = layout.spreads[index];
      const bodyImage = (item: SpreadPage | null) =>
        !item || item.blank ? undefined : picture(item.index, input.pages[item.index], bodyPaper);
      const [art, left, right] = await Promise.all([
        isCoverView && coverPage ? picture("cover", coverPage, coverPaper) : undefined,
        isCoverView ? undefined : bodyImage(pair?.left ?? null),
        isCoverView ? undefined : bodyImage(pair?.right ?? null),
      ]);
      if (closed || current !== generation) return;

      const { widthMm: w, heightMm: h } = layout;
      const height = Math.max(h, layout.coverFrame?.heightMm ?? 0);
      const width = Math.max(layout.coverWidthMm ?? 2 * w, layout.coverFrame?.widthMm ?? 0);
      const sceneHeight = Math.max(260, scene.clientHeight || 380);
      const scale = Math.max(
        Number.EPSILON,
        Math.min(Math.max(1, (scene.clientWidth || 500) - 32) / width, (sceneHeight - 60) / height),
      );
      const bodyBg = paperCssColor(bodyPaper?.colorXyzD50);
      const coverBg = paperCssColor(coverPaper?.colorXyzD50);
      const frame = view === "closed"
        ? closedBook(layout, scale, art, coverBg, bodyBg)
        : view === "cover"
        ? flatCover(layout, scale, art, coverBg)
        : spreadView(layout, scale, view, index, left, right, bodyBg);
      frame.dataset.view = view;
      scene.replaceChildren(frame);
      status.classList.remove("ng");
      status.textContent = describe(layout, view, index);
    } catch (error) {
      if (!closed && current === generation) {
        scene.replaceChildren();
        status.classList.add("ng");
        status.textContent = error instanceof Error ? error.message : String(error);
      }
    }
  }

  async function applyCoverBytes(bytes: Uint8Array) {
    if (!input.openCoverBytes) return;
    try {
      const opened = await input.openCoverBytes(bytes);
      if (closed) {
        opened.close();
        return;
      }
      ownedCoverClose?.();
      ownedCoverClose = opened.close;
      coverPage = opened.page;
      cache.clear();
      void draw();
    } catch (error) {
      if (!closed) {
        status.classList.add("ng");
        status.textContent = error instanceof Error ? error.message : String(error);
      }
    }
  }

  coverPickBtn.addEventListener("click", () => coverFile.click());
  coverFile.addEventListener("change", () => {
    const file = coverFile.files?.[0];
    if (!file) return;
    coverSelect.value = "";
    void file.arrayBuffer().then((buf) => applyCoverBytes(new Uint8Array(buf)));
    coverFile.value = "";
  });
  coverSelect.addEventListener("change", () => {
    const path = coverSelect.value;
    if (!path) {
      ownedCoverClose?.();
      ownedCoverClose = null;
      coverPage = input.cover;
      cache.clear();
      void draw();
      return;
    }
    if (!input.loadCoverPath) return;
    void input.loadCoverPath(path).then(applyCoverBytes, (err) => {
      if (!closed) {
        status.classList.add("ng");
        status.textContent = err instanceof Error ? err.message : String(err);
      }
    });
  });
  coverClearBtn.addEventListener("click", () => {
    ownedCoverClose?.();
    ownedCoverClose = null;
    coverPage = undefined;
    coverSelect.value = "";
    cache.clear();
    void draw();
  });

  // Pointer drag rotation on closed view.
  let dragging = false;
  let dragStartX = 0;
  let dragStartYaw = 0;
  scene.addEventListener("pointerdown", (e) => {
    if (selector.value !== "closed") return;
    dragging = true;
    dragStartX = e.clientX;
    dragStartYaw = yaw.valueAsNumber;
    scene.setPointerCapture(e.pointerId);
  });
  scene.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const next = Math.max(-180, Math.min(180, Math.round(dragStartYaw + (e.clientX - dragStartX) * 0.6)));
    yaw.value = String(next);
    void draw();
  });
  const endDrag = () => { dragging = false; };
  scene.addEventListener("pointerup", endDrag);
  scene.addEventListener("pointercancel", endDrag);

  const onInput = () => void draw();
  controls.addEventListener("input", onInput);
  paperControls.addEventListener("input", onInput);
  paperControls.addEventListener("change", onInput);
  const resize = new ResizeObserver(() => void draw());
  const ready = draw().then(() => {
    if (!closed) resize.observe(scene);
  });

  return {
    get layout() {
      return currentLayout;
    },
    ready,
    close() {
      closed = true;
      controls.removeEventListener("input", onInput);
      paperControls.removeEventListener("input", onInput);
      paperControls.removeEventListener("change", onInput);
      resize.disconnect();
      cache.clear();
      ownedCoverClose?.();
      ownedCoverClose = null;
      book.remove();
    },
  };
}
