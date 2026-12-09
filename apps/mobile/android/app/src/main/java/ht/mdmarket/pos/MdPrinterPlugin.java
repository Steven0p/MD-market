package ht.mdmarket.pos;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothClass;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.Key;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Receipt printers for the Android app (SPEC §6.10, §14). The web app builds the ESC/POS bytes
 * (apps/client/src/lib/escpos.ts) and calls this plugin through window.Capacitor.nativePromise
 * (apps/client/src/lib/native.ts):
 *
 *   printRaw({ kind: 'network', host, port, data })   TCP, port 9100 (Ethernet / Wi-Fi printer)
 *   printRaw({ kind: 'bluetooth', address, data })     Bluetooth Classic SPP (paired printer)
 *   listBluetooth()  -> { devices: [{ name, address, printer }] }
 *   shareFile({ name, mime, data })                     report exports, receipt PDF: Android "Share" sheet
 *   shareText({ text, title })                          receipt as a message: Android "Share" sheet
 *   openUrl({ url })                                    WhatsApp link (wa.me / api.whatsapp.com only)
 *   protectKey({ key }) -> { wrapped, store }           local data protection (SPEC §10.1): the web app's
 *   unprotectKey({ wrapped }) -> { key }                vault key, wrapped by an Android Keystore AES key
 *
 * data is base64. Error codes match PrinterError in printers.ts where they overlap.
 */
@CapacitorPlugin(
    name = "MdPrinter",
    permissions = { @Permission(alias = MdPrinterPlugin.BLUETOOTH, strings = { Manifest.permission.BLUETOOTH_CONNECT }) }
)
public class MdPrinterPlugin extends Plugin {

    static final String BLUETOOTH = "bluetooth";

    private static final UUID SPP = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private static final int MAX_BYTES = 1024 * 1024;
    private static final int TIMEOUT_MS = 7000;
    /** Cheap Bluetooth printers have small buffers: send in pieces and give them time to drain. */
    private static final int BT_CHUNK = 512;

    /** One job at a time, off the main thread (network I/O is not allowed there). */
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    @Override
    protected void handleOnDestroy() {
        worker.shutdownNow();
    }

    // ---------------------------------------------------------------- printRaw

