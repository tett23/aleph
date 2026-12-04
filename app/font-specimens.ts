// Local specimen presets. The Japanese and English texts are traditional pangrams.
export const specimenLanguages = {
  ja: ["日本語", "いろはにほへと ちりぬるを\nわかよたれそ つねならむ\nうゐのおくやま けふこえて\nあさきゆめみし ゑひもせす"],
  en: ["English", "The quick brown fox jumps over the lazy dog."],
  "zh-Hans": ["简体中文", "天地玄黄，宇宙洪荒。日月盈昃，辰宿列张。"],
  "zh-Hant": ["繁體中文", "天地玄黃，宇宙洪荒。日月盈昃，辰宿列張。"],
  ko: ["한국어", "키스의 고유조건은 입술끼리 만나야 하고 특별한 기술은 필요치 않다."],
  fr: ["Français", "Portez ce vieux whisky au juge blond qui fume."],
  de: ["Deutsch", "Franz jagt im komplett verwahrlosten Taxi quer durch Bayern."],
  es: ["Español", "El veloz murciélago hindú comía feliz cardillo y kiwi."],
  ru: ["Русский", "Съешь ещё этих мягких французских булок, да выпей чаю."],
  ar: ["العربية", "صِفْ خَلْقَ خَوْدٍ كَمِثْلِ الشَّمْسِ إِذْ بَزَغَتْ"],
} as const;

export type SpecimenLanguage = keyof typeof specimenLanguages;

export const defaultSample = (language: SpecimenLanguage): string => specimenLanguages[language][1];

export const specimenLanguage = (tag: string | null): SpecimenLanguage => {
  try {
    const { language, script, region } = new Intl.Locale(tag ?? "ja");
    if (language === "zh") {
      if (script === "Hant" || script === "Hans") return script === "Hant" ? "zh-Hant" : "zh-Hans";
      return region && ["HK", "MO", "TW"].includes(region) ? "zh-Hant" : "zh-Hans";
    }
    if (Object.hasOwn(specimenLanguages, language)) return language as SpecimenLanguage;
  } catch {
    // An invalid or missing tag has the same fallback as an unsupported one.
  }
  return "ja";
};

export const specimenProject = (projects: readonly string[], shown: string | null): string | null =>
  shown && projects.includes(shown) ? shown : projects.length === 1 ? projects[0] : null;

export type SpecimenSample = { language: SpecimenLanguage; text: string };

export const createSpecimenSamples = () => {
  const samples = new Map<string, SpecimenSample>();
  const listeners = new Map<string, Set<(sample: SpecimenSample) => void>>();
  return {
    ensure(project: string, language: SpecimenLanguage): SpecimenSample {
      const existing = samples.get(project);
      if (existing) return existing;
      const sample = { language, text: defaultSample(language) };
      samples.set(project, sample);
      return sample;
    },
    set(project: string, sample: SpecimenSample) {
      samples.set(project, sample);
      listeners.get(project)?.forEach(listener => listener(sample));
    },
    watch(project: string, listener: (sample: SpecimenSample) => void) {
      const group = listeners.get(project) ?? new Set();
      group.add(listener);
      listeners.set(project, group);
      const sample = samples.get(project);
      if (sample) listener(sample);
      return () => {
        group.delete(listener);
        if (!group.size) listeners.delete(project);
      };
    },
  };
};

export const loadSpecimenFace = async <T>(signal: AbortSignal, load: () => Promise<T>): Promise<T | undefined> => {
  if (signal.aborted) return;
  const face = await load();
  if (!signal.aborted) return face;
};
