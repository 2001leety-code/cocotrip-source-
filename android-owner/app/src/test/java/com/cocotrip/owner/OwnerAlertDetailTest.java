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
import android.content.Intent;
import android.os.Bundle;
import android.os.Looper;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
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

  private static String title(Notification of) {
    return of.extras.getCharSequence(Notification.EXTRA_TITLE).toString();
  }

  @Test
  public void showsWhoWroteWhatAndKeepsTheShortTextForAPhoneThatHidesContent() throws Exception {
    answers("200 OK", RICH, 0);
    service.receive(alert());
    Notification rich = shown();
    assertEquals("Bruno 님 메일 답장", title(rich));
    assertEquals("한 대로 할게요.", rich.extras.getCharSequence(Notification.EXTRA_BIG_TEXT).toString());
    assertEquals(Notification.VISIBILITY_PRIVATE, rich.visibility);
    assertEquals("메일 답장 · 요금·견적", title(rich.publicVersion));
    assertNull(rich.publicVersion.actions);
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
    Notification.Action[] actions = shown().actions;
    assertEquals(2, actions.length);
    assertEquals("답장하기", actions[0].title.toString());
    assertEquals(1, actions[0].getRemoteInputs().length);
    assertTrue(actions[0].isAuthenticationRequired());
    assertEquals(OwnerReplyActivity.class.getName(), shadowOf(actions[0].actionIntent).getSavedIntent().getComponent().getClassName());
    assertNull(actions[1].getRemoteInputs());
    Intent draft = shadowOf(actions[1].actionIntent).getSavedIntent();
    assertEquals(OwnerLauncherActivity.class.getName(), draft.getComponent().getClassName());
    assertEquals("https://cocotripkr.com" + INBOX + "&draft=1", draft.getDataString());
    OwnerPush.removeOpened(app, draft); // What the opened screen does.
    assertEquals(0, shadowOf(manager).size());
  }

  @Test
  public void withoutAnAnswerTheShortTextShowsAsBefore() throws Exception {
    service.receive(alert()); // Nobody listens.
    assertEquals("메일 답장 · 요금·견적", title(shown()));
    assertNull(shown().actions);
    answers("404 Not Found", "{\"ok\":false}", 0);
    service.receive(alert());
    assertEquals("메일 답장 · 요금·견적", title(shown()));
  }

  @Test
  public void aSlowAnswerFillsInLaterButNeverBringsBackAnAlertThatWasSweptAway() throws Exception {
    OwnerMessagingService.detailFirstMs = 1;
    answers("200 OK", RICH, 300);
    service.receive(alert());
    assertEquals("Bruno 님 메일 답장", title(shown()));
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

  @Test
  public void typedTextGoesToOurServerAndTheReplyScreenOpensWithoutTheTextInItsAddress() throws Exception {
    String screen = INBOX + "&typed=" + "c".repeat(64);
    answers("200 OK", "{\"ok\":true,\"open\":\"" + screen + "\"}", 0);
    OwnerReplyActivity activity = type("네, 한 대로 잡을게요.").get();
    until(activity::isFinishing);
    assertEquals("네, 한 대로 잡을게요.", new JSONObject(asked.get(0)).getString("reply"));
    assertEquals("https://cocotripkr.com" + screen, shadowOf(activity).getNextStartedActivity().getDataString());
    assertEquals(0, shadowOf(manager).size());
  }

  @Test
  public void withoutAConnectionTheTypedTextStaysReadableInTheAlert() throws Exception {
    OwnerReplyActivity activity = type("네, 한 대로 잡을게요.").get();
    until(activity::isFinishing);
    assertNull(shadowOf(activity).getNextStartedActivity());
    assertEquals("네, 한 대로 잡을게요.", shown().extras.getCharSequenceArray(Notification.EXTRA_REMOTE_INPUT_HISTORY)[0].toString());
    assertEquals(app.getString(R.string.owner_typed_failed), shown().extras.getCharSequence(Notification.EXTRA_SUB_TEXT).toString());
    assertEquals(1, shown().actions[0].getRemoteInputs().length);
  }
}
