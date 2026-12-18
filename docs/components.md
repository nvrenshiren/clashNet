# 逐科 Clash 组件核对

逐科 Clash 使用逐科设计系统 2.0.0 的 shadcn/ui 版本。上游版本固定在 `61fd0d5ea357e0eb92de954eb28b44afd18f597c`。从 `preview/shadcn/components/ui` 引入 27 个组件模块，连同 [许可](../src/design/LICENSE.md)、主题 token 和品牌图片按原始字节保留。路径和 SHA-256 见[来源清单](../src/design/source.json)。

## 页面与组件

| 使用位置 | 上游模块 | 处理方式 |
| --- | --- | --- |
| 导航、窗口操作、模式切换 | Button、Tooltip、Separator、DropdownMenu | 所有点击操作使用逐科按钮或相应触发器。右上角菜单可复制地址或三种终端的环境变量命令 |
| 概览、节点、订阅和网络测试 | Card、Badge、Switch、Progress、Avatar | 运行信息按区域分组，开关有文字标签，订阅用量提供可读百分比 |
| 搜索与表单 | InputGroup、Input、Textarea、Label、Field、Checkbox、Select | 输入组整合搜索与清空。校验失败聚焦字段并使用 FieldError 呈现错误 |
| 导入、编辑、网络设置、节点组 | Tabs、Accordion | 使用方向键切换标签。导入时展开下载与自动更新选项 |
| 连接、规则和详情 | Table、Collapsible | 宽窗口使用表格。连接容器不足 810 像素时，每行以带列名的网格呈现，保留排序、用户选列和行内操作。原始数据按需展开 |
| 编辑、确认、提示和通知 | Dialog、AlertDialog、Alert、Sonner | 模态窗口管理焦点，关闭后返回触发控件，危险操作需要明确确认 |
| 加载与空状态 | Skeleton、Spinner、Empty | 内存等待采样、操作进行中、无数据与内核停止分别展示 |

### 页面排版核对

逐科 shadcn 组件使用上游的字号、圆角、焦点状态和语义色。桌面布局通过产品样式组织，以下数值是本产品的适配基线。

| 页面 | 检查内容 |
| --- | --- |
| 网络概览 | 标题、时间范围选择、上传及下载单位、开关、底部状态栏、全部可选卡片和停止状态 |
| 代理节点 | 工具栏分组、长组名、两行节点名、协议与延迟、选中标识 |
| 订阅配置 | 配置名、时间和用量分行、批量操作、导入预览、配置编辑各标签页 |
| 活动连接 | 列头与排序、长地址、连接字段、详情、关闭历史和操作区 |
| 分流规则 | 规则类型、匹配内容、策略列、文本预览与远程规则集 |
| 运行日志 | 筛选操作分组、日志等宽字体、长行折行和应用日志 |
| 网络测试 | 站点名与网址、编辑及删除的对齐、测试结果和服务状态 |
| 应用设置 | 分区标题、说明及开关、布局、网络字段、外接引擎、备份、更新等弹窗 |

- 默认根字号 16 像素，页面标题 20/28，区块标题 16/24，常规按钮 14/20、高 36，说明文字 13，辅助刻度与标记 12。输入框随组件断点切换，宽度小于 768 像素时字号 16，其余为 14。
- 界面使用系统无衬线字体栈。自定义字体同步到对话框、选择菜单与通知。日志和配置编辑区保留等宽字体。
- 主工作区常规卡片间隔为 16 至 20 像素，可随窗口收紧。表单标签与控件间隔 8，字段组间隔 16。桌面工具栏按功能分组折行，按钮文本保持完整。

### 交互说明

- 多格式导入使用 Accordion、Badge、Spinner 和 Checkbox。规则导入复用 Tabs、Select、Textarea、FieldGroup、Alert 和 AlertDialog，支持预览与确认。外接引擎复用 Dialog、Button、Badge 和进度、错误反馈。文件访问仍由系统文件选择器提供。

- 系统与订阅卡片复用 Card、Badge、Progress 和 Skeleton。排序可通过拖动或 Button 完成。
- 节点与策略组助手、DNS、Hosts、TUN 和隧道表单使用 FieldGroup、Label、Input、Textarea 和 Select。外部草稿读回、启动脚本批准与 UWP 更改使用 AlertDialog。
- 标题栏运行选项使用 DropdownMenu。常驻与托盘偏好使用 Switch 和 Select。客户端更新使用 Dialog、Progress 与 Button。

## 适配边界

- [主题入口](../src/design/theme.css) 使用 Tailwind 4 的 `sc:` 前缀。整个 WebView 共享 `.shadcn-scope`，浮层直接挂入同一文档，主题同步由 [scope.ts](../src/design/scope.ts) 负责。语义颜色、圆角和深浅色映射与上游一致。概览顶图区按浅色和深色模式使用对应的品牌色，插图不参与状态判断。
- [ui.tsx](../src/ui.tsx) 封装统一的交互。表单保留 HTML 提交语义，用 `noValidate` 关闭浏览器校验气泡。设计系统内部仍会渲染标准 DOM，也会生成供表单使用的隐藏字段。业务页面不直接写原生表单控件、表格、点击容器、标题提示或浏览器弹框。
- 布局、流量曲线、地图和节点信号图形由业务代码绘制。数据点提示使用 Tooltip。系统托盘菜单、文件打开和保存选择器由宿主系统处理。WebView 默认右键菜单全局禁用。业务控件可自行提供明确的右键功能，并在事件处理器中取消默认菜单。
- 窗口宽度不超过 960 像素时，侧栏收起并保留图标提示。低高度桌面横排电源和模式，默认概览在 740 × 570 下完整显示。用户开启额外卡片后可滚动查看。

## 维护与复验

1. 执行 `pnpm check:design` 核对快照，扫描应用源码中的原生控件、直接引入 Radix 和原生弹框等用法。此检查也在三平台 CI 中运行。
2. 有对应上游工作树时，执行 `node scripts/design.mjs <设计系统根目录>` 逐文件对照，并核对主题映射与上游组件清单。不要在本地格式化原始组件。产品样式分别放在 [style.css](../src/style.css) 和 [advanced.css](../src/advanced.css)。
3. 执行 `pnpm test` 检查页面、窄窗口、深浅色和键盘操作。截图保存在 `test-results`。浏览器模式使用独立演示数据。桌面实测另见[验证记录](verification.md)。
4. 执行 `pnpm test:visual` 使用 Chromium 和独立演示数据，按导航打开页面并操作弹窗，在 `artifacts/ui-audit/run-*` 独立目录输出 `report.json` 和截图。报告按主题、视口、页面路径记录字号、行高、字重、字体栈首项和分组间隔的各个实际取值。脚本检查控件来源、规格、重叠和溢出，截图用于复核换行、视觉层级及留白。浏览器报告不能验证操作系统的实际字形回退和桌面菜单。

## 浏览器演示截图

以下截图来自 0.4.1 的演示环境。界面外观与当前版本一致。

[浅色概览](preview-light.png) · [深色概览](preview-dark.png) · [八页对照](preview-pages.png) · [格式识别与说明](preview-formats.png) · [批量分流预览](preview-rules-import.png) · [概览卡片](preview-custom.png) · [TUN 表单](preview-tun.png) · [窄窗口](preview-compact.png) · [节点](preview-nodes.png) · [订阅](preview-profiles.png) · [连接](preview-connections.png) · [深色网络设置](preview-network.png)
