package com.cocotrip.owner;

import android.content.Context;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Who wrote and what, with the buttons under the alert. Google carries only the short text; this comes from our own server
 * after the alert reached the phone. Kept in memory and in the notification itself, never written to a file.
 */
final class OwnerAlertDetail {
  static String detailUrl = "https://cocotripkr.com/api/owner-app-alert"; // Changed only by tests.
  static final int MAX_TYPED = 2000;
  private static final String SITE = "https://cocotripkr.com";
  private static final String EVENT = "owner-[a-f0-9]{64}";
  private static final String SCREEN = "/admin/[a-z-]+(\\?[A-Za-z0-9_.%=&-]{1,400})?";
  private static final int MAX_ANSWER = 16_384;

  static final class Action {
    final boolean reply;
    final String label;
    final String url;

    Action(boolean reply, String label, String url) {
      this.reply = reply;
      this.label = label;
      this.url = url;
    }
  }

  /** Null = keep the short text. */
  final String title;
  final String body;
  /** The screen that a tap opens. Null = the first screen. */
  final String url;
  final List<Action> actions;

  private OwnerAlertDetail(String title, String body, String url, List<Action> actions) {
    this.title = title;
    this.body = body;
    this.url = url;
    this.actions = actions;
  }

  /** A real alert of one delivery. Tests and link messages have no more to tell. */
  static boolean exists(String tag, String send) {
    return tag != null && tag.matches(EVENT) && send != null && !send.isEmpty();
  }

  /** Only our own management screens: an answer can never open anything else. */
  private static String page(JSONObject from, String name) {
    String path = from.optString(name, "");
    return path.matches(SCREEN) ? SITE + path : null;
  }

  static OwnerAlertDetail parse(String answer) {
    try {
      JSONObject row = new JSONObject(answer);
      if (!row.optBoolean("ok")) return null;
      List<Action> actions = new ArrayList<>();
      JSONArray list = row.optJSONArray("actions");
      for (int i = 0; list != null && i < list.length() && actions.size() < 3; i++) {
        JSONObject item = list.optJSONObject(i);
        if (item == null) continue;
        String url = page(item, "path");
        String label = item.optString("label", "");
        if (url != null && !label.isEmpty() && label.length() <= 20) actions.add(new Action("reply".equals(item.optString("kind")), label, url));
      }
      String title = row.optString("title", "");
      String body = row.optString("body", "");
      boolean words = !title.isEmpty() && !body.isEmpty();
      return new OwnerAlertDetail(words ? title : null, words ? body : null, page(row, "open"), Collections.unmodifiableList(actions));
    } catch (JSONException notOurs) {
      return null;
    }
  }

  private static String ask(JSONObject question, int waitMs) throws IOException {
    HttpURLConnection request = (HttpURLConnection) new URL(detailUrl).openConnection();
    try {
      request.setInstanceFollowRedirects(false);
      request.setConnectTimeout(4000);
      request.setReadTimeout(waitMs);
      request.setRequestMethod("POST");
      request.setDoOutput(true);
      request.setRequestProperty("Content-Type", "application/json");
      try (OutputStream out = request.getOutputStream()) {
        out.write(question.toString().getBytes(StandardCharsets.UTF_8));
      }
      if (request.getResponseCode() != HttpURLConnection.HTTP_OK) throw new IOException("answer " + request.getResponseCode());
      ByteArrayOutputStream read = new ByteArrayOutputStream();
      byte[] part = new byte[2048];
      try (InputStream in = request.getInputStream()) {
        for (int n = in.read(part); n > 0 && read.size() <= MAX_ANSWER; n = in.read(part)) read.write(part, 0, n);
      }
      if (read.size() > MAX_ANSWER) throw new IOException("answer too long");
      return new String(read.toByteArray(), StandardCharsets.UTF_8);
    } finally {
      request.disconnect();
    }
  }

  private static JSONObject about(Context context, String tag, String send) throws JSONException {
    return new JSONObject().put("installationId", OwnerPush.installation(context)).put("tag", tag).put("send", send);
  }

  /** Off the main thread. Null when the server could not tell: the short text stays. */
  static OwnerAlertDetail load(Context context, String tag, String send) {
    if (!exists(tag, send) || OwnerPush.installation(context) == null) return null;
    try {
      return parse(ask(about(context, tag, send), 11_000));
    } catch (IOException | JSONException unreachable) {
      return null;
    }
  }

  /**
   * Leaves the typed Korean text with our server and returns the reply screen that shows it. Nothing goes to a guest here.
   * Not in the address: the browser keeps addresses in its history. Off the main thread. Null when it did not get through.
   */
  static String handOver(Context context, String tag, String send, String typed) {
    for (int attempt = 0; attempt < 2; attempt++) {
      try {
        JSONObject answer = new JSONObject(ask(about(context, tag, send).put("reply", typed), 6000));
        String url = answer.optBoolean("ok") ? page(answer, "open") : null;
        if (url != null) return url;
      } catch (IOException | JSONException again) {
        // Tried once more.
      }
    }
    return null;
  }
}