    @PluginMethod
    public void printRaw(PluginCall call) {
        String kind = call.getString("kind", "");
        if ("bluetooth".equals(kind) && needsBluetoothPermission()) {
            requestPermissionForAlias(BLUETOOTH, call, "afterBluetoothPermission");
            return;
        }
        final byte[] data;
        try {
            data = decode(call.getString("data"));
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage(), "BAD_DATA");
            return;
        }
        switch (kind) {
            case "network": {
                String host = call.getString("host", "").trim();
                int port = call.getInt("port", 9100);
                if (host.isEmpty() || port < 1 || port > 65535) {
                    call.reject("Adrès enprimant lan pa bon", "NOT_CONFIGURED");
                    return;
                }
                worker.execute(() -> {
                    try {
                        sendTcp(host, port, data);
                        call.resolve();
                    } catch (IOException e) {
                        call.reject("Enprimant " + host + ":" + port + " pa reponn (" + e.getMessage() + ")", "SEND_FAILED", e);
                    }
                });
                return;
            }
            case "bluetooth": {
                String address = call.getString("address", "").toUpperCase(java.util.Locale.ROOT);
                if (!BluetoothAdapter.checkBluetoothAddress(address)) {
                    call.reject("Adrès Bluetooth la pa bon", "NOT_CONFIGURED");
                    return;
                }
                BluetoothAdapter adapter = adapter();
                if (adapter == null) {
                    call.reject("Aparèy sa a pa gen Bluetooth", "NOT_SUPPORTED");
                    return;
                }
                if (!adapter.isEnabled()) {
                    call.reject("Bluetooth fèmen: limen l", "BLUETOOTH_OFF");
                    return;
                }
                worker.execute(() -> {
                    try {
                        sendBluetooth(adapter, address, data);
                        call.resolve();
                    } catch (IOException | SecurityException e) {
                        call.reject("Enprimant Bluetooth " + address + " pa reponn (" + e.getMessage() + ")", "SEND_FAILED", e);
                    }
                });
                return;
            }
            default:
                call.reject("Kalite enprimant sa a pa disponib sou Android: " + kind, "NOT_SUPPORTED");
        }
    }

    private static byte[] decode(String base64) {
        if (base64 == null || base64.isEmpty()) throw new IllegalArgumentException("Pa gen done pou enprime");
        byte[] data = Base64.decode(base64, Base64.DEFAULT);
        if (data.length == 0 || data.length > MAX_BYTES) throw new IllegalArgumentException("Tikè a twò gwo");
        return data;
    }

    private static void sendTcp(String host, int port, byte[] data) throws IOException {
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(host, port), TIMEOUT_MS);
            socket.setSoTimeout(TIMEOUT_MS);
            OutputStream out = socket.getOutputStream();
            out.write(data);
            out.flush();
            socket.shutdownOutput();
        }
    }

    @SuppressLint("MissingPermission") // checked in printRaw (needsBluetoothPermission)
    private static void sendBluetooth(BluetoothAdapter adapter, String address, byte[] data) throws IOException {
        BluetoothDevice device = adapter.getRemoteDevice(address);
        BluetoothSocket socket = null;
        try {
            try {
                socket = device.createRfcommSocketToServiceRecord(SPP);
                socket.connect();
            } catch (IOException secureFailed) {
                // Many printers only accept an unauthenticated RFCOMM link.
                closeQuietly(socket);
                socket = device.createInsecureRfcommSocketToServiceRecord(SPP);
                socket.connect();
            }
            OutputStream out = socket.getOutputStream();
            for (int i = 0; i < data.length; i += BT_CHUNK) {
                out.write(data, i, Math.min(BT_CHUNK, data.length - i));
                out.flush();
                sleep(15);
            }
            // Closing right away can drop the end of the ticket (cut, drawer) on some models.
            sleep(400);
        } finally {
            closeQuietly(socket);
        }
    }

    private static void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private static void closeQuietly(BluetoothSocket socket) {
        if (socket == null) return;
        try {
            socket.close();
        } catch (IOException ignored) {
            // nothing to do
        }
    }

    // ---------------------------------------------------------------- listBluetooth

    @PluginMethod
    @SuppressLint("MissingPermission") // checked just below
    public void listBluetooth(PluginCall call) {
        if (needsBluetoothPermission()) {
            requestPermissionForAlias(BLUETOOTH, call, "afterBluetoothPermission");
            return;
        }
        BluetoothAdapter adapter = adapter();
        if (adapter == null) {
            call.reject("Aparèy sa a pa gen Bluetooth", "NOT_SUPPORTED");
            return;
        }
        if (!adapter.isEnabled()) {
            call.reject("Bluetooth fèmen: limen l", "BLUETOOTH_OFF");
            return;
        }
        Set<BluetoothDevice> bonded = adapter.getBondedDevices();
        List<JSObject> printers = new ArrayList<>();
        List<JSObject> others = new ArrayList<>();
        if (bonded != null) {
            for (BluetoothDevice d : bonded) {
                BluetoothClass cls = d.getBluetoothClass();
                boolean printer = cls != null && cls.getMajorDeviceClass() == BluetoothClass.Device.Major.IMAGING;
                JSObject o = new JSObject();
                o.put("name", d.getName() == null ? d.getAddress() : d.getName());
                o.put("address", d.getAddress());
                o.put("printer", printer);
                (printer ? printers : others).add(o);
            }
        }
        JSArray devices = new JSArray();
        for (JSObject o : printers) devices.put(o);
        for (JSObject o : others) devices.put(o);
        JSObject result = new JSObject();
        result.put("devices", devices);
        call.resolve(result);
    }

    // ---------------------------------------------------------------- permissions

    private boolean needsBluetoothPermission() {
        // BLUETOOTH_CONNECT exists from Android 12; before that BLUETOOTH (install-time) is enough.
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && getPermissionState(BLUETOOTH) != PermissionState.GRANTED;
    }

    @PermissionCallback
    private void afterBluetoothPermission(PluginCall call) {
        if (getPermissionState(BLUETOOTH) != PermissionState.GRANTED) {
            call.reject("Aplikasyon an pa gen dwa itilize Bluetooth (Paramèt > Aplikasyon > MD Market POS > Otorizasyon)", "PERMISSION_DENIED");
            return;
        }
        if ("listBluetooth".equals(call.getMethodName())) listBluetooth(call);
        else printRaw(call);
    }

    private BluetoothAdapter adapter() {
        BluetoothManager manager = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        return manager == null ? null : manager.getAdapter();
    }

    // ---------------------------------------------------------------- shareFile

    /** A WebView cannot download a blob: the export is written to the cache and handed to "Share". */
    @PluginMethod
    public void shareFile(PluginCall call) {
        String name = safeName(call.getString("name", "ekspò"));
        String mime = call.getString("mime", "application/octet-stream");
        final byte[] data;
        try {
            String b64 = call.getString("data");
            if (b64 == null) throw new IllegalArgumentException("Pa gen done");
            data = Base64.decode(b64, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage(), "BAD_DATA");
            return;
        }
        worker.execute(() -> {
            try {
                File dir = new File(getContext().getCacheDir(), "exports");
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("cannot create " + dir);
                File[] old = dir.listFiles();
                if (old != null) for (File f : old) if (System.currentTimeMillis() - f.lastModified() > 86_400_000L) f.delete();
                File file = new File(dir, name);
                try (FileOutputStream out = new FileOutputStream(file)) {
                    out.write(data);
                }
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType(mime);
                send.putExtra(Intent.EXTRA_STREAM, uri);
                send.putExtra(Intent.EXTRA_TITLE, name);
                send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                Intent chooser = Intent.createChooser(send, name);
                chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                getActivity().runOnUiThread(() -> {
                    try {
                        getActivity().startActivity(chooser);
                        call.resolve();
                    } catch (RuntimeException e) {
                        call.reject("Pa ka pataje fichye a: " + e.getMessage(), "SHARE_FAILED", e);
                    }
                });
            } catch (IOException | IllegalArgumentException e) {
                call.reject("Pa ka anrejistre fichye a: " + e.getMessage(), "SHARE_FAILED", e);
            }
        });
    }

    // ---------------------------------------------------------------- shareText / openUrl

    /** A receipt sent by message: the user picks WhatsApp, SMS, e-mail… in the "Share" sheet. */
    @PluginMethod
    public void shareText(PluginCall call) {
        String text = call.getString("text", "");
        String title = call.getString("title", "");
        if (text.isEmpty() || text.length() > 20_000) {
            call.reject("Pa gen tèks pou pataje", "BAD_DATA");
            return;
        }
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType("text/plain");
        send.putExtra(Intent.EXTRA_TEXT, text);
        if (!title.isEmpty()) send.putExtra(Intent.EXTRA_SUBJECT, title);
        Intent chooser = Intent.createChooser(send, title.isEmpty() ? null : title);
        getActivity().runOnUiThread(() -> {
            try {
                getActivity().startActivity(chooser);
                call.resolve();
            } catch (RuntimeException e) {
                call.reject("Pa ka pataje tèks la: " + e.getMessage(), "SHARE_FAILED", e);
            }
        });
    }

    /** Opens a WhatsApp chat link in WhatsApp (or the browser). Other addresses are refused. */
    @PluginMethod
    public void openUrl(PluginCall call) {
        Uri uri = Uri.parse(call.getString("url", ""));
        String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(java.util.Locale.ROOT);
        if (!"https".equals(uri.getScheme()) || !("wa.me".equals(host) || "api.whatsapp.com".equals(host))) {
            call.reject("Adrès sa a pa otorize", "NOT_SUPPORTED");
            return;
        }
        Intent view = new Intent(Intent.ACTION_VIEW, uri);
        view.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getActivity().runOnUiThread(() -> {
            try {
                getActivity().startActivity(view);
                call.resolve();
            } catch (ActivityNotFoundException e) {
                call.reject("Pa gen aplikasyon pou louvri lyen sa a (WhatsApp, navigatè)", "NO_APP", e);
            }
        });
    }

    // ---------------------------------------------------------------- vault key (SPEC §10.1)

    private static final String VAULT_ALIAS = "mdmarket-vault";
    private static final int GCM_IV = 12;
    private static final int GCM_TAG_BITS = 128;

    /** Wraps the web app's vault key with a Keystore key that cannot leave the phone. */
    @PluginMethod
    public void protectKey(PluginCall call) {
        String key = call.getString("key", "");
        if (key.isEmpty() || key.length() > 1024) {
            call.reject("Kle a pa valid", "BAD_DATA");
            return;
        }
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, vaultKey(true)); // the Keystore picks the IV
            byte[] iv = cipher.getIV();
            byte[] sealed = cipher.doFinal(key.getBytes(StandardCharsets.UTF_8));
            byte[] out = new byte[iv.length + sealed.length];
            System.arraycopy(iv, 0, out, 0, iv.length);
            System.arraycopy(sealed, 0, out, iv.length, sealed.length);
            JSObject result = new JSObject();
            result.put("wrapped", Base64.encodeToString(out, Base64.NO_WRAP));
            result.put("store", "android_keystore");
            call.resolve(result);
        } catch (GeneralSecurityException | IOException e) {
            call.reject("Keystore Android la pa disponib: " + e.getMessage(), "NO_KEY_STORE", e);
        }
    }

    @PluginMethod
    public void unprotectKey(PluginCall call) {
        byte[] in;
        try {
            in = Base64.decode(call.getString("wrapped", ""), Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            in = null;
        }
        if (in == null || in.length <= GCM_IV + GCM_TAG_BITS / 8) {
            call.reject("Kle a pa valid", "BAD_DATA");
            return;
        }
        try {
            SecretKey keystoreKey = vaultKey(false);
            if (keystoreKey == null) {
                call.reject("Kle Keystore a pa egziste ankò", "KEY_LOST");
                return;
            }
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, keystoreKey, new GCMParameterSpec(GCM_TAG_BITS, in, 0, GCM_IV));
            byte[] plain = cipher.doFinal(in, GCM_IV, in.length - GCM_IV);
            JSObject result = new JSObject();
            result.put("key", new String(plain, StandardCharsets.UTF_8));
            call.resolve(result);
        } catch (GeneralSecurityException | IOException e) {
            call.reject("Pa ka louvri kle a: " + e.getMessage(), "KEY_LOST", e);
        }
    }

    /** The AES-256 Keystore key (hardware-backed when the phone has it); created on first use if asked. */
    private static SecretKey vaultKey(boolean create) throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        Key existing = store.getKey(VAULT_ALIAS, null);
        if (existing instanceof SecretKey) return (SecretKey) existing;
        if (!create) return null;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(
            new KeyGenParameterSpec.Builder(VAULT_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        return generator.generateKey();
    }

    /** Keeps a plain file name: no folders, no control characters. */
    static String safeName(String name) {
        String clean = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        if (clean.isEmpty() || clean.startsWith(".")) clean = "ekspo" + clean;
        return clean.length() > 120 ? clean.substring(clean.length() - 120) : clean;
    }
}
