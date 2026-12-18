import { useSyncExternalStore } from "react";
const events = new EventTarget();
export function preference<T>(key: string, fallback: T) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}
export function usePref<T>(key: string, fallback: T): [T, (v: T) => void] {
  const raw = useSyncExternalStore(
    (cb) => {
      events.addEventListener(key, cb);
      return () => events.removeEventListener(key, cb);
    },
    () => localStorage.getItem(key),
  );
  return [
    raw ? preference(key, fallback) : fallback,
    (v: T) => {
      localStorage.setItem(key, JSON.stringify(v));
      events.dispatchEvent(new Event(key));
    },
  ];
}
