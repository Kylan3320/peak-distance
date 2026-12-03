package io.peakdistance.mobile;

import org.json.JSONException;
import org.json.JSONObject;
import java.util.Iterator;

/** A portable profile has no endpoint or secret. Restore only choices used for later turns. */
final class AgentPreferences {
    private static boolean provider(String id) {
        return id.matches("openai|anthropic|gemini|deepseek|glm|kimi|custom");
    }

    static void restore(JSONObject state, JSONObject portable) throws JSONException {
        String active = portable.optString("active");
        if (provider(active)) state.put("active", active);
        JSONObject incoming = portable.optJSONObject("profiles");
        if (incoming == null) return;
        JSONObject profiles = state.getJSONObject("profiles");
        for (Iterator<String> it = incoming.keys(); it.hasNext();) {
            String id = it.next();
            if (!provider(id)) continue;
            JSONObject choices = incoming.getJSONObject(id);
            String model = choices.getString("model");
            if (!model.matches("[^\\s?#]{1,200}"))
                throw new JSONException("使用数据中的模型 ID 无效");
            JSONObject profile = profiles.optJSONObject(id);
            if (profile == null) {
                profile = new JSONObject();
                profiles.put(id, profile);
            }
            profile.put("model", model);
            String effort = choices.optString("reasoningEffort");
            profile.put("reasoningEffort", effort.matches("off|low|high|max") ? effort : null);
            String tier = choices.optString("serviceTier");
            profile.put("serviceTier", tier.matches("default|fast") ? tier : null);
        }
    }
}
