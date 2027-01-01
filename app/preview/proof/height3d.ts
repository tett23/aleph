// 3D height relief preview (docs/adr/0259): lifts a paper-sized grid by
// maxUm * density / 65535 micrometres on WebGL2 as a finishing approximation.
// Never modifies submission data, total ink warnings, or proof images.

export const DEFAULT_EXAGGERATION = 1;
export const HEIGHT_3D_DISCLAIMER = "3D 表示は加工の概算です（入稿データ、総インキ量、校正画像には反映されません）。"; // ADR 0189: not an error text

export const canEnableHeight3d = (
  samples: Uint16Array | null | undefined,
  maxUm: number | null | undefined,
): { enabled: boolean; reason: string | null } => {
  if (!samples || samples.length === 0) {
    return { enabled: false, reason: "高さ版がないため、「高さを 3D で見る」を使えません。style.toml の [[plate]] に role が height の版を足すと、使えます" }; // ADR 0189: not an error text
  }
  if (typeof maxUm !== "number" || !Number.isFinite(maxUm) || maxUm <= 0) {
    return { enabled: false, reason: "高さ版に最大の高さがないため、「高さを 3D で見る」を使えません。style.toml の [[plate]] で、高さ版の maxUm に最大の高さを書いてください" }; // ADR 0189: not an error text
  }
  return { enabled: true, reason: null };
};

export type HeightGridInput = {
  widthMm: number;
  heightMm: number;
  cols: number;
  rows: number;
  samples: Uint16Array;
  widthPx: number;
  heightPx: number;
  maxUm: number;
  exaggeration?: number;
};

export type HeightGridMesh = {
  positions: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  heightsUm: Float32Array;
};

/** Builds a paper-sized vertex grid where Z (mm) = (maxUm * density / 65535 * exaggeration) / 1000. */
export const heightGridVertices = (input: HeightGridInput): HeightGridMesh => {
  const cols = Math.max(2, Math.floor(input.cols));
  const rows = Math.max(1, Math.floor(input.rows));
  const exag = input.exaggeration ?? DEFAULT_EXAGGERATION;
  const count = cols * rows;
  const positions = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const heightsUm = new Float32Array(count);

  for (let r = 0; r < rows; r++) {
    const v = rows === 1 ? 0 : r / (rows - 1);
    const py = Math.min(input.heightPx - 1, Math.round(v * (input.heightPx - 1)));
    const yMm = (0.5 - v) * input.heightMm;
    for (let c = 0; c < cols; c++) {
      const u = cols === 1 ? 0 : c / (cols - 1);
      const px = Math.min(input.widthPx - 1, Math.round(u * (input.widthPx - 1)));
      const xMm = (u - 0.5) * input.widthMm;
      const density = input.samples[py * input.widthPx + px] ?? 0;
      const hUm = (input.maxUm * density) / 65535;
      const idx = r * cols + c;
      heightsUm[idx] = hUm;
      positions[idx * 3] = xMm;
      positions[idx * 3 + 1] = yMm;
      positions[idx * 3 + 2] = (hUm * exag) / 1000;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
    }
  }

  const indexCount = rows > 1 ? (rows - 1) * (cols - 1) * 6 : 0;
  const indices = new Uint32Array(indexCount);
  let k = 0;
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      const b = a + 1;
      const d = a + cols;
      const e = d + 1;
      indices[k++] = a;
      indices[k++] = d;
      indices[k++] = b;
      indices[k++] = b;
      indices[k++] = d;
      indices[k++] = e;
    }
  }
  return { positions, uvs, indices, heightsUm };
};

export type Height3dViewer = {
  update: (samples: Uint16Array, widthPx: number, heightPx: number, maxUm: number, composite: HTMLCanvasElement) => void;
  setExaggeration: (exaggeration: number) => void;
  resetView: () => void;
  close: () => void;
};

const VERT_SRC = `#version 300 es
precision highp float;
in vec3 aPos;
in vec2 aUv;
uniform mat4 uMvp;
out vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = uMvp * vec4(aPos, 1.0);
}`;

