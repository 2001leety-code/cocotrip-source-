// @vitest-environment jsdom
// 관리 앱 화면을 채워 놓고 모든 단추를 눌러 본다. 하는 일과 까닭은 tests/helpers/pressEveryButton.tsx.
import { followCards, pressScreens } from '../helpers/pressEveryButton';

pressScreens(0, 3);
followCards();
