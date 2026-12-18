import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Confirm, Modal, SearchBox, useShell } from "./ui";
import { native } from "./client";
type Item = { name: string; on: boolean };
export function Uwp({ close }: { close: () => void }) {
  const [rows, set] = useState<Item[]>([]),
    [query, search] = useState(""),
    [working, wait] = useState(false),
    [error, fail] = useState("");
  const { notify } = useShell();
  async function load(item?: Item) {
    wait(true);
    fail("");
    try {
      if (native)
        set(
          await invoke<Item[]>("desktop", {
            cmd: {
              op: "uwp",
              package: item?.name,
              on: item ? !item.on : undefined,
            },
          }),
        );
      else if (import.meta.env.DEV)
        set([{ name: "Example.App_demo", on: item ? !item.on : false }]);
      if (item) notify("已更新回环豁免");
      return true;
    } catch (e) {
      fail(String(e));
      notify(String(e), true);
      return false;
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  return (
    <Modal title="Windows 应用回环豁免" open close={close}>
      <div className="wide stack">
        <small>
          允许指定应用容器连接本机服务，也会放宽它对其他回环服务的访问限制。系统会在变更时请求管理员授权。
        </small>
        <div className="row">
          <SearchBox value={query} change={search} hint="搜索包族名称" />
          <Button variant="outline" disabled={working} onClick={() => load()}>
            刷新列表
          </Button>
        </div>
        {error ? (
          <span className="err">{error}</span>
        ) : working ? (
          <small>读取系统状态…</small>
        ) : (
          !rows.length && <small>未发现应用容器</small>
        )}
        {rows
          .filter((r) => r.name.toLowerCase().includes(query.toLowerCase()))
          .map((r) => (
            <div className="row item" key={r.name}>
              <span className="grow selectable">{r.name}</span>
              <Badge variant={r.on ? "default" : "secondary"}>
                {r.on ? "已豁免" : "未豁免"}
              </Badge>
              <Confirm
                title="更改回环豁免"
                danger={!r.on}
                action={() => load(r)}
                button="确认更改"
                trigger={
                  <Button variant="outline" disabled={working}>
                    {r.on ? "移除" : "添加"}
                  </Button>
                }
              >
                {r.on ? "移除" : "允许"} {r.name} 的本机回环访问豁免？
              </Confirm>
            </div>
          ))}
      </div>
    </Modal>
  );
}
