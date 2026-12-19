import { latestOnly } from "./library-view-model.ts";
import {
  browserLayout, codesOf, describeState, glyphMarks, glyphProperties, glyphSegments, handlesOf, hitTarget,
  initialState, menuDefinitions, pairsOf, step, toScreen, toolDefinitions, LINE, ROW,
  type BrowserAction, type BrowserLayout, type BrowserState, type FontBatchView, type Point, type Rect, type Segment,
} from "./font-glyph-model.ts";
import {
  createFontBatchSession, formatTrialComposition, previewBatchView, trialComposition,
  type Batch, type BatchApplyResult,
} from "./font-batch-session.ts";

export { outlineCommands, type FontBatchView } from "./font-glyph-model.ts";

type ApplyForFont = (id: string, batch: Batch, to: string) => Promise<BatchApplyResult>;

/** Markup of the v3 advance/kerning editor controls shown below the canvas (ADR 0251, ADR 0269). */
export function editorMarkup(): string {
  return `<section class="ktav-glyph-editor" aria-label="送り幅とカーニングの編集">
    <div class="ktav-glyph-editor-row">
      <label>送り幅 <input type="number" step="1" data-glyph-advance-input aria-label="送り幅"></label>
      <button type="button" data-glyph-advance-apply>送り幅を変更</button>
    </div>
    <div class="ktav-glyph-editor-row">
      <span data-glyph-pair-left-label class="ktav-glyph-editor-meta">左グリフ</span>
      <label>右グリフ ID <input type="number" min="0" step="1" data-glyph-pair-right-input aria-label="右グリフ ID"></label>
      <label>調整値 <input type="number" step="1" data-glyph-pair-value-input aria-label="カーニング調整値"></label>
      <button type="button" data-glyph-pair-apply>ペア調整を追加</button>
    </div>
    <div class="ktav-glyph-editor-row">
      <button type="button" data-glyph-undo disabled>戻す</button>
      <button type="button" data-glyph-redo disabled>やり直す</button>
      <button type="button" data-glyph-trial>試し組み</button>
      <span data-glyph-edit-state class="ktav-glyph-editor-meta">変更 0 件</span>
    </div>
    <div class="ktav-glyph-editor-row">
      <label>試し組み文字列 <input type="text" autocomplete="off" spellcheck="false" data-glyph-trial-text aria-label="試し組み文字列"></label>
      <p role="status" aria-live="polite" data-glyph-trial-output></p>
    </div>
    <div class="ktav-glyph-editor-row">
      <label>保存先フォルダ <input type="text" autocomplete="off" spellcheck="false" data-glyph-save-to placeholder="/保存先/新しいフォルダ" aria-label="保存先フォルダの絶対パス"></label>
      <button type="button" data-glyph-save>別名で保存</button>
    </div>
    <p role="status" aria-live="polite" data-glyph-save-status></p>
  </section>`;
}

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

type Theme = {text: string; faint: string; border: string; accent: string; selection: string; background: string; font: string};

function themeOf(canvas: HTMLCanvasElement): Theme {
  const style = getComputedStyle(canvas);
  const value = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return {
    text: value("--text", style.color || "#222"),
    faint: value("--faint", "#a8a8a8"),
    border: value("--border", "#e3e3e3"),
    accent: value("--accent", "#a8873f"),
    selection: value("--sel", "rgba(0, 0, 0, 0.09)"),
    background: value("--bg", "#fff"),
    font: `12px ${value("--ui", "sans-serif")}`,
  };
}

function strokeRect(context: CanvasRenderingContext2D, {x, y, w, h}: Rect) {
  context.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
}

function clipped(context: CanvasRenderingContext2D, rect: Rect, draw: () => void) {
  context.save();
  context.beginPath();
  context.rect(rect.x, rect.y, rect.w, rect.h);
  context.clip();
  draw();
  context.restore();
}

