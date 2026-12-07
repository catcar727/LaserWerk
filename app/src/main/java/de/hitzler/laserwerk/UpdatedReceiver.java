package de.hitzler.laserwerk;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.provider.Settings;

/** Nach einem Update: App automatisch öffnen (mit „Über anderen Apps“) oder Hinweis zum Öffnen zeigen. */
public class UpdatedReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent intent) {
        if (!Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) return;
        String v = "";
        try { v = c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName; } catch (Exception ignored) {}
        c.getSharedPreferences("lw", Context.MODE_PRIVATE).edit().putString("updatedTo", v).apply();
        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (Settings.canDrawOverlays(c)) {
            try { c.startActivity(open); return; } catch (Exception ignored) {}
        }
        try {
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            nm.createNotificationChannel(new NotificationChannel("upd", "Updates", NotificationManager.IMPORTANCE_HIGH));
            PendingIntent pi = PendingIntent.getActivity(c, 1, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            Notification n = new Notification.Builder(c, "upd")
                    .setSmallIcon(R.drawable.ic_stat)
                    .setContentTitle("LaserWerk " + v + " ist installiert")
                    .setContentText("Tippen zum Öffnen")
                    .setContentIntent(pi).setAutoCancel(true).build();
            nm.notify(7, n);
        } catch (Exception ignored) {}
    }
}
