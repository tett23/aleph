import { invoke } from "@tauri-apps/api/core";
import type { SpecimenControls } from "./font-specimen-canvas.ts";

type Axis = { tag: string; min: number; default: number; max: number };
type FontInfo = {
  version?: Array<{ text?: { value?: string } }>;
  gsub?: { features: Array<{ tag: string }> };
  gpos?: { features: Array<{ tag: string }> };
  axes?: Axis[];
};

export function mountCatalogSpecimenInfo(panel: HTMLElement, font: {system: string} | {path: string; face: number}, redraw: (controls: SpecimenControls) => void) {
  const version = panel.querySelector<HTMLElement>("[data-ktav-version]")!;
  const features = panel.querySelector<HTMLElement>("[data-ktav-features]")!;
  const axes = panel.querySelector<HTMLElement>("[data-ktav-axes]")!;
  const reset = panel.querySelector<HTMLButtonElement>("[data-ktav-reset]")!;
  const preset = panel.querySelector<HTMLSelectElement>("[data-ktav-axis-style]")!;
  let flags: Record<string, boolean> = {};
  let coordinates: Record<string, number> = {};
  const update = () => redraw({ features: { ...flags }, variations: { ...coordinates } });
  const doc = panel.ownerDocument;
  void invoke<FontInfo>("inspect_font_specimen", font).then(info => {
    if (!panel.isConnected) return;
    const readVersion = info.version?.find(record => record.text?.value)?.text?.value;
    if (readVersion) version.textContent = readVersion;
    const tags = [...new Set([...(info.gsub?.features ?? []), ...(info.gpos?.features ?? [])]
      .map(feature => feature.tag).filter(tag => /^[a-zA-Z0-9]{4}$/.test(tag)))].sort();
    features.textContent = tags.length ? "" : "このフェイスに OpenType 機能はありません。";
    const defaults = new Set(["liga", "clig", "calt", "kern", "mark", "mkmk", "ccmp", "locl", "rlig"]);
    for (const tag of tags) {
      const label = doc.createElement("label");
      const toggle = doc.createElement("input");
      toggle.type = "checkbox";
      toggle.checked = defaults.has(tag);
      toggle.defaultChecked = toggle.checked;
      toggle.onchange = () => { flags[tag] = toggle.checked; update(); };
      label.append(toggle, tag);
      features.append(label);
    }
    const variables = (info.axes ?? []).filter(axis => /^[a-zA-Z0-9]{4}$/.test(axis.tag)
      && [axis.min, axis.default, axis.max].every(Number.isFinite) && axis.min <= axis.default && axis.default <= axis.max);
    const weight = variables.find(axis => axis.tag === "wght" && axis.min <= 700 && axis.max >= 700);
    const italic = variables.find(axis => (axis.tag === "ital" && axis.min <= 1 && axis.max >= 1)
      || (axis.tag === "slnt" && axis.min < 0));
    preset.parentElement!.hidden = !weight && !italic;
    preset.querySelector<HTMLOptionElement>('option[value="bold"]')!.disabled = !weight;
    preset.querySelector<HTMLOptionElement>('option[value="italic"]')!.disabled = !italic;
    preset.querySelector<HTMLOptionElement>('option[value="both"]')!.disabled = !weight || !italic;
    preset.onchange = () => {
      if (weight) coordinates[weight.tag] = ["bold", "both"].includes(preset.value) ? 700 : weight.default;
      if (italic) coordinates[italic.tag] = ["italic", "both"].includes(preset.value)
        ? (italic.tag === "ital" ? 1 : Math.max(italic.min, -12)) : italic.default;
      axes.querySelectorAll<HTMLInputElement>("input").forEach(field => {
        field.value = String(coordinates[field.name] ?? field.valueAsNumber);
        const current = field.parentElement?.querySelector("output");
        if (current) current.value = field.value;
      });
      update();
    };
    axes.textContent = variables.length ? "" : info.axes ? "可変軸はありません。" : "可変軸の情報を取得できません。";
    for (const axis of variables) {
      const label = doc.createElement("label");
      label.textContent = axis.tag + " ";
      const slider = doc.createElement("input");
      slider.type = "range";
      slider.name = axis.tag;
      slider.min = String(axis.min);
      slider.max = String(axis.max);
      slider.step = "any";
      slider.value = String(axis.default);
      slider.defaultValue = slider.value;
      const value = doc.createElement("output");
      value.value = slider.value;
      slider.oninput = () => {
        value.value = slider.value;
        coordinates[axis.tag] = slider.valueAsNumber;
        update();
      };
      label.append(slider, value);
      label.title = `最小 ${axis.min}、既定 ${axis.default}、最大 ${axis.max}`;
      axes.append(label);
    }
    reset.disabled = !tags.length && !variables.length;
    reset.onclick = () => {
      flags = {};
      coordinates = {};
      preset.value = "regular";
      features.querySelectorAll("input").forEach(field => { field.checked = field.defaultChecked; });
      axes.querySelectorAll("input").forEach(field => {
        field.value = field.defaultValue;
        const current = field.parentElement?.querySelector("output");
        if (current) current.value = field.value;
      });
      update();
    };
  }).catch(error => {
    if (!panel.isConnected) return;
    features.textContent = String(error);
    axes.textContent = "可変軸の情報を取得できません。";
  });
}
