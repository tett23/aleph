// Railroad diagram layout, SVG renderer, and accessible nested tree for golem-regex (docs/adr/0244).
import { esc } from "../esc.ts";
import type { Kind, Node } from "./golem-regex.ts";

export type DiagramNodeBox = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  sublabel: string;
  kind: Kind["type"];
  collapsible: boolean;
  collapsed: boolean;
  details: string[];
};

export type DiagramPath = {
  d: string;
  kind: "wire" | "loop" | "bypass" | "frame";
  label?: string;
  labelX?: number;
  labelY?: number;
};

export type DiagramModel = {
  width: number;
  height: number;
  zoom: number;
  branches: number;
  nodes: DiagramNodeBox[];
  paths: DiagramPath[];
};

type LayoutResult = {
  w: number;
  h: number;
  midY: number;
  branches: number;
  draw: (ox: number, oy: number) => void;
};

const PAD_X = 12;
const GAP_X = 16;
const GAP_Y = 12;
const BOX_H = 32;
const CHAR_W = 8;

const repeatLabel = (min: number, max: number | null, greedy: boolean): string => {
  const mode = greedy ? "欲張り" : "怠惰";
  if (min === 0 && max === 0) return `0回 (${mode})`;
  if (min === max) return `${min}回 (${mode})`;
  if (max === null) return `${min}回以上 (${mode})`;
  return `${min}〜${max}回 (${mode})`;
};

export const expandClassItems = (kind: Extract<Kind, { type: "Class" }>): string[] => {
  const out: string[] = [];
  if (kind.negated) out.push("否定（以下を除く）");
  for (const item of kind.items) {
    if (item.type === "char") out.push(`文字: ${item.text}`);
    else if (item.type === "range") out.push(`範囲: ${item.from} 〜 ${item.to}`);
    else if (item.type === "escape") out.push(`${item.text}: ${item.meaning}`);
    else out.push(`[:${item.name}:]: ${item.meaning}`);
  }
  return out;
};

const nodeLabels = (kind: Kind): { label: string; sublabel: string; details: string[] } => {
  switch (kind.type) {
    case "Literal":
      return { label: kind.text, sublabel: "文字", details: [] };
    case "Escape":
      return { label: kind.text, sublabel: kind.meaning, details: [] };
    case "Class":
      return {
        label: kind.text,
        sublabel: kind.negated ? "否定文字クラス" : "文字クラス",
        details: expandClassItems(kind),
      };
    case "Boundary":
      return { label: kind.text, sublabel: `境界 (${kind.meaning})`, details: [] };
    case "ResetStart":
      return { label: "\\K", sublabel: "一致開始位置を更新", details: [] };
    case "IgnoreCase":
      return { label: "(?i)", sublabel: "大文字小文字を区別しない", details: [] };
    case "Group":
      return { label: "群", sublabel: "折り畳み", details: [] };
    case "Assertion":
      return {
        label: kind.direction === "ahead" ? (kind.positive ? "先読み肯定" : "先読み否定") : (kind.positive ? "後読み肯定" : "後読み否定"),
        sublabel: "文字を消費しない条件",
        details: [],
      };
    case "Repeat":
      return { label: repeatLabel(kind.min, kind.max, kind.greedy), sublabel: "繰り返し", details: [] };
    case "Sequence":
      return { label: "連接", sublabel: "", details: [] };
    case "Choice":
      return { label: "選択", sublabel: "", details: [] };
  }
};

const boxWidth = (label: string, sublabel: string): number => {
  const len = Math.max(label.length, Math.ceil(sublabel.length * 0.85), 3);
  return Math.max(48, Math.min(240, len * CHAR_W + PAD_X * 2));
};

