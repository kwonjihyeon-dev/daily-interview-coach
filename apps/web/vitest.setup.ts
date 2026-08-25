import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

// vitest.config.ts에서 globals: false로 설정했기 때문에 @testing-library/react가
// afterEach를 전역에서 자동으로 찾아 등록하는 auto cleanup이 동작하지 않는다.
// 각 테스트 사이에 렌더링된 DOM이 누적되는 것을 막기 위해 명시적으로 등록한다.
afterEach(() => {
  cleanup();
});

/**
 * jsdom(25.x)의 `sessionStorage`/`localStorage`는 WebIDL "legacy platform object"로
 * 구현되어 있어, 인스턴스에 `vi.spyOn(window.sessionStorage, "setItem")`으로 own
 * property를 정의해도(defineProperty가 예외 없이 "성공"한 것처럼 보이지만) 실제로는
 * 반영되지 않고 항상 원본 메서드가 호출된다(jsdom의 Storage가 내부적으로 전용
 * [[DefineOwnProperty]]를 써서 메서드 이름에 대한 재정의를 조용히 무시함 — 값 저장/
 * 조회 자체는 정상 동작하지만 spy가 호출을 기록하지 못한다).
 *
 * `AnswerForm.test.tsx`(답변-저장_spec.md v3, 8.1절)가 `sessionStorage.setItem/getItem/
 * removeItem`을 스파이해 호출 여부·인자를 검증하므로, 이 환경 제약을 우회하기 위해
 * `sessionStorage`/`localStorage`를 평범한(plain) 객체 기반의 동등한 구현으로 교체한다.
 * 평범한 객체는 메서드가 일반적인 writable/configurable own property라 `vi.spyOn`이
 * 정상적으로 가로챌 수 있다. 동작(값 저장/조회/삭제)은 실제 Web Storage 사양과 동일하다.
 */
function createMemoryStorage(): Storage {
  let store: Record<string, string> = {};
  const storage = {
    getItem(key: string): string | null {
      return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null;
    },
    setItem(key: string, value: string): void {
      store[key] = String(value);
    },
    removeItem(key: string): void {
      delete store[key];
    },
    clear(): void {
      store = {};
    },
    key(index: number): string | null {
      return Object.keys(store)[index] ?? null;
    },
    get length(): number {
      return Object.keys(store).length;
    },
  };
  return storage as unknown as Storage;
}

// `// @vitest-environment node`로 오버라이드한 파일(예: proxy.test.ts, route.test.ts)은
// `window`가 전혀 존재하지 않으므로, jsdom 환경에서만 이 패치를 적용한다.
if (typeof window !== "undefined") {
  Object.defineProperty(window, "sessionStorage", {
    value: createMemoryStorage(),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(window, "localStorage", {
    value: createMemoryStorage(),
    writable: true,
    configurable: true,
  });
}
