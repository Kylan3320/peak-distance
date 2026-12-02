// Build from the repo root with the installed esbuild CLI:
// esbuild universal/demos/cinema/protocol-entry.ts --bundle --format=iife --global-name=PeakCinemaProtocol --outfile=universal/demos/cinema/provider-protocol.js
export {
  AI_PRESETS,
  defaultAiProfile,
  normalizeAiBaseUrl,
  validateAiProfile,
} from '../../../shared/aiConfig';
export { buildAiRequest, parseAiResponse } from '../../../lib/aiTransport';
