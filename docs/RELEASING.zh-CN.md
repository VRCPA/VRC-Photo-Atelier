# 自动构建与发布

## 每次推送会发生什么？

| 操作 | 结果 |
| --- | --- |
| 普通提交并推送代码 | 检查版本文件、TypeScript 和前端编译，不生成 Release |
| 推送 `v3.0.1` 这样的版本标签 | 自动构建 Windows x64、Mac Apple 芯片和 Mac Intel 安装包，全部成功后创建 Release 草稿 |
| Actions → Desktop installers → Run workflow | 构建三个平台的测试安装包，在本次运行的 Artifacts 下载，不创建 Release |
| Releases 中打开草稿，点击 Publish release | 发布该版本，其他有仓库访问权限的人可以下载 |

Actions 配置合并到 `master` 后生效。普通推送不会自动增加版本号。工作流使用 GitHub 自动提供的 `GITHUB_TOKEN`，无需新建个人 Token 或配置 Secrets。

安装包只包含基础 MediaPipe 模型与运行时。RMBG、SegFormer、face-parsing 不随包分发，由用户在“设置 → 额外功能”中逐项查看说明、确认并下载。发布流程会检查这些可选模型没有混入 `dist/models`；本地旧 `public/models` 文件也不会自动进入构建产物。

## 第一次使用

1. 合并包含 `.github/workflows/` 的配置到 `master`。
2. 打开仓库 Actions，确认 **Code checks** 通过。
3. 选择 **Desktop installers → Run workflow → master**，先构建测试安装包。
4. 完成后，从该次运行的 **Artifacts** 下载对应平台的 ZIP 并解压：`windows-x64-installer`、`mac-arm64-installer` 或 `mac-x64-installer`。

## Mac 版本

构建在 GitHub 的云端 Mac 上完成，你本地只用 Windows 即可。Apple 芯片版使用 `macos-15`，Intel 版使用 `macos-15-intel`，分别原生构建。

| 朋友的电脑 | 下载文件（以 3.0.1 为例） |
| --- | --- |
| Apple M 系列芯片 | `VRCPA-3.0.1-mac-arm64.dmg` |
| Intel 处理器 | `VRCPA-3.0.1-mac-x64.dmg` |
| Windows 64 位 | `VRCPA-Setup-3.0.1.exe` |

Mac 用户在“关于本机”中查看芯片类型。打开 DMG，将应用拖入 Applications 后启动。

当前使用 ad-hoc 临时签名，没有 Apple Developer ID 证书，也未进行 Apple 公证。首次打开可能被 Gatekeeper 阻止；确认文件来源后，可在“系统设置 → 隐私与安全性”中使用“仍要打开”。不需要关闭系统整体安全保护。若需正式签名和公证，需要另行配置 Apple 开发者证书与公证凭据。

首次构建后，请让对应芯片的 Mac 用户实际检查启动、导入照片、AI 蒙版和导出。云端打包成功不代表所有功能已经通过 Mac 实机测试；目前软件内的系统字体枚举仅实现了 Windows 版本。

手动测试包保留 7 天；正式版本的安装包还会附在 Release 中。仓库若禁用 Actions，需要先在仓库 Settings → Actions 中启用。私有仓库构建会使用账号的 Actions 配额。

## 发布一个新版本

先完成并提交自己的功能改动，确保工作区干净、当前在 `master`。以下以 `3.0.1` 为例；下次改为尚未使用的新版本号。

```powershell
git pull --ff-only VRC-Photo-Atelier master
npm version 3.0.1 --no-git-tag-version
git add package.json package-lock.json
git commit -m "chore: release 3.0.1"
git push VRC-Photo-Atelier master
git tag v3.0.1
git push VRC-Photo-Atelier v3.0.1
```

这里的 `VRC-Photo-Atelier` 是本项目当前的远程名称；如果你另一个克隆使用 `origin`，请替换远程名称。

然后：

1. 在 Actions 等待 **Desktop installers** 的三个构建任务和草稿任务成功。
2. 打开仓库 **Releases**，找到 `VRC Photo Atelier v3.0.1` 草稿。
3. 检查更新说明和三个安装包，分别下载试装；请 Mac 朋友协助验证对应版本。
4. 确认后点击 **Publish release**。在这之前，工作流不会替你发布。

标签必须与 `package.json` 和 `package-lock.json` 中的版本一致，否则打包会提前失败。不要重复使用旧版本标签。`v3.0.1-beta.1` 这样的标签会生成预发布草稿。

## 构建失败怎么办？

打开失败的运行，查看红色步骤。若是下载超时，点击 **Re-run failed jobs**。同一版本重复运行可更新已有草稿的附件；已经发布的版本不会被覆盖，请改用新版本号。失败的构建不会创建可发布的 Release。

Release 中的 `SHA256SUMS.txt` 包含三个安装包的校验值；手动构建的各平台附件包含独立的校验文件。Windows 安装包未签名，Mac 使用临时签名；没有配置软件内自动更新。

当前仓库是私有仓库：发布 Release 不会把仓库变为公开，下载者仍需仓库访问权限。
