// Inputs for the soft-proof tests (docs/adr/0243): a PDF whose four spot plates share one
// alternate colour, and a small CMYK output profile. The profile follows the one of shem's
// own tests (tett23/shem wasm/proof-fixture.ts at 3581c75), written again here because shem
// does not publish it.

import { createProofController, type ControllerOptions } from "./controller.ts";
import { showPlates, type Proof } from "./state.ts";

/** The settings of one page, with its plates shown by their places. */
export const toggle = (p: Proof, plate: number): Proof => showPlates(p, p.visible.map((v, i) => (i === plate ? !v : v)));
export const solo = (p: Proof, plate: number): Proof => showPlates(p, p.visible.map((_, i) => i === plate));
export const showAll = (p: Proof): Proof => showPlates(p, p.visible.map(() => true));

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

/** The spot names of the fixture, as the PDF writes them (`#20` is a space). */
export const SPOT_NAMES = ["Spot", "Spot#20", "spot", "SPOT"] as const;

/** A 40 × 10 pt page: each spot fills its own 10 pt square, all with the alternate 0 1 0 0. */
export function spotsPdf(): Uint8Array {
  const spaces = SPOT_NAMES.map((name, i) =>
    `/S${i} [/Separation /${name} /DeviceCMYK << /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0 0] /N 1 >>]`
  ).join(" ");
  const content = SPOT_NAMES.map((_, i) => `/S${i} cs 1 scn ${i * 10} 0 10 10 re f`).join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 40 10] /Resources << /ColorSpace << ${spaces} >> >> /Contents 4 0 R >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = "%PDF-1.7\n";
  const positions = objects.map((object, index) => {
    const at = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const at of positions) pdf += `${String(at).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return bytes(pdf);
}

function lut(forward: boolean): Uint8Array {
  const [inputs, outputs] = forward ? [4, 3] : [3, 4];
  const vertices = 1 << inputs;
  const table = new Uint8Array(52 + (inputs * 2 + vertices * outputs + outputs * 2) * 2);
  const data = new DataView(table.buffer);
  table.set(bytes("mft2"), 0);
  table.set([inputs, outputs, 2], 8);
  for (const at of [12, 28, 44]) data.setUint32(at, 65536);
  data.setUint16(48, 2);
  data.setUint16(50, 2);
  let at = 52;
  for (let channel = 0; channel < inputs; channel++) {
    data.setUint16(at + 2, 65535);
    at += 4;
  }
  for (let vertex = 0; vertex < vertices; vertex++) {
    for (let channel = 0; channel < outputs; channel++) {
      const high = (vertex & (1 << (inputs - 1 - channel % inputs))) !== 0;
      data.setUint16(at, !forward && vertex === 0 ? 8192 : high ? 65535 : 0);
      at += 2;
    }
  }
  for (let channel = 0; channel < outputs; channel++) {
    data.setUint16(at + 2, 65535);
    at += 4;
  }
  return table;
}

/** A CMYK output profile with A2B1, B2A1, a media white and the description `name`. */
export function proofProfile(name = "Aleph test CMYK"): Uint8Array {
  const media = new Uint8Array(20);
  media.set(bytes("XYZ "));
  const white = new DataView(media.buffer);
  white.setUint32(8, 0xf000);
  white.setUint32(12, 0x10000);
  white.setUint32(16, 0xc000);
  // textDescriptionType: the ASCII text, then empty Unicode and ScriptCode parts
  const desc = new Uint8Array(12 + name.length + 1 + 8 + 3 + 67);
  desc.set(bytes("desc"));
  new DataView(desc.buffer).setUint32(8, name.length + 1);
  desc.set(bytes(name), 12);
  const tags = [
    { name: "A2B1", bytes: lut(true) },
    { name: "B2A1", bytes: lut(false) },
    { name: "wtpt", bytes: media },
    { name: "desc", bytes: desc },
  ];
  const tableEnd = 132 + tags.length * 12;
  const padded = (n: number) => (n + 3) & ~3;
  const profile = new Uint8Array(tableEnd + tags.reduce((n, t) => n + padded(t.bytes.length), 0));
  const data = new DataView(profile.buffer);
  data.setUint32(0, profile.length);
  profile[8] = 4;
  profile.set(bytes("prtrCMYKXYZ "), 12);
  profile.set(bytes("acsp"), 36);
  data.setUint32(128, tags.length);
  let offset = tableEnd;
  for (const [index, tag] of tags.entries()) {
    const at = 132 + index * 12;
    profile.set(bytes(tag.name), at);
    data.setUint32(at + 4, offset);
    data.setUint32(at + 8, tag.bytes.length);
    profile.set(tag.bytes, offset);
    offset += padded(tag.bytes.length);
  }
  return profile;
}

const concat = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/**
 * The ink readout's PDF (docs/adr/0323): a 20 × 10 pt page with a K 100 % square at the left and
 * a C 40 % M 30 % Y 30 % K 100 % square at the right, both DeviceCMYK, and a CMYK output intent
 * whose profile is `proofProfile()`.
 */
export function inkPdf(): Uint8Array {
  const content = "0 0 0 1 k 0 0 10 10 re f\n0.4 0.3 0.3 1 k 10 0 10 10 re f";
  const profile = proofProfile("Aleph ink readout CMYK");
  const objects: Uint8Array[][] = [
    [bytes("<< /Type /Catalog /Pages 2 0 R /OutputIntents [<< /Type /OutputIntent /S /GTS_PDFX /OutputConditionIdentifier (Aleph test CMYK) /DestOutputProfile 5 0 R >>] >>")],
    [bytes("<< /Type /Pages /Kids [3 0 R] /Count 1 >>")],
    [bytes("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 20 10] /Contents 4 0 R >>")],
    [bytes(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`)],
    [bytes(`<< /N 4 /Length ${profile.length} >>\nstream\n`), profile, bytes("\nendstream")],
  ];
  const parts: Uint8Array[] = [bytes("%PDF-1.7\n")];
  let length = parts[0].length;
  const positions = objects.map((object, index) => {
    const at = length;
    const part = concat([bytes(`${index + 1} 0 obj\n`), ...object, bytes("\nendobj\n")]);
    parts.push(part);
    length += part.length;
    return at;
  });
  let tail = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const at of positions) tail += `${String(at).padStart(10, "0")} 00000 n \n`;
  tail += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`;
  parts.push(bytes(tail));
  return concat(parts);
}

/** The controller with one page in view at a time, as a reader who goes from page to page has it. */
export const onePage = (client: Parameters<typeof createProofController>[0], o: Partial<ControllerOptions> = {}) => {
  const c = createProofController(client, { dpi: 72, count: 1, schedule: (run) => run(), ...o });
  return { ...c, at: (page: number) => c.show({ first: page, last: page, middle: page }) };
};