const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
out vec4 outColor;
void main() {
  outColor = texture(uTex, vUv);
}`;

const perspective = (fovRad: number, aspect: number, near: number, far: number): Float32Array => {
  const f = 1 / Math.tan(fovRad / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
};

const mulMat4 = (a: Float32Array, b: Float32Array): Float32Array => {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
};

/** Mounts an interactive WebGL2 3D height relief viewer that takes the place of what `host` shows, until it is closed. */
export const mountHeight3dViewer = (
  host: HTMLElement,
  widthMm: number,
  heightMm: number,
  onPoint?: (info: { heightUm: number; exaggeration: number } | null) => void,
): Height3dViewer | null => {
  const canvas = document.createElement("canvas");
  canvas.className = "height3d-canvas";
  canvas.style.display = "block";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  const gl = canvas.getContext("webgl2");
  if (!gl) return null;
  // in the flow after the page, the viewer would be below it, out of sight
  const covered = [...host.children].filter((el) => el instanceof HTMLElement).map((el) => ({ el, display: el.style.display }));
  for (const { el } of covered) el.style.display = "none";
  host.append(canvas);

  const compile = (type: number, src: string) => {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    return sh;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT_SRC));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG_SRC));
  gl.linkProgram(prog);

  const vao = gl.createVertexArray()!;
  const posBuf = gl.createBuffer()!;
  const uvBuf = gl.createBuffer()!;
  const idxBuf = gl.createBuffer()!;
  const tex = gl.createTexture()!;

  let yaw = 0;
  let pitch = -0.5;
  let zoom = 1;
  let exaggeration = DEFAULT_EXAGGERATION;
  let lastData: { samples: Uint16Array; widthPx: number; heightPx: number; maxUm: number } | null = null;
  let indexCount = 0;

  const draw = () => {
    if (!lastData || indexCount === 0) return;
    const w = Math.max(1, canvas.clientWidth);
    const h = Math.max(1, canvas.clientHeight);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0.95, 0.95, 0.95, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(prog);
    gl.bindVertexArray(vao);

    const dist = (Math.max(widthMm, heightMm) * 1.4) / zoom;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const view = new Float32Array([
      cy, sy * sp, sy * cp, 0,
      0, cp, -sp, 0,
      -sy, cy * sp, cy * cp, 0,
      0, 0, -dist, 1,
    ]);
    const mvp = mulMat4(perspective(Math.PI / 4, w / h, 1, dist * 10), view);
    gl.uniformMatrix4fv(gl.getUniformLocation(prog, "uMvp"), false, mvp);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(gl.getUniformLocation(prog, "uTex"), 0);
    gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_INT, 0);
  };

  const rebuild = () => {
    if (!lastData) return;
    const cols = Math.min(128, Math.max(2, lastData.widthPx));
    const rows = Math.min(128, Math.max(2, lastData.heightPx));
    const mesh = heightGridVertices({
      widthMm,
      heightMm,
      cols,
      rows,
      samples: lastData.samples,
      widthPx: lastData.widthPx,
      heightPx: lastData.heightPx,
      maxUm: lastData.maxUm,
      exaggeration,
    });
    indexCount = mesh.indices.length;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.STATIC_DRAW);
    const posLoc = gl.getAttribLocation(prog, "aPos");
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.uvs, gl.STATIC_DRAW);
    const uvLoc = gl.getAttribLocation(prog, "aUv");
    gl.enableVertexAttribArray(uvLoc);
    gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    draw();
  };

  let dragging = false;
  let lastX = 0, lastY = 0;
  canvas.onpointerdown = (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
  };
  canvas.onpointermove = (e) => {
    if (dragging) {
      yaw += (e.clientX - lastX) * 0.01;
      pitch = Math.max(-1.5, Math.min(1.5, pitch + (e.clientY - lastY) * 0.01));
      lastX = e.clientX;
      lastY = e.clientY;
      draw();
    }
    if (onPoint && lastData) {
      const rect = canvas.getBoundingClientRect();
      const u = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
      const v = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
      const px = Math.min(lastData.widthPx - 1, Math.floor(u * lastData.widthPx));
      const py = Math.min(lastData.heightPx - 1, Math.floor(v * lastData.heightPx));
      const density = lastData.samples[py * lastData.widthPx + px] ?? 0;
      onPoint({ heightUm: (lastData.maxUm * density) / 65535, exaggeration });
    }
  };
  canvas.onpointerup = () => { dragging = false; };
  canvas.onwheel = (e) => {
    e.preventDefault();
    zoom = Math.max(0.3, Math.min(4, zoom * (e.deltaY < 0 ? 1.1 : 0.9)));
    draw();
  };

  const resized = new ResizeObserver(draw);
  resized.observe(canvas);

  return {
    update: (samples, widthPx, heightPx, maxUm, composite) => {
      lastData = { samples, widthPx, heightPx, maxUm };
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, composite);
      rebuild();
    },
    setExaggeration: (next) => {
      exaggeration = next;
      rebuild();
    },
    resetView: () => {
      yaw = 0;
      pitch = -0.5;
      zoom = 1;
      exaggeration = DEFAULT_EXAGGERATION;
      rebuild();
    },
    close: () => {
      resized.disconnect();
      for (const { el, display } of covered) el.style.display = display;
      gl.deleteBuffer(posBuf);
      gl.deleteBuffer(uvBuf);
      gl.deleteBuffer(idxBuf);
      gl.deleteTexture(tex);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(prog);
      canvas.remove();
    },
  };
};
