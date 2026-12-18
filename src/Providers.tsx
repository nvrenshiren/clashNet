import { Button } from "@/components/ui/button";
import { useState } from "react";
import { Database, RefreshCw } from "lucide-react";
import { useShell, Modal, Empty } from "./ui";
import { manage } from "./client";
type Entry = {
  vehicleType?: string;
  updatedAt?: string;
  proxies?: unknown[];
  ruleCount?: number;
  type: string;
};
export function Providers({ kind }: { kind: "rules" | "proxies" }) {
  const title = kind === "rules" ? "规则集合" : "代理集合";
  const { notify, refresh } = useShell();
  const [open, set] = useState(false),
    [working, wait] = useState(false),
    [rows, load] = useState<[string, Entry][]>([]);
  async function update(names: string[] = [], health = false) {
    wait(true);
    try {
      let failed = 0;
      for (const name of names)
        try {
          await manage({ op: "provider", kind, name, health });
        } catch {
          failed++;
        }
      if (names.length) {
        notify(failed ? failed + " 个集合操作失败" : "集合已刷新", !!failed);
        await refresh();
      }
      const { providers } = await manage<{ providers: Record<string, Entry> }>({
        op: "provider",
        kind,
      });
      load(Object.entries(providers ?? {}));
    } catch (e) {
      notify(String(e), true);
    } finally {
      wait(false);
    }
  }
  const all = rows
    .filter(
      ([, v]) =>
        v.vehicleType !== "Compatible" &&
        v.vehicleType?.toLowerCase() !== "inline",
    )
    .map(([n]) => n);
  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          set(true);
          update();
        }}
      >
        <Database />
        {title}
      </Button>
      <Modal title={title} open={open} close={() => set(false)}>
        <div className="stack wide">
          <div className="row">
            <small>{working ? "处理中…" : rows.length + " 个集合"}</small>
            <span className="spacer" />
            <Button
              variant="outline"
              disabled={working || !all.length}
              onClick={() => update(all)}
            >
              <RefreshCw />
              更新全部
            </Button>
          </div>
          {!working && !rows.length && <Empty text="当前配置没有集合" />}
          {rows.map(([n, v]) => (
            <div className="row item" key={n}>
              <span className="grow">
                <b>{n}</b>
                <small>
                  {v.vehicleType?.toLowerCase() === "inline"
                    ? "内联 · 随配置更新"
                    : v.vehicleType}{" "}
                  · {v.proxies?.length ?? v.ruleCount ?? 0} 条{" "}
                  {v.updatedAt && new Date(v.updatedAt).getFullYear() > 1970
                    ? new Date(v.updatedAt).toLocaleString()
                    : ""}
                </small>
              </span>
              {kind === "proxies" && (
                <Button
                  variant="outline"
                  disabled={working}
                  onClick={() => update([n], true)}
                >
                  健康检查
                </Button>
              )}
              {all.includes(n) && (
                <Button
                  variant="outline"
                  disabled={working}
                  onClick={() => update([n])}
                >
                  更新
                </Button>
              )}
            </div>
          ))}
        </div>
      </Modal>
    </>
  );
}
