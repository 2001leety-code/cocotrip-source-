package com.cocotrip.owner;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.Manifest;
import android.app.Application;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Intent;
import android.net.Uri;
import android.os.Looper;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;

/** Runs the real app code on a simulated Android 14. Delivery by Google and the look on a phone are not covered here. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public final class OwnerAlertsTest {
  private static final String ID = "dA1b2C3d4E5f6G7h8I9j0K";
  private Application app;
  private NotificationManager manager;
  private OwnerMessagingService service;
  private ActivityController<OwnerLauncherActivity> opened;

  @Before
  public void setUp() {
    app = RuntimeEnvironment.getApplication();
    manager = app.getSystemService(NotificationManager.class);
    service = Robolectric.setupService(OwnerMessagingService.class);
  }

  @After
  public void tearDown() {
    close();
    for (FirebaseApp firebase : FirebaseApp.getApps(app)) firebase.delete();
  }

  private static Map<String, String> alert(String tag) {
    Map<String, String> data = new HashMap<>();
    data.put("title", "CocoTrip 운영 알림");
    data.put("body", "새 문의가 접수되었습니다. 운영센터에서 확인하세요.");
    data.put("tag", tag);
    return data;
  }

  private void configureFirebase() {
    FirebaseApp.initializeApp(app, new FirebaseOptions.Builder().setApplicationId("1:123456789012:android:0123456789abcdef012345")
        .setApiKey("AIzaxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx").setProjectId("example-project").setGcmSenderId("123456789012").build());
  }

  @Test
  public void showsTheAlertItselfWithItsOwnNameIconAndTap() {
    service.receive(alert("owner-a"));
    assertEquals(1, shadowOf(manager).size());
    Notification shown = shadowOf(manager).getNotification("owner-a", 1);
    assertEquals("CocoTrip 운영 알림", shown.extras.getString(Notification.EXTRA_TITLE));
    assertEquals("새 문의가 접수되었습니다. 운영센터에서 확인하세요.", shown.extras.getString(Notification.EXTRA_TEXT));
    assertEquals(R.drawable.ic_owner_notification, shown.getSmallIcon().getResId());
    assertEquals("com.cocotrip.owner", app.getPackageName());
    assertEquals("CocoTrip Control", app.getApplicationInfo().loadLabel(app.getPackageManager()).toString());
    assertEquals(NotificationManager.IMPORTANCE_HIGH, manager.getNotificationChannel(shown.getChannelId()).getImportance());
    Intent tap = shadowOf(shown.contentIntent).getSavedIntent();
    assertEquals(OwnerLauncherActivity.class.getName(), tap.getComponent().getClassName());
    assertNull(tap.getData());
    assertTrue(shadowOf(shown.contentIntent).isActivity());
  }

  @Test
  public void oneEventShowsOnceAndTwoEventsShowTwice() {
    service.receive(alert("owner-a"));
    service.receive(alert("owner-a"));
    assertEquals(1, shadowOf(manager).size());
    assertTrue((shadowOf(manager).getNotification("owner-a", 1).flags & Notification.FLAG_ONLY_ALERT_ONCE) != 0);
    service.receive(alert("owner-b"));
    assertEquals(2, shadowOf(manager).size());
  }

  @Test
  public void ignoresIncompleteMessagesAndReportsDroppedOnes() {
    service.receive(new HashMap<>());
    Map<String, String> noTag = alert("owner-a");
    noTag.remove("tag");
    service.receive(noTag);
    assertEquals(0, shadowOf(manager).size());
    service.onDeletedMessages();
    assertNotNull(shadowOf(manager).getNotification("owner-missed", 1));
  }

  @Test
  public void staysUnlinkedUntilTheServerSaysSoAndAgainAfterANewInstallation() {
    assertFalse(OwnerPush.linked(app));
    service.onRegistered(ID);
    service.receive(alert("owner-link-test"));
    assertFalse(OwnerPush.linked(app));
    Map<String, String> done = alert("owner-link-done");
    done.put("linked", "1");
    service.receive(done);
    assertTrue(OwnerPush.linked(app));
    service.onRegistered("another-installation-id");
    assertFalse(OwnerPush.linked(app));
  }

  @Test
  public void linkPageKeepsTheInstallationInTheFragment() {
    service.onRegistered(ID);
    Uri page = OwnerPush.linkPage(app);
    assertEquals("https://cocotripkr.com/admin/owner-app#app=" + ID + "&alerts=on", page.toString());
    assertNull(page.getQuery());
    shadowOf(manager).setNotificationsEnabled(false);
    assertTrue(OwnerPush.linkPage(app).toString().endsWith("&alerts=off"));
  }

  private void link() {
    configureFirebase();
    service.onRegistered(ID);
    OwnerPush.markLinked(app);
    assertTrue(OwnerPush.linked(app));
  }

  private void blockOnlyUrgentAlerts() {
    manager.createNotificationChannel(new NotificationChannel(OwnerPush.CHANNEL_ID, "x", NotificationManager.IMPORTANCE_NONE));
  }

  private void settingsChanged(String action) {
    app.sendBroadcast(new Intent(action).setPackage(app.getPackageName()));
    shadowOf(Looper.getMainLooper()).idle();
  }

  @Test
  public void switchingAlertsOffInTheSettingsEndsTheLinkEvenWhileTheAppIsClosed() {
    link();
    settingsChanged(OwnerAlertSettingsReceiver.APP); // Switched on: nothing ends.
    assertTrue(OwnerPush.linked(app));
    shadowOf(manager).setNotificationsEnabled(false);
    settingsChanged(OwnerAlertSettingsReceiver.APP);
    assertFalse(OwnerPush.linked(app));
    shadowOf(manager).setNotificationsEnabled(true);
    OwnerPush.markLinked(app);
    blockOnlyUrgentAlerts();
    assertFalse(OwnerPush.alertsAllowed(app));
    settingsChanged(OwnerAlertSettingsReceiver.CHANNEL);
    assertFalse(OwnerPush.linked(app));
  }

  @Test
  public void anAlertThatCannotShowEndsTheLinkInsteadOfCountingAsShown() {
    link();
    blockOnlyUrgentAlerts();
    Map<String, String> data = alert("owner-a");
    data.put("linked", "1");
    assertNotNull(service.receive(data));
    assertEquals(0, shadowOf(manager).size());
    assertFalse(OwnerPush.linked(app));
    // Switched on again: the owner is told once that something came in the meantime.
    manager.deleteNotificationChannel(OwnerPush.CHANNEL_ID);
    settingsChanged(OwnerAlertSettingsReceiver.CHANNEL);
    assertNotNull(shadowOf(manager).getNotification("owner-missed", 1));
    manager.cancelAll();
    settingsChanged(OwnerAlertSettingsReceiver.CHANNEL);
    assertEquals(0, shadowOf(manager).size());
  }

  @Test
  public void aHeldAlertIsReturnedToTheServerAndTriedAgainWhenTheServerIsBusy() throws Exception {
    service.onRegistered(ID);
    List<String> requests = new CopyOnWriteArrayList<>();
    try (ServerSocket server = new ServerSocket(0, 5, InetAddress.getByName("127.0.0.1"))) {
      Thread answering = new Thread(() -> {
        for (String status : new String[] {"503 Service Unavailable", "200 OK"}) {
          try (Socket socket = server.accept()) {
            requests.add(readRequest(socket.getInputStream()));
            socket.getOutputStream().write(("HTTP/1.1 " + status + "\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .getBytes(StandardCharsets.UTF_8));
          } catch (IOException e) {
            return;
          }
        }
      });
      answering.start();
      assertTrue(OwnerPush.returnHeldAlert(app, "owner-a", "http://127.0.0.1:" + server.getLocalPort() + "/held", 1));
      answering.join(5000);
    }
    String expected = "POST /held {\"installationId\":\"" + ID + "\",\"tag\":\"owner-a\"}";
    assertEquals(Arrays.asList(expected, expected), requests);
    assertFalse(OwnerPush.returnHeldAlert(app, "owner-a", "http://127.0.0.1:1/held", 1));
  }

  /** Method, path and body, whether the body came with a length or in chunks. */
  private static String readRequest(InputStream in) throws IOException {
    StringBuilder text = new StringBuilder();
    while (text.indexOf("}") < 0) {
      int next = in.read();
      if (next < 0) break;
      text.append((char) next);
    }
    return text.substring(0, text.indexOf(" HTTP/")) + " " + text.substring(text.indexOf("{"));
  }

  @Test
  public void whileAlertsAreOffAnIconTapOpensTheLinkPageThatSaysSo() {
    shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS);
    link();
    blockOnlyUrgentAlerts();
    OwnerLauncherActivity activity = open(null);
    assertEquals("https://cocotripkr.com/admin/owner-app#app=" + ID + "&alerts=off", activity.getLaunchingUrl().toString());
    assertFalse(OwnerPush.linked(app));
  }

  @Test
  public void aRefusedPermissionOnANewPhoneStillOpensTheLinkPageWithoutWaiting() {
    configureFirebase();
    shadowOf(manager).setNotificationsEnabled(false);
    OwnerLauncherActivity activity = open(null);
    assertEquals("https://cocotripkr.com/admin/owner-app#alerts=off", activity.getLaunchingUrl().toString());
  }

  /** The browser helper counts living launch screens, so one is closed before the next opens, as on a phone. */
  private void close() {
    if (opened != null) opened.destroy();
    opened = null;
  }

  private OwnerLauncherActivity open(Uri data) {
    close();
    Intent intent = new Intent(app, OwnerLauncherActivity.class).setAction(Intent.ACTION_MAIN)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); // As the home screen and our own notification do.
    if (data != null) intent.setData(data);
    opened = Robolectric.buildActivity(OwnerLauncherActivity.class, intent).create();
    return opened.get();
  }

  @Test
  public void withoutFirebaseValuesTheAppOpensAsBeforeAndAsksNothing() {
    OwnerLauncherActivity activity = open(null);
    assertNull(shadowOf(activity).getLastRequestedPermission());
    assertEquals("https://cocotripkr.com/admin/ai-center", activity.getLaunchingUrl().toString());
  }

  @Test
  public void anUnlinkedPhoneAsksForAlertsOnceThenOpensTheLinkPage() {
    configureFirebase();
    service.onRegistered(ID);
    OwnerLauncherActivity activity = open(null);
    assertEquals(Manifest.permission.POST_NOTIFICATIONS, shadowOf(activity).getLastRequestedPermission().requestedPermissions[0]);
    assertEquals("/admin/owner-app", activity.getLaunchingUrl().getPath());
  }

  @Test
  public void aLinkedPhoneAndADirectAddressOpenAsBefore() {
    configureFirebase();
    service.onRegistered(ID);
    OwnerLauncherActivity direct = open(Uri.parse("https://cocotripkr.com/admin/sales"));
    assertEquals("https://cocotripkr.com/admin/sales", direct.getLaunchingUrl().toString());
    OwnerPush.markLinked(app);
    OwnerLauncherActivity normal = open(null);
    assertNull(shadowOf(normal).getLastRequestedPermission());
    assertEquals("https://cocotripkr.com/admin/ai-center", normal.getLaunchingUrl().toString());
  }
}
