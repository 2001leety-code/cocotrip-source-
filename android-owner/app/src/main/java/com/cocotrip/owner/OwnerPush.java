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
import com.google.firebase.FirebaseApp;

/**
 * Alerts that this app receives and shows itself, so Android files them under CocoTrip Control.
 * The Firebase values are written into the APK at build time (see app/build.gradle). Without them nothing here runs and
 * the app behaves as before: alerts come from Chrome.
 */
final class OwnerPush {
  static final String CHANNEL_ID = "owner_urgent";
  static final String LINK_URL = "https://cocotripkr.com/admin/owner-app";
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

  static boolean alertsAllowed(Context context) {
    return Build.VERSION.SDK_INT < Build.VERSION_CODES.N
        || context.getSystemService(NotificationManager.class).areNotificationsEnabled();
  }

  /** Same site and login as the app. The ID is in the fragment, which a browser does not send to any server. */
  static Uri linkPage(Context context) {
    return Uri.parse(LINK_URL).buildUpon()
        .encodedFragment("app=" + Uri.encode(installation(context)) + "&alerts=" + (alertsAllowed(context) ? "on" : "off"))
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
