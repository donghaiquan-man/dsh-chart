# 发布到 DSH 插件市场 — 操作手册

## ✅ 已完成（自动执行）

- GitHub 仓库已创建并推送：`https://github.com/donghaiquan-man/dsh-chart`（30 个文件，topic 已加 `dsh-plugin`）
- awesome-dsh-plugin 已 Fork，条目文件已提交到分支 `add-dsh-chart-entry`
- PR 已提交：**#23211** https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/23211 （状态 open，CI 排队中）
- 预构建 tgz 已打包，图标/截图/清单全部校验通过

## ⏳ 待你手动（仅 npm 发布，可选）

市场收录不依赖 npm；npm 只影响下载量显示。若想发布 npm 包，需要交互登录（本机无缓存 token，我无法代做）：

```powershell
npm login
cd E:\deepseek-workspace\dsh-chart-publish
npm publish --access public
```

仓库满 1 天后市场 CI 会自动重跑；PR 若有反馈会留在评论区。

---

以下为原始手册（供参考）。

## 已备好的物料

| 文件 | 用途 |
|---|---|
| `package.json` | 可发布的 npm 清单（已改名为 `@donghaiquan-man/dsh-chart`，含 repository / dsh.bundle）|
| `index.js` + `vendor/` + `locale/` + `docs/` + `icon.svg` | 插件运行文件（原样复制，已验证可用）|
| `assets/icon-180.png`, `icon-256.png` | 市场卡片图标（位图，SVG 会被拒）|
| `assets/screenshot-*.png` + `screenshots.json` | App Store 风格截图 |
| `data/plugins/donghaiquan-man__dsh-chart.yml` | 投稿到 awesome-dsh-plugin 的条目文件 |
| `donghaiquan-man-dsh-chart-1.0.0.tgz` | 预构建包（可作为 GitHub Release 附件）|
| `LICENSE`, `README.md` | MIT 许可与说明 |

全部已通过本地校验（manifest / 截图路径 / YAML 文件名与 URL slug / 图标格式 /
files[] 完整性）。

## 第 1 步：在 GitHub 建空仓库

1. 打开 https://github.com/new
2. Repository name 填 `dsh-chart`，**不要**勾选 README / .gitignore / license（保持空仓）
3. 创建后复制仓库地址

## 第 2 步：设置 git 并推送（本地终端执行）

```powershell
cd E:\deepseek-workspace\dsh-chart-publish

# 一次性配置身份（用你的信息）
git config --global user.name "donghaiquan-man"
git config --global user.email "1016211885@qq.com"

git init -b main
git add .
git commit -m "feat: self-contained ECharts chart tool for DSH"
git remote add origin git@github.com:donghaiquan-man/dsh-chart.git
git push -u origin main
```

> 仓库需**满 1 天**才满足市场的自动检查；如果今天刚建就被挡，明天重新跑 CI 即可，不算拒绝。

## 第 3 步（推荐）：发布 npm 包

```powershell
npm login
npm publish --access public
```

国内读者默认走 npm 镜像，刚发布时可能延迟。确认可安装：

```powershell
dsh plugin --profile test add @donghaiquan-man/dsh-chart@1.0.0
```

> 注意：新包发布后 `latest` 可能有几分钟不可用；用 `@1.0.0` 明确版本可立即安装。
> 24 小时内 pnpm 默认不解析新版本，所以用户安装时要带版本号，或等 24 小时。

## 第 4 步（可选）：上传 Release tarball

如果不发 npm，把 `donghaiquan-man-dsh-chart-1.0.0.tgz` 作为 Release 附件上传，
然后在 YAML 里加一行（钉住 tag，避免链接腐烂）：

```yaml
tarball: https://github.com/donghaiquan-man/dsh-chart/releases/download/v1.0.0/donghaiquan-man-dsh-chart-1.0.0.tgz
```

## 第 5 步：提交市场收录 PR

1. Fork https://github.com/awesome-dsh-plugin/awesome-dsh-plugin
2. 把本目录的 `data/plugins/donghaiquan-man__dsh-chart.yml` 复制到 fork 的 `data/plugins/` 下
3. 新建 PR（一个 PR 最多 3 条，我们只有 1 条）
4. CI 会自动检查：仓库有 `dsh.bundle` manifest ✓、仓库年龄、YAML 格式、截图

**YAML 内容**（已备好，也可直接复制）：

```yaml
url: https://github.com/donghaiquan-man/dsh-chart
name: donghaiquan-man/dsh-chart
category: docs
description:
  en: 'Adds a chart tool that turns data or node lists into a single self-contained interactive HTML file with inlined ECharts, ECharts-GL and d3-hierarchy: 23 chart and diagram kinds, SVG/Canvas rendering, data zoom, brush, light/dark themes, an in-page option editor, and PNG/SVG/JSON/HTML export.'
  zh: '新增 chart 工具，把数据或节点列表生成单一自包含交互式 HTML：内联 ECharts、ECharts-GL 与 d3-hierarchy，支持 23 种图表/关系图、SVG/Canvas 切换、缩放框选、明暗主题、option 编辑器，以及 PNG/SVG/JSON/HTML 导出。'
icon: https://raw.githubusercontent.com/donghaiquan-man/dsh-chart/main/assets/icon-180.png
```

分类说明：`docs`（Docs & Rendering）最贴合"图表/文档渲染"。若维护者认为
`tools` 更合适，他们会直接改，不影响收录。

## 第 6 步：给仓库加 topic

在仓库页面 **About → Topics** 添加 `dsh-plugin`（这是收录要求之一）。

## 我为什么没能直接替你完成

- 没有 GitHub API token / gh CLI → 无法用 API 建仓和提 PR（SSH 只能 push 到已存在的仓库）
- npm 未登录 → 无法发布包（`npm publish` 需要交互登录）
- 这些都是你的账号凭证，不应也不能由我代填

备齐物料后，你只需按上面 6 步粘贴命令即可。
