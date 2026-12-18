import { preference } from "./prefs";
import { type Connection } from "./client";
export type Link = Connection & { down: number; up: number; end?: number };
let live = new Map<string, Link>(),
  closed: Link[] = [],
  last = 0;
export function track(list: Connection[], now = Date.now()) {
  const next = new Map<string, Link>(),
    seconds = (now - last) / 1000;
  for (const c of list) {
    const prev = live.get(c.id);
    const speed = (key: "download" | "upload") =>
      prev && seconds > 0 ? Math.max(0, (c[key] - prev[key]) / seconds) : 0;
    next.set(c.id, { ...c, down: speed("download"), up: speed("upload") });
  }
  const gone = Array.from(live.values())
    .filter((c) => !next.has(c.id))
    .map((c) => ({ ...c, end: now }));
  const max = Number(
    preference<{ historySize?: string }>("layout", {}).historySize ?? 300,
  );
  if (gone.length || closed.length > max)
    closed = [...gone, ...closed].slice(
      0,
      [100, 300, 1000, 3000].includes(max) ? max : 300,
    );
  live = next;
  last = now;
}
export function snapshot(history: boolean) {
  return history ? closed : Array.from(live.values());
}
export function forget() {
  closed = [];
}
