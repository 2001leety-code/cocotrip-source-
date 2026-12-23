package com.cocotrip.owner;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import com.google.android.gms.tasks.Task;

/** Android 9+ tells the app when the owner switches its alerts off or on in the phone settings, also while it is closed. */
public final class OwnerAlertSettingsReceiver extends BroadcastReceiver {
  static final String APP = "android.app.action.APP_BLOCK_STATE_CHANGED";
  static final String CHANNEL = "android.app.action.NOTIFICATION_CHANNEL_BLOCK_STATE_CHANGED";

  @Override
  public void onReceive(Context context, Intent intent) {
    if (!APP.equals(intent.getAction()) && !CHANNEL.equals(intent.getAction())) return;
    if (OwnerPush.installation(context) == null) return; // Never linked: the link page starts it.
    Task<Void> syncing = OwnerPush.sync(context);
    if (OwnerPush.alertsAllowed(context)) OwnerPush.catchUp(context);
    if (syncing == null) return;
    PendingResult pending = goAsync();
    if (pending != null) syncing.addOnCompleteListener(task -> pending.finish());
  }
}
