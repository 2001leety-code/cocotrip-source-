import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validateOwnerAndroidSourceContract } from '../../scripts/owner-controller-preflight.lib.mjs';

const read = (file: string) => readFileSync(file, 'utf8');

describe('Owner Controller Android 브랜드·빌드 소스', () => {
  it('실제 Android 소스에 비공개 관리 화면과 정본에 일치하는 앱 버전이 있다', () => {
    const config = JSON.parse(read('config/owner-controller-release.v1.json'));
    expect(validateOwnerAndroidSourceContract({
      manifest: read('android-owner/app/src/main/AndroidManifest.xml'),
      gradle: read('android-owner/app/build.gradle'),
      android: config.android,
    })).toEqual([]);
  });

  it('공개 브랜드 아이콘 원본을 Android launcher 자산에 그대로 재사용한다', () => {
    const digest = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
    expect(digest('android-owner/app/src/main/res/drawable-nodpi/owner_brand_icon.png'))
      .toBe(digest('public/brand/icon-1024.png'));
    const manifest = read('android-owner/app/src/main/AndroidManifest.xml');
    expect(manifest).toContain('android:icon="@mipmap/ic_launcher"');
    expect(manifest).toContain('android:roundIcon="@mipmap/ic_launcher_round"');
    expect(manifest).toContain('android:theme="@style/Theme.CocoTripOwner"');
  });

  it('브랜드 색상·앱 테마와 adaptive launcher icon을 제공한다', () => {
    expect(read('android-owner/app/src/main/res/values/colors.xml')).toMatch(/owner_brand_background">#0C2534</);
    // 이 두 줄이 없으면 앱이 위아래 줄을 하얗게 칠한다 (2026-12-28).
    expect(read('android-owner/app/src/main/AndroidManifest.xml')).toMatch(/trusted\.STATUS_BAR_COLOR"\s+android:resource="@color\/owner_brand_surface"/);
    expect(read('android-owner/app/src/main/AndroidManifest.xml')).toMatch(/trusted\.NAVIGATION_BAR_COLOR"\s+android:resource="@color\/owner_brand_surface"/);
    expect(read('android-owner/app/src/main/res/values/themes.xml')).toContain('Theme.CocoTripOwner');
    expect(read('android-owner/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml')).toContain('<adaptive-icon');
    expect(read('android-owner/app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml')).toContain('<adaptive-icon');
  });

  it('키 없는 verify 빌드와 서명 필수 release 빌드를 분리한다', () => {
    const gradle = read('android-owner/app/build.gradle');
    expect(gradle).toMatch(/verify\s*\{[\s\S]*?initWith release[\s\S]*?signingConfig null/);
    expect(gradle).toMatch(/release\s*\{[\s\S]*?signingConfig signingConfigs\.release/);
    expect(read('scripts/owner-controller-source-build.mjs')).toContain(':app:assembleVerify');
    expect(read('scripts/owner-controller-release.mjs')).toContain(':app:assembleRelease');
    expect(read('scripts/owner-controller-release.mjs')).toContain('owner-controller-preflight.mjs');
  });

  it('알림만 요청하고 기존 관리자 진입 주소와 최소 권한을 유지한다', () => {
    const manifest = read('android-owner/app/src/main/AndroidManifest.xml').replace(/<!--[\s\S]*?-->/g, '');
    expect([...manifest.matchAll(/<uses-permission\s+android:name="([^"]+)"/g)].map((match) => match[1]))
      .toEqual(['android.permission.POST_NOTIFICATIONS']);
    expect(manifest).toContain('android:value="https://cocotripkr.com/admin/ai-center"');
    expect(manifest).toContain('android:pathPrefix="/admin"');
    expect(manifest).toContain('android:resource="@string/asset_statements"');
    expect(manifest).toMatch(/<queries>\s*<package android:name="com\.android\.chrome"\s*\/>\s*<\/queries>/);
    expect(manifest).toMatch(/android:name="android\.support\.customtabs\.trusted\.LAUNCHING_BROWSER"\s+android:value="com\.android\.chrome"/);
    expect(manifest).toMatch(/android:name="android\.support\.customtabs\.trusted\.LAUNCHING_BROWSER_NAME"\s+android:value="Chrome"/);
    expect(manifest).toContain('android:resource="@drawable/ic_owner_notification"');
    expect(manifest).toContain('android:theme="@android:style/Theme.Translucent.NoTitleBar"');
    // Asked only on the way to the alert link page; OwnerAlertsTest covers a normal start without any question.
    const launcher = read('android-owner/app/src/main/java/com/cocotrip/owner/OwnerLauncherActivity.java');
    expect(launcher.match(/requestPermissions\(/g)).toHaveLength(1);
    expect(launcher.indexOf('if (!linking()) return true;')).toBeLessThan(launcher.indexOf('requestPermissions('));
    const icon = read('android-owner/app/src/main/res/drawable/ic_owner_notification.xml');
    expect(icon).toContain('android:fillColor="#FFFFFFFF"');
    expect(icon).toContain('android:viewportWidth="24"');
  });

  it('앱이 직접 받는 알림은 비공개 서비스가 받고 Firebase 값은 저장소에 없다', () => {
    const manifest = read('android-owner/app/src/main/AndroidManifest.xml');
    expect(manifest).toMatch(/android:name="\.OwnerMessagingService"\s+android:exported="false"/);
    expect(manifest).toMatch(/firebase_messaging_installation_id_enabled"\s+android:value="true"/);
    expect(manifest).toMatch(/firebase_messaging_auto_init_enabled"\s+android:value="false"/);
    expect(manifest).toMatch(/android:name="\.OwnerAlertSettingsReceiver"\s+android:exported="false"/);
    const gradle = read('android-owner/app/build.gradle');
    expect(gradle).toContain("implementation 'com.google.firebase:firebase-messaging:25.1.3'");
    expect(gradle).not.toContain('google-services');
    for (const source of [manifest, gradle, read('android-owner/app/src/main/res/values/strings.xml'), read('android-owner/app/src/main/java/com/cocotrip/owner/OwnerPush.java')]) {
      expect(source).not.toMatch(/AIza[A-Za-z0-9_-]{20}|\d:\d{6,}:android:/);
    }
  });

  it('Google Maven에 실제 배포된 ABH 안정 좌표와 호환 minSdk를 사용한다', () => {
    const gradle = read('android-owner/app/build.gradle');
    expect(gradle).toContain("implementation 'com.google.androidbrowserhelper:androidbrowserhelper:2.7.3'");
    expect(gradle).toContain('minSdk 23');
    expect(gradle).not.toContain('android-browser-helper');
    expect(gradle).not.toContain("androidx.browser:browser:1.8.0");
  });

  it('wrapper는 공식 Gradle 8.11.1 URL과 배포 SHA-256에 고정된다', () => {
    const properties = read('android-owner/gradle/wrapper/gradle-wrapper.properties');
    expect(properties).toContain('gradle-8.11.1-bin.zip');
    expect(properties).toContain('distributionSha256Sum=f397b287023acdba1e9f6fc5ea72d22dd63669d59ed4a289a29b1a76eee151c6');
    const bootstrap = read('scripts/bootstrap-owner-gradle-wrapper.mjs');
    expect(bootstrap).toContain('https://services.gradle.org/distributions/');
    expect(bootstrap).toContain('createHash(\'sha256\')');
  });
});
