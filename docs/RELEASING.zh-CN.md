# 自动构建与发布

## 每次推送会发生什么？

| 操作 | 结果 |
| --- | --- |
| 普通提交并推送代码 | 检查版本文件、TypeScript 和前端编译，不生成 Release |
| 推送 `v3.0.1` 这样的版本标签 | 自动下载运行资源、构建 Windows x64 安装包、创建 Release 草稿 |
| Actions → Windows installer → Run workflow | 只构建测试安装包，在本次运行的 Artifacts 下载，不创建 Release |
| Releases 中打开草稿，点击 Publish release | 发布该版本，其他有仓库访问权限的人可以下载 |

Actions 配置合并到 `master` 后生效。普通推送不会自动增加版本号。工作流使用 GitHub 自动提供的 `GITHUB_TOKEN`，无需新建个人 Token 或配置 Secrets。

## 第一次使用

1. 合并包含 `.github/workflows/` 的配置到 `master`。
2. 打开仓库 Actions，确认 **Code checks** 通过。
3. 选择 **Windows installer → Run workflow → master**，先构建一个测试安装包。
4. 完成后，从该次运行的 **Artifacts → windows-x64-installer** 下载 ZIP，解压后运行安装包。

手动测试包保留 7 天；正式版本的安装包还会附在 Release 中。仓库若禁用 Actions，需要先在仓库 Settings → Actions 中启用。私有仓库构建会使用账号的 Actions 配额。

## 发布一个新版本

先完成并提交自己的功能改动，确保工作区干净、当前在 `master`。以下以 `3.0.1` 为例；下次改为尚未使用的新版本号。

```powershell
git pull --ff-only Rom-Photo-Studio master
npm version 3.0.1 --no-git-tag-version
git add package.json package-lock.json
git commit -m "chore: release 3.0.1"
git push Rom-Photo-Studio master
git tag v3.0.1
git push Rom-Photo-Studio v3.0.1
```

这里的 `Rom-Photo-Studio` 是本项目当前的远程名称；如果你另一个克隆使用 `origin`，请替换远程名称。

然后：

1. 在 Actions 等待 **Windows installer** 成功。
2. 打开仓库 **Releases**，找到 `Rom Photo Studio v3.0.1` 草稿。
3. 检查更新说明，下载并试装 `RPS-Setup-3.0.1.exe`。
4. 确认后点击 **Publish release**。在这之前，工作流不会替你发布。

标签必须与 `package.json` 和 `package-lock.json` 中的版本一致，否则打包会提前失败。不要重复使用旧版本标签。`v3.0.1-beta.1` 这样的标签会生成预发布草稿。

## 构建失败怎么办？

打开失败的运行，查看红色步骤。若是下载超时，点击 **Re-run failed jobs**。同一版本重复运行可更新已有草稿的附件；已经发布的版本不会被覆盖，请改用新版本号。失败的构建不会创建可发布的 Release。

`SHA256SUMS.txt` 是安装包校验值。当前配置没有代码签名证书，因此生成的是未签名的 Windows 安装包；没有配置软件内自动更新。

当前仓库是私有仓库：发布 Release 不会把仓库变为公开，下载者仍需仓库访问权限。