export const renderDiagramModel = (
  root: Node,
  opts: { zoom: number; collapsedIds: ReadonlySet<string> },
): DiagramModel => {
  const nodes: DiagramNodeBox[] = [];
  const paths: DiagramPath[] = [];

  const layout = (node: Node): LayoutResult => {
    const { kind } = node;

    if (kind.type === "Sequence") {
      if (node.children.length === 0) {
        return { w: 20, h: BOX_H, midY: BOX_H / 2, branches: 1, draw: (ox, oy) => {
          paths.push({ d: `M ${ox} ${oy + BOX_H / 2} H ${ox + 20}`, kind: "wire" });
        } };
      }
      const kids = node.children.map(layout);
      const w = kids.reduce((s, k) => s + k.w, 0) + GAP_X * (kids.length - 1);
      const above = Math.max(...kids.map((k) => k.midY));
      const below = Math.max(...kids.map((k) => k.h - k.midY));
      const h = above + below;
      const branches = kids.reduce((m, k) => Math.max(m, k.branches), 1);
      return {
        w,
        h,
        midY: above,
        branches,
        draw: (ox, oy) => {
          let x = ox;
          kids.forEach((k, idx) => {
            k.draw(x, oy + (above - k.midY));
            if (idx > 0) {
              paths.push({ d: `M ${x - GAP_X} ${oy + above} H ${x}`, kind: "wire" });
            }
            x += k.w + GAP_X;
          });
        },
      };
    }

    if (kind.type === "Choice") {
      const kids = node.children.map(layout);
      const innerW = Math.max(...kids.map((k) => k.w));
      const rail = 18;
      const w = innerW + rail * 2;
      const h = kids.reduce((s, k) => s + k.h, 0) + GAP_Y * (kids.length - 1);
      const midY = h / 2;
      const branches = kids.reduce((s, k) => s + k.branches, 0);
      return {
        w,
        h,
        midY,
        branches,
        draw: (ox, oy) => {
          let y = oy;
          for (const k of kids) {
            const ky = y + k.midY;
            const kx = ox + rail + (innerW - k.w) / 2;
            k.draw(kx, y);
            paths.push({ d: `M ${ox} ${oy + midY} C ${ox + rail * 0.5} ${oy + midY}, ${ox + rail * 0.5} ${ky}, ${ox + rail} ${ky} H ${kx}`, kind: "wire" });
            paths.push({ d: `M ${kx + k.w} ${ky} H ${ox + w - rail} C ${ox + w - rail * 0.5} ${ky}, ${ox + w - rail * 0.5} ${oy + midY}, ${ox + w} ${oy + midY}`, kind: "wire" });
            y += k.h + GAP_Y;
          }
        },
      };
    }

    if (kind.type === "Group" || kind.type === "Assertion") {
      const collapsed = kind.type === "Group" && opts.collapsedIds.has(node.id);
      const { label, sublabel } = nodeLabels(kind);
      if (collapsed || node.children.length === 0) {
        const w = boxWidth(label, sublabel);
        const h = BOX_H + 10;
        return {
          w,
          h,
          midY: h / 2,
          branches: 1,
          draw: (ox, oy) => {
            nodes.push({ id: node.id, x: ox, y: oy, w, h, label, sublabel, kind: kind.type, collapsible: kind.type === "Group", collapsed, details: [] });
          },
        };
      }
      const inner = layout(node.children[0]);
      const pad = 12;
      const head = 18;
      const w = Math.max(inner.w + pad * 2, boxWidth(label, "") + 16);
      const h = inner.h + head + pad;
      const midY = head + inner.midY;
      return {
        w,
        h,
        midY,
        branches: inner.branches,
        draw: (ox, oy) => {
          nodes.push({ id: node.id, x: ox, y: oy, w, h, label, sublabel, kind: kind.type, collapsible: kind.type === "Group", collapsed: false, details: [] });
          paths.push({ d: `M ${ox} ${oy + midY} H ${ox + pad}`, kind: "wire" });
          paths.push({ d: `M ${ox + pad + inner.w} ${oy + midY} H ${ox + w}`, kind: "wire" });
          inner.draw(ox + pad, oy + head);
        },
      };
    }

    if (kind.type === "Repeat" && node.children.length === 1) {
      const inner = layout(node.children[0]);
      const hasLoop = kind.max === null || kind.max > 1;
      const hasBypass = kind.min === 0;
      const fixedZero = kind.min === 0 && kind.max === 0;
      const side = 16;
      const topPad = hasBypass ? 22 : 16;
      const botPad = hasLoop ? 22 : 4;
      const label = repeatLabel(kind.min, kind.max, kind.greedy);
      const w = Math.max(inner.w + side * 2, label.length * 7 + 20);
      const h = topPad + inner.h + botPad;
      const midY = topPad + inner.midY;
      return {
        w,
        h,
        midY,
        branches: inner.branches,
        draw: (ox, oy) => {
          const ix = ox + (w - inner.w) / 2;
          nodes.push({ id: node.id, x: ox, y: oy, w, h, label, sublabel: "繰り返し", kind: "Repeat", collapsible: false, collapsed: false, details: [] });
          if (!fixedZero) {
            paths.push({ d: `M ${ox} ${oy + midY} H ${ix}`, kind: "wire" });
            paths.push({ d: `M ${ix + inner.w} ${oy + midY} H ${ox + w}`, kind: "wire" });
            inner.draw(ix, oy + topPad);
          }
          if (hasBypass) {
            const by = oy + 10;
            paths.push({
              d: `M ${ox} ${oy + midY} Q ${ox + 8} ${by}, ${ox + 16} ${by} H ${ox + w - 16} Q ${ox + w - 8} ${by}, ${ox + w} ${oy + midY}`,
              kind: "bypass",
              label: fixedZero ? label : undefined,
              labelX: ox + w / 2,
              labelY: by - 2,
            });
          }
          if (hasLoop) {
            const ly = oy + topPad + inner.h + 12;
            paths.push({
              d: `M ${ix + inner.w} ${oy + midY} Q ${ix + inner.w + 10} ${ly}, ${ix + inner.w - 4} ${ly} H ${ix + 4} Q ${ix - 10} ${ly}, ${ix} ${oy + midY}`,
              kind: "loop",
              label,
              labelX: ox + w / 2,
              labelY: ly + 10,
            });
          }
        },
      };
    }

    const { label, sublabel, details } = nodeLabels(kind);
    const w = boxWidth(label, sublabel);
    const h = BOX_H + 10;
    return {
      w,
      h,
      midY: h / 2,
      branches: 1,
      draw: (ox, oy) => {
        nodes.push({ id: node.id, x: ox, y: oy, w, h, label, sublabel, kind: kind.type, collapsible: false, collapsed: false, details });
      },
    };
  };

  const laid = layout(root);
  const marginX = 28;
  const marginY = 16;
  const width = laid.w + marginX * 2;
  const height = laid.h + marginY * 2;
  const midY = marginY + laid.midY;
  paths.push({ d: `M 12 ${midY} H ${marginX}`, kind: "wire" });
  paths.push({ d: `M ${marginX + laid.w} ${midY} H ${width - 12}`, kind: "wire" });
  laid.draw(marginX, marginY);

  return { width, height, zoom: opts.zoom, branches: laid.branches, nodes, paths };
};

