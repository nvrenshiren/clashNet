import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Cpu, HardDrive, CloudDownload } from "lucide-react";
import { duration, format, native, type Profile } from "./client";

type Machine = {
  os: string;
  arch: string;
  cpu: string;
  cores: number;
  usage: number | null;
  total: number;
  used: number;
  kernel: string;
  uptime: number;
  interfaces: string[];
};
export async function machine(): Promise<Machine> {
  if (native) return invoke("desktop", { cmd: { op: "machine" } });
  if (import.meta.env.DEV)
    return {
      os: "Windows 11",
      arch: "x86_64",
      cpu: "演示处理器",
      cores: 8,
      usage: 23.5,
      total: 16 * 1024 ** 3,
      used: 6 * 1024 ** 3,
      kernel: "10.0",
      uptime: 7800,
      interfaces: ["Ethernet", "Wi-Fi"],
    };
  throw Error("请从桌面客户端使用");
}
function Meter({ label, value }: { label: string; value: number }) {
  const percentage = Math.min(100, Math.max(0, Math.round(value)));
  return (
    <Progress
      aria-label={label}
      aria-valuenow={percentage}
      value={percentage}
    />
  );
}
export function SystemCard() {
  const [stats, set] = useState<Machine>(),
    [failure, fail] = useState("");
  useEffect(() => {
    let live = true;
    let working = false;
    async function refresh(initial = false) {
      if (working || (!initial && document.hidden)) return;
      working = true;
      try {
        const result = await machine();
        if (live) {
          set(result);
          fail("");
        }
      } catch (e) {
        if (live) fail(String(e));
      } finally {
        working = false;
      }
    }
    void refresh(true);
    const timer = setInterval(() => void refresh(), 3000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  return (
    <Card className="panel machine">
      <h2>
        <Cpu />
        系统信息 {stats && <Badge variant="secondary">{stats.arch}</Badge>}
      </h2>
      {failure ? (
        <span className="err">{failure}</span>
      ) : stats ? (
        <div className="details-grid selectable">
          <div>
            <small>系统与内核</small>
            <p>
              {stats.os} · {stats.kernel}
            </p>
            <small>已开机 {duration(stats.uptime)}</small>
          </div>
          <div>
            <small>
              {stats.cpu} · {stats.cores} 线程
            </small>
            {stats.usage === null ? (
              <Skeleton className="sampling" />
            ) : (
              <>
                <p>CPU {stats.usage.toFixed(1)}%</p>
                <Meter label="处理器使用率" value={stats.usage} />
              </>
            )}
          </div>
          <div>
            <small>物理内存</small>
            <p>
              {format(stats.used)} / {format(stats.total)}
            </p>
            {stats.total > 0 && (
              <Meter
                label="物理内存使用率"
                value={(100 * stats.used) / stats.total}
              />
            )}
          </div>
        </div>
      ) : (
        <Skeleton className="sampling" />
      )}
    </Card>
  );
}
export function ProfileCard({ profile: p }: { profile?: Profile }) {
  const u = p?.usage;
  return (
    <Card className="panel machine">
      <h2>
        {p?.remote ? <CloudDownload /> : <HardDrive />}当前订阅{" "}
        <Badge variant="secondary">{p?.remote ? "远程" : "本地"}</Badge>
      </h2>
      <div className="row">
        <b className="grow">{p?.name ?? "未选择"}</b>
        {u && (
          <span>
            {format(u.download + u.upload)} /{" "}
            {u.total ? format(u.total) : "未提供上限"}
          </span>
        )}
        <small>
          {u?.expire
            ? "到期 " + new Date(u.expire * 1000).toLocaleDateString()
            : p?.remote
              ? "未提供到期日"
              : "此配置不使用远程订阅"}
        </small>
      </div>
      {u && u.total > 0 && (
        <Meter
          label="当前订阅用量"
          value={(100 * (u.download + u.upload)) / u.total}
        />
      )}
      {p?.failure && <small className="err">{p.failure}</small>}
    </Card>
  );
}
