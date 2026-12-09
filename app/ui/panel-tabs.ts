// Tabs other parts add to the bottom panel (docs/adr/0119). `open` draws the tab's
// body in the element given, and returns the function that closes it again.

export type PanelTab = { key: string; label: string; open: (body: HTMLElement) => () => void };
export const panelTabs: (() => PanelTab[])[] = [];
export const extraPanelTabs = (): PanelTab[] => panelTabs.flatMap((f) => f());
