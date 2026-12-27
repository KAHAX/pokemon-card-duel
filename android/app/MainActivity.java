package io.kahax.pokeduel;

import android.app.Activity;
import android.content.res.AssetManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.*;
import android.webkit.*;
import android.widget.FrameLayout;
import android.widget.TextView;
import java.io.*;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@SuppressWarnings("deprecation")
public final class MainActivity extends Activity {
    static final String HOST = "appassets.androidplatform.net";
    static final String START = "https://" + HOST + "/";
    static final String LOG = "DuelApp";
    static final int BG = Color.rgb(7,9,16);
    private FrameLayout container;
    WebView web;
    private int failures;
    private boolean resumed;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        container = new FrameLayout(this);
        container.setBackgroundColor(BG);
        setContentView(container);
        if (Build.VERSION.SDK_INT >= 28) {
            container.setOnApplyWindowInsetsListener((v, insets) -> {
                DisplayCutout c = insets.getDisplayCutout();
                v.setPadding(c == null ? 0 : c.getSafeInsetLeft(),
                        c == null ? 0 : c.getSafeInsetTop(),
                        c == null ? 0 : c.getSafeInsetRight(),
                        c == null ? 0 : c.getSafeInsetBottom());
                return insets;
            });
        }
        immersive();
        launch();
    }

    private void immersive() {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController bar = getWindow().getInsetsController();
            if (bar != null) {
                bar.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                bar.hide(WindowInsets.Type.systemBars());
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION |
                View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION |
                View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        }
    }

    private void launch() {
        release();
        try {
            web = new WebView(this);
            web.setBackgroundColor(BG);
            web.setOverScrollMode(View.OVER_SCROLL_NEVER);
            web.setHorizontalScrollBarEnabled(false);
            web.setVerticalScrollBarEnabled(false);
            WebSettings settings = web.getSettings();
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);
            settings.setBlockNetworkLoads(true);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
            settings.setSupportZoom(false);
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setTextZoom(100);
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setUserAgentString(settings.getUserAgentString() + " PokeDuelOffline/2");
            web.setWebViewClient(new BundledAssets(getAssets()) {
                @Override public void onPageFinished(WebView view, String url) {
                    if (view != web || !START.equals(url)) return;
                    // Check features, not OS versions. WebView updates independently.
                    view.evaluateJavascript(
                        "(function(){return !!(window.HTMLScriptElement && HTMLScriptElement.supports" +
                        " && HTMLScriptElement.supports('importmap') && window.WebGL2RenderingContext)})()",
                        ok -> {
                            if (view == web && "false".equals(ok))
                                showIssue("此设备需要支持 WebGL 2 的新版 Android 系统 WebView。更新后点此重试。");
                        });
                }
                @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    if (view == web) {
                        release();
                        if (++failures <= 1) container.post(MainActivity.this::launch);
                        else showIssue("图形内存不足。请关闭其他应用后点此重试。");
                    }
                    return true;
                }
                @Override public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                    if (req.isForMainFrame() && view == web) showIssue("无法启动游戏。请点此重试。");
                }
            });
            web.setWebChromeClient(new WebChromeClient() {
                @Override public boolean onConsoleMessage(ConsoleMessage msg) {
                    if (msg.messageLevel()==ConsoleMessage.MessageLevel.ERROR)
                        Log.e(LOG, "JS " + msg.lineNumber() + " " + msg.message());
                    return true;
                }
            });
            container.addView(web, new FrameLayout.LayoutParams(-1,-1));
            web.loadUrl(START);
        } catch (RuntimeException ex) {
            Log.e(LOG, "WebView init failed", ex);
            showIssue("无法打开 Android 系统 WebView，请先启用或更新它，再点此重试。");
        }
    }

    private void showIssue(String message) {
        TextView label = new TextView(this);
        label.setGravity(Gravity.CENTER);
        label.setTextColor(0xffffdd96);
        label.setBackgroundColor(BG);
        label.setText(message);
        label.setPadding(48,24,48,24);
        label.setOnClickListener(v -> launch());
        container.addView(label,new FrameLayout.LayoutParams(-1,-1));
    }
    private void release() {
        container.removeAllViews();
        if (web != null) { web.destroy(); web=null; }
    }
    @Override public void onWindowFocusChanged(boolean has) {
        super.onWindowFocusChanged(has);
        if (has) immersive();
    }
    @Override protected void onResume() {
        super.onResume();
        resumed=true;
        if (web!=null) { web.onResume(); web.resumeTimers(); }
        immersive();
    }
    @Override protected void onPause() {
        resumed=false;
        if(web!=null) { web.onPause(); web.pauseTimers(); }
        super.onPause();
    }
    @Override public void onBackPressed() {
        if(web==null){finish();return;}
        web.evaluateJavascript(
          "(()=>{const g=window.__GAME,p=g?.pages,v=window.__vault;" +
          "if(p?.current==='vault' && v?.active && (v.mode==='focus'||v.mode==='pack')){v.goBack();return true}" +
          "if(p?.current){p.close();return true}" +
          "const dialog=document.querySelector('.modal:not(.hidden)');" +
          "if(dialog){window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));return true}" +
          "return false})()",value->{ if(resumed && !"true".equals(value)) moveTaskToBack(true); });
    }
    @Override protected void onDestroy() { release(); super.onDestroy(); }

    // Every HTTP-style request terminates here. The APK has no network permission.
    static class BundledAssets extends WebViewClient {
        private final AssetManager assets;
        private final Map<String, String> types = new HashMap<>();
        private final Pattern ranges = Pattern.compile("bytes=(\\d*)-(\\d*)");
        BundledAssets(AssetManager assets) {
            this.assets=assets;
            String[] map={"html text/html","js text/javascript","css text/css","json application/json",
                    "webmanifest application/manifest+json","glb model/gltf-binary","ttf font/ttf",
                    "png image/png","webp image/webp","mp3 audio/mpeg","bin application/octet-stream","ico image/x-icon"};
            for (String pair:map) {String[] p=pair.split(" ");types.put(p[0],p[1]);}
        }
        private static boolean local(Uri uri) {
            return HOST.equals(uri.getHost()) && "https".equals(uri.getScheme())
                    && uri.getPort()==-1 && uri.getUserInfo()==null;
        }
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            return !local(r.getUrl());
        }
        private static WebResourceResponse deny(int code,String msg) {
            return new WebResourceResponse("text/plain","utf-8",code,msg,Collections.emptyMap(),
                    new ByteArrayInputStream(new byte[0]));
        }
        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if ("blob".equals(u.getScheme()) || "data".equals(u.getScheme())) return null;
            if (!local(u) || !("GET".equals(r.getMethod()) || "HEAD".equals(r.getMethod()))) return deny(403,"Forbidden");
            String path = u.getPath();
            if(path==null||!path.startsWith("/")||path.contains("..")||path.indexOf('\\')>=0||path.indexOf(0)>=0)
                return deny(400,"Bad Request");
            if(path.equals("/dex")||path.equals("/vault"))path+="/";
            if(path.endsWith("/"))path+="index.html";
            if(path.equals("/favicon.ico"))path="/install/icon-192.png";
            if(path.startsWith("/assets/models/")&&path.endsWith(".glb"))
                path="/mobile/models/"+path.substring(path.lastIndexOf('/')+1);
            if(path.startsWith("/assets/bgm/"))path="/mobile/bgm/"+path.substring(path.lastIndexOf('/')+1);
            String mime=types.get(path.substring(path.lastIndexOf('.')+1).toLowerCase(Locale.ROOT));
            if (mime==null)return deny(404,"Not Found");
            InputStream stream=null;
            try {
                stream=assets.open("game"+path,AssetManager.ACCESS_STREAMING);
                int size=stream.available(), start=0, end=size-1, code=200;
                Map<String,String> headers=new HashMap<>();
                headers.put("Cache-Control","no-store");
                headers.put("X-Content-Type-Options","nosniff");
                String range=null;
                if (mime.equals("audio/mpeg")) {
                    headers.put("Accept-Ranges","bytes");
                    for(Map.Entry<String,String> h:r.getRequestHeaders().entrySet())
                        if ("Range".equalsIgnoreCase(h.getKey())) range=h.getValue();
                }
                if(range!=null) {
                    Matcher m=ranges.matcher(range.trim());
                    if (m.matches() && !(m.group(1).isEmpty()&&m.group(2).isEmpty())) {
                        if(m.group(1).isEmpty())start=Math.max(0,size-Integer.parseInt(m.group(2)));
                        else {
                            start=Integer.parseInt(m.group(1));
                            if (!m.group(2).isEmpty())end=Math.min(end,Integer.parseInt(m.group(2)));
                        }
                        if(start>end||start>=size){stream.close();return deny(416,"Range Not Satisfiable");}
                        code=206;
                        headers.put("Content-Range","bytes "+start+"-"+end+"/"+size);
                        if(start>0&&stream.skip(start)!=start)throw new IOException("range");
                        stream=new LimitedStream(stream, end-start+1);
                    }
                }
                headers.put("Content-Length",Integer.toString(end-start+1));
                if("HEAD".equals(r.getMethod())){stream.close();stream=new ByteArrayInputStream(new byte[0]);}
                String encoding=mime.startsWith("text/")||mime.contains("json")?"utf-8":null;
                return new WebResourceResponse(mime,encoding,code,code==200?"OK":"Partial Content",headers,stream);
            } catch (IOException|NumberFormatException e) {
                if(stream!=null)try{stream.close();}catch(IOException ignored){}
                Log.w(LOG, "Missing local asset "+path);
                return deny(404,"Not Found");
            }
        }
    }
    static final class LimitedStream extends FilterInputStream {
        int remaining;
        LimitedStream(InputStream stream,int n){super(stream);remaining=n;}
        @Override public int read() throws IOException {
            if (remaining==0)return -1;
            int c=super.read(); if(c>=0)remaining--;return c;
        }
        @Override public int read(byte[] data,int offset,int n) throws IOException {
            if(remaining<=0)return -1;
            int k=super.read(data,offset,Math.min(n,remaining));
            if(k>0)remaining-=k;
            return k;
        }
        @Override public int available() throws IOException{return Math.min(remaining,super.available());}
    }
}
