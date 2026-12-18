/**
 * Map UI copy (4 languages) — shared by the MapLibre route maps (src/lib/maps/mapEngine.ts).
 * Keys map to MapLibre `locale` entries where noted. The tour photo credit line is src/lib/koglPhotos.ts KOGL_PHOTO_CREDIT.
 */
import type { Language } from '@/i18n';

export interface MapCopy {
  /** MapLibre locale 'Map.Title' (canvas accessible name). */
  mapTitle: string;
  /** 'NavigationControl.ZoomIn' */
  zoomIn: string;
  /** 'NavigationControl.ZoomOut' */
  zoomOut: string;
  /** 'Popup.Close' */
  popupClose: string;
  /** 'CooperativeGesturesHandler.WindowsHelpText' */
  gestureWindows: string;
  /** 'CooperativeGesturesHandler.MacHelpText' */
  gestureMac: string;
  /** 'CooperativeGesturesHandler.MobileHelpText' */
  gestureMobile: string;
}

export const MAP_COPY: Record<Language, MapCopy> = {
  ko: {
    mapTitle: '지도',
    zoomIn: '확대',
    zoomOut: '축소',
    popupClose: '닫기',
    gestureWindows: 'Ctrl 키를 누른 채 스크롤하면 지도가 확대·축소돼요',
    gestureMac: '⌘ 키를 누른 채 스크롤하면 지도가 확대·축소돼요',
    gestureMobile: '두 손가락으로 지도를 움직여 주세요',
  },
  en: {
    mapTitle: 'Map',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    popupClose: 'Close',
    gestureWindows: 'Use Ctrl + scroll to zoom the map',
    gestureMac: 'Use ⌘ + scroll to zoom the map',
    gestureMobile: 'Use two fingers to move the map',
  },
  ja: {
    mapTitle: '地図',
    zoomIn: '拡大',
    zoomOut: '縮小',
    popupClose: '閉じる',
    gestureWindows: 'Ctrl キーを押しながらスクロールすると地図を拡大・縮小できます',
    gestureMac: '⌘ キーを押しながらスクロールすると地図を拡大・縮小できます',
    gestureMobile: '2本の指で地図を動かしてください',
  },
  zh: {
    mapTitle: '地图',
    zoomIn: '放大',
    zoomOut: '缩小',
    popupClose: '关闭',
    gestureWindows: '按住 Ctrl 键并滚动即可缩放地图',
    gestureMac: '按住 ⌘ 键并滚动即可缩放地图',
    gestureMobile: '请用两根手指移动地图',
  },
};