function traceSegments(context: CanvasRenderingContext2D, state: BrowserState, segments: Segment[]) {
  const at = (p: Point) => toScreen(state.matrix, p);
  let last: Point | null = null;
  for (const segment of segments) {
    const [start] = segment.points;
    if (!last || last[0] !== start[0] || last[1] !== start[1]) context.moveTo(...at(start));
    if (segment.kind === "line") context.lineTo(...at(segment.points[1]));
    else if (segment.kind === "quadratic") context.quadraticCurveTo(...at(segment.points[1]), ...at(segment.points[2]));
    else context.bezierCurveTo(...at(segment.points[1]), ...at(segment.points[2]), ...at(segment.points[3]));
    last = segment.points.at(-1)!;
  }
}

function paintOutline(context: CanvasRenderingContext2D, state: BrowserState, layout: BrowserLayout, theme: Theme) {
  const glyph = state.view.glyphs[state.glyph];
  const {outline} = layout;
  clipped(context, outline, () => {
    if (!glyph) return;
    const view = state.view;
    const at = (p: Point) => toScreen(state.matrix, p);
    // Baseline and the advance, in font units with y upward.
    context.strokeStyle = theme.faint;
    context.lineWidth = 1;
    context.setLineDash([4, 4]);
    for (const x of [0, glyph.advance]) {
      context.beginPath();
      context.moveTo(at([x, 0])[0], outline.y);
      context.lineTo(at([x, 0])[0], outline.y + outline.h);
      context.stroke();
    }
    context.setLineDash([]);
    context.beginPath();
    context.moveTo(outline.x, at([0, 0])[1]);
    context.lineTo(outline.x + outline.w, at([0, 0])[1]);
    context.stroke();
    context.fillStyle = theme.faint;
    context.font = theme.font;
    context.fillText("基線", outline.x + 4, at([0, 0])[1] - 4);
    context.fillText(`送り ${glyph.advance}`, at([glyph.advance, 0])[0] + 4, at([0, 0])[1] + 14);

    const {segments} = glyphSegments(view, glyph);
    if (segments.length) {
      context.beginPath();
      traceSegments(context, state, segments);
      context.fillStyle = theme.selection;
      context.fill("nonzero");
      context.strokeStyle = theme.text;
      context.stroke();
    } else {
      const p = glyphProperties(view, glyph);
      context.fillStyle = theme.text;
      context.fillText(p.outline === "unavailable" ? "この形式の輪郭を表示できません" : `輪郭なし · 送り ${p.advance} · 形式 ${p.format}`,
        outline.x + 12, outline.y + 20);
    }
    if (glyph.outline.kind === "composite") return;
    context.strokeStyle = theme.faint;
    context.beginPath();
    for (const [from, to] of handlesOf(segments)) {
      context.moveTo(...at(from));
      context.lineTo(...at(to));
    }
    context.stroke();
    glyphMarks(view, glyph).forEach((mark, index) => {
      const [x, y] = at(mark.at);
      context.beginPath();
      if (mark.kind === "off") context.rect(x - 3, y - 3, 6, 6);
      else context.arc(x, y, 3.5, 0, Math.PI * 2);
      context.lineWidth = 1.5;
      context.strokeStyle = theme.text;
      // Stored points are filled; implied TrueType midpoints are hollow.
      context.fillStyle = mark.kind === "implied" ? theme.background : theme.text;
      context.fill();
      context.stroke();
      if (index === state.point) {
        context.strokeStyle = theme.accent;
        strokeRect(context, {x: x - 7, y: y - 7, w: 14, h: 14});
      }
    });
    context.lineWidth = 1;
  });
}

