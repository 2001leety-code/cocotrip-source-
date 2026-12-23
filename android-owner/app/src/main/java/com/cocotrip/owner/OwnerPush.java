package com.cocotrip.owner;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import com.google.android.gms.tasks.Task;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
import java.io.IOException;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Alerts that this app receives and shows itself, so Android files them under CocoTrip Control.
 * The Firebase values are written into the APK at build time (see app/build.gradle). Without them nothing here runs and
 * the app behaves as before: alerts come from Chrome.
 */
final class OwnerPush {
  static final String CHANNEL_ID = "owner_urgent";
  static final String LINK_URL = "https://cocotripkr.com/admin/owner-app";
  static final String HELD_ALERT_URL = "https://cocotripkr.com/api/owner-app-held";
  static final long HELD_ALERT_WAIT_MS = 2000;
  private static final int NOTIFICATION_ID = 1;
  private static final int MAX_TEXT = 300;

  private OwnerPush() {}

  static boolean configured(Context context) {
    return !FirebaseApp.getApps(context).isEmpty();
  }

  private static SharedPreferences store(Context context) {
    return context.getSharedPreferences("owner_push", Context.MODE_PRIVATE);
  }

  static void saveInstallation(Context context, String id) {
    store(context).edit().putString("installation", id).apply();
  }

  static String installation(Context context) {
    return store(context).getString("installation", null);
  }

  /** The server said that it sends alerts to this installation, so the link page is no longer needed. */
  static void markLinked(Context context) {
    store(context).edit().putString("linked", installation(context)).apply();
  }

  static boolean linked(Context context) {
    String id = installation(context);
    return id != null && id.equals(store(context).getString("linked", null));
  }

  /** The owner can switch off the whole app or only this kind of alert in the phone settings. */
  static boolean alertsAllowed(Context context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return true;
    NotificationManager manager = context.getSystemService(NotificationManager.class);
    if (!manager.areNotificationsEnabled()) return false;
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
    NotificationChannel channel = manager.getNotificationChannel(CHANNEL_ID);
    return channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
  }

  /**
   * Registered with Google only while an alert can really show here. Otherwise Google refuses the next alert, and the
   * server sends it through Chrome at once instead of believing that this phone showed it.
   * Null when there is nothing to wait for.
   */
  static Task<Void> sync(Context context) {
    if (!configured(context)) return null;
    if (alertsAllowed(context)) {
      showMissed(context);
      return FirebaseMessaging.getInstance().register(); // OwnerMessagingService.onRegistered gets the ID.
    }
    if (installation(context) == null) return null;
    store(context).edit().remove("linked").apply(); // The link page opens again and says what is switched off.
    return FirebaseMessaging.getInstance().unregister();
  }

  /** An alert reached this phone while its alerts were off, before Google was told to stop. */
  static void markMissed(Context context) {
    store(context).edit().putBoolean("missed", true).apply();
  }

  static void clearMissed(Context context) {
    store(context).edit().remove("missed").apply();
  }

  /**
   * Tells the server that an alert came but could not show, so that it goes out through Chrome instead of counting as
   * shown. Call off the main thread. Two tries, because the server may still be writing down that Google took it.
   */
  static boolean returnHeldAlert(Context context, String tag) {
    return returnHeldAlert(context, tag, HELD_ALERT_URL, HELD_ALERT_WAIT_MS);
  }

  static boolean returnHeldAlert(Context context, String tag, String url, long waitMs) {
    String body = "{\"installationId\":\"" + installation(context) + "\",\"tag\":\"" + tag + "\"}";
    for (int attempt = 0; attempt < 2; attempt++) {
      HttpURLConnection request = null;
      try {
        Thread.sleep(waitMs);
        request = (HttpURLConnection) new URL(url).openConnection();
        request.setConnectTimeout(4000);
        request.setReadTimeout(4000);
        request.setRequestMethod("POST");
        request.setDoOutput(true);
        request.setRequestProperty("Content-Type", "application/json");
        try (OutputStream out = request.getOutputStream()) {
          out.write(body.getBytes(StandardCharsets.UTF_8));
        }
        if (request.getResponseCode() == HttpURLConnection.HTTP_OK) return true;
      } catch (IOException | InterruptedException ignored) {
        // Tried once more; after that the missed-alert notice and Telegram remain.
      } finally {
        if (request != null) request.disconnect();
      }
    }
    return false;
  }

  /** The provider or this phone held back alerts. Say so once instead of losing them silently. */
  private static void showMissed(Context context) {
    if (!store(context).getBoolean("missed", false)) return;
    clearMissed(context);
    show(context, context.getString(R.string.app_name), context.getString(R.string.owner_missed_alerts), "owner-missed");
  }

  /** Same site and login as the app. The ID is in the fragment, which a browser does not send to any server. */
  static Uri linkPage(Context context) {
    String id = installation(context);
    return Uri.parse(LINK_URL).buildUpon()
        .encodedFragment((id == null ? "" : "app=" + Uri.encode(id) + "&") + "alerts=" + (alertsAllowed(context) ? "on" : "off"))
        .build();
  }

  /** The same tag replaces the earlier notification and stays quiet, so one event never rings twice. */
  static void show(Context context, String title, String body, String tag) {
    NotificationManager manager = context.getSystemService(NotificationManager.class);
    Notification.Builder builder;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager.createNotificationChannel(new NotificationChannel(CHANNEL_ID,
          context.getString(R.string.owner_urgent_channel), NotificationManager.IMPORTANCE_HIGH));
      builder = new Notification.Builder(context, CHANNEL_ID);
    } else {
      builder = legacyBuilder(context);
    }
    // Exactly what a tap on the app icon does.
    Intent open = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
    if (open != null) {
      builder.setContentIntent(PendingIntent.getActivity(context, 0, open,
          PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
    }
    String text = cut(body);
    manager.notify(tag, NOTIFICATION_ID, builder
        .setSmallIcon(R.drawable.ic_owner_notification)
        .setContentTitle(cut(title))
        .setContentText(text)
        .setStyle(new Notification.BigTextStyle().bigText(text))
        .setCategory(Notification.CATEGORY_EVENT)
        .setAutoCancel(true)
        .setOnlyAlertOnce(true)
        .setShowWhen(true)
        .build());
  }

  @SuppressWarnings("deprecation") // Android 7.1 and older have no channels.
  private static Notification.Builder legacyBuilder(Context context) {
    return new Notification.Builder(context)
        .setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL);
  }

  private static String cut(String text) {
    return text.length() <= MAX_TEXT ? text : text.substring(0, MAX_TEXT);
  }
}
