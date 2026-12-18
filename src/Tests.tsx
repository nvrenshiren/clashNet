import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { ValidatedForm } from "./ui";
import { Input } from "@/components/ui/input";
import { useEffect, useState, useEffectEvent } from "react";
import { Pencil, Trash2, Globe, Play, Plus, RefreshCw } from "lucide-react";
import { manage } from "./client";
import { usePref } from "./prefs";
import { Segments, Modal, IconButton, Stopped, useShell, Confirm } from "./ui";
type Site = { name: string; url: string };
export type Result = {
  ms: number;
  code: number;
  site: string;
  region?: string;
  restricted?: boolean;
  state?: string;
  reason?: string;
  at: number;
  location?: Record<string, string>;
};
const sites = [
  "github.com",
  "www.bing.com",
  "www.google.com",
  "www.baidu.com",
].map((name) => ({ name, url: "https://" + name + "/" }));
const media = [
  "www.netflix.com/title/80018499",
  "www.disneyplus.com",
  "www.youtube.com/premium?hl=en",
  "www.primevideo.com",
  "www.spotify.com/api/content/v1/country-selector?platform=web&format=json",
  "www.tiktok.com/cdn-cgi/trace",
  "api.bilibili.com/pgc/player/web/playurl?avid=82846771&ep_id=307247&qn=0&otype=json&fnval=16&module=bangumi",
  "api.bilibili.com/pgc/player/web/playurl?avid=18281381&cid=29892777&ep_id=183799&qn=0&otype=json&fnval=16&module=bangumi",
  "ani.gamer.com.tw",
  "muse.ai",
  "chatgpt.com/cdn-cgi/trace",
  "claude.ai/cdn-cgi/trace",
  "gemini.google.com",
].map((n, i) => ({
  name: [
    "Netflix",
    "Disney+",
    "YouTube",
    "Prime Video",
    "Spotify",
    "TikTok",
    "哔哩哔哩 · 大陆",
    "哔哩哔哩 · 港澳台",
    "巴哈姆特",
    "Muse",
    "ChatGPT",
    "Claude",
    "Gemini",
  ][i],
  url: "https://" + n,
}));
export function Tests() {
  const { s, notify } = useShell();
  const [list, save] = usePref<Site[]>("test-sites", sites),
    [tab, select] = useState<"web" | "media">("web");
  const [change, edit] = useState<Site>(),
    [index, at] = useState(-1);
  const [results, store] = usePref<Record<string, Result>>("test-results", {});
  const [ip, update] = usePref<Result | null>("test-ip", null),
    [auto, configure] = usePref("auto-ip", false);
  const [working, wait] = useState(false),
    [locating, locate] = useState(false);
  const rows = tab === "web" ? list : media;
  async function check(items: Site[]) {
    wait(true);
    const current = { ...results };
    let next = 0;
    async function worker() {
      while (next < items.length) {
        const { url } = items[next++];
        try {
          current[url] = {
            ...(await manage<Result>({ op: "test", url, location: false })),
            at: Date.now(),
          };
        } catch {
          current[url] = { site: "", ms: 0, code: 0, at: Date.now() };
        }
        store({ ...current });
      }
    }
    try {
      await Promise.all([worker(), worker(), worker()]);
    } finally {
      wait(false);
    }
  }
  async function location() {
    locate(true);
    try {
      update({
        ...(await manage<Result>({ op: "test", location: true, url: "" })),
        at: Date.now(),
      });
    } catch (e) {
      notify(String(e), true);
    } finally {
      locate(false);
    }
  }
  const repeat = useEffectEvent(() => {
    if (!locating && s.running) void location();
  });
  useEffect(() => {
    if (auto) {
      const id = setInterval(repeat, 300000);
      return () => clearInterval(id);
    }
  }, [auto]);
  if (!s.running) return <Stopped />;
  return (
    <div className="stack">
      <Card className="panel sheet stack exit-info">
        <div className="row">
          <h2>
            <Globe />
            出口信息
          </h2>
          <span className="spacer" />
          <Label className="checkline">
            <Checkbox
              checked={auto}
              onCheckedChange={(e) => configure(e === true)}
            />
            本页每 5 分钟刷新
          </Label>
          <Button variant="outline" disabled={locating} onClick={location}>
            <RefreshCw />
            {locating ? "查询中…" : "查询出口"}
          </Button>
        </div>
        {ip?.location && (
          <div className="row">
            <code>{ip.location.ip}</code>
            <span>
              {[
                ip.location.country,
                ip.location.region,
                ip.location.city,
                ip.location.isp,
                ip.location.timezone,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
            <small>{new Date(ip.at).toLocaleString()}</small>
          </div>
        )}
        <small>
          通过当前代理规则请求 ipwho.is。仅查询时发送，结果保存在本机。
          {ip && (
            <Button
              variant="link"
              className="textlink"
              onClick={() => update(null)}
            >
              清除结果
            </Button>
          )}
        </small>
      </Card>
      <div className="row test-tools">
        <Segments
          label="测试类型"
          value={tab}
          change={select}
          items={[
            ["web", "网站测试"],
            ["media", "媒体与服务"],
          ]}
        />
        <span className="spacer" />
        {tab === "web" && (
          <Button
            variant="outline"
            disabled={working}
            onClick={() => {
              at(-1);
              edit({ name: "", url: "https://" });
            }}
          >
            <Plus />
            添加网站
          </Button>
        )}
        <Button disabled={working || !rows.length} onClick={() => check(rows)}>
          <Play />
          {working ? "测试中…" : "测试全部"}
        </Button>
      </div>
      <small>
        经混合端口请求公开页面，显示最近一次 HTTP 状态和响应头耗时。
        {tab === "media" &&
          "地区来自公开页面或 trace 回显，无法确认登录、版权或播放权限。"}
      </small>
      {tab === "media" && (
        <div className="row" aria-label="检测汇总">
          <Badge variant="secondary">
            已测 {media.filter((m) => results[m.url]).length} / {media.length}
          </Badge>
          <Badge variant="outline">
            受限 {media.filter((m) => results[m.url]?.restricted).length}
          </Badge>
          <Badge variant="outline">
            连接失败 {media.filter((m) => results[m.url]?.code === 0).length}
          </Badge>
        </div>
      )}
      <Card className="panel sheet">
        {rows.map(({ name, url }, i) => {
          const r = results[url];
          return (
            <div className="row item site" key={url}>
              <Avatar aria-hidden>
                <AvatarFallback>
                  {name
                    .replace(/^www\./, "")
                    .slice(0, 1)
                    .toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <span className="grow">
                <b>{name}</b>
                <small>{tab === "media" ? new URL(url).hostname : url}</small>
              </span>
              {r && (
                <span
                  className={
                    r.code >= 200 && r.code < 400
                      ? "site-result"
                      : "site-result err"
                  }
                >
                  {tab === "media" && r.code > 0 && (
                    <small
                      className={
                        r.restricted
                          ? "err"
                          : r.state === "available"
                            ? "enabled"
                            : ""
                      }
                    >
                      {r.reason ??
                        (r.restricted ? "页面提示地区受限" : "响应地区未知")}
                      {r.region && " · " + r.region}
                    </small>
                  )}
                  <Badge
                    variant={
                      r.code >= 200 && r.code < 400 ? "secondary" : "outline"
                    }
                  >
                    {r.code
                      ? "HTTP " + r.code + " · " + r.ms + " ms"
                      : "连接失败"}
                  </Badge>
                  <small>{new Date(r.at).toLocaleString()}</small>
                </span>
              )}
              <div className="site-actions">
                <Button
                  variant="outline"
                  disabled={working}
                  onClick={() => check([{ name, url }])}
                >
                  测试
                </Button>
                {tab === "web" && (
                  <>
                    <IconButton
                      label={"编辑" + name}
                      disabled={working}
                      onClick={() => {
                        at(i);
                        edit({ name, url });
                      }}
                    >
                      <Pencil />
                    </IconButton>
                    <Confirm
                      title="删除网站"
                      danger
                      trigger={
                        <IconButton label={"删除" + name} disabled={working}>
                          <Trash2 />
                        </IconButton>
                      }
                      button="删除"
                      action={async () => {
                        save(list.filter((v) => v.url !== url));
                        const next = { ...results };
                        delete next[url];
                        store(next);
                        return true;
                      }}
                    >
                      {name}
                    </Confirm>
                  </>
                )}
              </div>
            </div>
          );
        })}
        <div className="row test-reset">
          <Button
            variant="link"
            className="textlink"
            disabled={working}
            onClick={() => store({})}
          >
            清除测试记录
          </Button>
        </div>
      </Card>
      <Modal
        title={index < 0 ? "添加网站" : "编辑网站"}
        open={!!change}
        close={() => edit(undefined)}
      >
        {change && (
          <ValidatedForm
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (
                !/^https?:\/\//i.test(change.url) ||
                list.some((v, i) => i !== index && v.url === change.url) ||
                !change.name.trim()
              ) {
                notify("请输入有效的名称及不重复的 HTTP(S) 地址", true);
                return;
              }
              const next = list.slice();
              next[index < 0 ? list.length : index] = change;
              save(next);
              edit(undefined);
            }}
          >
            <Label>
              网站名称
              <Input
                required
                value={change.name}
                onChange={(e) => edit({ ...change, name: e.target.value })}
              />
            </Label>
            <Label>
              网址
              <Input
                required
                type="url"
                value={change.url}
                onChange={(e) => edit({ ...change, url: e.target.value })}
              />
            </Label>
            <Button>保存网站</Button>
          </ValidatedForm>
        )}
      </Modal>
    </div>
  );
}