function paintList(context: CanvasRenderingContext2D, state: BrowserState, layout: BrowserLayout, theme: Theme) {
  clipped(context, layout.list, () => {
    context.font = theme.font;
    for (let row = 0; row <= layout.rows; row++) {
      const index = state.listTop + row;
      const glyph = state.view.glyphs[index];
      if (!glyph) break;
      const rect = {x: layout.list.x, y: layout.list.y + row * ROW, w: layout.list.w, h: ROW};
      if (index === state.glyph) {
        context.fillStyle = theme.selection;
        context.fillRect(rect.x, rect.y, rect.w, rect.h);
        context.strokeStyle = theme.accent;
        strokeRect(context, rect);
      }
      context.fillStyle = theme.text;
      context.fillText([String(glyph.id), glyph.name ?? "", codesOf(state.view, glyph.id)[0] ?? ""].filter(Boolean).join("  "),
        rect.x + 8, rect.y + 15);
    }
  });
}

function paintPanel(context: CanvasRenderingContext2D, state: BrowserState, layout: BrowserLayout, theme: Theme) {
  clipped(context, layout.panel, () => {
    layout.panelLines(state).forEach((line, index) => {
      const y = layout.panel.y + 8 + index * LINE;
      if (line.pair !== undefined && line.pair === state.pair) {
        const rect = {x: layout.panel.x + 4, y, w: layout.panel.w - 8, h: LINE};
        context.fillStyle = theme.selection;
        context.fillRect(rect.x, rect.y, rect.w, rect.h);
        context.strokeStyle = theme.accent;
        strokeRect(context, rect);
      }
      context.font = line.heading ? `bold ${theme.font}` : theme.font;
      context.fillStyle = line.heading ? theme.faint : theme.text;
      context.fillText(line.text, layout.panel.x + 10, y + 14);
    });
  });
}

function paintChrome(context: CanvasRenderingContext2D, state: BrowserState, layout: BrowserLayout, theme: Theme) {
  context.font = theme.font;
  context.strokeStyle = theme.border;
  context.beginPath();
  for (const y of [layout.menus[0]!.h, layout.list.y]) {
    context.moveTo(0, y + 0.5);
    context.lineTo(layout.width, y + 0.5);
  }
  for (const x of [layout.list.x + layout.list.w, layout.panel.x]) {
    context.moveTo(x + 0.5, layout.list.y);
    context.lineTo(x + 0.5, layout.height);
  }
  context.stroke();
  for (const tool of layout.tools) {
    const active = tool.action.type === "tool" && tool.action.tool === state.tool;
    if (active) {
      context.fillStyle = theme.selection;
      context.fillRect(tool.rect.x, tool.rect.y, tool.rect.w, tool.rect.h);
    }
    context.strokeStyle = active ? theme.accent : theme.border;
    strokeRect(context, tool.rect);
    context.fillStyle = theme.text;
    context.fillText(tool.label, tool.rect.x + 8, tool.rect.y + 16);
  }
  for (const menu of layout.menus) {
    if (menu.id === state.menu) {
      context.fillStyle = theme.selection;
      context.fillRect(menu.x, menu.y, menu.w, menu.h);
    }
    context.fillStyle = theme.text;
    context.fillText(menu.label, menu.x + 8, menu.y + 16);
  }
  context.fillStyle = theme.faint;
  const scale = `${Math.round(state.matrix.scale * state.view.units_per_em)} px/em`;
  context.fillText(scale, layout.width - context.measureText(scale).width - 8, 16);
  if (state.menu) {
    const items = layout.menuItems(state.menu);
    const frame = {...items[0]!.rect, h: items.length * items[0]!.rect.h};
    context.fillStyle = theme.background;
    context.fillRect(frame.x, frame.y, frame.w, frame.h);
    context.strokeStyle = theme.border;
    strokeRect(context, frame);
    context.fillStyle = theme.text;
    for (const item of items) context.fillText(item.label, item.rect.x + 10, item.rect.y + 16);
  }
}

