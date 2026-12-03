package io.peakdistance.mobile;

import android.util.Base64;
import org.json.JSONObject;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import javax.net.ssl.HttpsURLConnection;

/** Only short-lived browser credentials or the negotiated SDP may leave this native gateway. */
final class VoiceGateway {
    private final LearningServices services;
    private final ConcurrentHashMap<String,HttpsURLConnection> pending = new ConcurrentHashMap<>();
    private final java.util.LinkedHashSet<String> stopped = new java.util.LinkedHashSet<>();
    private volatile boolean closed;
    VoiceGateway(LearningServices services) { this.services = services; }

    Object handle(String method, JSONObject args) throws Exception {
        String id = args.getString("id");
        if (method.equals("voice.cancel")) {
            HttpsURLConnection request;
            synchronized(this){
                request = pending.remove(id);
                if(request==null && !closed){if(stopped.size()>=64)stopped.remove(stopped.iterator().next());stopped.add(id);}
            }
            if (request != null) request.disconnect();
            return true;
        }
        String provider = args.getString("provider");
        JSONObject profile = services.selectedOfficialProfile(provider);
        String secret = profile.getString("apiKey");
        switch (method) {
            case "voice.offer": {
                require(provider,"openai");
                String boundary = "peak-"+UUID.randomUUID();
                String sdp=args.getString("sdp");
                if (!sdp.startsWith("v=0") || sdp.length()>100000) throw new IOException("通话协商数据无效");
                JSONObject session=new JSONObject().put("type","realtime").put("model","gpt-realtime-2.1")
                    .put("instructions",args.optString("instructions")).put("audio",
                        new JSONObject().put("input",new JSONObject().put("transcription",new JSONObject().put("model","gpt-4o-mini-transcribe"))
                            .put("turn_detection",new JSONObject().put("type","server_vad").put("interrupt_response",true))));
                byte[] body=("--"+boundary+"\r\nContent-Disposition: form-data; name=\"sdp\"\r\n\r\n"+sdp
                    +"\r\n--"+boundary+"\r\nContent-Disposition: form-data; name=\"session\"\r\n\r\n"+session
                    +"\r\n--"+boundary+"--\r\n").getBytes(StandardCharsets.UTF_8);
                return new JSONObject().put("sdp",new String(post(id,"https://api.openai.com/v1/realtime/calls",false,secret,"multipart/form-data; boundary="+boundary,body,"application/sdp",131072),StandardCharsets.UTF_8));
            }
            case "voice.geminiToken": {
                require(provider,"gemini");
                long now=System.currentTimeMillis();
                JSONObject body=new JSONObject().put("uses",1)
                    .put("expireTime",java.time.Instant.ofEpochMilli(now+30*60000).toString())
                    .put("newSessionExpireTime",java.time.Instant.ofEpochMilli(now+60000).toString());
                byte[] bytes=post(id,"https://generativelanguage.googleapis.com/v1alpha/auth_tokens",true,secret,
                    "application/json",body.toString().getBytes(StandardCharsets.UTF_8),"application/json",65536);
                return new JSONObject().put("token",new JSONObject(new String(bytes,StandardCharsets.UTF_8)).getString("name"));
            }
            case "voice.transcribe": {
                require(provider,"deepseek");
                String boundary="peak-"+UUID.randomUUID();
                byte[] wav=Base64.decode(args.getString("audio"),Base64.DEFAULT);
                if(wav.length>8*1024*1024)throw new IOException("录音超过服务商上限");
                ByteArrayOutputStream body=new ByteArrayOutputStream();
                body.write(("--"+boundary+"\r\nContent-Disposition: form-data; name=\"file\"; filename=\"voice.wav\"\r\nContent-Type: audio/wav\r\n\r\n").getBytes(StandardCharsets.UTF_8));
                body.write(wav);body.write(("\r\n--"+boundary+"--\r\n").getBytes(StandardCharsets.UTF_8));
                return new JSONObject(new String(post(id,"https://api.deepseek.com/v1/tools/asr",false,secret,
                    "multipart/form-data; boundary="+boundary,body.toByteArray(),"application/json",131072),StandardCharsets.UTF_8)).getString("text");
            }
            case "voice.read": {
                require(provider,"deepseek");
                String text=args.getString("text");
                JSONObject body=new JSONObject().put("text",text).put("format","wav");
                return Base64.encodeToString(post(id,"https://api.deepseek.com/v1/tools/tts",false,secret,
                    "application/json",body.toString().getBytes(StandardCharsets.UTF_8),"audio/wav",12*1024*1024),Base64.NO_WRAP);
            }
            default:throw new IOException("未知语音操作");
        }
    }
    private static void require(String value,String expected) throws IOException {
        if(!value.equals(expected))throw new IOException("当前服务商不支持此语音操作");
    }
    private byte[] post(String id,String endpoint,boolean google,String key,String type,byte[] body,String accept,int limit) throws Exception {
        HttpsURLConnection c=(HttpsURLConnection)new URL(endpoint).openConnection();
        synchronized(this){if(closed || stopped.remove(id))throw new IOException("语音操作已停止");pending.put(id,c);}
        try {
            if(closed)throw new IOException("语音服务已关闭");
            c.setInstanceFollowRedirects(false);c.setConnectTimeout(12000);c.setReadTimeout(60000);
            c.setRequestMethod("POST");c.setDoOutput(true);
            c.setRequestProperty(google?"x-goog-api-key":"Authorization",google?key:"Bearer "+key);
            c.setRequestProperty("Accept",accept);c.setRequestProperty("Content-Type",type);c.setFixedLengthStreamingMode(body.length);
            try(OutputStream out=c.getOutputStream()){out.write(body);}
            int status=c.getResponseCode();
            if(status<200||status>=300)throw new IOException("语音请求失败（HTTP "+status+"），请检查模型权限或额度");
            try(InputStream in=c.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
                byte[] buf=new byte[8192];int read;
                while((read=in.read(buf))!=-1){if(out.size()+read>limit)throw new IOException("语音响应过大");out.write(buf,0,read);}
                return out.toByteArray();
            }
        }finally{pending.remove(id,c);c.disconnect();}
    }
    synchronized void close(){closed=true;stopped.clear();for(HttpsURLConnection c:pending.values())c.disconnect();pending.clear();}
}
