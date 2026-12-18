import { ClipboardCopy, Copy, Terminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import { useShell } from "./ui";

export function proxyCommands(port: number) {
  const proxy = "http://127.0.0.1:" + port;
  return {
    PowerShell:
      '$env:HTTP_PROXY="' + proxy + '"\n$env:HTTPS_PROXY="' + proxy + '"',
    CMD: "set HTTP_PROXY=" + proxy + "\nset HTTPS_PROXY=" + proxy,
    Bash:
      "export http_proxy=" +
      proxy +
      " https_proxy=" +
      proxy +
      " all_proxy=socks5://127.0.0.1:" +
      port,
  };
}

export function ProxyMenu() {
  const { s, notify } = useShell();
  const address = "127.0.0.1:" + s.port;
  const copy = (text: string, label: string) =>
    navigator.clipboard
      .writeText(text)
      .then(() => notify("已复制" + label))
      .catch(() => notify("复制失败，请在设置中手动复制", true));
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="复制代理信息">
              <ClipboardCopy />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>复制代理信息</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" sideOffset={8} className="proxy-menu">
        <DropdownMenuGroup>
          <DropdownMenuLabel>代理地址</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => void copy(address, "代理地址")}>
            <Copy />
            {address}
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>复制环境变量</DropdownMenuLabel>
          {Object.entries(proxyCommands(s.port)).map(([shell, cmd]) => (
            <DropdownMenuItem
              key={shell}
              onSelect={() => void copy(cmd, shell + " 命令")}
            >
              <Terminal />
              {shell}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
