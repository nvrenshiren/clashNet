import { Badge } from "@/components/ui/badge";
import { FieldGroup } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { useEffect, useState } from "react";
import { Archive, RefreshCw, Trash2, Download, Upload } from "lucide-react";
import { manage, type Remote, type Operation } from "./client";
import { IconButton, Modal, Confirm, Panels, useShell } from "./ui";
export function Backups({ close }: { close: () => void }) {
  const { s, api, notify } = useShell();
  const [tab, set] = useState<"local" | "dav" | "plan">("local");
  const [plan, update] = useState(s.backup ?? { hours: 0, onChange: false });
  const [files, list] = useState<string[]>([]);
  const [remote, edit] = useState<Remote>({ url: "", user: "", password: "" });
  const [hours, setHours] = useState(s.remoteHours || 24);
  const [busy, wait] = useState(false);
  const dav = tab === "dav";
  async function op(
    action: Extract<Operation, { op: "backup" }>["action"],
    name?: string,
  ) {
    const target = dav ? remote : undefined;
    wait(true);
    try {
      if (action === "restore") {
        const ok = await api(
          {
            type: "manage",
            request: { op: "backup", action, name, remote: target },
          },
          "已恢复配置，请启动内核",
        );
        if (ok) close();
        return ok;
      }
      if (action !== "list") {
        const result = await manage({
          op: "backup",
          action,
          name,
          remote: target,
        });
        if (result == null) return false;
        notify("操作完成");
      }
      list(
        await manage<string[]>({
          op: "backup",
          action: "list",
          remote: target,
        }),
      );
      return true;
    } catch (e) {
      notify(String(e), true);
      return false;
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    list([]);
    if (tab === "local") op("list");
  }, [tab]);
  return (
    <Modal title="备份与恢复" open close={close}>
      <div className="wide">
        <Panels
          label="备份目标"
          value={tab}
          change={set}
          disabled={busy}
          items={[
            ["local", "本地"],
            ["dav", "WebDAV"],
            ["plan", "自动备份"],
          ]}
        >
          {tab === "plan" ? (
            <>
              <Label>
                本地备份周期（小时，0 关闭）
                <Input
                  min="0"
                  max="8760"
                  type="number"
                  value={plan.hours}
                  onChange={(e) => update({ ...plan, hours: +e.target.value })}
                />
              </Label>
              <Label className="checkline">
                <Checkbox
                  checked={plan.onChange}
                  onCheckedChange={(e) =>
                    update({ ...plan, onChange: e === true })
                  }
                />
                配置变更前保存快照
              </Label>
              <small>
                定时备份在应用运行期间执行。备份含订阅凭据，请定期清理历史。
              </small>
              <footer>
                <Button
                  onClick={() =>
                    api(
                      { type: "manage", request: { op: "plan", plan } },
                      "自动备份设置已更新",
                    )
                  }
                >
                  保存计划
                </Button>
              </footer>
            </>
          ) : (
            <>
              {dav && (
                <>
                  <Label>
                    WebDAV 文件夹
                    <Input
                      placeholder="https://example.org/dav/backups/"
                      value={remote.url}
                      onChange={(e) => {
                        list([]);
                        edit({ ...remote, url: e.target.value });
                      }}
                    />
                  </Label>
                  <FieldGroup className="formgrid">
                    <Label>
                      用户名
                      <Input
                        value={remote.user}
                        onChange={(e) =>
                          edit({ ...remote, user: e.target.value })
                        }
                      />
                    </Label>
                    <Label>
                      密码
                      <Input
                        type="password"
                        autoComplete="off"
                        value={remote.password}
                        onChange={(e) =>
                          edit({ ...remote, password: e.target.value })
                        }
                      />
                    </Label>
                  </FieldGroup>
                  <small>
                    使用已创建的 HTTPS
                    目录。手动备份凭据只在弹窗保留。定时任务会在本次客户端运行期间保留凭据，退出即清除。
                  </small>
                  {s.remoteHours ? (
                    <div className="row">
                      <Badge>每 {s.remoteHours} 小时自动上传</Badge>
                      <Button
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          api(
                            {
                              type: "manage",
                              request: { op: "remotePlan", hours: 0 },
                            },
                            "已停止远程定时备份",
                          )
                        }
                      >
                        停止远程定时备份
                      </Button>
                    </div>
                  ) : (
                    <div className="row">
                      <Label>
                        远程备份间隔（小时）
                        <Input
                          type="number"
                          min={1}
                          max={720}
                          value={hours}
                          onChange={(e) => setHours(+e.target.value)}
                        />
                      </Label>
                      <Confirm
                        title="启用本次运行的自动上传"
                        danger
                        action={() =>
                          api(
                            {
                              type: "manage",
                              request: { op: "remotePlan", hours, remote },
                            },
                            "已验证目录并启用远程定时备份",
                          )
                        }
                        button="确认上传计划"
                        trigger={
                          <Button
                            variant="outline"
                            disabled={
                              busy ||
                              !remote.url ||
                              hours < 1 ||
                              hours > 720 ||
                              !Number.isInteger(hours)
                            }
                          >
                            启用远程定时备份
                          </Button>
                        }
                      >
                        备份包含未加密的订阅凭据和扩展脚本。每 {hours}{" "}
                        小时上传至 {remote.url}，请确认目录可信。
                      </Confirm>
                    </div>
                  )}
                </>
              )}
              <p>
                备份包含配置原文、订阅凭据和扩展脚本。恢复前请先停止内核并确认来源可信。
              </p>
              <div className="row">
                <Button
                  disabled={busy || (dav && !remote.url)}
                  onClick={() => op("create")}
                >
                  <Archive />
                  {dav ? "上传备份" : "立即备份"}
                </Button>
                {!dav && (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => op("import")}
                  >
                    <Upload />
                    导入备份
                  </Button>
                )}
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => op("list")}
                >
                  <RefreshCw />
                  刷新
                </Button>
              </div>
              {files.length === 0 && (
                <small>{busy ? "处理中…" : "暂无备份记录"}</small>
              )}
              {files.map((name) => (
                <div className="row file" key={name}>
                  <code>{name}</code>
                  <span className="spacer" />
                  <IconButton
                    disabled={busy}
                    label="导出备份"
                    onClick={() => op("export", name)}
                  >
                    <Download />
                  </IconButton>
                  <Confirm
                    title="恢复备份"
                    action={() => op("restore", name)}
                    button="恢复"
                    trigger={
                      <Button variant="outline" disabled={busy || s.running}>
                        恢复
                      </Button>
                    }
                  >
                    将替换当前配置与网络设置，恢复前自动生成本地快照。备份中的脚本会参与配置校验。
                  </Confirm>
                  <Confirm
                    title="删除备份"
                    danger
                    action={() => op("delete", name)}
                    button="删除"
                    trigger={
                      <IconButton label="删除备份" disabled={busy}>
                        <Trash2 />
                      </IconButton>
                    }
                  >
                    确认删除 {name}？
                  </Confirm>
                </div>
              ))}
            </>
          )}
        </Panels>
      </div>
    </Modal>
  );
}
