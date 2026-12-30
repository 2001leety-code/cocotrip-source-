package com.cocotrip.owner;

import android.Manifest;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

/**
 * Opens the operations center. Until this phone is linked to the owner alerts, or while its alerts are switched off,
 * an icon tap opens the link page instead.
 */
public final class OwnerLauncherActivity
    extends com.google.androidbrowserhelper.trusted.LauncherActivity {
  static final long REGISTRATION_WAIT_MS = 5000;
  private static final int PERMISSION_REQUEST = 1;
  private final Handler handler = new Handler(Looper.getMainLooper());
  private long waitUntil;

  private boolean linking() {
    return getIntent().getData() == null && OwnerPush.configured(this)
        && !(OwnerPush.linked(this) && OwnerPush.alertsAllowed(this));
  }

  @Override
  protected boolean shouldLaunchImmediately() {
    OwnerPush.removeOpened(this, getIntent());
    OwnerPush.sync(this);
    OwnerPush.catchUp(this);
    if (!linking()) return true;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
        && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
      requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, PERMISSION_REQUEST);
    } else {
      waitForInstallation();
    }
    return false;
  }

  @Override
  public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
    super.onRequestPermissionsResult(requestCode, permissions, results);
    if (requestCode != PERMISSION_REQUEST) return;
    OwnerPush.sync(this);
    waitForInstallation(); // Either answer opens the app.
  }

  private void waitForInstallation() {
    waitUntil = SystemClock.uptimeMillis() + REGISTRATION_WAIT_MS;
    handler.removeCallbacksAndMessages(null);
    handler.post(this::openWhenRegistered);
  }

  private void openWhenRegistered() {
    if (isFinishing() || isDestroyed()) return;
    if (OwnerPush.alertsAllowed(this) && OwnerPush.installation(this) == null && SystemClock.uptimeMillis() < waitUntil) {
      handler.postDelayed(this::openWhenRegistered, 100);
      return;
    }
    launchTwa(); // Offline or no Google Play services: the operations center opens as before.
  }

  @Override
  protected Uri getLaunchingUrl() {
    return linking() && (OwnerPush.installation(this) != null || !OwnerPush.alertsAllowed(this))
        ? OwnerPush.linkPage(this) : super.getLaunchingUrl();
  }

  @Override
  protected void onDestroy() {
    handler.removeCallbacksAndMessages(null);
    super.onDestroy();
  }
}