export function paintBrowser(canvas: HTMLCanvasElement, state: BrowserState, ratio: number) {
  const context = canvas.getContext("2d");
  if (!context) return;
  const theme = themeOf(canvas);
  const layout = browserLayout(state.width, state.height);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, state.width, state.height);
  paintOutline(context, state, layout, theme);
  paintList(context, state, layout, theme);
  paintPanel(context, state, layout, theme);
  paintChrome(context, state, layout, theme);
}

function defaultTrialText(view: FontBatchView, glyphIndex: number, pairIndex: number | null): string {
  const glyph = view.glyphs[glyphIndex];
  if (!glyph) return "";
  const charOf = (id: number) => {
    const entry = Object.entries(view.characters).find(([, glyphId]) => glyphId === id);
    return entry ? String.fromCodePoint(Number(entry[0])) : "";
  };
  const pair = pairIndex === null ? undefined : pairsOf(view, glyph.id)[pairIndex];
  if (pair) return charOf(pair.left) + charOf(pair.right);
  const first = charOf(glyph.id);
  const related = pairsOf(view, glyph.id)[0];
  if (related) return charOf(related.left) + charOf(related.right);
  return first;
}

/**
 * The glyph browser of ADR 0251: one canvas draws every part, and an off-screen input,
 * live region and buttons carry IME input and screen readers without covering it.
 * When `apply` is provided (v3 editor, ADR 0269), advance/kerning editing, trial
 * composition, and save-as controls are rendered below the canvas.
 * Returns a function that stops it.
 */
