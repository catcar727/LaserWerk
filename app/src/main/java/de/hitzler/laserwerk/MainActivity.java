package de.hitzler.laserwerk;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.PendingIntent;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.provider.Settings;
import android.view.KeyEvent;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

@SuppressLint("MissingPermission")
public class MainActivity extends Activity {
    private static final int REQ_PERM = 21;
    private static final UUID CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
    private static final UUID BATT_S = UUID.fromString("0000180f-0000-1000-8000-00805f9b34fb");
    private static final UUID BATT_C = UUID.fromString("00002a19-0000-1000-8000-00805f9b34fb");
    /* Aus der Huepar-App bekannte Dienst/Schreib-Paare (Kurz-UUIDs), Reihenfolge = Priorität */
    private static final String[][] KNOWN = {
            {"ffe0", "ffe1"}, {"ffe5", "ffe9"}, {"fff0", "fff2"}, {"ae30", "ae01"}, {"abf0", "abf1"},
            {"ffa0", "ffa3"}, {"ffb0", "ffb2"}, {"1000", "1001"}};

    private WebView web;
    private final Handler h = new Handler(Looper.getMainLooper());
    private boolean ready = false;

    private BluetoothAdapter bt;
    private BluetoothLeScanner scanner;
    private ScanCallback scanCb;
    private BluetoothGatt gatt;
    private BluetoothGattCharacteristic writeCh;
    private String wantWrite = "";
    private boolean connected = false;
    private final ArrayDeque<Runnable> queue = new ArrayDeque<>();
    private boolean busy = false;

