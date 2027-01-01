// Paper color and thickness model for soft proof and binding preview (docs/adr/0284).
// Thickness resolution follows tett23/shem wasm/paper.ts (shem ADR 0110).

export type PaperColorXyz = [number, number, number];
export type PaperColorSource = "profile" | "explicit" | "unset" | "disabled";

export type PaperThicknessSource =
  | "measured"
  | "manufacturer"
  | "estimated-from-bulk"
  | "estimated-default-bulk"
  | "unset";

export type PaperThickness =
  | { micrometers: number; source: Exclude<PaperThicknessSource, "unset"> }
  | { micrometers: null; source: "unset" };

export type PaperStock = {
  name?: string;
  outputIcc?: Uint8Array;
  colorXyzD50?: PaperColorXyz;
  grammageGsm?: number;
  bulkCm3PerG?: number;
  thickness?: { micrometers: number; source: "measured" | "manufacturer" };
  reamWeight?: { kilograms: number; widthMm: number; heightMm: number };
};

export type PaperPreviewState = {
  stock: PaperStock;
  thickness: PaperThickness;
  colorSource: PaperColorSource;
  colorApproximate: boolean;
};

export const PAPER_COLOR_SOURCE_LABEL: Record<PaperColorSource, string> = {
  profile: "出力 ICC 由来",
  explicit: "明示色（近似）",
  unset: "未指定",
  disabled: "無効",
};

export const PAPER_THICKNESS_SOURCE_LABEL: Record<PaperThicknessSource, string> = {
  measured: "実測",
  manufacturer: "製品仕様",
  "estimated-from-bulk": "坪量×かさ（推定）",
  "estimated-default-bulk": "坪量のみ（仮かさ 1.0 cm³/g による推定）",
  unset: "未設定",
};

export const XYZ_Q32_UNIT = 2 ** 32;
const MAX_Q64_SIGNED = 2 ** 63;