function showView(
  content: HTMLElement,
  view: FontBatchView,
  apply?: (batch: Batch, to: string) => Promise<BatchApplyResult>,
): () => void {
  if (!view.glyphs.length) { content.textContent = "このフェイスに字形がありません。"; return () => {}; }
  const document = content.ownerDocument;
  const window = document.defaultView!;
  content.innerHTML = `<canvas class="ktav-glyph-canvas" aria-hidden="true"></canvas>
    <div class="ktav-glyph-offscreen">
      <input type="text" autocomplete="off" spellcheck="false" aria-label="文字を入力して字形を選ぶ" data-glyph-input
        aria-describedby="ktav-glyph-keys">
      <p id="ktav-glyph-keys">上下の矢印で字形、左右の矢印で点、Alt と上下の矢印でペアを選ぶ。Command と + か - で拡大と縮小、Command と 0 で全体を表示する。</p>
      <p role="status" aria-live="polite" data-glyph-status></p>
      <div role="toolbar" aria-label="字形の操作" data-glyph-actions></div>
    </div>${apply ? editorMarkup() : ""}`;
  const canvas = content.querySelector("canvas")!;
  const input = content.querySelector<HTMLInputElement>("[data-glyph-input]")!;
  const status = content.querySelector<HTMLElement>("[data-glyph-status]")!;
  const actions = content.querySelector<HTMLElement>("[data-glyph-actions]")!;
  const size = () => ({width: Math.max(320, canvas.clientWidth || 720), height: Math.max(240, canvas.clientHeight || 480)});
  let state = initialState(view, size().width, size().height);
  let frame = 0;
  let disposed = false;
  let onSelectionChange = () => {};
  function render() {
    frame = 0;
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(state.width * ratio), height = Math.round(state.height * ratio);
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    paintBrowser(canvas, state, ratio);
  }
  function scheduleRender() {
    if (!frame) frame = window.requestAnimationFrame(render);
  }
  function dispatch(action: BrowserAction) {
    const previousGlyph = state.glyph;
    const previousPair = state.pair;
    const previous = describeState(state);
    state = step(state, action);
    const described = describeState(state);
    if (described !== previous) status.textContent = described;
    if (state.glyph !== previousGlyph || state.pair !== previousPair) onSelectionChange();
    scheduleRender();
  }

  if (apply) {
    const advanceInput = content.querySelector<HTMLInputElement>("[data-glyph-advance-input]")!;
    const advanceApply = content.querySelector<HTMLButtonElement>("[data-glyph-advance-apply]")!;
    const pairLeftLabel = content.querySelector<HTMLElement>("[data-glyph-pair-left-label]")!;
    const pairRightInput = content.querySelector<HTMLInputElement>("[data-glyph-pair-right-input]")!;
    const pairValueInput = content.querySelector<HTMLInputElement>("[data-glyph-pair-value-input]")!;
    const pairApply = content.querySelector<HTMLButtonElement>("[data-glyph-pair-apply]")!;
    const undoButton = content.querySelector<HTMLButtonElement>("[data-glyph-undo]")!;
    const redoButton = content.querySelector<HTMLButtonElement>("[data-glyph-redo]")!;
    const trialButton = content.querySelector<HTMLButtonElement>("[data-glyph-trial]")!;
    const editState = content.querySelector<HTMLElement>("[data-glyph-edit-state]")!;
    const trialText = content.querySelector<HTMLInputElement>("[data-glyph-trial-text]")!;
    const trialOutput = content.querySelector<HTMLElement>("[data-glyph-trial-output]")!;
    const saveTo = content.querySelector<HTMLInputElement>("[data-glyph-save-to]")!;
    const saveButton = content.querySelector<HTMLButtonElement>("[data-glyph-save]")!;
    const saveStatus = content.querySelector<HTMLElement>("[data-glyph-save-status]")!;
    let pairLeftId = state.view.glyphs[state.glyph]?.id ?? 0;
    let saving = false;

    const glyphLabel = (id: number) => {
      const glyph = state.view.glyphs.find(candidate => candidate.id === id);
      return glyph?.name ? `${glyph.name} (${id})` : `グリフ ${id}`;
    };
    const updateSessionControls = () => {
      const count = session.editCount();
      const statusText = count === 0
        ? "変更 0 件"
        : session.tried()
          ? `変更 ${count} 件 · 試し組み済み`
          : `変更 ${count} 件 · 未試し組み`;
      editState.textContent = statusText;
      undoButton.disabled = saving || !session.canUndo();
      redoButton.disabled = saving || !session.canRedo();
      saveButton.disabled = saving;
    };
    const renderTrialText = () => {
      trialOutput.textContent = formatTrialComposition(trialComposition(state.view, trialText.value));
    };
    const syncEditorFields = () => {
      const glyph = state.view.glyphs[state.glyph];
      if (!glyph) return;
      advanceInput.value = String(glyph.advance);
      const pairs = pairsOf(state.view, glyph.id);
      const selectedPair = state.pair === null ? undefined : pairs[state.pair];
      if (selectedPair) {
        pairLeftId = selectedPair.left;
        pairRightInput.value = String(selectedPair.right);
        pairValueInput.value = String(selectedPair.x_advance);
      } else {
        pairLeftId = glyph.id;
        const fallbackRight = pairs[0]?.left === glyph.id ? pairs[0]?.right
          : state.view.glyphs[state.glyph + 1]?.id ?? glyph.id;
        pairRightInput.value = String(fallbackRight);
        const existing = state.view.pairs.find(pair => pair.left === pairLeftId && pair.right === fallbackRight);
        pairValueInput.value = String(existing?.x_advance ?? 0);
      }
      pairLeftLabel.textContent = `左 ${glyphLabel(pairLeftId)}`;
      if (!trialText.value) trialText.value = defaultTrialText(state.view, state.glyph, state.pair);
      renderTrialText();
    };
    const applyPreview = (batch: Batch) => {
      const previous = describeState(state);
      const preview = previewBatchView(view, batch);
      state = {...state, view: preview};
      const described = describeState(state);
      if (described !== previous) status.textContent = described;
      syncEditorFields();
      updateSessionControls();
      scheduleRender();
    };
    const session = createFontBatchSession(
      {sha256: view.sha256, face: view.face},
      apply,
      saveFrame => {
        if (disposed) return;
        saving = saveFrame.kind === "saving";
        if (saveFrame.kind === "saving") saveStatus.textContent = "別名で保存しています…";
        else if (saveFrame.kind === "saved") {
          saveStatus.textContent = `別名で保存しました。フォント: ${saveFrame.font} / 記録: ${saveFrame.record}`;
        } else saveStatus.textContent = saveFrame.message;
        updateSessionControls();
      },
    );
    const parseInteger = (raw: string): number | null => {
      const value = Number(raw.trim());
      return raw.trim() !== "" && Number.isInteger(value) ? value : null;
    };

    onSelectionChange = syncEditorFields;
    advanceApply.addEventListener("click", () => {
      const glyph = state.view.glyphs[state.glyph];
      const value = parseInteger(advanceInput.value);
      if (!glyph || value === null || value < 0) {
        saveStatus.textContent = "送り幅は 0 以上の整数で入力してください。";
        return;
      }
      saveStatus.textContent = "";
      session.append([{op: "setAdvance", glyph: {existing: glyph.id}, value}]);
      applyPreview(session.pending());
    });
    pairApply.addEventListener("click", () => {
      const rightId = parseInteger(pairRightInput.value);
      const value = parseInteger(pairValueInput.value);
      if (rightId === null || !view.glyphs.some(glyph => glyph.id === rightId)) {
        saveStatus.textContent = "右グリフ ID には、このフェイスに存在するグリフの ID を入力してください。";
        return;
      }
      if (value === null) {
        saveStatus.textContent = "カーニング調整値は整数で入力してください。";
        return;
      }
      saveStatus.textContent = "";
      session.append([{op: "setPair", left: {existing: pairLeftId}, right: {existing: rightId}, value}]);
      applyPreview(session.pending());
    });
    undoButton.addEventListener("click", () => {
      session.undo();
      saveStatus.textContent = "";
      applyPreview(session.pending());
    });
    redoButton.addEventListener("click", () => {
      session.redo();
      saveStatus.textContent = "";
      applyPreview(session.pending());
    });
    trialButton.addEventListener("click", () => {
      const batch = session.trial();
      saveStatus.textContent = "";
      applyPreview(batch);
    });
    trialText.addEventListener("input", renderTrialText);
    saveButton.addEventListener("click", () => {
      void session.save(saveTo.value);
    });
    syncEditorFields();
    updateSessionControls();
  }
  const seen = new Set<string>();
  const commands = [...toolDefinitions, ...menuDefinitions.flatMap(menu => menu.items)].filter(({action}) => {
    const key = JSON.stringify(action);
    return !seen.has(key) && Boolean(seen.add(key));
  });
  actions.replaceChildren(...commands.map(({label, action}) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => dispatch(action));
    return button;
  }));

  input.addEventListener("keydown", event => {
    if (event.isComposing) return;
    const command = event.metaKey || event.ctrlKey;
    const rows = browserLayout(state.width, state.height).rows;
    const action: BrowserAction | null =
      event.key === "Escape" && state.menu ? {type: "menu", menu: null}
      : event.altKey && event.key === "ArrowDown" ? {type: "pairBy", delta: 1}
      : event.altKey && event.key === "ArrowUp" ? {type: "pairBy", delta: -1}
      : event.key === "ArrowDown" ? {type: "glyphBy", delta: 1}
      : event.key === "ArrowUp" ? {type: "glyphBy", delta: -1}
      : event.key === "PageDown" ? {type: "glyphBy", delta: rows}
      : event.key === "PageUp" ? {type: "glyphBy", delta: -rows}
      : event.key === "ArrowRight" ? {type: "pointBy", delta: 1}
      : event.key === "ArrowLeft" ? {type: "pointBy", delta: -1}
      : command && (event.key === "=" || event.key === "+") ? {type: "zoom", factor: 2}
      : command && event.key === "-" ? {type: "zoom", factor: 0.5}
      : command && event.key === "0" ? {type: "fit"}
      : null;
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    dispatch(action);
  });
  // Characters typed or confirmed through IME select their glyph; the field stays empty.
  input.addEventListener("input", event => {
    if ((event as InputEvent).isComposing) return;
    dispatch({type: "character", text: input.value});
    input.value = "";
  });
  input.addEventListener("compositionend", event => {
    dispatch({type: "character", text: event.data || input.value});
    input.value = "";
  });

  const local = (event: MouseEvent): Point => {
    const box = canvas.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };
  let drag: Point | null = null;
  canvas.addEventListener("pointerdown", event => {
    event.preventDefault();
    input.focus({preventScroll: true});
    const at = local(event);
    const hit = hitTarget(state, browserLayout(state.width, state.height), at);
    if (hit?.kind === "outline" && (state.tool === "pan" || event.button === 1)) {
      drag = at;
      canvas.setPointerCapture(event.pointerId);
    } else if (hit?.kind === "outline") dispatch({type: "pointAt", at});
    else if (hit?.kind === "menu") dispatch({type: "menu", menu: hit.menu});
    else if (hit?.kind === "action") dispatch(hit.action);
  });
  canvas.addEventListener("pointermove", event => {
    if (!drag) return;
    const at = local(event);
    dispatch({type: "pan", dx: at[0] - drag[0], dy: at[1] - drag[1]});
    drag = at;
  });
  const endDrag = () => { drag = null; };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener("wheel", event => {
    event.preventDefault();
    const at = local(event);
    const layout = browserLayout(state.width, state.height);
    const hit = hitTarget(state, layout, at);
    if (hit?.kind === "outline") dispatch({type: "zoom", factor: Math.exp(-event.deltaY / 300), at});
    else if (at[0] < layout.list.x + layout.list.w) dispatch({type: "scroll", rows: Math.sign(event.deltaY) * 3});
  }, {passive: false});
  const observer = new ResizeObserver(() => {
    const {width, height} = size();
    if (width !== state.width || height !== state.height) dispatch({type: "resize", width, height});
  });
  observer.observe(canvas);
  status.textContent = describeState(state);
  render();
  input.focus({preventScroll: true});
  return () => {
    disposed = true;
    observer.disconnect();
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
    state = step(state, {type: "cancel"});
  };
}

