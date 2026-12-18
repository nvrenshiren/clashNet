import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Confirm, Modal, useShell } from "./ui";
import { format, native } from "./client";
type Info = {
  configured: boolean;
  version?: string;
  notes?: string;
  working: boolean;
  ready: boolean;
};
type Step =
  "check" | "status" | "download" | "cancel" | "install" | "openRelease";
type ProgressInfo = { bytes: number; total?: number };
export function ClientUpdate({ close }: { close: () => void }) {
  const { s, notify } = useShell();
  const [info, set] = useState<Info>(),
    [activity, act] = useState<Step>(),
    [progress, update] = useState<ProgressInfo>(),
    [message, report] = useState("");
  const busy = !!activity || info?.working;
  async function run(step: Step) {
    if (step !== "cancel") {
      act(step);
      report("");
      update(undefined);
    }
    try {
      const next = await invoke<Info>("client_update", {
        step,
        expected: info?.version,
      });
      set(next);
      if (step === "check" && !next.version) report("已是最新版本");
      if (next.ready) report("更新包已通过签名校验");
      return true;
    } catch (e) {
      report(String(e));
      notify(String(e), true);
      return false;
    } finally {
      if (step !== "cancel") act(undefined);
    }
  }
  useEffect(() => {
    if (!native) {
      set({ configured: false, working: false, ready: false });
      return;
    }
    void run("status");
    const stop = listen<ProgressInfo>("client-progress", (e) =>
      update(e.payload),
    );
    return () => {
      void stop.then((fn) => fn());
    };
  }, []);
  useEffect(() => {
    if (info?.working && !activity) {
      const id = setTimeout(() => void run("status"), 1200);
      return () => clearTimeout(id);
    }
  }, [info, activity]);
  const percent = progress?.total
    ? Math.min(100, Math.round((100 * progress.bytes) / progress.total))
    : 0;
  return (
    <Modal
      title="逐科 Clash 更新"
      open
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="stack">
        <div className="row">
          当前版本 <Badge variant="secondary">v{s.appVersion}</Badge>
          {info?.version && (
            <>
              可用版本 <Badge>{info.version}</Badge>
            </>
          )}
        </div>
        <div className="row">
          <small className="grow">GitHub Releases · nvrenshiren/clashNet</small>
          <Button
            variant="outline"
            disabled={!native || busy}
            onClick={() => run("openRelease")}
          >
            查看发行版本
          </Button>
        </div>
        {info && !info.configured && (
          <small>
            浏览器演示环境无法检查客户端更新。内核可在「管理内核版本」中独立更新。
          </small>
        )}
        {info?.notes && <pre className="console">{info.notes}</pre>}
        {progress && (
          <>
            <small>
              已下载 {format(progress.bytes)}{" "}
              {progress.total ? " / " + format(progress.total) : ""}
            </small>
            {!!progress.total && (
              <Progress
                aria-label="更新下载进度"
                value={percent}
                aria-valuenow={percent}
              />
            )}
          </>
        )}
        {message && <p className="selectable">{message}</p>}
        <div className="row">
          {busy ? (
            <Button
              variant="outline"
              disabled={activity === "install"}
              onClick={() => run("cancel")}
            >
              取消任务
            </Button>
          ) : (
            <>
              <Button
                disabled={!info?.configured}
                variant="outline"
                onClick={() => run("check")}
              >
                检查客户端更新
              </Button>
              {info?.version && !info.ready && (
                <Button onClick={() => run("download")}>下载并验证</Button>
              )}
              {info?.ready && (
                <Confirm
                  title="安装客户端更新"
                  action={() => run("install")}
                  button="安装并重启"
                  trigger={<Button>安装更新</Button>}
                >
                  关闭内核并恢复代理，随后安装已验证的更新。未保存的编辑将丢失。
                </Confirm>
              )}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
