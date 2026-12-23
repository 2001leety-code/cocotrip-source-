package com.cocotrip.owner;

import com.google.android.gms.tasks.Task;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;
import java.util.concurrent.TimeUnit;

/** Private service: only Google Play services deliver to it, and only messages from our own project. */
public final class OwnerMessagingService extends FirebaseMessagingService {
  @Override
  public void onRegistered(String installationId) {
    OwnerPush.saveInstallation(this, installationId);
  }

  @Override
  public void onMessageReceived(RemoteMessage message) {
    Map<String, String> data = message.getData();
    Task<Void> stopping = receive(data);
    if (stopping == null) {
      String id = OwnerPush.installation(this);
      if (id != null && "1".equals(data.get("ack"))) OwnerPush.answer(this, id, data.get("tag"), "", true); // The server waits for this before it switches.
      OwnerPush.returnMissed(this); // The connection works now: give back what the server could not take before.
      return;
    }
    OwnerPush.returnMissed(this); // The server sends it to whoever receives alerts now.
    try {
      Tasks.await(stopping, 5, TimeUnit.SECONDS); // Android may end the app as soon as this method returns.
    } catch (Exception ignored) {
      // Offline or slow: the next message or app start tries again.
    }
  }

  /** Null when it showed (or was no message of ours). Not null while this phone is telling Google to stop, because the owner switched these alerts off. */
  Task<Void> receive(Map<String, String> data) {
    String title = data.get("title");
    String body = data.get("body");
    String tag = data.get("tag");
    if (title == null || title.isEmpty() || body == null || body.isEmpty() || tag == null || tag.isEmpty()) return null;
    if (!OwnerPush.alertsAllowed(this)) {
      OwnerPush.markMissed(this, tag, data.get("send"));
      return OwnerPush.sync(this);
    }
    if ("1".equals(data.get("linked"))) OwnerPush.markLinked(this);
    OwnerPush.show(this, title, body, tag);
    return null;
  }

  /** The provider dropped waiting messages (phone offline for very long). Say so instead of losing them silently. */
  @Override
  public void onDeletedMessages() {
    OwnerPush.show(this, getString(R.string.app_name), getString(R.string.owner_missed_alerts), "owner-missed");
  }
}
