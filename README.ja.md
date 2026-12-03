<div align="center">

# <img src="./build/icon.png" width="64" height="64" alt="VRC Photo Atelier"> VRC Photo Atelier

[![GitHub release](https://img.shields.io/github/release/VRCPA/VRC-Photo-Atelier.svg)](https://github.com/VRCPA/VRC-Photo-Atelier/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/VRCPA/VRC-Photo-Atelier/total?color=6451f1)](https://github.com/VRCPA/VRC-Photo-Atelier/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/VRCPA/VRC-Photo-Atelier/ci.yml?branch=master&label=CI)](https://github.com/VRCPA/VRC-Photo-Atelier/actions/workflows/ci.yml)
[![License: GPL-3.0](https://img.shields.io/github/license/VRCPA/VRC-Photo-Atelier?color=blue)](./LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS-lightgrey)](https://github.com/VRCPA/VRC-Photo-Atelier/releases/latest)
[![Discord](https://img.shields.io/badge/discord-join-7289DA?logo=discord&logoColor=white)](https://discord.gg/zJNsnX5q7Q)

| [English](./README.md) | **日本語** | [简体中文](./README.zh-CN.md) |

VRC Photo Atelier（VRCPA）は、VRChat で写真撮影を楽しむユーザー向けのオープンソースの画像編集ツールです。ローカル環境でリニアライト色調補正や AI マスクを使った部分レタッチ、写真管理まで完結でき、VRChat のメタデータ読み込み、LUT 書き出し（Unity 対応）、マンガコマ割り、VirtualLens2 対応のリアルタイムカメラ配信など幅広く連携します。一連の作業全体で MCP 連携にも対応しています（ご利用前にガイドをご確認ください）。

VRChat で撮った写真の編集をもっと手軽にし、撮影から投稿までの手間を減らすことを目的に開発しました。「ソフト・ゲーム内からのカメラ操作 → 写真の自動取り込み → 素早く編集 → SNS へ書き出してシェア」という流れをスムーズにこなせます。

<a href="https://glama.ai/mcp/servers/VRCPA/VRC-Photo-Atelier">
  <img width="380" height="200" src="https://glama.ai/mcp/servers/VRCPA/VRC-Photo-Atelier/badge" alt="VRC Photo Atelier MCP server" />
</a>



# はじめに

最新のインストーラーは[こちら](https://github.com/VRCPA/VRC-Photo-Atelier/releases/latest)からダウンロードできます。

- **Windows**：`VRCPA-Setup-<バージョン>.exe` をダウンロードして実行
- **macOS**：お使いの Mac に合わせて `VRCPA-<バージョン>-mac-arm64.dmg`（Apple Silicon）または `VRCPA-<バージョン>-mac-x64.dmg`（Intel）をダウンロード

初回起動後、`環境設定 → 追加機能` から必要に応じてローカル AI モデル（被写体／背景の切り抜き、空・風景の認識、細かい顔パーツの認識など）をダウンロードできます。アップデート確認は `環境設定 → このアプリについて` から行えます。



# 機能

<div align="left">

- ローカル画像編集・レタッチ
  - WebGL のリニアライト処理をベースに、色温度・色かぶり補正、露光量、ハイライト／シャドウ、白／黒レベル、テクスチャ／明瞭度／かすみの除去、自然な彩度、パラメトリック＆ポイントトーンカーブ、8色 HSL カラーミキサー、3ウェイカラーグレーディング、ワンクリック自動補正を搭載。ローカル AI マスクによる部分補正など、さらに細かな色調調整にも対応しています。
  - 編集内容はすべて元画像と同じフォルダの `.vrcpa` ファイルに保存されるため、元のスクリーンショットには一切手を付けません。いつでも非破壊でやり直せるほか、ビフォーアフター比較や別 PC への移行もそのまま行えます。
- VRChat 写真の自動整理
  - VRChat のデフォルト／カスタム写真フォルダを自動検出し、定期的な自動同期と手動読み込みに対応。ローカルインデックスによって、大量の写真も軽快に閲覧・絞り込み・星評価で管理できます。
  - VRChat 本体の XMP メタデータはもちろん、**VRCX** が書き込んだワールド名、World ID、撮影者、一緒に写っているプレイヤー一覧、撮影日時もローカルで自動読み込みします。
  - ※ この機能を利用するには、VRChat 側で写真のメタデータ保存（Metadata）をオンにするか、より詳しい情報を記録できる [VRCX](https://github.com/vrcx-team/VRCX) を導入してください。
- プリセット管理、`.cube` LUT 読み込み、Unity / OBS 向け書き出し
  - `.json` プリセットや 1D/3D `.cube` LUT の読み込み・管理に対応し、適用量もスライダーで自由に調整できます。`.vrcpa` ファイルには使用中の LUT データが自動で埋め込まれます。
  - 作った色味をワンクリックで汎用 `.cube` LUT（OBS などのフィルターでそのまま利用可能）として書き出せるほか、VRChat ワールド向け（Built-in + Post Processing Stack v2 LDR）の **Unity 用 2D LUT テクスチャ（PNG）** としても書き出せます。詳しくは [LUT インポート・書き出しガイド](./docs/lut.en.md) をご覧ください。VRCPA で仕上げた色味を、そのまま自分の VRChat ワールドへ手軽に反映できます。
- カメラ配信 & VirtualLens2 リモート操作（Windows のみ・任意で有効化）
  - `環境設定 → 追加機能 → VirtualLens2 モード` をオンにすると、標準の OSC / OSCQuery と Spout 共有テクスチャ経由でゲーム内カメラの映像をリアルタイム受信し、WebGL の色調補正をかけた状態でプレビューできます。
  - 6軸カメラ移動、ワールド固定、画面クリックでのピント合わせ、9つのカメラ位置ブックマーク、構図ガイド（三分割法／黄金比／黄金螺旋など）・水準器・フォーカスピーキングに加え、キーフレームとベジェ曲線を使ったカメラワーク再生機能を搭載しています。
  - シャッターを切ると撮影した写真を自動で検出してライブラリへ取り込み、撮影時の色調補正もそのまま引き継ぎます。撮影後すぐに編集画面へ移る設定も可能です。
  - 詳しくは [カメラ配信ガイド](./docs/livecam.md) と対応 Unity プラグイン [VRCPA_For_Unity](https://github.com/sukiromu52/VRCPA_For_Unity) をご覧ください。
- 記念フレーム・プロフィールカード・マンガコマ割り
  - **記念フレーム**：複数のレイアウトを内蔵。VRChat のワールド名や撮影日時をワンクリックで自動入力でき、まとめて一括書き出しも可能です。
  - **プロフィールカード**：VRChat 向けのプロフィールカード作成機能を搭載。バナーとアイコンを自由にトリミングして高解像度で書き出せます。
  - **マンガコマ割り**：4コマや複数コマのテンプレートを備え、コマの自由な分割・結合・斜め割り、多彩なフキダシや擬音・効果音テキスト、縦書きレイアウトに対応。ワンクリックで高解像度 PNG を書き出せます。
- 豊富な書き出し機能（X 複数枚分割 / 比較画像 / メイキング動画）
  - 単体・一括のカスタム書き出しに対応。X（旧 Twitter）向けに最適化した画質プリセットや、横長の写真を複数枚にシームレス分割する機能も内蔵しています。
  - 編集前後の比較画像をワンクリックで作成（クリップボードへ直接コピー可）できるほか、編集履歴全体をタイムラプス風のメイキング動画（MP4）として書き出すこともできます。
- 内蔵 MCP サーバーによる AI アシスタント連携
  - `環境設定 → AI 連携` からローカル MCP（HTTP / stdio）を必要に応じて有効にすると、外部の AI クライアントに色調補正・マスク作成・マンガ制作を手伝ってもらったり、二段階の確認を挟んでカメラ配信を操作させたりできます。各ツールは個別にオン／オフでき、プレビュー送信時にはプライバシー保護（自動ぼかし・マスク）が必ず適用されます。

## そのほか

- 色調補正を Unity ワールドや OBS で使いたい方は、[LUT インポート・書き出しガイド](./docs/lut.en.md) をご覧ください。

- VirtualLens2 のカメラ配信やカメラワーク機能を使うには、[VRCPA_For_Unity](https://github.com/sukiromu52/VRCPA_For_Unity) を導入してください。

- ソースからビルド・開発に参加したい場合は、リポジトリをクローンして Node.js 22+ で以下を実行します。
  ```bash
  npm install
  npm run app      # デスクトップ版を起動
  npm run dist     # Windows インストーラーをビルド
  ```

- 不具合報告や機能リクエスト、プリセットや写真のシェアは [Discord コミュニティ](https://discord.gg/zJNsnX5q7Q) までお気軽にどうぞ。

- 本プロジェクトは [GPL-3.0-or-later](./LICENSE) で公開しています。同梱ライブラリや AI モデルのライセンスは [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) をご確認ください。

</div>

# スクリーンショット

<div align="center">

<h3>ライブラリとメタデータ閲覧</h3>

- ワールド別表示

![readme_1](build/readme_1.png)

- フレンド別表示

![readme_2](build/readme_2.jpg)

<h3>写真編集</h3>

![readme_3](build/readme_3.png)

<h4>マスクと部分レタッチ</h4>

![readme_4](build/readme_4.png)


<h3>カメラ配信（VirtualLens2 モード）</h3>

![readme_5](build/readme_5.png)

<h3>その他の機能</h3>

<h4>マンガコマ割り</h4>

![readme_6](build/readme_6.png)

<h4>記念フレーム</h4>

![readme_7](build/readme_7.png)

<h4>プロフィールカード</h4>

![readme_9](build/readme_9.png)

<h3>書き出しと LUT</h3>

![readme_8](build/readme_8.jpg)






## VRC Photo Atelier は VRChat の利用規約（ToS）に違反しますか？

**結論から言うと、違反しません。**

VRC Photo Atelier は完全に独立した外部の写真編集・撮影支援ツールです。

VRChat クライアントの改変やインジェクション等は一切行わず、MOD でもチートツールでもありません。ライブラリ・メタデータ機能は PC 内のスクリーンショットファイルを読み書きするだけですし、任意のカメラ配信機能も VRChat 公式の **OSC / OSCQuery** と標準の **Spout** テクスチャ共有のみを使うため、VRChat 利用規約の許容範囲内で動作します。

## 動作確認環境

| 項目 | 環境 / バージョン |
| --- | --- |
| OS | Windows 11（※ macOS は Spout が使えないため、配信画面のストリーミングはできません） |
| Memory | 16GB |
| Graphics | GeForce RTX 4080 SUPER |
| VRChat SDK - Avatars/Base | 3.10.6 |
| Modular Avatar | 1.19.0 |
| VirtualLens2 | v2.12.4 |

それ以外の環境の動作は保証しませんが、不具合がありましたら教えていただければ嬉しいです。

---

本リポジトリは [sukiromu52](https://github.com/sukiromu52) によって作成されました。VRC Photo Atelier は VRChat の公式ツールではなく、VRChat および VRChat の制作・運営に公式に関わる個人・団体の見解や立場を代表するものではありません。VRChat および関連するすべての名称・コンテンツは VRChat Inc. の商標または登録商標です。VRChat © VRChat Inc.