export const renderDiagramSvg = (model: DiagramModel, selectedId: string | null): string => {
  const startY = model.paths[0] ? Number(model.paths[0].d.split(" ")[2]) : model.height / 2;
  const pathSvg = model.paths
    .map((p) => {
      const cls = `diag-path diag-${p.kind}`;
      const text = p.label
        ? `<text class="diag-edge-label" x="${p.labelX ?? 0}" y="${p.labelY ?? 0}" text-anchor="middle">${esc(p.label)}</text>`
        : "";
      return `<path class="${cls}" d="${p.d}" fill="none"/>${text}`;
    })
    .join("");

  const nodeSvg = model.nodes
    .map((n) => {
      const sel = n.id === selectedId ? " selected" : "";
      const isFrame = n.kind === "Group" || n.kind === "Assertion" || n.kind === "Repeat";
      if (isFrame && !n.collapsed) {
        return `<g class="diag-node diag-frame${sel}" data-node-id="${esc(n.id)}" tabindex="0">
          <rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="6"/>
          <text class="diag-frame-title" x="${n.x + 8}" y="${n.y + 13}">${esc(n.label)}</text>
        </g>`;
      }
      return `<g class="diag-node diag-box${sel}" data-node-id="${esc(n.id)}" tabindex="0">
        <rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="5"/>
        <text class="diag-label" x="${n.x + n.w / 2}" y="${n.y + 18}" text-anchor="middle">${esc(n.label)}</text>
        ${n.sublabel ? `<text class="diag-sub" x="${n.x + n.w / 2}" y="${n.y + 33}" text-anchor="middle">${esc(n.sublabel)}</text>` : ""}
      </g>`;
    })
    .join("");

  const w = Math.round(model.width * model.zoom);
  const h = Math.round(model.height * model.zoom);
  return `<svg class="regex-svg" width="${w}" height="${h}" viewBox="0 0 ${model.width} ${model.height}" role="img" aria-label="正規表現の図">
    <circle class="diag-endpoint" cx="12" cy="${startY}" r="4"/>
    <circle class="diag-endpoint" cx="${model.width - 12}" cy="${startY}" r="4"/>
    ${pathSvg}
    ${nodeSvg}
  </svg>`;
};

export const renderDiagramTreeHtml = (
  root: Node,
  selectedId: string | null,
  collapsedIds: ReadonlySet<string>,
): string => {
  const renderNode = (node: Node): string => {
    const { label, sublabel, details } = nodeLabels(node.kind);
    const sel = node.id === selectedId ? ' aria-selected="true" class="tree-node selected"' : ' aria-selected="false" class="tree-node"';
    const collapsed = collapsedIds.has(node.id);
    const kids = !collapsed && node.children.length > 0
      ? `<ul role="group">${node.children.map(renderNode).join("")}</ul>`
      : "";
    const detailHtml = details.length > 0
      ? `<ul role="group">${details.map((d) => `<li role="treeitem">${esc(d)}</li>`).join("")}</ul>`
      : "";
    return `<li role="treeitem"${sel} data-node-id="${esc(node.id)}"><span>${esc(label)}${sublabel ? ` (${esc(sublabel)})` : ""}</span>${detailHtml}${kids}</li>`;
  };
  return `<ul class="regex-a11y-tree" role="tree" aria-label="正規表現の構造">${renderNode(root)}</ul>`;
};
