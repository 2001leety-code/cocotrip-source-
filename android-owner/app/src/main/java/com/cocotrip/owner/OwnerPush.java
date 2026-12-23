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
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;

/**
 * Alerts that this app receives and shows itself, so Android files them under CocoTrip Control.
 * The Firebase values are written into the APK at build time (see app/build.gradle). Without them nothing here runs and
 * the app behaves as before: alerts come from Chrome.
 */
final class OwnerPush {
  static final String CHANNEL_ID = "owner_urgent";
  static final String LINK_URL = "https://cocotripkr.com/admin/owner-app";
  static String answerUrl = "https://cocotripkr.com/api/owner-app-answer"; // Changed only by tests.
  static long answerWaitMs = 2000;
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
      return FirebaseMessaging.getInstance().register(); // OwnerMessagingService.onRegistered gets the ID.
    }
    if (installation(context) == null) return null;
    store(context).edit().remove("linked").apply(); // The link page opens again and says what is switched off.
    return FirebaseMessaging.getInstance().unregister();
  }

  /**
   * An alert reached this phone while its alerts were off, before Google was told to stop. Kept until the server has it back.
   * send names this one delivery, so the server never sends the alert twice for it. The installation it came to stays
   * with it: Google can give this phone another one meanwhile, which the server does not know yet.
   */
  static synchronized void markMissed(Context context, String tag, String send) {
    Set<String> missed = missed(context);
    missed.add(tag + " " + (send == null ? "" : send) + " " + installation(context));
    store(context).edit().putStringSet("missed_tags", missed).remove("missed_told").commit();
  }

  private static synchronized void clearMissed(Context context, String entry) {
    Set<String> missed = missed(context);
    missed.remove(entry);
    store(context).edit().putStringSet("missed_tags", missed).commit();
  }

  static Set<String> missed(Context context) {
    return new HashSet<>(store(context).getStringSet("missed_tags", new HashSet<>()));
  }

  /**
   * Gives every alert that could not show back to the server, which sends it again to whoever receives alerts now.
   * Call off the main thread. What the server cannot take yet stays for the next time; the owner is told once meanwhile.
   */
  static void returnMissed(Context context) {
    for (String entry : missed(context)) {
      String[] part = entry.split(" ", -1);
      if (answer(context, part[2], part[0], part[1], false)) clearMissed(context, entry);
    }
    if (missed(context).isEmpty() || !alertsAllowed(context) || store(context).getBoolean("missed_told", false)) return;
    store(context).edit().putBoolean("missed_told", true).apply();
    show(context, context.getString(R.string.app_name), context.getString(R.string.owner_missed_alerts), "owner-missed");
  }

  /** At app start: hand back what is left, and ask whether alerts still come here, so that a phone that lost them opens the link page again. */
  static void catchUp(Context context) {
    if (!configured(context) || installation(context) == null) return;
    Context app = context.getApplicationContext();
    new Thread(() -> {
      returnMissed(app);
      if (linked(app)) answer(app, installation(app), "owner-status", "", true);
    }).start();
  }

  /**
   * Tells the server whether a message showed on this phone, and learns whether alerts go to it.
   * Call off the main thread. Three tries, for a weak connection.
   */
  static boolean answer(Context context, String id, String tag, String send, boolean shown) {
    for (int attempt = 0; attempt < 3; attempt++) {
      HttpURLConnection request = null;
      try {
        if (attempt > 0) Thread.sleep(answerWaitMs);
        String body = "{\"installationId\":\"" + id + "\",\"tag\":\"" + tag + "\",\"shown\":" + shown
            + ",\"able\":" + alertsAllowed(context) + ",\"send\":\"" + send + "\"}"; // As it is now, also on a later try.
        request = (HttpURLConnection) new URL(answerUrl).openConnection();
        request.setConnectTimeout(4000);
        request.setReadTimeout(4000);
        request.setRequestMethod("POST");
        request.setDoOutput(true);
        request.setRequestProperty("Content-Type", "application/json");
        try (OutputStream out = request.getOutputStream()) {
          out.write(body.getBytes(StandardCharsets.UTF_8));
        }
        if (request.getResponseCode() != HttpURLConnection.HTTP_OK) continue;
        byte[] reply = new byte[256];
        int length;
        try (InputStream in = request.getInputStream()) {
          length = Math.max(0, in.read(reply));
        }
        if (id.equals(installation(context))) {
          if (new String(reply, 0, length, StandardCharsets.UTF_8).contains("\"linked\":true")) markLinked(context);
          else store(context).edit().remove("linked").apply();
        }
        return true;
      } catch (IOException | InterruptedException ignored) {
        // Tried again.
      } finally {
        if (request != null) request.disconnect();
      }
    }
    return false;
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
