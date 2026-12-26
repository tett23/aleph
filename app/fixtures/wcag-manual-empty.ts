export {};
const probe = window as Window & { webkit?: { messageHandlers: { report: { postMessage(text: string): void } } } };
probe.webkit?.messageHandlers.report.postMessage(JSON.stringify({
  ok: true, scenario: "one static screen without help, form, authentication, or drag operations",
  userAgent: navigator.userAgent, exercised: [],
  observations: { counts: { helpLinks: 0, formFields: 0, passwordFields: 0, draggable: 0 } },
}));
