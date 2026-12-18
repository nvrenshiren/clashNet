import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { useState } from "react";
import { format, manage } from "./client";
import { useShell, Modal, Segments } from "./ui";
import { desktop } from "./Desktop";
type Asset = { size: number; version: string; digest: string };
export function Updater({ close }: { close: () => void }) {
  const { s, api, notify } = useShell();
  const [channel, set] = useState("stable"),
    [asset, load] = useState<Asset>(),
    [working, wait] = useState(""),
    [progress, show] = useState(0);
  const alpha = channel === "alpha";
  async function update(action: "install" | "check" | "reset") {
    wait(action);
    show(0);
    const timer =
      action === "install"
        ? setInterval(
            () =>
              manage<{ received: number }>({ op: "update", action: "progress" })
                .then((r) => show(r.received))
                .catch(() => {}),
            600,
          )
        : undefined;
    try {
      if (action === "check")
        load(await manage<Asset>({ op: "update", action, alpha }));
      else if (
        await api(
          {
            type: "manage",
            request: { op: "update", action, alpha, expected: asset?.digest },
          },
          "内核切换完成，请重新启动内核",
        )
      )
        close();
    } catch (e) {
      notify(String(e), true);
    } finally {
      wait("");
      clearInterval(timer);
    }
  }
  return (
    <Modal
      title="Mihomo 版本管理"
      open
      close={() => {
        if (!working) close();
      }}
    >
      <div className="stack wide">
        <div className="row">
          <b>
            {s.bundled ? "内置" : "已安装"} · {s.version}
          </b>
          <span className="spacer" />
          <Button
            variant="outline"
            onClick={() => update("reset")}
            disabled={s.running || s.bundled || !!working}
          >
            恢复内置版
          </Button>
        </div>
        <Segments
          label="更新渠道"
          disabled={!!working}
          value={channel}
          change={(c) => {
            load(undefined);
            set(c);
          }}
          items={[
            ["stable", "正式版"],
            ["alpha", "预览版"],
          ]}
        />
        <small>
          从 MetaCubeX/mihomo 获取匹配当前系统的版本，校验 SHA-256
          后验证现有配置。切换前请先停止内核。{alpha && "预览版可能不稳定。"}
        </small>
        {asset && (
          <>
            <div className="row">
              <b>{asset.version}</b>
              <span>{format(asset.size)}</span>
              <Button
                variant="link"
                className="textlink"
                onClick={() =>
                  desktop("open", {
                    url:
                      "https://github.com/MetaCubeX/mihomo/releases/tag/" +
                      (alpha ? "Prerelease-Alpha" : asset.version),
                  }).catch((e) => notify(String(e), true))
                }
              >
                发行说明
              </Button>
            </div>
            <code className="console">SHA-256 · {asset.digest}</code>
          </>
        )}
        {working === "install" && (
          <div className="row">
            <Progress
              aria-label="内核下载进度"
              value={
                asset?.size ? Math.min(100, (100 * progress) / asset.size) : 0
              }
            />
            {format(progress)}
            <Button
              variant="outline"
              onClick={() =>
                manage({ op: "update", action: "cancel" }).catch((e) =>
                  notify(String(e), true),
                )
              }
            >
              取消下载
            </Button>
          </div>
        )}
        <footer>
          <Button
            variant="outline"
            onClick={() => update("check")}
            disabled={!!working}
          >
            {working === "check" ? "检查中…" : "检查版本"}
          </Button>
          {asset && (
            <Button
              disabled={s.running || !!working || asset.version === s.version}
              onClick={() => update("install")}
            >
              {asset.version === s.version ? "当前版本一致" : "下载并切换"}
            </Button>
          )}
        </footer>
      </div>
    </Modal>
  );
}