const positive = (value: number, field: string): number => {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${field} must be finite and positive.`);
  }
  return value;
};

/** Validates and quantizes CIE XYZ (D50) components to Q32.32 fixed-point precision. */
export const validatePaperColorXyz = (xyz: readonly number[]): PaperColorXyz => {
  if (xyz.length !== 3) {
    throw new RangeError("Paper white must have exactly three XYZ components.");
  }
  const channel = (value: number): number => {
    if (!Number.isFinite(value) || value <= 0) {
      throw new RangeError("Each paper white XYZ component must be finite and positive.");
    }
    const raw = Math.round(value * XYZ_Q32_UNIT);
    if (!(raw > 0 && raw < MAX_Q64_SIGNED)) {
      throw new RangeError("Each explicit paper white component must be positive and fit Q32.32.");
    }
    return raw / XYZ_Q32_UNIT;
  };
  return [channel(xyz[0]), channel(xyz[1]), channel(xyz[2])];
};

/** Encodes validated CIE XYZ (D50) into 24 bytes of little-endian Q32.32 signed integers. */
export const paperXyzBytes = (xyz: PaperColorXyz): Uint8Array => {
  const fixed = validatePaperColorXyz(xyz);
  const bytes = new Uint8Array(24);
  const view = new DataView(bytes.buffer);
  fixed.forEach((value, index) => {
    view.setBigInt64(index * 8, BigInt(Math.round(value * XYZ_Q32_UNIT)), true);
  });
  return bytes;
};

/** Resolves paper thickness in micrometers without applying manufacturing tolerances. */
export const resolvePaperThickness = (stock?: PaperStock): PaperThickness => {
  const { thickness, reamWeight, bulkCm3PerG, grammageGsm } = stock ?? {};
  const bulk = bulkCm3PerG === undefined ? undefined : positive(bulkCm3PerG, "Paper bulk");
  let reamGrammage: number | undefined;
  if (reamWeight) {
    const kg = positive(reamWeight.kilograms, "Ream weight");
    const width = positive(reamWeight.widthMm, "Parent sheet width");
    const height = positive(reamWeight.heightMm, "Parent sheet height");
    reamGrammage = positive(kg / ((width / 1_000) * (height / 1_000)), "Calculated grammage");
  }
  const grammage = grammageGsm === undefined ? reamGrammage : positive(grammageGsm, "Paper grammage");
  if (thickness) {
    return {
      micrometers: positive(thickness.micrometers, "Sheet thickness"),
      source: thickness.source,
    };
  }
  if (grammage === undefined) return { micrometers: null, source: "unset" };
  return {
    micrometers: positive(grammage * (bulk ?? 1), "Estimated sheet thickness"),
    source: bulk === undefined ? "estimated-default-bulk" : "estimated-from-bulk",
  };
};

/** Determines the current paper white source and whether it is an approximation. */
export const paperColorStatus = (
  paperWhite: boolean,
  colorXyzD50: PaperColorXyz | null,
  hasMediaWhite: boolean,
): { source: PaperColorSource; approximate: boolean } => {
  if (!paperWhite) return { source: "disabled", approximate: false };
  if (colorXyzD50 !== null) return { source: "explicit", approximate: true };
  if (hasMediaWhite) return { source: "profile", approximate: false };
  return { source: "unset", approximate: false };
};

/** Parses a positive finite decimal input; empty string yields undefined. */
export const parsePositiveInput = (text: string, label: string): { value: number | undefined } | { error: string } => {
  const trimmed = text.trim();
  if (!trimmed) return { value: undefined };
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n <= 0) {
    return { error: `error[A03076]: ${label}が正の数ではありません。0 より大きい有限の数を入力してください` };
  }
  return { value: n };
};

/** Parses three CIE XYZ (D50) text fields into validated PaperColorXyz. */
export const parsePaperXyz = (
  xText: string,
  yText: string,
  zText: string,
): { xyz: PaperColorXyz } | { error: string } => {
  const x = Number(xText.trim());
  const y = Number(yText.trim());
  const z = Number(zText.trim());
  try {
    return { xyz: validatePaperColorXyz([x, y, z]) };
  } catch {
    return { error: "error[A03079]: 紙白 XYZ (D50) に、正の数でない値があります。X・Y・Z すべてに 0 より大きい有限の数を入力してください" };
  }
};

export const formatThickness = (t: PaperThickness): string => {
  if (t.micrometers === null) return PAPER_THICKNESS_SOURCE_LABEL[t.source];
  const rounded = Math.round(t.micrometers * 10) / 10;
  return `${rounded} µm（${PAPER_THICKNESS_SOURCE_LABEL[t.source]}）`;
};

export type PaperFormValues = {
  name: string;
  colorMode: "profile" | "explicit";
  xyzX: string;
  xyzY: string;
  xyzZ: string;
  thicknessUm: string;
  thicknessSource: "measured" | "manufacturer";
  grammageGsm: string;
  bulkCm3PerG: string;
  reamKg: string;
  reamWidthMm: string;
  reamHeightMm: string;
};

export const initialPaperForm = (): PaperFormValues => ({
  name: "",
  colorMode: "profile",
  xyzX: "0.95",
  xyzY: "0.92",
  xyzZ: "0.72",
  thicknessUm: "",
  thicknessSource: "manufacturer",
  grammageGsm: "",
  bulkCm3PerG: "",
  reamKg: "",
  reamWidthMm: "",
  reamHeightMm: "",
});

/** Validates paper form fields and resolves thickness without mutating previous valid state on error (I4). */
export const validatePaperForm = (
  form: PaperFormValues,
  outputIcc?: Uint8Array | null,
): { stock: PaperStock; thickness: PaperThickness } | { error: string } => {
  let colorXyzD50: PaperColorXyz | undefined;
  if (form.colorMode === "explicit") {
    const c = parsePaperXyz(form.xyzX, form.xyzY, form.xyzZ);
    if ("error" in c) return { error: c.error };
    colorXyzD50 = c.xyz;
  }

  const um = parsePositiveInput(form.thicknessUm, "紙厚 (µm)");
  if ("error" in um) return { error: um.error };
  const gsm = parsePositiveInput(form.grammageGsm, "坪量 (g/m²)");
  if ("error" in gsm) return { error: gsm.error };
  const bulk = parsePositiveInput(form.bulkCm3PerG, "かさ (cm³/g)");
  if ("error" in bulk) return { error: bulk.error };

  const reamAny = form.reamKg.trim() || form.reamWidthMm.trim() || form.reamHeightMm.trim();
  let reamWeight: PaperStock["reamWeight"];
  if (reamAny) {
    const kg = parsePositiveInput(form.reamKg, "連量 (kg)");
    if ("error" in kg) return { error: kg.error };
    if (kg.value === undefined) return { error: "error[A03080]: 連量 (kg) が空です。連量 (kg) を入力してください" };
    const w = parsePositiveInput(form.reamWidthMm, "原紙幅 (mm)");
    if ("error" in w) return { error: w.error };
    if (w.value === undefined) return { error: "error[A03081]: 原紙幅 (mm) が空です。原紙幅 (mm) を入力してください" };
    const h = parsePositiveInput(form.reamHeightMm, "原紙高さ (mm)");
    if ("error" in h) return { error: h.error };
    if (h.value === undefined) return { error: "error[A03082]: 原紙高さ (mm) が空です。原紙高さ (mm) を入力してください" };
    reamWeight = { kilograms: kg.value, widthMm: w.value, heightMm: h.value };
  }

  const stock: PaperStock = {
    ...(form.name.trim() ? { name: form.name.trim() } : {}),
    ...(outputIcc ? { outputIcc } : {}),
    ...(colorXyzD50 ? { colorXyzD50 } : {}),
    ...(gsm.value !== undefined ? { grammageGsm: gsm.value } : {}),
    ...(bulk.value !== undefined ? { bulkCm3PerG: bulk.value } : {}),
    ...(um.value !== undefined ? { thickness: { micrometers: um.value, source: form.thicknessSource } } : {}),
    ...(reamWeight ? { reamWeight } : {}),
  };

  try {
    const thickness = resolvePaperThickness(stock);
    return { stock, thickness };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
};
