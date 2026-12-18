import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";
import { Label } from "@/components/ui/label";
import {
  Download,
  FolderOpen,
  Network,
  Power,
  Trash2,
  ShieldCheck,
} from "lucide-react";
import { Modal, Confirm, IconButton, useShell } from "./ui";
import { manage, native } from "./client";
import { pickText } from "./Interchange";

type Engine = {
  name: string;
  version: string;
  installed: boolean;
  repo: string;
};
const labels: Record<string, string> = {
  "sing-box": "sing-box",
  xray: "Xray",
  v2ray: "V2Ray",
};
export function EnginePanel({ close }: { close: () => void }) {
  const { api, notify, s, busy } = useShell();
  const [list, set] = useState<Engine[]>(),
    [working, wait] = useState(""),
    [selected, select] = useState(s.bridge || "sing-box"),
    [error, fail] = useState(""),
    [text, edit] = useState("");
  const installed = list?.some((e) => e.name === selected && e.installed);
  const locked = !!working || busy;
  useEffect(() => {
    let alive = true;
    manage<Engine[]>({ op: "engines" })
      .then((r) => {
        if (alive) set(r);
      })
      .catch((e) => {
        if (alive) fail(String(e));
      });
    return () => {
      alive = false;
    };
  }, []);
  async function change(name: string, op: "downloadEngine" | "removeEngine") {
    wait(name);
    fail("");
    try {
      set(await manage<Engine[]>({ op, name }));
      if (op === "downloadEngine") select(name);
      notify(op === "downloadEngine" ? "引擎下载及摘要校验通过" : "已移除引擎");
      return true;
    } catch (e) {
      fail(String(e));
      return false;
    } finally {
      wait("");
    }
  }
  const needed = !s.running
    ? "请先启动 Mihomo"
    : s.mode !== "rule"
      ? "先切换到规则模式"
      : s.tun
        ? "请先关闭 TUN"
        : "";
  return (
    <Modal
      open
      title="外接引擎"
      close={() => {
        if (!locked) close();
      }}
    >
      <div className="wide stack engine-form">
        <div className="row">
          <Badge variant="secondary">
            <Network />
            Mihomo
          </Badge>
          <small>保留本机混合端口与流量统计，将出站交给所选引擎。</small>
        </div>
        {!native && (
          <Alert>
            <AlertDescription>
              浏览器演示只展示界面，不会下载或运行内核。
            </AlertDescription>
          </Alert>
        )}
        <div className="engine-options">
          {list?.map((e) => (
            <div key={e.name} className="row item">
              <span className="grow">
                <strong>{labels[e.name]}</strong>
                <small>
                  {e.version} · {e.repo || "演示环境"}
                </small>
              </span>
              {working === e.name ? (
                <Spinner />
              ) : e.installed ? (
                <>
                  {s.bridge === e.name ? (
                    <Badge>运行中</Badge>
                  ) : (
                    <Button
                      disabled={locked || !!s.bridge}
                      variant={selected === e.name ? "secondary" : "outline"}
                      aria-pressed={selected === e.name}
                      onClick={() => select(e.name)}
                    >
                      {selected === e.name ? "已选择" : "选择"}
                    </Button>
                  )}
                  <Confirm
                    title={"移除 " + labels[e.name] + "？"}
                    danger
                    button="移除引擎"
                    action={() => change(e.name, "removeEngine")}
                    trigger={
                      <IconButton
                        disabled={locked || s.bridge === e.name}
                        label={"移除 " + labels[e.name]}
                      >
                        <Trash2 />
                      </IconButton>
                    }
                  >
                    只删除已下载的引擎压缩包。
                  </Confirm>
                </>
              ) : (
                <Button
                  aria-label={"下载 " + labels[e.name]}
                  variant="outline"
                  disabled={locked}
                  onClick={() => change(e.name, "downloadEngine")}
                >
                  <Download />
                  下载
                </Button>
              )}
            </div>
          ))}
        </div>
        <div className="engine-hint row">
          <ShieldCheck />
          按需从官方发行页下载，启动前再次核对 SHA-256。
        </div>
        {error && (
          <span className="err" role="alert">
            {error}
          </span>
        )}
        {s.bridge ? (
          <Alert>
            <AlertDescription>
              {labels[s.bridge]} 正在负责出站。断开后恢复原配置。
            </AlertDescription>
          </Alert>
        ) : (
          installed && (
            <>
              <div className="row">
                <b>{labels[selected]} 原生配置</b>
                <span className="spacer" />
                <Button
                  variant="outline"
                  disabled={locked}
                  onClick={async () => {
                    try {
                      const f = await pickText(false);
                      if (f) edit(f.text);
                    } catch (e) {
                      fail(String(e));
                    }
                  }}
                >
                  <FolderOpen />
                  读取 JSON
                </Button>
              </div>
              <Label>
                出站与路由
                <Textarea
                  rows={5}
                  spellCheck={false}
                  autoComplete="off"
                  value={text}
                  onChange={(e) => edit(e.target.value)}
                  placeholder={
                    selected === "sing-box"
                      ? '{ "outbounds": [{ "type": "direct", "tag": "direct" }] }'
                      : '{ "outbounds": [{ "protocol": "freedom", "tag": "direct" }] }'
                  }
                />
              </Label>
              <small>
                仅使用 outbounds 和{" "}
                {selected === "sing-box" ? "route" : "routing"}
                。不使用输入文件的监听、系统接口、DNS
                或日志。临时配置仅在当次会话生效，停核即清理。仅使用可信配置。
              </small>
              {needed && <span className="err">{needed}</span>}
            </>
          )
        )}
        <footer>
          <Button variant="outline" onClick={close} disabled={locked}>
            关闭
          </Button>
          {s.bridge ? (
            <Button
              disabled={locked}
              onClick={async () => {
                if (
                  await api(
                    { type: "manage", request: { op: "disconnectEngine" } },
                    "已恢复原配置",
                  )
                )
                  close();
              }}
            >
              断开并恢复
            </Button>
          ) : (
            installed && (
              <Confirm
                title={"使用 " + labels[selected] + " 的出站和路由？"}
                button="确认接入"
                trigger={
                  <Button disabled={locked || !text.trim() || !!needed}>
                    <Power />
                    接入引擎
                  </Button>
                }
                action={async () => {
                  const ok = await api(
                    {
                      type: "manage",
                      request: { op: "connectEngine", name: selected, text },
                    },
                    "已接入外部引擎",
                  );
                  if (ok) close();
                  return ok;
                }}
              >
                当前分流规则和节点会暂时停用，现有系统代理设置保持不变。外接进程异常退出时将停止转发。
              </Confirm>
            )
          )}
        </footer>
      </div>
    </Modal>
  );
}
