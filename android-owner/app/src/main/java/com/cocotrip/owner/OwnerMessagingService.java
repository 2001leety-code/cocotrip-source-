package com.cocotrip.owner;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

/** Private service: only Google Play services deliver to it, and only messages from our own project. */
public final class OwnerMessagingService extends FirebaseMessagingService {
  @Override
  public void onRegistered(String installationId) {
    OwnerPush.saveInstallation(this, installationId);
  }

  @Override
  public void onMessageReceived(RemoteMessage message) {
    receive(message.getData());
  }

  void receive(Map<String, String> data) {
    String title = data.get("title");
    String body = data.get("body");
    String tag = data.get("tag");
    if (title == null || title.isEmpty() || body == null || body.isEmpty() || tag == null || tag.isEmpty()) return;
    if ("1".equals(data.get("linked"))) OwnerPush.markLinked(this);
    OwnerPush.show(this, title, body, tag);
  }

  /** The provider dropped waiting messages (phone offline for very long). Say so instead of losing them silently. */
  @Override
  public void onDeletedMessages() {
    OwnerPush.show(this, getString(R.string.app_name), getString(R.string.owner_missed_alerts), "owner-missed");
  }
}
