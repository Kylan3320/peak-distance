"use strict";
var PeakCinemaProtocol = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // universal/demos/cinema/protocol-entry.ts
  var protocol_entry_exports = {};
  __export(protocol_entry_exports, {
    AI_PRESETS: () => AI_PRESETS,
    buildAiRequest: () => buildAiRequest,
    defaultAiProfile: () => defaultAiProfile,
    normalizeAiBaseUrl: () => normalizeAiBaseUrl,
    parseAiResponse: () => parseAiResponse,
    validateAiProfile: () => validateAiProfile
  });

  // shared/aiConfig.ts
  var AI_PRESETS = {
    deepseek: { label: "DeepSeek", protocol: "openai", baseUrl: "https://api.deepseek.com", model: "deepseek-flash" },
    openai: { label: "OpenAI", protocol: "openai", baseUrl: "https://api.openai.com/v1", model: "gpt-4.1-mini" },
    anthropic: { label: "Anthropic \xB7 Claude", protocol: "anthropic", baseUrl: "https://api.anthropic.com/v1", model: "claude-haiku-4-5" },
    gemini: { label: "Google \xB7 Gemini", protocol: "gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta", model: "gemini-3.8-flash" },
    glm: { label: "\u667A\u8C31 \xB7 GLM", protocol: "openai", baseUrl: "https://open.bigmodel.cn/api/paas/v4", model: "glm-5.3" },
    kimi: { label: "\u6708\u4E4B\u6697\u9762 \xB7 Kimi", protocol: "openai", baseUrl: "https://api.moonshot.cn/v1", model: "kimi-k3" },
    custom: { label: "\u81EA\u5B9A\u4E49\u670D\u52A1", protocol: "openai", baseUrl: "", model: "" }
  };
  var effortOptions = {
    low: { reasoning_effort: "low" },
    high: { reasoning_effort: "high" },
    max: { reasoning_effort: "max" }
  };
  var off = { reasoning_effort: "none" };
  var claudeEffort = {
    low: { output_config: { effort: "low" } },
    high: { output_config: { effort: "high" } },
    max: { output_config: { effort: "max" } }
  };
  function aiReasoningOptions(profile) {
    let host;
    try {
      host = new URL(normalizeAiBaseUrl(profile.baseUrl)).hostname;
    } catch {
      return {};
    }
    const model = profile.model.replace(/^(models\/)|-\d{4}-?\d{2}-?\d{2}$/g, "");
    if (profile.protocol === "openai") {
      if (host === "api.openai.com") {
        if (/^(gpt-6\.1-terra|gpt-6-(sol|luna))$/.test(model)) return { off, ...effortOptions };
        if (/^(gpt-6-astra|gpt-6\.1-sol|gpt-5\.6-(sol|terra|luna))$/.test(model)) return effortOptions;
        if (/^gpt-5\.(5|4(-mini)?|2)$/.test(model)) return { off, ...effortOptions, max: { reasoning_effort: "xhigh" } };
      }
      if (host === "api.deepseek.com" && /^deepseek-(flash|v4-pro)$/.test(model)) return { off, ...effortOptions };
      if (host === "open.bigmodel.cn" && model === "glm-5.3") return effortOptions;
      if (host === "api.moonshot.cn" && /^kimi-k3(\.1-pro(-highspeed)?)?$/.test(model)) return effortOptions;
    }
    if (profile.protocol === "anthropic" && host === "api.anthropic.com") {
      if (model === "claude-haiku-4-5") {
        return {
          off: { thinking: { type: "disabled" } },
          low: { thinking: { type: "enabled", budget_tokens: 1024 } },
          high: { thinking: { type: "enabled", budget_tokens: 2048 } },
          max: { thinking: { type: "enabled", budget_tokens: 3072 } }
        };
      }
      if (model === "claude-sonnet-5-5") return { off: { thinking: { type: "between_tools" } }, ...claudeEffort };
      if (/^claude-(haiku-5-5|opus-5|sonnet-5)$/.test(model)) return { off: { thinking: { type: "disabled" }, output_config: { effort: "high" } }, ...claudeEffort };
      if (/^claude-(opus-5-5|(fable|mythos)-5(-[12])?)$/.test(model)) return claudeEffort;
    }
    if (profile.protocol === "gemini" && host === "generativelanguage.googleapis.com" && /^gemini-3\.[5678]-flash$/.test(model)) {
      return { low: { thinkingConfig: { thinkingLevel: "low" } }, high: { thinkingConfig: { thinkingLevel: "high" } } };
    }
    return {};
  }
  function aiReasoningParameters(profile) {
    return profile.reasoningEffort ? aiReasoningOptions(profile)[profile.reasoningEffort] ?? {} : {};
  }
  function defaultAiProfile(provider) {
    const { protocol, baseUrl, model } = AI_PRESETS[provider];
    return { protocol, baseUrl, model, apiKey: "" };
  }
  function normalizeAiBaseUrl(value) {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw Error("\u8BF7\u586B\u5199\u4E0D\u542B\u51ED\u636E\u3001\u67E5\u8BE2\u53C2\u6570\u6216\u7247\u6BB5\u7684 HTTPS API \u5730\u5740");
    url.pathname = url.pathname.replace(/\/(chat\/completions|messages)\/?$/, "");
    return url.href.replace(/\/+$/, "");
  }
  var fastModels = /* @__PURE__ */ new Set(["gpt-6-astra", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-sol", "gpt-6-luna", "gpt-5.6-sol"]);
  function supportsAiFast(profile) {
    if (profile.protocol !== "openai" || !fastModels.has(profile.model)) return false;
    try {
      return normalizeAiBaseUrl(profile.baseUrl) === AI_PRESETS.openai.baseUrl;
    } catch {
      return false;
    }
  }
  function validateAiProfile(profile) {
    if (!["openai", "anthropic", "gemini"].includes(profile.protocol)) return "\u8BF7\u9009\u62E9\u63A5\u53E3\u683C\u5F0F";
    try {
      normalizeAiBaseUrl(profile.baseUrl);
    } catch {
      return "\u8BF7\u586B\u5199\u6709\u6548\u7684 HTTPS API \u5730\u5740\uFF08Base URL\uFF09";
    }
    if (!profile.model.trim() || profile.model.length > 200 || /[\s?#]/.test(profile.model)) return "\u8BF7\u586B\u5199\u6709\u6548\u7684\u6A21\u578B ID";
    if (profile.reasoningEffort && !Object.hasOwn(aiReasoningOptions(profile), profile.reasoningEffort)) return "\u6B64\u6A21\u578B\u4E0D\u652F\u6301\u6240\u9009\u63A8\u7406\u5F3A\u5EA6";
    if (!profile.apiKey.trim() || /[\r\n]/.test(profile.apiKey) || profile.apiKey.length > 4096) return "\u8BF7\u586B\u5199\u6709\u6548\u7684 API Key";
    return null;
  }

  // lib/aiTransport.ts
  function buildAiRequest(config, messages, stream, maxTokens) {
    const base = normalizeAiBaseUrl(config.baseUrl);
    const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
    const turns = messages.filter((m) => m.role !== "system");
    const headers = { "Content-Type": "application/json" };
    const { thinkingConfig, ...reasoning } = aiReasoningParameters(config);
    if (config.protocol === "anthropic") {
      headers["x-api-key"] = config.apiKey;
      headers["anthropic-version"] = "2023-06-01";
      headers["anthropic-dangerous-direct-browser-access"] = "true";
      const budget = reasoning.thinking?.budget_tokens ?? 0;
      return { url: `${base}/messages`, headers, body: { model: config.model, system, messages: turns, max_tokens: maxTokens + budget, stream, ...reasoning } };
    }
    if (config.protocol === "gemini") {
      headers["x-goog-api-key"] = config.apiKey;
      return {
        url: `${base}/models/${encodeURIComponent(config.model.replace(/^models\//, ""))}:${stream ? "streamGenerateContent?alt=sse" : "generateContent"}`,
        headers,
        body: {
          systemInstruction: { parts: [{ text: system }] },
          contents: turns.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
          generationConfig: { maxOutputTokens: maxTokens, ...thinkingConfig && { thinkingConfig } }
        }
      };
    }
    headers.Authorization = `Bearer ${config.apiKey}`;
    const tokenField = new URL(base).hostname === "api.openai.com" ? "max_completion_tokens" : "max_tokens";
    return { url: `${base}/chat/completions`, headers, body: { model: config.model, messages, stream, [tokenField]: maxTokens, ...reasoning, ...config.serviceTier && supportsAiFast(config) && { service_tier: config.serviceTier } } };
  }
  function parseAiResponse(protocol, json, streaming = false) {
    if (protocol === "anthropic") {
      const content2 = Array.isArray(json?.content) ? json.content.filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text).join("") : "";
      return { content: content2.trim() ? content2 : null, finishReason: json?.stop_reason ?? null, hasReasoning: !!json?.content?.some?.((b) => b.type === "thinking") };
    }
    if (protocol === "gemini") {
      const candidate = json?.candidates?.[0];
      const parts = candidate?.content?.parts;
      const content2 = Array.isArray(parts) ? parts.filter((p) => !p.thought && typeof p.text === "string").map((p) => p.text).join("") : "";
      return { content: (streaming ? content2.length : content2.trim()) ? content2 : null, finishReason: candidate?.finishReason ?? null, hasReasoning: !!parts?.some?.((p) => p.thought) };
    }
    const choice = json?.choices?.[0];
    const content = choice?.message?.content;
    return { content: typeof content === "string" && content.trim() ? content : null, finishReason: typeof choice?.finish_reason === "string" ? choice.finish_reason : null, hasReasoning: typeof choice?.message?.reasoning_content === "string" && !!choice.message.reasoning_content.trim() };
  }
  return __toCommonJS(protocol_entry_exports);
})();
