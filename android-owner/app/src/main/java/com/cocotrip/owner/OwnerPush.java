package com.cocotrip.owner;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.RemoteInput;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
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
  private static final String OPENED_TAG = "owner_alert";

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

  /** One screen of the operations center, as a tap on a link to it would open it. */
  static Intent screen(Context context, String page) {
    return new Intent(Intent.ACTION_VIEW, Uri.parse(page), context, OwnerLauncherActivity.class)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
  }

  static void show(Context context, String title, String body, String tag) {
    show(context, title, body, tag, null, null);
  }

  /**
   * The same tag replaces the earlier notification and stays quiet, so one event never rings twice.
   * detail: who wrote and what, from our own server. Those words are a second notification that Android never puts on a locked
   * screen, grouped under the short one as chat apps do: an unlocked phone shows only the words, a locked one only the short text.
   * The short one rings.
   */
  static void show(Context context, String title, String body, String tag, String send, OwnerAlertDetail detail) {
    // Android 6 has no groups, so its locked screen could show the words: there the alert keeps the short text and opens the screen.
    boolean rich = detail != null && detail.title != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N;
    String page = detail == null ? null : detail.url;
    Notification.Builder shortText = base(context, title, body, tag, page);
    if (!rich) {
      if (detail != null) for (OwnerAlertDetail.Action action : detail.actions) shortText.addAction(openAction(context, action.label, action.url, tag));
      notify(context, tag, shortText);
      return;
    }
    Notification.Builder words = base(context, detail.title, detail.body, tag, page);
    for (OwnerAlertDetail.Action action : detail.actions) {
      words.addAction(action.reply
          ? replyAction(context, action.label, detail.title, detail.body, tag, send, action.url)
          : openAction(context, action.label, action.url, tag));
    }
    showWords(context, tag, words);
    shortText.setGroup(tag).setGroupSummary(true);
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) shortText.setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY);
    notify(context, tag, shortText);
  }

  private static void notify(Context context, String tag, Notification.Builder builder) {
    context.getSystemService(NotificationManager.class).notify(tag, NOTIFICATION_ID, builder.build());
  }

  /** Guest words, or what the owner typed. Never on a locked screen, and quiet by itself. */
  private static void showWords(Context context, String tag, Notification.Builder words) {
    words.setVisibility(Notification.VISIBILITY_SECRET).setGroup(tag);
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) words.setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY);
    else legacyQuiet(words);
    notify(context, wordsTag(tag), words);
  }

  static String wordsTag(String tag) {
    return tag + "/words";
  }

  /** After typing: what was written stays readable in the alert until the reply screen has it. Same words, same button. */
  static void showTyped(Context context, String title, String body, String tag, String send, String page, String typed, int state) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return; // Nobody can type into an alert there.
    showWords(context, tag, base(context, title, body, tag, page)
        .setSubText(context.getString(state))
        .setRemoteInputHistory(new CharSequence[] {typed})
        .addAction(replyAction(context, context.getString(R.string.owner_reply), title, body, tag, send, page)));
  }

  /** Android leaves the alert list open after typing, and an app cannot close it. So the alert itself says that nothing went out yet. */
  static void showUnsent(Context context, String tag, String page, String typed) {
    // The short text on a locked screen leads to the typed words too.
    for (StatusBarNotification item : context.getSystemService(NotificationManager.class).getActiveNotifications()) {
      if (tag.equals(item.getTag())) notify(context, tag, Notification.Builder.recoverBuilder(context, item.getNotification()).setContentIntent(opening(context, page, tag)));
    }
    showWords(context, tag, base(context, context.getString(R.string.owner_typed_unsent), context.getString(R.string.owner_typed_words, typed), tag, page)
        .addAction(openAction(context, context.getString(R.string.owner_typed_check), page, tag)));
  }

  static void remove(Context context, String tag) {
    NotificationManager manager = context.getSystemService(NotificationManager.class);
    manager.cancel(tag, NOTIFICATION_ID);
    manager.cancel(wordsTag(tag), NOTIFICATION_ID);
  }

  /** Still in the list: the owner has not opened or swept it away meanwhile. */
  static boolean showing(Context context, String tag) {
    for (StatusBarNotification item : context.getSystemService(NotificationManager.class).getActiveNotifications()) {
      if (tag.equals(item.getTag())) return true;
    }
    return false;
  }

  /** A tap on a button does not clear the alert, and a tap on the words leaves the short text on some phones: the opened screen clears both. */
  static void removeOpened(Context context, Intent opened) {
    String tag = opened.getStringExtra(OPENED_TAG);
    if (tag != null) remove(context, tag);
  }

  private static Notification.Action openAction(Context context, String label, String page, String tag) {
    return new Notification.Action.Builder(Icon.createWithResource(context, R.drawable.ic_owner_notification), colored(context, label),
        opening(context, page, tag)).build();
  }

  /** Two alerts of one guest open the same screen, but each clears only itself. */
  private static PendingIntent opening(Context context, String page, String tag) {
    return PendingIntent.getActivity(context, tag.hashCode(), screen(context, page).putExtra(OPENED_TAG, tag),
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }

  /** Newer phones paint button words in a colour of their own (light blue on a dark one) unless the words carry one. */
  private static CharSequence colored(Context context, String label) {
    SpannableString words = new SpannableString(label);
    words.setSpan(new ForegroundColorSpan(context.getColor(R.color.owner_alert_accent)), 0, label.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
    return words;
  }

  private static Notification.Action replyAction(Context context, String label, String title, String body, String tag, String send, String page) {
    // Android writes the typed text into this intent, so it must be changeable. It names our own activity, which no other app can open.
    int changeable = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0;
    PendingIntent typed = PendingIntent.getActivity(context, 0, OwnerReplyActivity.intent(context, title, body, tag, send, page),
        PendingIntent.FLAG_UPDATE_CURRENT | changeable);
    Notification.Action.Builder action = new Notification.Action.Builder(Icon.createWithResource(context, R.drawable.ic_owner_notification), colored(context, label), typed)
        .addRemoteInput(new RemoteInput.Builder(OwnerReplyActivity.TYPED).setLabel(context.getString(R.string.owner_reply_hint)).build());
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) action.setAuthenticationRequired(true); // Nobody writes a reply on a locked phone.
    return action.build();
  }

  private static Notification.Builder base(Context context, String title, String body, String tag, String page) {
    Notification.Builder builder;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      context.getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel(CHANNEL_ID,
          context.getString(R.string.owner_urgent_channel), NotificationManager.IMPORTANCE_HIGH));
      builder = new Notification.Builder(context, CHANNEL_ID);
    } else {
      builder = legacyBuilder(context);
    }
    // The screen of this alert, or exactly what a tap on the app icon does.
    Intent home = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
    if (page != null) {
      builder.setContentIntent(opening(context, page, tag));
    } else if (home != null) {
      builder.setContentIntent(PendingIntent.getActivity(context, 0, home,
          PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
    }
    String text = cut(body);
    return builder
        .setSmallIcon(R.drawable.ic_owner_notification)
        .setColor(context.getColor(R.color.owner_alert_accent))
        .setContentTitle(cut(title))
        .setContentText(text)
        .setStyle(new Notification.BigTextStyle().bigText(text))
        .setCategory(Notification.CATEGORY_EVENT)
        .setAutoCancel(true)
        .setOnlyAlertOnce(true)
        .setShowWhen(true);
  }

  @SuppressWarnings("deprecation") // Android 7.1 and older have no channels.
  private static Notification.Builder legacyBuilder(Context context) {
    return new Notification.Builder(context)
        .setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL);
  }

  @SuppressWarnings("deprecation") // Android 7: only the short text rings.
  private static void legacyQuiet(Notification.Builder words) {
    words.setDefaults(0);
  }

  private static String cut(String text) {
    return text.length() <= MAX_TEXT ? text : text.substring(0, MAX_TEXT);
  }
}