/** Mounts the viewer once per library pane so a specimen redraw does not close it. */
export function mountFontBatchInspector(
  root: HTMLElement,
  inspect: (id: string) => Promise<FontBatchView>,
  options?: {apply?: ApplyForFont},
) {
  const dialog = root.ownerDocument.createElement("dialog");
  dialog.className = "resource-library-dialog ktav-glyph-dialog";
  dialog.setAttribute("aria-label", "字形");
  dialog.innerHTML = `<h3>字形</h3><div data-font-batch-content></div>
    <form method="dialog"><button type="submit">閉じる</button></form>`;
  root.append(dialog);
  const heading = dialog.querySelector("h3")!;
  const content = dialog.querySelector<HTMLElement>("[data-font-batch-content]")!;
  let currentId = "";
  let stop = () => {};
  const halt = () => { stop(); stop = () => {}; };
  const inspector = createFontBatchInspector(inspect, frame => {
    halt();
    if (frame.kind === "ready") {
      const id = currentId;
      const apply = options?.apply ? (batch: Batch, to: string) => options.apply!(id, batch, to) : undefined;
      stop = showView(content, frame.view, apply);
    } else {
      const message = root.ownerDocument.createElement("p");
      message.setAttribute("role", "status");
      message.textContent = frame.kind === "loading" ? "字形を読み込んでいます…" : frame.message;
      content.replaceChildren(message);
    }
  });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    inspector.close();
    halt();
  });
  return {
    open(id: string, title: string) {
      currentId = id;
      heading.textContent = title;
      if (!dialog.open) dialog.showModal();
      void inspector.open(id);
    },
    close() {
      inspector.close();
      halt();
      if (dialog.open) dialog.close();
    },
  };
}
