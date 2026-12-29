package com.cocotrip.owner;

import android.app.Activity;
import android.app.RemoteInput;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.widget.Toast;

/**
 * Takes the Korean text typed into an alert and opens the reply screen with it. Android asks for the phone lock first.
 * It never sends to a guest: this app has no sign-in. The reply screen shows the words in the guest's language, and only its button sends.
 * Android leaves the alert list open after typing. A screen opened under it would look as if the reply had gone out, so this one waits,
 * unseen, until nothing covers it. Meanwhile the alert says that nothing went out yet and has a button for the same screen.
 */
public final class OwnerReplyActivity extends Activity {
  static final String TYPED = "typed";
  private static final String TITLE = "title";
  private static final String BODY = "body";
  private static final String TAG = "tag";
  private static final String SEND = "send";
  private static final String PAGE = "page";
  /** After a button in the list Android closes the list and opens the screen itself: that must not open it twice. */
  static final long SETTLE_MS = 400;

  private final Handler main = new Handler(Looper.getMainLooper());
  private String ready;
  private boolean uncovered;
  private boolean left;
  private boolean opened;

  static Intent intent(android.content.Context context, String title, String body, String tag, String send, String page) {
    return new Intent(context, OwnerReplyActivity.class)
        .setData(Uri.parse("owner-reply:" + tag)) // One pending intent for each alert.
        .putExtra(TITLE, title).putExtra(BODY, body).putExtra(TAG, tag).putExtra(SEND, send).putExtra(PAGE, page)
        // A second reply typed while the first still waits gets a screen of its own, so neither text is lost.
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_MULTIPLE_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION);
  }

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    if (state != null) { // Android ended the app meanwhile. The alert still holds the text.
      finish();
      return;
    }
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
      String screen = OwnerAlertDetail.handOver(app, tag, send, typed);
      runOnUiThread(() -> {
        if (screen == null) {
          OwnerPush.showTyped(app, asked.getStringExtra(TITLE), asked.getStringExtra(BODY), tag, send, page, typed, R.string.owner_typed_failed);
          Toast.makeText(app, R.string.owner_typed_toast, Toast.LENGTH_LONG).show(); // The list may be closed by now.
          finish();
          return;
        }
        ready = screen;
        main.postDelayed(() -> {
          if (!openIfUncovered() && !opened) OwnerPush.showUnsent(app, tag, screen, typed);
          if (left) finish();
        }, SETTLE_MS);
      });
    }).start();
  }

  @Override
  public void onWindowFocusChanged(boolean focused) {
    super.onWindowFocusChanged(focused);
    uncovered = focused;
    if (focused) main.postDelayed(this::openIfUncovered, SETTLE_MS);
  }

  @Override
  protected void onStart() {
    super.onStart();
    left = false;
  }

  /** Another screen is opening, for example the one from the alert's button. */
  @Override
  protected void onPause() {
    super.onPause();
    uncovered = false;
  }

  /** The owner went on to the screen from the alert, or somewhere else. The alert stays until its screen opens. */
  @Override
  protected void onStop() {
    super.onStop();
    left = true;
    if (ready != null) finish();
  }

  private boolean openIfUncovered() {
    if (ready == null || !uncovered || opened || isFinishing()) return false;
    opened = true;
    OwnerPush.remove(getApplicationContext(), getIntent().getStringExtra(TAG));
    open(ready);
    return true;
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
