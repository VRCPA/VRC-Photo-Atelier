| [English](./CONTRIBUTING.md) | **日本語** | [简体中文](./CONTRIBUTING.zh-CN.md) |

# VRC Photo Atelier への貢献ガイド

**VRC Photo Atelier（VRCPA）** に興味を持っていただきありがとうございます！バグ報告や機能提案、翻訳の改善、ドキュメント整備、コードの修正・機能追加など、どんな形での参加も大歓迎です。

作業を始める前に、以下の基本ルールに軽く目を通しておいてください。

---

## 参加方法

- **バグ報告・機能提案**：[GitHub Issues](https://github.com/VRCPA/VRC-Photo-Atelier/issues) または [Discord コミュニティ](https://discord.gg/zJNsnX5q7Q) までお寄せください。投稿前に同じ内容の Issue がないか検索をお願いします。
  - **バグ報告**では、OS とバージョン（Windows / macOS・チップ種別）、VRCPA のバージョン、再現手順、本来の挙動と実際の結果、スクリーンショットやエラー内容を添えていただけると助かります。
  - **大きめの変更や新機能**：手戻りを防ぐため、実装を始める前に Issue か Discord で方針を相談しておくとスムーズです。
- **翻訳・ローカライズ**：アプリ内の多言語テキスト（UI 文言・Electron ネイティブダイアログ・内蔵マニュアル）はすべて [locales/](./locales/) 配下の統合 JSON ファイル（`en.json`・`ja.json`・`zh.json`・`zh-Hant.json`）に集約されており、[locales/meta.json](./locales/meta.json) で言語メタ情報を管理しています（ドキュメントは `docs/`）。自然な言い回しへのブラッシュアップ、未翻訳箇所の補完、新言語の追加も歓迎しています。
- **コード修正・新機能・テスト**：バグ修正、パフォーマンス改善、単体テストやデスクトップテストの追加。

---

## プロジェクトの基本原則（厳守）

1. **VRChat 利用規約（ToS）の遵守**
   - VRChat クライアントの改変・インジェクション・フック・書き換えを行うコードや、公式の制限を回避する機能は一切追加しないでください。
   - VRChat との連携は、公式サポートの **OSC / OSCQuery**、標準の **Spout** テクスチャ共有、およびローカルのスクリーンショット読み書きのみに限定します。
2. **ローカル完結と非破壊編集**
   - ユーザーの元スクリーンショットは**決して変更・上書きしません**。編集パラメータはすべて同じフォルダの `.vrcpa` ファイルに保存し、旧バージョンの `.vrcpa` との互換性を維持してください。
   - ユーザーの明示的な同意なく写真やプライバシー情報を外部サーバーへ送信しないでください。MCP / AI ツールを追加・変更する際は、ツールごとの個別オン／オフ、プライバシー保護（Privacy Cover）、およびカメラ配信操作などの重要操作に対する二段階確認を必ず残してください。
3. **ライセンスと外部素材の扱い**
   - 本プロジェクトのソースコードは [GPL-3.0-or-later](./LICENSE) で公開しています。
   - **AI モデルファイル、WASM ランタイムバイナリ、ライセンスが不明確な画像・フォント素材はリポジトリに直接コミットしないでください。**
   - 新しくサードパーティ製ライブラリ・モデル・素材を導入する場合はライセンスの互換性を確認し、[THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) と `licenses/` も合わせて更新してください。

---

## ローカル開発環境

### 必要な環境

- **Node.js 22+**
- **Windows 10 / 11** 推奨（カメラ配信 / Spout / VirtualLens2 機能のデバッグは Windows のみ対応）

### よく使うコマンド

```bash
git clone https://github.com/VRCPA/VRC-Photo-Atelier.git
cd VRC-Photo-Atelier

npm install              # 依存パッケージをインストール
npm run fetch-assets     # 標準 AI モデルの取得と WASM ランタイムのコピー（Git 対象外）
npm run app              # ビルドして Electron デスクトップ版を起動
```

その他の開発用コマンド一覧：

| コマンド | 用途 |
| --- | --- |
| `npm run dev` | フロントエンドの Vite 開発サーバー（`http://localhost:5173`）を起動。UI 調整向け（ワークスペース・保存・書き出しはデスクトップ版が必要） |
| `npm run sandbox` | 独立した設定フォルダ（`tmp/env/`）でデスクトップ版を起動。普段の設定を汚さずに検証できます |
| `npm run sandbox:fresh` | サンドボックスを初期化して起動。初回起動フローやオプションモデルのダウンロード検証に便利です |
| `npm test` | Node 単体テストを実行 |
| `npm run test:desktop` | Electron デスクトップ版の結合・レンダリングテストを実行 |
| `npm run dist` | Windows インストーラーをビルド（`release/` に出力） |

### ディレクトリ構成

```text
electron/          Electron メインプロセス、IPC、写真インデックス、MCP サーバー、カメラ配信（OSC/Spout）
src/engine/        WebGL リニアライト描画パイプライン、シェーダー、幾何変換、画像デコード
src/ai/            ローカル AI マスクモデル、ONNX Worker、オプションモデル管理
src/components/    UI コンポーネント、モーダル、各機能パネル
locales/           統合多言語 JSON（UI・Electron ダイアログ・内蔵ガイド）と meta.json
src/i18n/          フロントエンド向け i18n ローダー・フォーマット補助
src/guide/         内蔵ガイドの構造・アンカー・インタラクティブツアー定義（文言は locales/ に集約）
src/settings/      アプリ環境設定の管理
scripts/           アセット取得、自動テスト、ビルド補助スクリプト
docs/              機能ガイド・開発ドキュメント
```

---

## PR 提出前のチェックリスト

機能追加や修正ごとに `master` ブランチから別ブランチを切り、PR を出す前に CI と同じチェックをローカルで通してください。

```bash
node scripts/check-release-version.mjs
npx tsc -b
node scripts/gen-test-luts.mjs
npm test
npx vite build
```

デスクトップ操作、WebGL 描画、カメラ配信、マスク、プロフィールカード、マンガコマ割りに関わる変更では、該当するデスクトップテストも実行してください（`npm run test:desktop` または `node scripts/run-tests.mjs --desktop <テスト名>`）。

あわせて以下も確認をお願いします。
- **1 PR につき 1 テーマ**：機能修正に関係ない一括フォーマットや大規模リファクタリングは混ぜないでください。
- **多言語文言の同期**：UI・Electron ダイアログ・内蔵ガイドのテキストを追加・変更したら、`locales/` 配下の全言語ファイル（`en.json`・`ja.json`・`zh.json`・`zh-Hant.json`）を合わせて更新してください（自信がない言語があれば PR に一言添えてください）。
  - **新しい言語を追加する手順**：
    1. `locales/en.json` を `locales/<locale>.json` としてコピーし、`ui`・`electron`・`guide` セクションを翻訳します。
    2. `locales/meta.json` に言語メタ情報（`code`・`native`・`english`・`tag`・`shadowbanLanguage`）を登録します。Electron ダイアログ（`electron/l10n.cjs`）および AI Shadowban プロンプト言語（`electron/shadowban.cjs`）は自動で反映されます。
    3. `src/i18n/bundles.ts` で新しい JSON を読み込み、`Locale` ユニオン型に言語コードを追加します（`src/i18n/index.ts`・`src/settings/settings.ts`・`src/guide/catalog.ts` へ自動反映されます）。
    4. 必要に応じて JSON に統合できない設定を更新します：`package.json` の `build.electronLanguages`（Electron パッケージ言語）、`src/styles/theme.css`・`src/styles/screens.css`（言語別フォント指定）、および必要に応じてテストの検証ルール（`scripts/test-guide-catalog.cjs`・`scripts/test-i18n.cjs`）。（ガイドの構造・挙動は `src/guide/content/*.ts` にあり、言語追加のみであれば変更不要です。）
- **変更内容の共有**：PR の本文に「何を変えたか・なぜ変えたか・どう確認したか」を書き、UI に変化があればスクリーンショットや動画を添付してください。
- **AI 支援コーディングについて**：AI ツールを使った実装は問題ありませんが、提出前に必ずご自身でコードを確認し、ローカルで実機テストを通してください。未確認のまま大量生成したコードの提出はご遠慮ください。

---

## ライセンスとコントリビューター表記

- 本リポジトリへ Pull Request を提出すると、そのコードは本プロジェクトの [GPL-3.0-or-later](./LICENSE) ライセンスで公開されることに同意したものとみなされます。
- PR が `master` にマージされると、リリースビルド時に [scripts/sync-contributors.mjs](./scripts/sync-contributors.mjs) が GitHub アカウントを自動同期し、アプリ内の `環境設定 → このアプリについて` にあるコントリビューター一覧へ表示されます。

---

## 追加事項

本プロジェクトの開発に参加いただくにあたり、以下の内容に同意していただく必要があります。

- GitHub に馴染みのない VRChat ユーザーでも手軽にダウンロードできるよう、[sukiromu52](https://github.com/sukiromu52) の BOOTH ショップにて最新版を無料配布することを承諾いただきます。配布物には、ご提供いただいた修正コードが含まれる場合があります。