    private final HashSet<Integer> boundKeys = new HashSet<>();
    private boolean learnKeys = false;
    private final Runnable timerRun = () -> js("window.onTimer&&onTimer()");
    private static final int REQ_OPEN = 31, REQ_SAVE = 32;
    private byte[] pendingSave;

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_OPEN) {
            if (res != RESULT_OK || data == null || data.getData() == null) { js("window.onDocOpened&&onDocOpened('',null)"); return; }
            Uri u = data.getData();
            new Thread(() -> {
                try (InputStream in = getContentResolver().openInputStream(u)) {
                    java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
                    byte[] buf = new byte[16384]; int n;
                    while ((n = in.read(buf)) > 0) { bo.write(buf, 0, n); if (bo.size() > 20_000_000) throw new Exception("Datei zu groß"); }
                    String name = u.getLastPathSegment();
                    try (android.database.Cursor c = getContentResolver().query(u, null, null, null, null)) {
                        if (c != null && c.moveToFirst()) { int i = c.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME); if (i >= 0) name = c.getString(i); }
                    } catch (Exception ignored) {}
                    js("window.onDocOpened&&onDocOpened(" + q(name) + "," + q(bo.toString("UTF-8")) + ")");
                } catch (Exception e) { js("window.onDocOpened&&onDocOpened('',null," + q(String.valueOf(e.getMessage())) + ")"); }
            }).start();
        } else if (req == REQ_SAVE) {
            final byte[] d = pendingSave; pendingSave = null;
            if (res != RESULT_OK || data == null || data.getData() == null || d == null) { js("window.onDocSaved&&onDocSaved(false)"); return; }
            Uri u = data.getData();
            new Thread(() -> {
                try (OutputStream out = getContentResolver().openOutputStream(u, "wt")) { out.write(d); js("window.onDocSaved&&onDocSaved(true)"); }
                catch (Exception e) { js("window.onDocSaved&&onDocSaved(false)"); }
            }).start();
        }
    }

    private File dataDir() { File f = new File(getFilesDir(), "mess"); if (!f.exists()) f.mkdirs(); return f; }
    private static boolean safeName(String n) { return n != null && n.matches("[A-Za-z0-9._-]{1,80}"); }
    private static byte[] decodeData(String data, boolean b64) throws Exception {
        return b64 ? android.util.Base64.decode(data, android.util.Base64.DEFAULT) : data.getBytes("UTF-8");
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().setStatusBarColor(Color.BLACK);
        getWindow().setNavigationBarColor(Color.BLACK);
        BluetoothManager bm = (BluetoothManager) getSystemService(BLUETOOTH_SERVICE);
        bt = bm == null ? null : bm.getAdapter();
        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setTextZoom(100);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                String u = r.getUrl().toString();
                if (u.startsWith("file:")) return false;
                openUrlNow(u);
                return true;
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                ready = true;
                pushInsets(v.getRootWindowInsets());
            }
        });
        web.addJavascriptInterface(new Bridge(), "N");
        web.setOnApplyWindowInsetsListener((v, ins) -> {
            pushInsets(ins);
            return ins;
        });
        setContentView(web);
        web.loadUrl("file:///android_asset/index.html");

        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, new OnBackInvokedCallback() {
                        @Override public void onBackInvoked() { handleBack(); }
                    });
        }
    }

    private void pushInsets(WindowInsets ins) {
        if (ins == null || !ready) return;
        float d = getResources().getDisplayMetrics().density;
        int top, bot, over = 0;
        if (Build.VERSION.SDK_INT >= 30) {
            android.graphics.Insets i = ins.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            android.graphics.Insets ime = ins.getInsets(WindowInsets.Type.ime());
            top = i.top;
            bot = i.bottom;
            /* Wie weit verdeckt die Tastatur die WebView wirklich? (bei adjustResize auf älteren Geräten: 0) */
            if (ime.bottom > 0) {
                int[] l = new int[2];
                web.getLocationInWindow(l);
                int gap = getWindow().getDecorView().getHeight() - (l[1] + web.getHeight());
                over = Math.max(0, ime.bottom - Math.max(0, gap));
            }
        } else {
            top = ins.getSystemWindowInsetTop();
            bot = ins.getSystemWindowInsetBottom();
        }
        int imeDp = Math.round(over / d);
        js("document.documentElement.style.setProperty('--sat','" + Math.round(top / d) + "px');"
                + "document.documentElement.style.setProperty('--sab','" + Math.round(bot / d) + "px');"
                + "document.documentElement.style.setProperty('--ime','" + imeDp + "px');"
                + "window.onIme&&onIme(" + imeDp + ")");
    }

    private void js(final String code) {
        h.post(() -> { if (web != null) web.evaluateJavascript(code, null); });
    }

    private static String q(String s) { return JSONObject.quote(s == null ? "" : s); }

    private void handleBack() {
        web.evaluateJavascript("window.onBack?onBack():false", v -> { if (!"true".equals(v)) finish(); });
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() { handleBack(); }

    /* ---- Lagesensor für die Wasserwaage: Schwerkraftvektor statt Euler-Winkel (kein Springen bei hochkant/quer) ---- */
    private boolean gravOn = false;
    private long gravLast = 0;
    private final android.hardware.SensorEventListener gravL = new android.hardware.SensorEventListener() {
        @Override public void onSensorChanged(android.hardware.SensorEvent e) {
            long t = android.os.SystemClock.uptimeMillis();
            if (t - gravLast < 30) return; gravLast = t;
            js("window.onGrav&&onGrav(" + e.values[0] + "," + e.values[1] + "," + e.values[2] + "," + (e.sensor.getType() == android.hardware.Sensor.TYPE_GRAVITY ? 1 : 0) + ")");
        }
        @Override public void onAccuracyChanged(android.hardware.Sensor s, int a) {}
    };
    private void gravRegister(boolean on) {
        android.hardware.SensorManager sm = (android.hardware.SensorManager) getSystemService(SENSOR_SERVICE);
        if (sm == null) return;
        sm.unregisterListener(gravL);
        if (!on) return;
        android.hardware.Sensor g = sm.getDefaultSensor(android.hardware.Sensor.TYPE_GRAVITY);
        if (g == null) g = sm.getDefaultSensor(android.hardware.Sensor.TYPE_ACCELEROMETER);
        if (g != null) sm.registerListener(gravL, g, android.hardware.SensorManager.SENSOR_DELAY_GAME);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (gravOn) gravRegister(true);
        if (ready) js("window.onResume&&onResume()");
    }

    @Override
    protected void onPause() {
        gravRegister(false);
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        h.removeCallbacks(timerRun);
        stopScanNow();
        closeGatt();
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] p, int[] r) {
        super.onRequestPermissionsResult(req, p, r);
        if (req == REQ_PERM) js("window.onPerm&&onPerm(" + btAllowedNow() + ")");
    }

    /* ---------- Tasten (Bluetooth-Fernbedienung, Lautstärke) ---------- */
    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        int c = e.getKeyCode();
        if (c == KeyEvent.KEYCODE_BACK || c == KeyEvent.KEYCODE_HOME || c == KeyEvent.KEYCODE_POWER) return super.dispatchKeyEvent(e);
        boolean typing = c >= KeyEvent.KEYCODE_0 && c <= KeyEvent.KEYCODE_Z && !learnKeys && !boundKeys.contains(c);
        if (!typing && (learnKeys || boundKeys.contains(c))) {
            if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) {
                String name = KeyEvent.keyCodeToString(c).replace("KEYCODE_", "");
                if (c == KeyEvent.KEYCODE_VOLUME_UP) name = "Lauter";
                else if (c == KeyEvent.KEYCODE_VOLUME_DOWN) name = "Leiser";
                js("window.onKey&&onKey(" + c + "," + q(name) + ")");
            }
            return true;
        }
        return super.dispatchKeyEvent(e);
    }

    private void openUrlNow(String u) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(u)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception ignored) {}
    }

    /* ---------- Berechtigungen ---------- */
    private String[] btPerms() {
        if (Build.VERSION.SDK_INT >= 31) return new String[]{Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT};
        return new String[]{Manifest.permission.ACCESS_FINE_LOCATION};
    }

    private boolean btAllowedNow() {
        for (String p : btPerms()) if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) return false;
        return true;
    }

    /* ---------- BLE ---------- */
    private static String hex(byte[] b) {
        StringBuilder s = new StringBuilder();
        if (b != null) for (byte x : b) s.append(String.format(Locale.ROOT, "%02X", x));
        return s.toString();
    }

    private static byte[] unhex(String s) {
        s = s.replaceAll("[^0-9A-Fa-f]", "");
        byte[] b = new byte[s.length() / 2];
        for (int i = 0; i < b.length; i++) b[i] = (byte) Integer.parseInt(s.substring(i * 2, i * 2 + 2), 16);
        return b;
    }

    private static String shortU(UUID u) {
        String s = u.toString();
        return s.endsWith("-0000-1000-8000-00805f9b34fb") ? s.substring(4, 8) : s;
    }

    private void stopScanNow() {
        try { if (scanner != null && scanCb != null) scanner.stopScan(scanCb); } catch (Exception ignored) {}
        scanCb = null;
    }

    private void closeGatt() {
        connected = false;
        try { if (gatt != null) { gatt.disconnect(); gatt.close(); } } catch (Exception ignored) {}
        gatt = null; writeCh = null;
        synchronized (queue) { queue.clear(); busy = false; }
    }

    private void enqueue(Runnable r) {
        synchronized (queue) { queue.add(r); }
        next();
    }

    private void next() {
        Runnable r;
        synchronized (queue) {
            if (busy || queue.isEmpty()) return;
            r = queue.poll(); busy = true;
        }
        h.post(() -> {
            try { r.run(); } catch (Exception e) { done(); }
        });
        h.postDelayed(this::watchdog, 1500);
    }

    private long opSeq = 0, opSeen = 0;
    private void watchdog() { synchronized (queue) { if (busy && opSeq == opSeen) { busy = false; } opSeen = opSeq; } next(); }

    private void done() {
        synchronized (queue) { busy = false; opSeq++; }
        next();
    }

    private final BluetoothGattCallback gattCb = new BluetoothGattCallback() {
        @Override
        public void onConnectionStateChange(BluetoothGatt g, int status, int state) {
            if (state == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                h.postDelayed(() -> { try { if (!g.requestMtu(185)) g.discoverServices(); } catch (Exception e) { g.discoverServices(); } }, 300);
            } else {
                boolean was = connected;
                h.post(MainActivity.this::closeGatt);
                try { g.close(); } catch (Exception ignored) {}
                JSONObject o = new JSONObject();
                try { o.put("err", "Status " + status); } catch (Exception ignored) {}
                js("window.onConn&&onConn(" + q(was ? "off" : "fail") + "," + o + ")");
            }
        }

        @Override public void onMtuChanged(BluetoothGatt g, int mtu, int status) { g.discoverServices(); }

        @Override
        public void onServicesDiscovered(BluetoothGatt g, int status) {
            if (status != BluetoothGatt.GATT_SUCCESS) { js("window.onConn&&onConn('fail',{err:'Dienste nicht gefunden'})"); return; }
            JSONArray chars = new JSONArray();
            JSONArray notify = new JSONArray();
            List<BluetoothGattCharacteristic> notifs = new ArrayList<>();
            BluetoothGattCharacteristic pick = null, generic = null;
            int pickRank = 99;
            for (BluetoothGattService sv : g.getServices()) {
                String ss = shortU(sv.getUuid());
                boolean std = ss.equals("1800") || ss.equals("1801") || ss.equals("180a");
                for (BluetoothGattCharacteristic c : sv.getCharacteristics()) {
                    int p = c.getProperties();
                    String cs = shortU(c.getUuid());
                    StringBuilder ps = new StringBuilder();
                    if ((p & BluetoothGattCharacteristic.PROPERTY_READ) != 0) ps.append("r");
                    if ((p & BluetoothGattCharacteristic.PROPERTY_WRITE) != 0) ps.append("w");
                    if ((p & BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0) ps.append("wn");
                    if ((p & BluetoothGattCharacteristic.PROPERTY_NOTIFY) != 0) ps.append("n");
                    if ((p & BluetoothGattCharacteristic.PROPERTY_INDICATE) != 0) ps.append("i");
                    try { chars.put(new JSONObject().put("s", ss).put("u", c.getUuid().toString()).put("p", ps.toString())); } catch (Exception ignored) {}
                    boolean canW = (p & (BluetoothGattCharacteristic.PROPERTY_WRITE | BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE)) != 0;
                    if (canW && !wantWrite.isEmpty() && c.getUuid().toString().equalsIgnoreCase(wantWrite)) { pick = c; pickRank = -1; }
                    if (canW && pickRank >= 0) {
                        for (int k = 0; k < KNOWN.length; k++)
                            if (KNOWN[k][0].equals(ss) && KNOWN[k][1].equals(cs) && k < pickRank) { pick = c; pickRank = k; }
                        if (generic == null && !std && !ss.equals("180f")) generic = c;
                    }
                    if ((p & (BluetoothGattCharacteristic.PROPERTY_NOTIFY | BluetoothGattCharacteristic.PROPERTY_INDICATE)) != 0 && !std) {
                        notifs.add(c); notify.put(c.getUuid().toString());
                    }
                }
            }
            writeCh = pick != null ? pick : generic;
            for (BluetoothGattCharacteristic c : notifs) enqueue(() -> enableNotify(g, c));
            BluetoothGattService bs = g.getService(BATT_S);
            if (bs != null && bs.getCharacteristic(BATT_C) != null) enqueue(() -> { if (!g.readCharacteristic(bs.getCharacteristic(BATT_C))) done(); });
            connected = true;
            JSONObject o = new JSONObject();
            try {
                BluetoothDevice d = g.getDevice();
                o.put("name", d.getName() == null ? "" : d.getName());
                o.put("addr", d.getAddress());
                o.put("write", writeCh == null ? "" : writeCh.getUuid().toString());
                o.put("notify", notify);
                o.put("chars", chars);
            } catch (Exception ignored) {}
            final String info = o.toString();
            enqueue(() -> { js("window.onConn&&onConn('on'," + info + ")"); done(); });
        }

        @Override public void onDescriptorWrite(BluetoothGatt g, BluetoothGattDescriptor d, int status) { done(); }

        @Override public void onCharacteristicWrite(BluetoothGatt g, BluetoothGattCharacteristic c, int status) {
            if (status != BluetoothGatt.GATT_SUCCESS) js("window.onTxErr&&onTxErr(" + q("Status " + status) + ")");
            done();
        }

        @Override public void onCharacteristicRead(BluetoothGatt g, BluetoothGattCharacteristic c, byte[] v, int status) {
            if (BATT_C.equals(c.getUuid()) && v != null && v.length > 0) js("window.onBattery&&onBattery(" + (v[0] & 255) + ")");
            done();
        }

        @SuppressWarnings("deprecation")
        @Override public void onCharacteristicRead(BluetoothGatt g, BluetoothGattCharacteristic c, int status) {
            if (Build.VERSION.SDK_INT < 33) onCharacteristicRead(g, c, c.getValue(), status);
        }

        @Override public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c, byte[] v) {
            if (BATT_C.equals(c.getUuid()) && v.length > 0) { js("window.onBattery&&onBattery(" + (v[0] & 255) + ")"); return; }
            js("window.onRx&&onRx(" + q(hex(v)) + "," + q(c.getUuid().toString()) + ")");
        }

        @SuppressWarnings("deprecation")
        @Override public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c) {
            if (Build.VERSION.SDK_INT < 33) onCharacteristicChanged(g, c, c.getValue());
        }
    };

    @SuppressWarnings("deprecation")
    private void enableNotify(BluetoothGatt g, BluetoothGattCharacteristic c) {
        g.setCharacteristicNotification(c, true);
        BluetoothGattDescriptor d = c.getDescriptor(CCCD);
        if (d == null) { done(); return; }
        byte[] val = (c.getProperties() & BluetoothGattCharacteristic.PROPERTY_NOTIFY) != 0
                ? BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE : BluetoothGattDescriptor.ENABLE_INDICATION_VALUE;
        boolean ok;
        if (Build.VERSION.SDK_INT >= 33) ok = g.writeDescriptor(d, val) == BluetoothGatt.GATT_SUCCESS;
        else { d.setValue(val); ok = g.writeDescriptor(d); }
        if (!ok) done();
    }

    @SuppressWarnings("deprecation")
    private void writeNow(byte[] data) {
        BluetoothGatt g = gatt; BluetoothGattCharacteristic c = writeCh;
        if (g == null || c == null) { done(); return; }
        int type = (c.getProperties() & BluetoothGattCharacteristic.PROPERTY_WRITE) != 0
                ? BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT : BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE;
        boolean ok;
        if (Build.VERSION.SDK_INT >= 33) ok = g.writeCharacteristic(c, data, type) == BluetoothGatt.GATT_SUCCESS;
        else { c.setWriteType(type); c.setValue(data); ok = g.writeCharacteristic(c); }
        if (!ok) { js("window.onTxErr&&onTxErr('Kanal beschäftigt')"); done(); }
        else if (type == BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE) h.postDelayed(this::done, 40);
    }

    // ------------------------------------------------------------------ Bridge
    private class Bridge {
        @JavascriptInterface public String version() {
            try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception e) { return "?"; }
        }

        @SuppressWarnings("deprecation")
        @JavascriptInterface public int versionCode() {
            try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionCode; } catch (Exception e) { return 0; }
        }

        @JavascriptInterface public String deviceInfo() {
            return "Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ") · " + Build.MANUFACTURER + " " + Build.MODEL;
        }

        @JavascriptInterface public String updatedTo() {
            String v = getSharedPreferences("lw", MODE_PRIVATE).getString("updatedTo", "");
            getSharedPreferences("lw", MODE_PRIVATE).edit().remove("updatedTo").apply();
            return v;
        }

        /* Berechtigungen */
        @JavascriptInterface public boolean btAllowed() { return btAllowedNow(); }
        @JavascriptInterface public void requestBt() { h.post(() -> requestPermissions(btPerms(), REQ_PERM)); }
        @JavascriptInterface public void requestAll() {
            ArrayList<String> l = new ArrayList<>();
            for (String p : btPerms()) l.add(p);
            if (Build.VERSION.SDK_INT >= 33) l.add(Manifest.permission.POST_NOTIFICATIONS);
            h.post(() -> requestPermissions(l.toArray(new String[0]), REQ_PERM));
        }
        @JavascriptInterface public boolean btOn() { return bt != null && bt.isEnabled(); }
        @JavascriptInterface public void enableBt() {
            try { startActivity(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE)); }
            catch (Exception e) { try { startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS)); } catch (Exception ignored) {} }
        }
        @JavascriptInterface public boolean notifAllowed() {
            return Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
        }
        @JavascriptInterface public void requestNotif() {
            if (Build.VERSION.SDK_INT >= 33) h.post(() -> requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_PERM));
        }

        /* Suchen */
        @JavascriptInterface public void scan(int sec) {
            h.post(() -> {
                if (bt == null || !bt.isEnabled() || !btAllowedNow()) { js("window.onScanEnd&&onScanEnd()"); return; }
                stopScanNow();
                scanner = bt.getBluetoothLeScanner();
                if (scanner == null) { js("window.onScanEnd&&onScanEnd()"); return; }
                scanCb = new ScanCallback() {
                    @Override public void onScanResult(int type, ScanResult r) {
                        try {
                            JSONObject o = new JSONObject();
                            String n = r.getScanRecord() != null && r.getScanRecord().getDeviceName() != null ? r.getScanRecord().getDeviceName() : r.getDevice().getName();
                            o.put("a", r.getDevice().getAddress());
                            o.put("n", n == null ? "" : n);
                            o.put("r", r.getRssi());
                            JSONArray u = new JSONArray();
                            if (r.getScanRecord() != null && r.getScanRecord().getServiceUuids() != null)
                                for (ParcelUuid p : r.getScanRecord().getServiceUuids()) u.put(p.getUuid().toString());
                            o.put("u", u);
                            js("window.onScan&&onScan(" + o + ")");
                        } catch (Exception ignored) {}
                    }
                };
                ScanSettings st = new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build();
                try { scanner.startScan(null, st, scanCb); } catch (Exception e) { js("window.onScanEnd&&onScanEnd()"); return; }
                h.postDelayed(() -> { stopScanNow(); js("window.onScanEnd&&onScanEnd()"); }, Math.max(4, sec) * 1000L);
            });
        }

        @JavascriptInterface public void stopScan() { h.post(MainActivity.this::stopScanNow); }

        /* Verbinden */
        @JavascriptInterface public void connect(String addr, String write) {
            wantWrite = write == null ? "" : write;
            h.post(() -> {
                stopScanNow();
                closeGatt();
                try {
                    BluetoothDevice d = bt.getRemoteDevice(addr);
                    gatt = d.connectGatt(MainActivity.this, false, gattCb, BluetoothDevice.TRANSPORT_LE);
                } catch (Exception e) {
                    js("window.onConn&&onConn('fail'," + new JSONObject() + ")");
                }
            });
        }

        @JavascriptInterface public void disconnect() { h.post(MainActivity.this::closeGatt); }

        @JavascriptInterface public void setWriteChar(String u) {
            wantWrite = u == null ? "" : u;
            BluetoothGatt g = gatt;
            if (g == null || wantWrite.isEmpty()) return;
            for (BluetoothGattService sv : g.getServices())
                for (BluetoothGattCharacteristic c : sv.getCharacteristics())
                    if (c.getUuid().toString().equalsIgnoreCase(wantWrite)) writeCh = c;
        }

        @JavascriptInterface public boolean write(String hx) {
            if (!connected || gatt == null || writeCh == null) return false;
            final byte[] data = unhex(hx);
            if (data.length == 0) return false;
            enqueue(() -> writeNow(data));
            return true;
        }

        /* Tasten */
        @JavascriptInterface public void keyBind(String json, boolean learn) {
            try {
                JSONArray a = new JSONArray(json);
                synchronized (boundKeys) { boundKeys.clear(); for (int i = 0; i < a.length(); i++) boundKeys.add(a.getInt(i)); }
            } catch (Exception ignored) {}
            learnKeys = learn;
        }

        /* Musiksteuerung: Medientasten an die laufende Musik-App, Lautstärke des Medienkanals */
        /* Musiktitel über die aktiven Mediensitzungen (braucht Benachrichtigungszugriff) */
        private android.media.session.MediaController musCtl() {
            if (!musicAccess()) return null;
            try {
                android.media.session.MediaSessionManager msm = (android.media.session.MediaSessionManager) getSystemService(MEDIA_SESSION_SERVICE);
                java.util.List<android.media.session.MediaController> l = msm.getActiveSessions(new android.content.ComponentName(MainActivity.this, MusicListener.class));
                if (l == null || l.isEmpty()) return null;
                for (android.media.session.MediaController c : l) {
                    android.media.session.PlaybackState st = c.getPlaybackState();
                    if (st != null && st.getState() == android.media.session.PlaybackState.STATE_PLAYING) return c;
                }
                return l.get(0);
            } catch (Exception e) { return null; }
        }
        @JavascriptInterface public boolean hasGrav() { return true; }
        @JavascriptInterface public void grav(boolean on) { gravOn = on; h.post(() -> gravRegister(on)); }
        @JavascriptInterface public boolean musicAccess() {
            String en = android.provider.Settings.Secure.getString(getContentResolver(), "enabled_notification_listeners");
            return en != null && en.contains(getPackageName());
        }
        @JavascriptInterface public void openMusicAccess() {
            h.post(() -> {
                try {
                    Intent i;
                    if (Build.VERSION.SDK_INT >= 30) {
                        i = new Intent(android.provider.Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS);
                        i.putExtra(android.provider.Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, new android.content.ComponentName(MainActivity.this, MusicListener.class).flattenToString());
                    } else i = new Intent(android.provider.Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
                    startActivity(i);
                } catch (Exception e) {
                    try { startActivity(new Intent(android.provider.Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)); } catch (Exception e2) {}
                }
            });
        }
        @JavascriptInterface public void openAppInfo() {
            h.post(() -> { try { startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.parse("package:" + getPackageName()))); } catch (Exception e) {} });
        }
        @JavascriptInterface public String musicInfo() {
            android.media.session.MediaController c = musCtl();
            if (c == null) return "";
            try {
                org.json.JSONObject o = new org.json.JSONObject();
                android.media.MediaMetadata md = c.getMetadata();
                if (md != null) {
                    CharSequence t = md.getText(android.media.MediaMetadata.METADATA_KEY_TITLE);
                    CharSequence a = md.getText(android.media.MediaMetadata.METADATA_KEY_ARTIST);
                    if (a == null) a = md.getText(android.media.MediaMetadata.METADATA_KEY_ALBUM_ARTIST);
                    o.put("t", t == null ? "" : t.toString()); o.put("a", a == null ? "" : a.toString());
                }
                String pkg = c.getPackageName(); String app = pkg;
                try { app = getPackageManager().getApplicationLabel(getPackageManager().getApplicationInfo(pkg, 0)).toString(); } catch (Exception e) {}
                o.put("app", app);
                android.media.session.PlaybackState st = c.getPlaybackState();
                o.put("play", st != null && st.getState() == android.media.session.PlaybackState.STATE_PLAYING);
                return o.toString();
            } catch (Exception e) { return ""; }
        }

        @JavascriptInterface public int media(String cmd) {
            android.media.AudioManager am = (android.media.AudioManager) getSystemService(AUDIO_SERVICE);
            if (am == null) return -1;
            try {
                android.media.session.MediaController mc = ("toggle".equals(cmd) || "next".equals(cmd) || "prev".equals(cmd)) ? musCtl() : null;
                if (mc != null) {
                    android.media.session.MediaController.TransportControls tc = mc.getTransportControls();
                    android.media.session.PlaybackState st = mc.getPlaybackState();
                    if ("next".equals(cmd)) tc.skipToNext();
                    else if ("prev".equals(cmd)) tc.skipToPrevious();
                    else if (st != null && st.getState() == android.media.session.PlaybackState.STATE_PLAYING) tc.pause(); else tc.play();
                    cmd = "";
                }
                int code = 0;
                if ("toggle".equals(cmd)) code = KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE;
                else if ("next".equals(cmd)) code = KeyEvent.KEYCODE_MEDIA_NEXT;
                else if ("prev".equals(cmd)) code = KeyEvent.KEYCODE_MEDIA_PREVIOUS;
                else if ("volUp".equals(cmd)) am.adjustStreamVolume(android.media.AudioManager.STREAM_MUSIC, android.media.AudioManager.ADJUST_RAISE, 0);
                else if ("volDown".equals(cmd)) am.adjustStreamVolume(android.media.AudioManager.STREAM_MUSIC, android.media.AudioManager.ADJUST_LOWER, 0);
                if (code != 0) {
                    am.dispatchMediaKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, code));
                    am.dispatchMediaKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, code));
                }
                int max = am.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC);
                return max > 0 ? Math.round(am.getStreamVolume(android.media.AudioManager.STREAM_MUSIC) * 100f / max) : -1;
            } catch (Exception e) { return -1; }
        }
        @JavascriptInterface public boolean musicActive() {
            android.media.AudioManager am = (android.media.AudioManager) getSystemService(AUDIO_SERVICE);
            return am != null && am.isMusicActive();
        }

        @JavascriptInterface public void keepScreen(boolean on) {
            h.post(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

        @JavascriptInterface public void timer(long ms) {
            h.removeCallbacks(timerRun);
            if (ms > 0) h.postDelayed(timerRun, ms);
        }


        /* ---------- Dateien (Messprojekte) – atomar mit Sicherungskopie ---------- */
        @JavascriptInterface public boolean fsWrite(String name, String text) {
            if (!safeName(name)) return false;
            try {
                File dir = dataDir(), f = new File(dir, name), tmp = new File(dir, name + ".tmp"), bak = new File(dir, name + ".bak");
                try (FileOutputStream out = new FileOutputStream(tmp)) { out.write(text.getBytes("UTF-8")); out.getFD().sync(); }
                if (f.exists()) { if (bak.exists()) bak.delete(); if (!f.renameTo(bak)) return false; }
                if (!tmp.renameTo(f)) { if (bak.exists()) bak.renameTo(f); return false; }
                return true;
            } catch (Exception e) { return false; }
        }
        @JavascriptInterface public String fsRead(String name) {
            if (!safeName(name)) return "";
            for (String n : new String[]{name, name + ".bak"}) {
                File f = new File(dataDir(), n);
                if (!f.exists()) continue;
                try (FileInputStream in = new FileInputStream(f)) {
                    byte[] b = new byte[(int) f.length()]; int o = 0, r;
                    while (o < b.length && (r = in.read(b, o, b.length - o)) > 0) o += r;
                    return new String(b, 0, o, "UTF-8");
                } catch (Exception ignored) {}
            }
            return "";
        }
        @JavascriptInterface public String fsList() {
            JSONArray a = new JSONArray();
            File[] fs = dataDir().listFiles();
            if (fs != null) for (File f : fs) if (f.getName().endsWith(".json")) a.put(f.getName());
            return a.toString();
        }
        @JavascriptInterface public boolean fsDelete(String name) {
            if (!safeName(name)) return false;
            new File(dataDir(), name + ".bak").delete();
            return new File(dataDir(), name).delete();
        }
        /* Android-Dateidialog: öffnen / speichern unter */
        @JavascriptInterface public void openDoc(String mime) {
            h.post(() -> {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(mime == null || mime.isEmpty() ? "*/*" : mime);
                try { startActivityForResult(i, REQ_OPEN); } catch (Exception e) { js("window.onDocOpened&&onDocOpened('',null,'Kein Dateimanager')"); }
            });
        }
        @JavascriptInterface public void saveDoc(String name, String mime, String data, boolean b64) {
            try { pendingSave = decodeData(data, b64); } catch (Exception e) { js("window.onDocSaved&&onDocSaved(false)"); return; }
            h.post(() -> {
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(mime).putExtra(Intent.EXTRA_TITLE, name);
                try { startActivityForResult(i, REQ_SAVE); } catch (Exception e) { js("window.onDocSaved&&onDocSaved(false)"); }
            });
        }
        /* Dateien teilen (z. B. an ChatGPT oder Claude): [{name,mime,data,b64}] */
        @JavascriptInterface public boolean shareFiles(String title, String json) {
            try {
                JSONArray a = new JSONArray(json);
                File dir = new File(getCacheDir(), "share"); dir.mkdirs();
                File[] old = dir.listFiles(); if (old != null) for (File f : old) f.delete();
                ArrayList<Uri> uris = new ArrayList<>();
                String mimeAll = null;
                for (int k = 0; k < a.length(); k++) {
                    JSONObject o = a.getJSONObject(k);
                    String n = o.getString("name");
                    if (!safeName(n)) continue;
                    try (FileOutputStream out = new FileOutputStream(new File(dir, n))) { out.write(decodeData(o.getString("data"), o.optBoolean("b64"))); }
                    uris.add(Uri.parse("content://" + getPackageName() + ".share/" + n));
                    String m = o.optString("mime", "*/*");
                    mimeAll = mimeAll == null ? m : (mimeAll.equals(m) ? m : "*/*");
                }
                if (uris.isEmpty()) return false;
                Intent i;
                if (uris.size() == 1) { i = new Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, uris.get(0)); }
                else { i = new Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris); }
                i.setType(mimeAll);
                i.putExtra(Intent.EXTRA_SUBJECT, title);
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                final Intent ch = Intent.createChooser(i, title);
                h.post(() -> startActivity(ch));
                return true;
            } catch (Exception e) { return false; }
        }

        /* Allgemein */
        @JavascriptInterface public void openUrl(String u) { openUrlNow(u); }

        @JavascriptInterface public void share(String title, String text) {
            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType("text/plain");
            i.putExtra(Intent.EXTRA_SUBJECT, title);
            i.putExtra(Intent.EXTRA_TEXT, text);
            startActivity(Intent.createChooser(i, title));
        }

        @JavascriptInterface public boolean canOverlay() { return Settings.canDrawOverlays(MainActivity.this); }

        @JavascriptInterface public void allowOverlay() {
            try { startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName()))); } catch (Exception ignored) {}
        }

        @JavascriptInterface public boolean canInstall() { return getPackageManager().canRequestPackageInstalls(); }

        @JavascriptInterface public void allowInstall() {
            try { startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()))); } catch (Exception ignored) {}
        }

        @JavascriptInterface public void installUpdate(final String url, final long size, final String sha) {
            new Thread(() -> {
                try {
                    File f = new File(getCacheDir(), "update.apk");
                    HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                    c.setInstanceFollowRedirects(true);
                    c.setConnectTimeout(10000);
                    c.setReadTimeout(30000);
                    int code = c.getResponseCode();
                    if (code >= 300 && code < 400) c = (HttpURLConnection) new URL(c.getHeaderField("Location")).openConnection();
                    long total = c.getContentLengthLong();
                    if (total <= 0) total = size;
                    long dn = 0;
                    int last = -1;
                    MessageDigest md = MessageDigest.getInstance("SHA-256");
                    try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(f)) {
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = in.read(buf)) > 0) {
                            out.write(buf, 0, n); md.update(buf, 0, n);
                            dn += n;
                            if (total > 0) {
                                int pc = (int) Math.min(100, dn * 100 / total);
                                if (pc != last) { last = pc; js("window.onUpdProgress&&onUpdProgress(" + pc + ")"); }
                            }
                        }
                    }
                    if (size > 0 && f.length() != size) throw new Exception("Download unvollständig");
                    if (sha != null && !sha.isEmpty() && !hex(md.digest()).equalsIgnoreCase(sha)) throw new Exception("Prüfsumme stimmt nicht");
                    PackageInstaller pi = getPackageManager().getPackageInstaller();
                    PackageInstaller.SessionParams sp = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                    if (Build.VERSION.SDK_INT >= 31) sp.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
                    int id = pi.createSession(sp);
                    try (PackageInstaller.Session s = pi.openSession(id)) {
                        try (InputStream in = new FileInputStream(f); OutputStream out = s.openWrite("laserwerk.apk", 0, f.length())) {
                            byte[] buf = new byte[16384];
                            int n;
                            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                            s.fsync(out);
                        }
                        PendingIntent pend = PendingIntent.getBroadcast(MainActivity.this, id,
                                new Intent(MainActivity.this, InstallReceiver.class),
                                PendingIntent.FLAG_MUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
                        js("window.onUpdProgress&&onUpdProgress(101)");
                        s.commit(pend.getIntentSender());
                    }
                } catch (Exception e) {
                    js("window.onUpdError&&onUpdError(" + q(String.valueOf(e.getMessage())) + ")");
                }
            }).start();
        }
    }
}
