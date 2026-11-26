<div align="center">

# <img src="./build/icon.png" width="64" height="64" alt="VRC Photo Atelier"> VRC Photo Atelier

[![GitHub release](https://img.shields.io/github/release/sukiromu52/VRC-Photo-Atelier.svg)](https://github.com/sukiromu52/VRC-Photo-Atelier/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/sukiromu52/VRC-Photo-Atelier/total?color=6451f1)](https://github.com/sukiromu52/VRC-Photo-Atelier/releases/latest)
[![GitHub Workflow Status](https://img.shields.io/github/actions/workflow/status/sukiromu52/VRC-Photo-Atelier/ci.yml?branch=master)](https://github.com/sukiromu52/VRC-Photo-Atelier/actions/workflows/ci.yml)
[![Discord](https://img.shields.io/badge/discord-join-7289DA?logo=discord&logoColor=white)](https://discord.gg/zJNsnX5q7Q)

| [English](./README.md) | **日本語** | [简体中文](./README.zh-CN.md) |

VRC Photo Atelier（VRCPA）は、VRChat で写真撮影を楽しむユーザー向けに作られたオープンソースのデスクトップ写真現像・クリエイティブワークベンチです。ローカル環境でリニアライト色調補正、AI マスクによる部分レタッチ、写真管理まで完結し、VRChat アルバムのメタデータ解析、LUT 書き出し（Unity 対応）、マンガコマ割り、VirtualLens2 対応のリアルタイムカメラ配信といった機能と深く連携します。ワークフロー全体で MCP 連携に対応していますが、ご利用前に使用説明をご確認いただく必要があります。

本ソフトは、VRChat プレイヤーが自分の写真をより手軽に編集し、作業ワークフローを軽減することを目的として開発されました。「ソフト／ゲーム内からのカメラ操作 → 写真の自動読み込み → 素早く編集 → SNS へ書き出し・シェア」までの一連の流れを実現します。



# はじめに

最新のインストーラーは[こちら](https://github.com/sukiromu52/VRC-Photo-Atelier/releases/latest)からダウンロードできます：

- **Windows**：`VRCPA-Setup-<バージョン>.exe` をダウンロードして実行
- **macOS**：お使いのチップに合わせて `VRCPA-<バージョン>-mac-arm64.dmg`（Apple Silicon）または `VRCPA-<バージョン>-mac-x64.dmg`（Intel）をダウンロード

初回起動後、アプリ内の `環境設定 -> 追加機能` から必要に応じてオプションのローカル AI モデル（被写体／背景の切り抜き、空／風景のセグメンテーション、詳細な顔パーツ解析など）をダウンロードできます。また、`環境設定 -> このアプリについて` から新バージョンの確認も行えます。



# 機能

<div align="left">

- ローカル現像・レタッチ機能
  - WebGL ベースのリニアライトレンダリングパイプラインを採用し、色温度・色かぶり補正、露光量、ハイライト／シャドウ、白／黒レベル、テクスチャ／明瞭度／かすみの除去、自然な彩度、パラメトリック＆ポイントトーンカーブ、8チャンネル HSL カラーミキサー、3ウェイカラーグレーディング、ワンクリック自動補正を備えています。ローカル AI マスクによる部分レタッチをはじめ、さらに細かな色調編集にも対応しています。
  - すべての編集パラメータは元画像と同じフォルダ内の `.vrcpa` サイドカーファイルに保存されるため、元のスクリーンショットを変更することは一切ありません。いつでも非破壊で元に戻せるほか、分割比較や別デバイスへの移行も手軽に行えます。
- VRChat 写真アルバムの自動整理機能
  - VRChat のデフォルトまたはカスタムの写真保存フォルダを自動検出し、定期自動同期と手動読み込みに対応。ローカルインデックスにより、ゲーム内で撮った写真を高速に閲覧・絞り込み・星評価で管理できます。
  - VRChat 本体の XMP メタデータに加え、**VRCX** によって書き込まれたワールド名、World ID、撮影者、一緒に写っているプレイヤー一覧、撮影日時をローカルで自動解析します。
  - 注意！この機能を使うには、VRChat 側で写真のメタデータ（Metadata）機能を有効にするか、より詳細なデータを取得するために [VRCX](https://github.com/vrcx-team/VRCX) を導入する必要があります！
- プリセット管理、`.cube` LUT 読み込み、Unity / OBS 向け書き出し
  - `.json` プリセットや 1D/3D `.cube` LUT の読み込み・管理に対応し、プリセットの適用量も自由に調整できます。`.vrcpa` ファイルには参照している LUT データが自動で埋め込まれます。
  - 作成した色調補正をワンクリックで汎用 `.cube` LUT（OBS などのソフトでそのまま利用可能）として書き出せるほか、VRChat ワールド向け（Built-in + Post Processing Stack v2 LDR）の **Unity 2D ルックアップテクスチャ（PNG）** としても書き出せます。詳しくは [LUT インポート・書き出しガイド](./docs/lut.en.md)をご覧ください。つまり、VRCPA で好みの色味を仕上げて、そのまま VRChat のワールドへ素早く反映できます！
- カメラ配信 & VirtualLens2 リモート操作（Windows のみ・オプションで有効化）
  - `環境設定 -> 追加機能 -> VirtualLens2 モード` を有効にすると、標準の OSC / OSCQuery と Spout 共有テクスチャを通じて、ゲーム内のカメラ映像をデスクトップ側でリアルタイム受信し、WebGL によるリアルタイム色調補正プレビューを重ねて確認できます。
  - 6軸カメラ操作、ワールド固定、画面クリックでのフォーカス合わせ、9つのカメラ位置ブックマーク、構図ガイド（三分割法／黄金比／黄金螺旋など）／水準器／フォーカスピーキングに加え、ビジュアルキーフレームとベジェ速度カーブによるカメラワーク再生機能を備えています。
  - シャッターを切ると撮影された写真を自動で追跡してライブラリに読み込み、撮影時の色調補正をそのまま保持します。撮影後すぐに編集画面へ移る設定も可能です。
  - 詳しくは [カメラ配信ガイド](./docs/livecam.md) および対応 Unity プラグイン [VRCPA_For_Unity](https://github.com/sukiromu52/VRCPA_For_Unity) をご覧ください。
- 記念フレーム・プロフィールカード・マンガコマ割り
  - **記念フレーム**：複数のレイアウトスタイルを内蔵し、VRChat のワールド名や撮影日時をワンクリックで自動入力。一括書き出しにも対応しています！
  - **プロフィールカード**：VRChat 用のプロフィールカード作成機能を内蔵。バナーとアイコンを自由にトリミングして高解像度のカード画像として書き出せます。
  - **マンガコマ割り**：4コマや複数コマのテンプレートを用意し、コマの自由な分割・結合・斜め割り、多彩なフキダシや擬音・効果音テキスト、縦書きレイアウトに対応。ワンクリックで高解像度 PNG として書き出せます。
- 多彩な書き出し機能（X 複数枚分割／ビフォーアフター比較画像／編集過程動画）
  - 単体・一括のカスタム書き出しに対応し、X（Twitter）向けに最適化された画質プリセットや、複数枚への横方向シームレス分割トリミングを内蔵しています。
  - 補正前後の比較画像をワンクリックで生成（クリップボードへの直接コピーにも対応）できるほか、編集履歴全体を編集過程のタイムラプス動画（MP4）として書き出すこともできます。
- 内蔵 MCP サーバーによる AI アシスタントとの共同制作
  - `環境設定 -> AI 連携` から必要に応じてローカル MCP インターフェース（HTTP / stdio）を有効にすることで、外部 AI クライアントに色調補正、マスク作成、マンガ制作を手伝ってもらったり、二段階確認による許可のもとでカメラ配信を操作させたりできます。各ツールは個別にオン／オフでき、プレビュー画像にはプライバシー遮蔽が強制的に適用されます。

## その他いろいろ

- 色調補正を Unity ワールドや OBS 向けに書き出す方法を知りたい方は、[LUT インポート・書き出しガイド](./docs/lut.en.md)をご覧ください

- VirtualLens2 のカメラ配信やカメラワーク操作を設定したい方は、[VRCPA_For_Unity](https://github.com/sukiromu52/VRCPA_For_Unity) を導入してください

- ソースからビルドしたり開発に参加したい方は、リポジトリをクローン後、Node.js 22+ で以下を実行してください：
  ```bash
  npm install
  npm run app      # デスクトップ版を起動
  npm run dist     # Windows インストーラーをビルド
  ```
  
- 不具合の報告やご提案、プリセットや撮影作品のシェアなどは、ぜひ [Discord コミュニティ](https://discord.gg/zJNsnX5q7Q)へご参加ください

- 本プロジェクトは [GPL-3.0-or-later](./LICENSE) ライセンスのもとでオープンソース公開されています。サードパーティ製コンポーネントおよびモデルのライセンス表記については [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) をご覧ください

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






## VRC Photo Atelier は VRChat の利用規約に違反しますか？

**結論から言うと、違反しません。**

VRC Photo Atelier は完全に独立した外部のデスクトップ写真編集・撮影支援ツールです。

VRChat クライアントに対して改変・インジェクション・書き換えなどを一切行わず、MOD でもチートツールでもありません。ライブラリおよびメタデータ機能はお使いの PC に保存されているローカルのスクリーンショットファイルを読み書きするだけであり、オプションのカメラ配信機能も VRChat が公式にサポートする **OSC / OSCQuery** プロトコルおよび標準の **Spout** テクスチャ共有のみを使用して通信するため、完全に VRChat 利用規約の許容範囲内で動作します。

---

本リポジトリは [sukiromu52](https://github.com/sukiromu52) によって作成されました。VRC Photo Atelier は VRChat の公認ではなく、VRChat および VRChat の制作・運営に公式に関わる個人・団体の見解や立場を代表するものではありません。VRChat および関連するすべての名称・コンテンツは VRChat Inc. の商標または登録商標です。VRChat © VRChat Inc.
