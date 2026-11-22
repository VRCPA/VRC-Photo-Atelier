<div align="center">

# VRC Photo Atelier

**リニアライト処理とオンデバイス AI マスクを備えた、Windows 向けデスクトップ写真現像ソフト**

[English](README.md) · 日本語 · [简体中文](README.zh-CN.md)

[ダウンロード](https://github.com/sukiromu52/VRC-Photo-Atelier/releases) · [機能](#機能) · [ソースからビルド](#ソースからビルド) · [ショートカット](#キーボードショートカット)

</div>

VRC Photo Atelier（VRCPA）は、ライブラリと現像の 2 つのモジュールで構成された、非破壊編集の写真ソフトです。ライブラリで写真を閲覧・レーティング・選別し、現像モジュールで補正します。補正内容は元の写真と同じ場所のサイドカーファイルに保存されるため、元の写真が変更・上書きされることはありません。画像処理はすべて GPU 上の 32 bit 浮動小数点で行い、AI モデルもすべてローカルで動作します。写真がアップロードされることはありません。

## 機能

**補正**
- **基本補正**：ホワイトバランス（選択ツール付き）、露光量、コントラスト、ハイライト、シャドウ、白レベル、黒レベル、テクスチャ、明瞭度、かすみの除去、自然な彩度、彩度、自動補正
- **トーンカーブ**：パラメトリックカーブと、RGB・レッド・グリーン・ブルーのポイントカーブ
- **カラーミキサー**：8 色それぞれの色相・彩度・輝度
- **カラーグレーディング**：シャドウ・中間調・ハイライト・グローバルのカラーホイール、ブレンドとバランス
- **ディテール**：シャープ（適用量・半径・ディテール・マスク）、輝度とカラーのノイズ軽減
- **効果とレンズ補正**：切り抜き後の周辺光量補正、粒子、ゆがみ、周辺光量補正、色収差
- **切り抜きと変形**：縦横比プリセット、カスタム切り抜き、角度補正（写真上のドラッグまたはスライダー）、90° 回転と反転

**AI（オンデバイス）**
- **マスク**：ワンクリックで被写体・空・背景を選択。人物のパーツ（顔と体の肌、髪の毛、眉毛、白目、虹彩、唇、歯、衣服）、風景の要素（空、植生、水域、山、建築物、地面）にも対応
- 手動マスク：ブラシ、線形グラデーション、円形グラデーション、カラー範囲、輝度範囲。コンポーネントは追加・減算・交差で組み合わせられ、マスクごとにトーンカーブ・カラーミキサー・カラーグレーディングを設定できます
- **AI ポートレート**：ガイデッドフィルターによる周波数分離の肌補正、肌の色むら補正、肌を明るく、顔のランドマークを使った小顔、目を明るく、歯を白く

**ワークフロー**
- **ワークスペースフォルダー**：フォルダー内の写真がライブラリに表示され、読み込んだ写真はこのフォルダーにコピーされます
- **非破壊**：補正、ヒストリー、スナップショット、レーティング、フラグ、カラーラベルは写真と同じ場所の `.vrcpa` ファイルに保存され、次回開いたときに読み込まれます
- 適用量を調整できるプリセット（内蔵 10 種とユーザープリセット）、スナップショット、ヒストリー、補正前/補正後の分割表示、クリッピング表示
- 設定のコピー＆ペースト、フィルター条件に合う全写真への同期
- **書き出し**：JPEG・PNG・WebP。書き出し先フォルダー、既存ファイルの扱い、ファイル名、サイズ変更、透かし、書き出し後の処理を設定でき、既定値は環境設定に保存されます
- 一定間隔の**自動保存**と、写真を切り替えるときの保存（任意）
- **インターフェイス**：日本語・英語・簡体字中国語、ダーク・ライト・システムに合わせる

## ダウンロード

1. [Releases](https://github.com/sukiromu52/VRC-Photo-Atelier/releases) から最新の `VRCPA-Setup-x.y.z.exe` をダウンロードします。
2. インストーラーを実行します。インストール先を選択でき、デスクトップとスタートメニューにショートカットが作成されます。
3. **VRC Photo Atelier** を起動し、言語を選んでから、ワークスペースフォルダーを選択または作成します。

インストーラーには基本の MediaPipe モデルが含まれ、Node.js は不要です。RMBG・SegFormer・face-parsing は **設定 → 追加機能** で個別に利用条件を確認してダウンロードします。検証後に自動で有効になり、未導入の機能は UI と MCP の両方で利用不可になります。導入済みモデルはオフラインで動作します。ライセンスが不明確な場合はその旨を表示し、確認によって権利が付与されるわけではありません。MCP 経由で AI に送る写真は、初期設定では手動で指定した範囲だけをぼかします。**設定 → AI / MCP → プライバシー保護** で既定の送信モードと自動検出の厳しさを個別に設定できます。写真ごとの送信モードは右クリックメニューの「AI に見える範囲」から変更できます。

> インストーラーにはコード署名がないため、Windows SmartScreen に「Windows によって PC が保護されました」と表示されることがあります。**詳細情報 → 実行** をクリックしてください。

**動作環境**
- Windows 10 / 11（64 bit）
- WebGL 2 と浮動小数点レンダーターゲット（`EXT_color_buffer_float`）に対応した GPU。ここ数年の GPU であればほぼ対応しています
- 大きな写真で AI マスクを使う場合は、8 GB 以上のメモリを推奨します

**対応ファイル**：JPEG、PNG、WebP、AVIF、BMP、GIF。カメラの RAW ファイル（ARW、CR2、CR3、NEF、DNG、ORF、RW2、PEF、RAF、SRW）は、ファイルに埋め込まれたフルサイズの JPEG プレビューを補正します。センサーの RAW データの現像（デモザイク）は行いません。

## ソースからビルド

Windows 10 / 11 と **Node.js 18 以降**（22 LTS を推奨）が必要です。

```bash
npm install          # 依存パッケージをインストール
npm run fetch-assets # AI モデルのダウンロードと wasm のコピー（基本モデルとランタイムのみ）
npm run app          # ビルドしてデスクトップ版を起動
```

Windows では `一键启动.bat` をダブルクリックしても起動できます。依存関係の確認、アセットのダウンロード、ビルド、起動を順に行います。

| コマンド | 内容 |
| --- | --- |
| `npm run dev` | UI 開発用の Web 版（http://localhost:5173）。ワークスペース、保存、フォルダーへの書き出しはデスクトップ版のみ |
| `npm run app` | ビルドして Electron で起動 |
| `npm run pack` | インストーラーなしでパッケージ化：`release/win-unpacked/VRCPA.exe` |
| `npm run dist` | NSIS インストーラーを作成：`release/VRCPA-Setup-x.y.z.exe` |
| `npm run check-assets` | ダウンロードせずにアセットを検証。不足があれば終了コード 1 |
| `npm run sandbox` | 独立した設定ディレクトリでデスクトップ版を起動し、初回起動などの「クリーンな環境」を検証 |
| `npm run sandbox:fresh` | サンドボックスを初期化してから起動（必ず初回起動ウィザードから） |

### サンドボックス

初回起動ウィザード、言語の選択、オプション AI モデルのダウンロード／削除など、新規インストール時だけに起きる流れはサンドボックスで検証します。`VRCPA_USER_DATA` を `tmp/env/<名前>` に向けるため、日常使いの `%APPDATA%\VRC Photo Atelier` には一切触れません。

```bash
npm run sandbox                                # サンドボックスを作成または再利用してビルド後に起動
npm run sandbox:fresh                          # 「初回起動」に戻してから起動
node scripts/sandbox.mjs --fresh --keep-models # 初期化するがダウンロード済みのモデルは保持
node scripts/sandbox.mjs --list                # サンドボックスの一覧と状態
node scripts/sandbox.mjs --clean               # サンドボックスを削除
```

`沙盒启动.bat` をダブルクリックしても起動できます。既定では `npm run build` の後に `electron .` で起動し、実際の起動経路と同じになります。`--no-build` は既存の `dist/` を再利用し、`--dev` は Vite 開発サーバーに接続します（この場合 `/models/` は Vite が配信するため、ダウンロードしたオプション モデルは実際には読み込まれません）。

### AI アセット

`public/models/`、`public/ort/`、`public/mediapipe/` はリポジトリに含まれていません。

- wasm ランタイムは `node_modules` 内のファイルとまったく同じです。

`npm run fetch-assets` が `scripts/assets.manifest.json` をもとにこれらのフォルダーを再構築します。wasm は `node_modules` からコピーし、モデルは固定したコミットの URL からダウンロードして SHA-256 を検証します。すべて再ダウンロードするには `node scripts/fetch-assets.mjs --force` を実行します。

| ファイル | 用途 | 入手元 |
| --- | --- | --- |
| `rmbg-1.4-fp32.onnx` | 被写体・背景 | [briaai/RMBG-1.4](https://huggingface.co/briaai/RMBG-1.4) |
| `face-parsing-quant.onnx` | 顔のパーツ（19 クラス） | [jonathandinu/face-parsing](https://huggingface.co/jonathandinu/face-parsing) |
| `segformer-b0-ade-quant.onnx` | 空・風景（ADE20K） | [Xenova/segformer-b0-finetuned-ade-512-512](https://huggingface.co/Xenova/segformer-b0-finetuned-ade-512-512) |
| `selfie_multiclass_256x256.tflite` | 人物・髪の毛・肌・衣服 | MediaPipe モデルリポジトリ |
| `face_landmarker.task` | 顔のランドマーク（虹彩、小顔） | MediaPipe モデルリポジトリ |

`onnxruntime-web` や `@mediapipe/tasks-vision` を更新すると、マニフェスト内の古くなった SHA-256 がスクリプトに表示されます。`scripts/assets.manifest.json` を更新してください。

## キーボードショートカット

| 操作 | キー | 操作 | キー |
| --- | --- | --- | --- |
| ライブラリ / 現像 | `G` / `D` | 切り抜きツール | `R` |
| 写真を保存 / すべて保存 | `Ctrl+S` / `Ctrl+Shift+S` | マスクツール | `M` |
| 読み込み | `Ctrl+Shift+I` | マスクのオーバーレイ | `O` |
| 書き出し | `Ctrl+Shift+E` | ホワイトバランス選択ツール | `W` |
| 環境設定 | `Ctrl+,` | ブラシのサイズ | `[` / `]` |
| 取り消し / やり直し | `Ctrl+Z` / `Ctrl+Y` | 補正前を表示（押している間） | `\` |
| 設定をコピー / ペースト | `Ctrl+Shift+C` / `Ctrl+Shift+V` | 補正前/補正後の分割表示 | `Y` |
| 拡大 / 縮小 / ウィンドウに合わせる | `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | クリッピング表示 | `J` |
| 1:1 表示を切り替え | `Z` | レーティング | `0`〜`5` |
| 手のひらツール（押している間） | `Space` | フラグ / 除外 / フラグ解除 | `P` / `X` / `U` |

## 仕組み

- **エンジン**：RGBA16F/32F のレンダーターゲットを使う WebGL 2。補正はリニアライトで行い、明瞭度・かすみの除去・肌補正などのエッジを保つ処理にはガイデッドフィルターを使います。プレビューは表示中の範囲だけをレンダリングし、書き出しはフル解像度をタイル分割してレンダリングします。
- **AI**：ONNX Runtime Web（Worker 上のマルチスレッド WASM）と MediaPipe Tasks Vision。WASM スレッドを使えるように、Electron のウィンドウはクロスオリジン分離されています。
- **デスクトップ**：コンテキスト分離とサンドボックス化したレンダラーを使う Electron。ページからファイルシステムへは小さな preload API 経由でのみアクセスでき、アクセス先は現在のワークスペースと指定した書き出し先フォルダーに限られます。
- **UI**：React 19、[HeroUI v3](https://github.com/heroui-inc/heroui)、Tailwind CSS v4

```
electron/          メインプロセス、preload API、ネイティブダイアログの文言
src/engine/        WebGL パイプライン、シェーダー、ジオメトリ、画像の読み込み
src/ai/            セグメンテーションモデルと ONNX Worker
src/components/    パネル、ダイアログ、共通 UI
src/i18n/          en / ja / zh の辞書
src/settings/      環境設定（言語、外観、保存、書き出しの既定値）
scripts/           アセットのマニフェストと取得スクリプト
```

## トラブルシューティング

**モデルのダウンロードで証明書エラーや `fetch failed` が出る**
社内プロキシやウイルス対策ソフトが HTTPS を中継していると、Node がその証明書を拒否します。スクリプトは自動的にシステムの `curl` に切り替えます。それでも失敗する場合は、`NODE_EXTRA_CA_CERTS` にシステムのルート証明書を指定するか、Node 22.15 以降で次を実行してください。

```bash
set NODE_OPTIONS=--use-system-ca
npm run fetch-assets
```

**パッケージ版を開くと画面が真っ白になる、または AI 機能が動かない**
`public/models` が不足している可能性があります。`npm run fetch-assets` を実行してから、もう一度 `npm run pack` を実行してください。

**`git status` に `public/models` が表示されない**
想定どおりの動作です。[AI アセット](#ai-アセット)を参照してください。

## ライセンス

VRC Photo Atelier のソースコードは [GNU General Public License v3.0 以降](LICENSE)で公開しています。

AI モデルは別の著作物で、それぞれのライセンスに従います。**いくつかのモデルは非商用利用に限られます。** このコードの GPL は、それらのモデルを商用で使う権利を与えるものではありません。

| モデル | 用途 | ライセンス |
|---|---|---|
| [BRIA RMBG-1.4](https://huggingface.co/briaai/RMBG-1.4) | 被写体 / 背景 | 非商用のみ |
| [NVIDIA SegFormer-B0 (ADE20K)](https://huggingface.co/nvidia/segformer-b0-finetuned-ade-512-512) | 空 / 風景 | 非商用のみ（研究・評価目的） |
| [face-parsing](https://huggingface.co/jonathandinu/face-parsing) | 顔のパーツ | 独立したライセンスが不明確。利用許可の確認が必要 |
| MediaPipe Face Landmarker、Selfie Multiclass | 顔のランドマーク、人物のパーツ | Apache-2.0 |

このプロジェクトをフォークして商用で使う場合は、これらのモデルを置き換えるか、各権利者から商用ライセンスを取得してください。条件の全文と同梱ライブラリのライセンスは [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) と [`licenses/`](licenses) にあります。インストーラーにも、アプリのフォルダに `THIRD_PARTY_NOTICES.txt` として同梱しています。

VRChat は VRChat Inc. の商標です。X は X Corp. の商標です。VRC Photo Atelier は個人の独立したプロジェクトで、これらの企業とは関係がなく、承認も受けていません。

