// The left list of the settings dialog, apart from the dialog so that it can be tested with node --test (docs/adr/0225).
import type { SettingsSection } from "../ctx.ts";

/** The group of the experimental features' sections. */
export const EXPERIMENTAL_GROUP = "実験的な機能";

/** The note at the head of an experimental feature's section. */
export const EXPERIMENTAL_NOTE = "実験的な機能で、将来のリリースで変えるか廃止する場合があります。";

// the groups first, in this order; other groups follow in the order they first appear
const GROUPS = ["オプション", "Golem", EXPERIMENTAL_GROUP];
// the experimental group's sections first, in this order; others follow in the order of registration
const EXPERIMENTAL_SECTIONS = ["experimental", "assistant", "plugins"];

type NavSection = Pick<SettingsSection, "id" | "label" | "group">;

const rank = (order: readonly string[], key: string) => (order.includes(key) ? order.indexOf(key) : order.length);

/** The groups of the left list, each with its sections; the sections keep their groups and labels. */
export const settingsNav = <S extends NavSection>(sections: readonly S[]): { group: string; sections: S[] }[] =>
  [...new Set(sections.map((s) => s.group))]
    .sort((a, b) => rank(GROUPS, a) - rank(GROUPS, b))
    .map((group) => {
      const members = sections.filter((s) => s.group === group);
      return {
        group,
        sections: group === EXPERIMENTAL_GROUP ? members.sort((a, b) => rank(EXPERIMENTAL_SECTIONS, a.id) - rank(EXPERIMENTAL_SECTIONS, b.id)) : members,
      };
    });
