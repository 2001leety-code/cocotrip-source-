package com.cocotrip.owner;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Application;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.RemoteInput;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.os.Build;
import android.os.Bundle;
import android.os.Looper;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.util.ReflectionHelpers;

/** Who wrote and what, and the buttons under an alert. The look and the phone lock are checked on a virtual phone. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public final class OwnerAlertDetailTest {
  private static final String ID = "dA1b2C3d4E5f6G7h8I9j0K";
  private static final String TAG = "owner-" + "a".repeat(64);
  private static final String SEND = "11111111-2222-4333-8444-555555555555";
  private static final String INBOX = "/admin/ai-center?inbox=" + "b".repeat(64);
  private static final String RICH = "{\"ok\":true,\"open\":\"" + INBOX + "\",\"title\":\"Bruno 님 메일 답장\",\"body\":\"한 대로 할게요.\",\"actions\":["
      + "{\"kind\":\"reply\",\"label\":\"답장하기\",\"path\":\"" + INBOX + "\"},{\"kind\":\"open\",\"label\":\"AI 초안\",\"path\":\"" + INBOX + "&draft=1\"}]}";
  private Application app;
  private NotificationManager manager;
  private OwnerMessagingService service;
  private final List<String> asked = new CopyOnWriteArrayList<>();
  private ServerSocket server;

  @Before
  public void setUp() {
    OwnerAlertDetail.detailUrl = "http://127.0.0.1:1/alert"; // Tests never reach the real site.
    OwnerPush.answerUrl = "http://127.0.0.1:1/answer";
    OwnerMessagingService.detailFirstMs = 5000;
    app = RuntimeEnvironment.getApplication();
    manager = app.getSystemService(NotificationManager.class);
    service = Robolectric.setupService(OwnerMessagingService.class);
    service.onRegistered(ID);
  }

  @After
  public void tearDown() throws IOException {
    if (server != null) server.close();
  }

  /** Answers every question with this, after waiting. */
  private void answers(String status, String body, long waitMs) throws IOException {
    server = new ServerSocket(0, 5, InetAddress.getByName("127.0.0.1"));
    OwnerAlertDetail.detailUrl = "http://127.0.0.1:" + server.getLocalPort() + "/alert";
    ServerSocket listening = server;
    new Thread(() -> {
      while (!listening.isClosed()) {
        try (Socket socket = listening.accept()) {
          asked.add(question(socket.getInputStream()));
          Thread.sleep(waitMs);
          byte[] text = body.getBytes(StandardCharsets.UTF_8);
          socket.getOutputStream().write(("HTTP/1.1 " + status + "\r\nContent-Length: " + text.length + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.UTF_8));
          socket.getOutputStream().write(text);
        } catch (IOException | InterruptedException closed) {
          return;
        }
      }
    }).start();
  }

  private static String question(InputStream in) throws IOException {
    java.io.ByteArrayOutputStream all = new java.io.ByteArrayOutputStream();
    for (int next = in.read(); next >= 0; next = in.read()) {
      all.write(next);
      if (next == '}') break;
    }
    String text = new String(all.toByteArray(), StandardCharsets.UTF_8);
    return text.substring(text.indexOf("{"));
  }

  private static Map<String, String> alert() {
    Map<String, String> data = new HashMap<>();
    data.put("title", "메일 답장 · 요금·견적");
    data.put("body", "읽고 답장해 주세요.");
    data.put("tag", TAG);
    data.put("send", SEND);
    return data;
  }

  private Notification shown() {
    return shadowOf(manager).getNotification(TAG, 1);
  }

  /** Who wrote and what: never on a locked screen. */
  private Notification words() {
    return shadowOf(manager).getNotification(OwnerPush.wordsTag(TAG), 1);
  }

  private static String title(Notification of) {
    return of.extras.getCharSequence(Notification.EXTRA_TITLE).toString();
  }

  @Test
  public void showsWhoWroteWhatAndALockedScreenGetsOnlyTheShortText() throws Exception {
    answers("200 OK", RICH, 0);
    service.receive(alert());
    Notification rich = words();
    assertEquals("Bruno 님 메일 답장", title(rich));
    assertEquals("한 대로 할게요.", rich.extras.getCharSequence(Notification.EXTRA_BIG_TEXT).toString());
    assertEquals(Notification.VISIBILITY_SECRET, rich.visibility);
    Notification shortText = shown();
    assertEquals("메일 답장 · 요금·견적", title(shortText));
    assertNull(shortText.actions);
    assertFalse(shortText.extras.toString().contains("Bruno"));
    // One group: an unlocked phone shows the words in place of the short text, and only the short text rings.
    assertEquals(TAG, rich.getGroup());
    assertEquals(TAG, shortText.getGroup());
    assertTrue((shortText.flags & Notification.FLAG_GROUP_SUMMARY) != 0);
    assertEquals(0, rich.flags & Notification.FLAG_GROUP_SUMMARY);
    assertEquals(Notification.GROUP_ALERT_SUMMARY, rich.getGroupAlertBehavior());
    assertEquals(Notification.GROUP_ALERT_SUMMARY, shortText.getGroupAlertBehavior());
    assertEquals(app.getColor(R.color.owner_alert_accent), rich.color);
    assertEquals("https://cocotripkr.com" + INBOX, shadowOf(rich.contentIntent).getSavedIntent().getDataString());
    assertEquals(1, asked.size());
    JSONObject question = new JSONObject(asked.get(0));
    assertEquals(ID, question.getString("installationId"));
    assertEquals(TAG, question.getString("tag"));
    assertEquals(SEND, question.getString("send"));
    assertEquals(3, question.length());
  }

  @Test
  public void theReplyButtonTakesTextAfterThePhoneLockAndTheOtherOpensItsScreen() throws Exception {
    answers("200 OK", RICH, 0);
    service.receive(alert());
    Notification.Action[] actions = words().actions;
    assertEquals(2, actions.length);
    assertEquals("답장하기", actions[0].title.toString());
    for (Notification.Action action : actions) {
      ForegroundColorSpan[] colour = ((Spanned) action.title).getSpans(0, action.title.length(), ForegroundColorSpan.class);
      assertEquals(app.getColor(R.color.owner_alert_accent), colour[0].getForegroundColor());
    }
    assertEquals(1, actions[0].getRemoteInputs().length);
    assertTrue(actions[0].isAuthenticationRequired());
    assertEquals(OwnerReplyActivity.class.getName(), shadowOf(actions[0].actionIntent).getSavedIntent().getComponent().getClassName());
    assertNull(actions[1].getRemoteInputs());
    Intent draft = shadowOf(actions[1].actionIntent).getSavedIntent();
    assertEquals(OwnerLauncherActivity.class.getName(), draft.getComponent().getClassName());
    assertEquals("https://cocotripkr.com" + INBOX + "&draft=1", draft.getDataString());
    OwnerPush.removeOpened(app, draft); // What the opened screen does.
    assertEquals(0, shadowOf(manager).size());
    service.receive(alert());
    OwnerPush.removeOpened(app, shadowOf(words().contentIntent).getSavedIntent()); // A tap on the alert itself.
    assertEquals(0, shadowOf(manager).size());
  }

  @Test
  public void withoutAnAnswerTheShortTextShowsAsBefore() throws Exception {
    service.receive(alert()); // Nobody listens.
    assertEquals("메일 답장 · 요금·견적", title(shown()));
    assertNull(shown().actions);
    assertNull(shown().getGroup());
    assertNull(words());
    answers("404 Not Found", "{\"ok\":false}", 0);
    service.receive(alert());
    assertEquals("메일 답장 · 요금·견적", title(shown()));
  }

  @Test
  public void aSlowAnswerFillsInLaterButNeverBringsBackAnAlertThatWasSweptAway() throws Exception {
    OwnerMessagingService.detailFirstMs = 1;
    answers("200 OK", RICH, 300);
    service.receive(alert());
    assertEquals("Bruno 님 메일 답장", title(words()));
    manager.cancelAll();
    Thread sweeping = new Thread(() -> {
      try {
        while (shadowOf(manager).size() == 0) Thread.sleep(5);
      } catch (InterruptedException ignored) {
        return;
      }
      manager.cancelAll();
    });
    sweeping.start();
    service.receive(alert());
    sweeping.join(2000);
    assertEquals(0, shadowOf(manager).size());
  }

  @Test
  public void opensNothingButOurOwnManagementScreens() {
    for (String bad : new String[] {"https://example.invalid/", "//example.invalid", "/plans", "/admin/../x", "/admin/ai-center#x", "/admin/ai-center?inbox=a b"}) {
      OwnerAlertDetail detail = OwnerAlertDetail.parse("{\"ok\":true,\"open\":\"" + bad + "\",\"actions\":[{\"kind\":\"open\",\"label\":\"x\",\"path\":\"" + bad + "\"}]}");
      assertNotNull(detail);
      assertNull(bad, detail.url);
      assertTrue(bad, detail.actions.isEmpty());
    }
    assertNull(OwnerAlertDetail.parse("not json"));
    assertNull(OwnerAlertDetail.parse("{\"ok\":false}"));
    assertFalse(OwnerAlertDetail.exists("owner-link-test", SEND));
    assertFalse(OwnerAlertDetail.exists(TAG, null));
  }

  private ActivityController<OwnerReplyActivity> type(String text) {
    Intent intent = OwnerReplyActivity.intent(app, "Bruno 님 메일 답장", "한 대로 할게요.", TAG, SEND, "https://cocotripkr.com" + INBOX);
    Bundle results = new Bundle();
    results.putCharSequence(OwnerReplyActivity.TYPED, text);
    RemoteInput.addResultsToIntent(new RemoteInput[] {new RemoteInput.Builder(OwnerReplyActivity.TYPED).build()}, intent, results);
    return Robolectric.buildActivity(OwnerReplyActivity.class, intent).create();
  }

  private static void until(java.util.function.BooleanSupplier done) throws InterruptedException {
    for (int i = 0; i < 400 && !done.getAsBoolean(); i++) {
      Thread.sleep(10);
      shadowOf(Looper.getMainLooper()).idle();
    }
    assertTrue(done.getAsBoolean());
  }

  private static final String READY = INBOX + "&typed=" + "c".repeat(64);
  private static final String TYPED = "네, 한 대로 잡을게요.";

  private OwnerReplyActivity typedAndTaken() throws Exception {
    answers("200 OK", "{\"ok\":true,\"open\":\"" + READY + "\"}", 0);
    return type(TYPED).start().resume().get();
  }

  private static void settle() {
    shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(OwnerReplyActivity.SETTLE_MS + 50));
  }

  @Test
  public void typedTextGoesToOurServerAndTheReplyScreenOpensWithoutTheTextInItsAddress() throws Exception {
    OwnerReplyActivity activity = typedAndTaken();
    activity.onWindowFocusChanged(true); // Nothing covers it: typed into the alert at the top of the screen.
    until(() -> { settle(); return activity.isFinishing(); });
    assertEquals(TYPED, new JSONObject(asked.get(0)).getString("reply"));
    assertEquals("https://cocotripkr.com" + READY, shadowOf(activity).getNextStartedActivity().getDataString());
    assertNull(shadowOf(activity).getNextStartedActivity());
    assertEquals(0, shadowOf(manager).size());
  }

  @Test
  public void underAnOpenAlertListNothingOpensUnseenAndTheAlertSaysThatNothingWentOut() throws Exception {
    OwnerReplyActivity activity = typedAndTaken();
    until(() -> { settle(); return words() != null && app.getString(R.string.owner_typed_unsent).equals(title(words())); });
    assertFalse(activity.isFinishing());
    assertNull(shadowOf(activity).getNextStartedActivity());
    assertTrue(words().extras.getCharSequence(Notification.EXTRA_BIG_TEXT).toString().contains(TYPED));
    assertEquals(Notification.VISIBILITY_SECRET, words().visibility);
    assertEquals(1, words().actions.length);
    assertEquals(app.getString(R.string.owner_typed_check), words().actions[0].title.toString());
    assertEquals("https://cocotripkr.com" + READY, shadowOf(words().actions[0].actionIntent).getSavedIntent().getDataString());
    activity.onWindowFocusChanged(true); // The owner closes the list by hand.
    settle();
    assertEquals("https://cocotripkr.com" + READY, shadowOf(activity).getNextStartedActivity().getDataString());
    assertTrue(activity.isFinishing());
    assertEquals(0, shadowOf(manager).size());
  }

  @Test
  public void aSecondReplyTypedBeforeTheFirstIsCheckedKeepsBoth() throws Exception {
    answers("200 OK", "{\"ok\":true,\"open\":\"" + READY + "\"}", 0);
    OwnerReplyActivity first = type(TYPED).start().resume().get();
    until(() -> { settle(); return words() != null && app.getString(R.string.owner_typed_unsent).equals(title(words())); });
    String other = "owner-" + "d".repeat(64);
    Intent second = OwnerReplyActivity.intent(app, "Mina 님", "내일 가요.", other, SEND, "https://cocotripkr.com" + INBOX);
    assertTrue((second.getFlags() & Intent.FLAG_ACTIVITY_MULTIPLE_TASK) != 0);
    assertEquals(ActivityInfo.LAUNCH_MULTIPLE, app.getPackageManager().getActivityInfo(new ComponentName(app, OwnerReplyActivity.class), 0).launchMode);
    Bundle results = new Bundle();
    results.putCharSequence(OwnerReplyActivity.TYPED, "일곱 시에 만나요.");
    RemoteInput.addResultsToIntent(new RemoteInput[] {new RemoteInput.Builder(OwnerReplyActivity.TYPED).build()}, second, results);
    Robolectric.buildActivity(OwnerReplyActivity.class, second).create().start().resume();
    until(() -> { settle(); return asked.size() == 2 && shadowOf(manager).getNotification(OwnerPush.wordsTag(other), 1) != null
        && app.getString(R.string.owner_typed_unsent).equals(title(shadowOf(manager).getNotification(OwnerPush.wordsTag(other), 1))); });
    assertEquals("일곱 시에 만나요.", new JSONObject(asked.get(1)).getString("reply"));
    assertTrue(words().extras.getCharSequence(Notification.EXTRA_BIG_TEXT).toString().contains(TYPED));
    assertFalse(first.isFinishing());
  }

  @Test
  public void theShortTextOfALockedScreenLeadsToTheTypedWordsToo() throws Exception {
    answers("200 OK", RICH, 0);
    service.receive(alert());
    server.close();
    typedAndTaken();
    until(() -> { settle(); return app.getString(R.string.owner_typed_unsent).equals(title(words())); });
    assertEquals("메일 답장 · 요금·견적", title(shown()));
    assertEquals("https://cocotripkr.com" + READY, shadowOf(shown().contentIntent).getSavedIntent().getDataString());
  }

  @Test
  public void anAndroidWithoutGroupsShowsOnlyTheShortText() {
    OwnerAlertDetail detail = OwnerAlertDetail.parse(RICH);
    int real = Build.VERSION.SDK_INT;
    ReflectionHelpers.setStaticField(Build.VERSION.class, "SDK_INT", 23); // Only Android 14 is simulated here.
    try {
      OwnerPush.show(app, "메일 답장 · 요금·견적", "읽고 답장해 주세요.", TAG, SEND, detail);
    } finally {
      ReflectionHelpers.setStaticField(Build.VERSION.class, "SDK_INT", real);
    }
    assertNull(words());
    assertEquals("메일 답장 · 요금·견적", title(shown()));
    assertFalse(shown().extras.toString().contains("Bruno"));
  }

  @Test
  public void theButtonInTheAlertOpensTheScreenOnceAndLeavingKeepsTheAlert() throws Exception {
    answers("200 OK", "{\"ok\":true,\"open\":\"" + READY + "\"}", 0);
    ActivityController<OwnerReplyActivity> controller = type(TYPED).start().resume();
    OwnerReplyActivity activity = controller.get();
    until(() -> { settle(); return words() != null && words().actions.length == 1 && words().actions[0].getRemoteInputs() == null; });
    activity.onWindowFocusChanged(true); // The list closes for a moment before the other screen comes.
    controller.pause();
    settle();
    controller.stop();
    assertTrue(activity.isFinishing());
    assertNull(shadowOf(activity).getNextStartedActivity());
    assertNotNull(words()); // Its own screen clears it (OwnerLauncherActivity).
  }

  @Test
  public void withoutAConnectionTheTypedTextStaysReadableInTheAlert() throws Exception {
    OwnerReplyActivity activity = type("네, 한 대로 잡을게요.").get();
    until(activity::isFinishing);
    assertNull(shadowOf(activity).getNextStartedActivity());
    assertEquals("네, 한 대로 잡을게요.", words().extras.getCharSequenceArray(Notification.EXTRA_REMOTE_INPUT_HISTORY)[0].toString());
    assertEquals(app.getString(R.string.owner_typed_failed), words().extras.getCharSequence(Notification.EXTRA_SUB_TEXT).toString());
    assertEquals(1, words().actions[0].getRemoteInputs().length);
  }
}
