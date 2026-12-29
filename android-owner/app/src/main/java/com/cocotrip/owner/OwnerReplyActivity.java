package com.cocotrip.owner;

import android.app.Activity;
import android.app.RemoteInput;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;

/**
 * Takes the Korean text typed into an alert and opens the reply screen with it. Android asks for the phone lock first.
 * It never sends to a guest: this app has no sign-in. The reply screen shows the words in the guest's language, and only its button sends.
 */
public final class OwnerReplyActivity extends Activity {
  static final String TYPED = "typed";
  private static final String TITLE = "title";
  private static final String BODY = "body";
  private static final String TAG = "tag";
  private static final String SEND = "send";
  private static final String PAGE = "page";

  static Intent intent(android.content.Context context, String title, String body, String tag, String send, String page) {
    return new Intent(context, OwnerReplyActivity.class)
        .setData(Uri.parse("owner-reply:" + tag)) // One pending intent for each alert.
        .putExtra(TITLE, title).putExtra(BODY, body).putExtra(TAG, tag).putExtra(SEND, send).putExtra(PAGE, page)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION);
  }

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    if (state != null) return; // Turned while waiting: the first one goes on.
    Intent asked = getIntent();
    Bundle results = RemoteInput.getResultsFromIntent(asked);
    CharSequence written = results == null ? null : results.getCharSequence(TYPED);
    String typed = written == null ? "" : written.toString().trim();
    String page = asked.getStringExtra(PAGE);
    String tag = asked.getStringExtra(TAG);
    if (page == null || tag == null) {
      finish();
      return;
    }
    if (typed.isEmpty() || typed.length() > OwnerAlertDetail.MAX_TYPED) { // Some phones open the button without a place to type.
      open(page);
      return;
    }
    String send = asked.getStringExtra(SEND);
    android.content.Context app = getApplicationContext();
    // At once, or Android keeps a waiting circle on the alert.
    OwnerPush.showTyped(app, asked.getStringExtra(TITLE), asked.getStringExtra(BODY), tag, send, page, typed, R.string.owner_typed_opening);
    new Thread(() -> {
      String ready = OwnerAlertDetail.handOver(app, tag, send, typed);
      runOnUiThread(() -> {
        if (ready == null) {
          OwnerPush.showTyped(app, asked.getStringExtra(TITLE), asked.getStringExtra(BODY), tag, send, page, typed, R.string.owner_typed_failed);
          finish();
          return;
        }
        OwnerPush.remove(app, tag);
        open(ready);
      });
    }).start();
  }

  private void open(String page) {
    if (!isFinishing() && !isDestroyed()) startActivity(OwnerPush.screen(this, page));
    finish();
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) noAnimation();
  }

  @SuppressWarnings("deprecation") // The newer call needs Android 14.
  private void noAnimation() {
    overridePendingTransition(0, 0);
  }
}
