// Build from the repo root with the installed esbuild CLI:
// esbuild universal/demos/cinema/protocol-entry.ts --bundle --inject:./universal/demos/cinema/settings-host.ts --charset=utf8 --minify-whitespace --format=iife --global-name=PeakCinemaProtocol --outfile=universal/demos/cinema/provider-protocol.js
export { AI_PRESETS, defaultAiProfile, readAiServices, supportsAiFast } from '../../../shared/aiConfig';
export { aiSettingsMarkup, mountAiSettings } from '../../../shared/aiSettingsView';
export { localize } from '../../../shared/i18n';
export { storedSettings, panelSettings, useModelPanel, previewProfile, toggleFast } from './settings-host';
export { buildAiRequest, parseAiResponse } from '../../../lib/aiTransport';
