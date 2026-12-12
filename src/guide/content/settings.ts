import { Bot, Cpu, HardDrive, Keyboard, Settings, Video, Wrench } from 'lucide-react';
import type { GuideCategory } from '../types';

export const guideSettings: GuideCategory = {
  id: 'settings',
  icon: Settings,
  title: { zh: '设置与扩展', 'zh-Hant': '設定與擴充', ja: '設定と拡張', en: 'Settings & extensions' },
  topics: [
    {
      // 依据：SettingsModal.tsx general 页
      id: 'settings-general',
      icon: Wrench,
      settingsTab: 'general',
      steps: [],
      text: {
        zh: {
          title: '常规设置',
          summary: '调整界面语言、深浅外观、环境背景、图库浏览模式、自动调整风格与自定义标签。',
          howTo: [
            '在「语言」切换界面语言，在「外观」选择深色、浅色或跟随系统。',
            '开启「环境背景」可用当前照片的柔和色彩作为窗口背景。',
            '可切换「图库模式」与「自动调整风格」（VRChat / 通用）。',
            '在「标签」区块添加、改名或删除标签，在「启动」设置是否自动打开上次的工作目录。',
          ],
          tips: [
            '判断照片色彩时，建议使用深色外观以减少周围界面亮度干扰。',
          ],
          steps: {},
        },
        'zh-Hant': {
          title: '一般設定',
          summary: '設定介面語言、外觀主題、氛圍背景、圖庫模式、自動調色風格、標籤與啟動行為。',
          howTo: [
            '選擇「語言」與「外觀」（「深色」、「淺色」或「跟隨系統」）。',
            '切換「氛圍背景」，以目前照片的柔和色調點綴視窗背景。',
            '切換「圖庫模式」（VRChat／標準）與「自動調色風格」（VRChat／標準）。',
            '在「標籤」管理自訂標籤，在「啟動」設定是否自動開啟上次的工作區。',
          ],
          tips: [
            '判讀色彩與對比時，建議使用深色外觀。',
          ],
          steps: {},
        },
        ja: {
          title: '一般設定',
          summary: '表示言語、外観テーマ、写真に合わせた背景色、ライブラリモード、自動補正スタイル、タグなどを設定します。',
          howTo: [
            '「言語」と「外観」（ダーク／ライト／システムに合わせる）を選択します。',
            '「写真に合わせた背景色」をオンにすると、現在の写真の色をウィンドウ背景に反映します。',
            '「ライブラリモード」や「自動補正のスタイル」（VRChat／標準）を切り替えます。',
            '「タグ」でタグの管理を、「起動」で前回のワークスペースを開くかを設定します。',
          ],
          tips: [
            '正確な色判断にはダークテーマの使用をおすすめします。',
          ],
          steps: {},
        },
        en: {
          title: 'General settings',
          summary: 'Configure language, appearance, ambient background, library mode, auto style, tags, and startup behavior.',
          howTo: [
            'Choose your "Language" and "Appearance" ("Dark", "Light", or "Follow system").',
            'Toggle "Ambient background" to tint the window softly with colors from the active photo.',
            'Switch "Library mode" ("VRChat" or "Standard") and "Auto style" ("VRChat" or "Standard").',
            'Manage custom tags under "Tags" and startup workspace behavior under "Startup".',
          ],
          tips: [
            'Dark appearance is recommended when judging color and contrast.',
          ],
          steps: {},
        },
      },
    },
    {
      // 依据：ExtraFeaturesPanel.tsx、extra.*、electron/optional-models.json
      id: 'settings-extra',
      icon: Cpu,
      requires: ['desktop'],
      settingsTab: 'extra',
      steps: [],
      text: {
        zh: {
          title: '额外功能（可选 AI 模型）',
          summary: '基础人物与五官识别已内置。场景分割可按硬件建议在轻量版与高清版之间自选，也可下载隐私遮挡。若列表里有人脸增强模型，可在查看许可后下载。',
          howTo: [
            '在「设置 → 额外功能」查看硬件摘要，以及主体抠图、场景、人脸与隐私遮挡。',
            '场景分割在同一张卡片中选择轻量版或高清版。带推荐徽章的是当前硬件更合适的一档。',
            '切换档位后需重新勾选该模型的许可。先查看上游许可说明，同意后再下载并启用。',
            '两档都下载后，可切换当前使用的一档，或删除并停用。',
          ],
          tips: [
            '基础五官蒙版、亮眼与美白牙齿无需下载。',
            '轻量版约 23 MB，CPU 约 123 ms；高清版边缘更精细，独显约 83 ms，但约 226 MB，纯 CPU 约 3.6 秒。',
            '下载前请自行阅读并确认模型上游许可条款。',
          ],
          steps: {},
        },
        'zh-Hant': {
          title: '擴充功能（選用 AI 模型）',
          summary: '基礎人物與五官遮色片已內建。場景分割依硬體建議提供輕量版與高畫質版，亦可選裝隱私遮蔽與人臉增強模型。',
          howTo: [
            '開啟「設定 → 擴充功能」檢視硬體摘要，以及主體、場景、人臉與隱私遮蔽卡片。',
            '場景分割卡片可選輕量版或高畫質版，徽章會標示較適合目前硬體的版本。',
            '切換版本會重設條款勾選狀態；請先詳閱原始授權條款，同意後再下載。',
            '兩個場景版本皆安裝後，可自由切換使用中版本，或移除任一版本。',
          ],
          tips: [
            '基礎五官遮色片、雙眼提亮與牙齒美白無需下載。',
            '輕量版約 23 MB（CPU 約 123 ms）；高畫質版邊緣細緻且獨顯約 83 ms，但純 CPU 約 3.6 秒。',
            '下載前請務必親自詳閱各模型的原始授權條款。',
          ],
          steps: {},
        },
        ja: {
          title: '追加機能（オプション AI モデル）',
          summary: '人物・顔パーツの検出は内蔵機能です。被写体・空・風景の検出やプライバシー保護などの追加モデルは、利用条件を確認してダウンロードできます。',
          howTo: [
            '「追加機能」で、被写体、空・風景、顔パーツ、プライバシー保護のモデルを確認します。',
            '空・風景の検出は軽量版か高画質版を選びます。「おすすめ」はお使いのハードウェアに応じた候補です。',
            'モデルごとの利用条件を読み、同意してからダウンロードします。',
            '両方のモデルをダウンロードした場合は、使用するモデルを切り替えたり、削除したりできます。',
          ],
          tips: [
            '基本の顔パーツマスク、目の明るさ補正、歯のホワイトニングはダウンロード不要です。',
            '軽量版は約 23 MB、CPU で約 123 ms。高画質版は輪郭が精細で単体 GPU 約 83 ms ですが、約 226 MB、CPU のみでは約 3.6 秒です。',
            'ダウンロード前に必ず各モデルの利用条件をご自身で確認してください。',
          ],
          steps: {},
        },
        en: {
          title: 'Extra features (optional AI)',
          summary: 'People and facial-feature masks are built in. Scene segmentation offers Lite and High quality from the hardware suggestion. Privacy cover is optional. Download a listed face model only after reviewing its license.',
          howTo: [
            'Open "Settings → Extra features" for the hardware summary and the subject, scene, face, and privacy cards.',
            'On the scene card, choose Lite or High quality. The badge marks the tier that fits this hardware.',
            'Switching tiers clears the license checkbox. Read the upstream terms, then agree and download.',
            'When both scene tiers are installed, switch the active one or delete either tier.',
          ],
          tips: [
            'Basic feature masks, eye brightening, and teeth whitening need no download.',
            'Lite is about 23 MB and ~123 ms on CPU. High quality has finer edges and ~83 ms on a discrete GPU, but is about 226 MB and ~3.6 s on CPU only.',
            'Always review each model’s upstream license terms yourself before downloading.',
          ],
          steps: {},
        },
      },
    },
    {
      id: 'settings-livecam',
      icon: Video,
      requires: ['desktop'],
      settingsTab: 'extra',
      steps: [],
      text: {
        zh: {
          title: '相机推流与遥控拍照',
          summary: '配合 VirtualLens2 与 VRCPA 插件，在软件里实时预览游戏画面、调色、移动机位并拍照，照片可带着调色直接进入修图。',
          howTo: [
            '设置里开 VirtualLens2 模式，推流页按清单点开启。',
            '画面右上角可开构图线、峰值与虚拟摄像头，O 切构图线。',
            '下方调机位、镜头与拍摄；右栏相机页可设 Print 与虚拟摄像头。',
            '按快门、空格或右键操控中点左键拍照；AI 操控需在设置里允许。',
            '曲线窗口横轴为秒，拖点改时间；框选多点套预设作用于整段，可还原。',
          ],
          tips: [
            '需模型装有 VirtualLens2 与 VRCPA 插件，并开启 OSC。',
            '自动切换 Print 需 VRChat+ 会员；虚拟摄像头驱动按需一键安装。',
            '构图线与峰值只在预览显示，不进照片也不进虚拟摄像头。',
          ],
          steps: {},
        },
        'zh-Hant': {
          title: '相機串流與遙控拍攝',
          summary: '搭配 VirtualLens2 與 VRCPA 外掛，即時預覽 VRChat 畫面、調色、運鏡與拍攝，並帶著調色進入修圖。',
          howTo: [
            '在設定開啟 VirtualLens2 模式，並依相機串流頁的清單步驟啟動。',
            '畫面右上工具列可切換參考線、峰值對焦與虛擬攝影機（O 切換參考線）。',
            '下方面板操控機位、鏡頭與快門；右側「相機」分頁可設 Print 與虛擬攝影機。',
            '按拍攝鈕、空白鍵或右鍵移動時點左鍵拍照；AI 控制可在設定中授權。',
            '曲線視窗橫軸為秒數，拖曳節點調整時間；選取多段套用預設集後可重設。',
          ],
          tips: [
            '虛擬化身需安裝 VirtualLens2 與 VRCPA 配套外掛，並開啟 OSC。',
            '自動切換 Print 模式需具備 VRChat+；虛擬攝影機驅動可於右側分頁單鍵安裝。',
            '構圖參考線與峰值對焦僅顯示於預覽，不會出現在照片或虛擬攝影機輸出中。',
          ],
          steps: {},
        },
        ja: {
          title: 'カメラ配信とリモート撮影',
          summary: 'VirtualLens2 と VRCPA プラグインで映像をプレビューし、色調整・カメラ操作・撮影ができます。色調整を引き継いで画像編集を開けます。',
          howTo: [
            'VirtualLens2 モードをオンにし、カメラ配信画面の案内に沿って接続します。',
            '画面右上で構図ガイド・ピーキング・仮想カメラを切り替えます。',
            '下部で移動・レンズ調整・撮影、右側の「カメラ」タブで Print や仮想カメラを設定します。',
            'シャッターボタン、Space キー、右クリック操作中の左クリックで撮影します。',
            'カーブの時間軸は秒単位です。複数選択時のプリセットは、最初から最後のキーまでに適用されます。',
          ],
          tips: [
            'アバターに VirtualLens2 と VRCPA プラグイン、OSC が必要です。',
            'Print 自動切替には VRChat+ が必要です。仮想カメラのドライバーは右側のパネルから導入できます。',
            'ガイド・ピーキングはプレビュー専用で、写真や仮想カメラには写りません。',
          ],
          steps: {},
        },
        en: {
          title: 'Live Cam and remote capture',
          summary: 'Use VirtualLens2 and the VRCPA plug-in to preview, grade, move the camera, and take photos in VRChat. Open each shot in Develop with the live grade applied.',
          howTo: [
            'Turn on VirtualLens2 Mode in Settings, then follow the checklist on Live Cam to start.',
            'Guides, peaking and the virtual camera toggle sit on the picture toolbar (O cycles guides).',
            'Use the deck for pose, lens and shutter; use the right Camera tab for Print mode and virtual camera.',
            'Shoot with the shutter, Space, or left-click while right-click moving. AI control is opt-in in Settings.',
            'In the Curve window, drag key dots in seconds; presets shape the whole selected span and can be reset.',
          ],
          tips: [
            'The avatar needs VirtualLens2, the VRCPA plug-in and OSC.',
            'Auto Print mode requires VRChat+; install the virtual camera driver once from the Camera tab.',
            'Guides and peaking never appear in photos or the virtual camera feed.',
          ],
          steps: {},
        },
      },
    },
    {
      // 依据：McpSettingsPanel.tsx、McpToolSettings.tsx、mcp.*
      id: 'settings-mcp',
      icon: Bot,
      requires: ['desktop'],
      settingsTab: 'mcp',
      steps: [],
      text: {
        zh: {
          title: 'AI 接入（MCP）',
          summary: '让外部 MCP AI 客户端查看当前照片预览并调整参数、蒙版或漫画，所有修改均可撤销。',
          howTo: [
            '阅读并同意「AI 接入（MCP）用户协议」后，开启「开启 AI 接入」。',
            '复制端口、令牌或配置片段填入 Claude、Cursor 等客户端。',
            '在「MCP 工具管理」搜索并逐个开启或关闭允许 AI 调用的工具。',
            '开启后顶栏会出现「AI 接入」状态按钮，点击可快速回到此设置页。',
          ],
          tips: [
            'Shadowban 检测也在本页设置，开启前请阅读隐私与费用说明。',
          ],
          steps: {},
        },
        'zh-Hant': {
          title: 'AI 存取（MCP）',
          summary: '讓外部 MCP AI 用戶端檢視預覽並調整修圖參數、遮色片或漫畫，所有變更皆可復原。',
          howTo: [
            '詳閱並同意 AI 存取使用者同意書後，開啟「啟用 AI 存取」。',
            '複製連接埠、權杖或設定填入 Claude、Cursor 等用戶端。',
            '在 MCP 工具清單中個別啟用或停用開放給 AI 的工具。',
            '啟用後頂欄會顯示「AI 存取」狀態按鈕，點擊可快速返回設定。',
          ],
          tips: [
            'Shadowban 檢測亦在此分頁設定，啟用前請先確認隱私與費用說明。',
          ],
          steps: {},
        },
        ja: {
          title: 'AI 連携（MCP）',
          summary: '外部の MCP 対応 AI クライアントからプレビュー確認や補正・マスク・マンガ編集を実行でき、変更は取り消せます。',
          howTo: [
            '利用規約に同意してから「AI 連携を有効にする」をオンにします。',
            '表示された接続設定を、Claude や Cursor などの MCP 対応クライアントに追加します。',
            '「MCP ツール管理」で各ツールを個別にオン・オフできます。',
            '有効にすると上部に「AI 連携」ボタンが表示され、設定へすぐ戻れます。',
          ],
          tips: [
            'シャドウバン判定もこのページから設定します。送信内容と費用の説明を確認してください。',
          ],
          steps: {},
        },
        en: {
          title: 'AI Access (MCP)',
          summary: 'Let external MCP AI clients view previews and adjust edits, masks, or comics; every change can be undone.',
          howTo: [
            'Review and accept the AI Access user agreement, then turn on "Enable AI Access".',
            'Copy the port, access token, or client snippet into Claude, Cursor, or another MCP client.',
            'Use the MCP tools list to enable or disable individual tools.',
            'When enabled, an "AI Access" status button appears in the top bar for quick access.',
          ],
          tips: [
            'Shadowban check is also configured on this tab; check its privacy and billing notes before enabling.',
          ],
          steps: {},
        },
      },
    },
    {
      // 依据：StorageSettingsPanel.tsx、storage.*
      id: 'settings-storage',
      icon: HardDrive,
      requires: ['desktop'],
      settingsTab: 'storage',
      steps: [],
      text: {
        zh: {
          title: '存储与缓存',
          summary: '查看缩略图、图库元数据缓存与本机漫画数据的磁盘占用，并按需安全清理。',
          howTo: [
            '点击「刷新统计」查看「可重建缓存」与「本机漫画数据」的占用大小。',
            '清理其他工作目录的缩略图或元数据缓存（下次扫描会按需重建）。',
            '在「本机漫画数据」按项目清理旧历史版本（保留当前画布），或回收闲置素材。',
          ],
          tips: [
            '当前工作目录的缩略图与仍被引用的漫画素材会受保护，不会被清理。',
          ],
          steps: {},
        },
        'zh-Hant': {
          title: '儲存空間與快取',
          summary: '檢視可重建的縮圖／中繼資料快取與本機漫畫資料的磁碟佔用，並安全清理。',
          howTo: [
            '點擊「重新整理統計」測量「可重建快取」與「本機漫畫資料」的大小。',
            '清除其他工作區的縮圖或圖庫中繼資料快取（下次掃描時會自動重建）。',
            '針對個別漫畫專案清除舊歷史紀錄（保留目前畫布），或清理未使用的圖片。',
          ],
          tips: [
            '目前工作區的縮圖與本機漫畫專案仍連結的圖片都會受到保護。',
          ],
          steps: {},
        },
        ja: {
          title: 'ストレージ',
          summary: 'サムネイルやメタデータのキャッシュと、端末内のマンガデータの容量を確認・整理できます。',
          howTo: [
            '「使用量を更新」で「再生成できるキャッシュ」と「この端末のマンガデータ」を確認します。',
            '他のワークスペースのサムネイルやメタデータキャッシュを削除できます（必要時に再生成されます）。',
            '現在の状態を残してマンガの履歴を削除したり、未使用の画像を削除したりできます。',
          ],
          tips: [
            '現在のワークスペースのサムネイルや、プロジェクトから参照中の画像は保護されます。',
          ],
          steps: {},
        },
        en: {
          title: 'Storage & cache',
          summary: 'Check disk usage for rebuildable thumbnail/metadata caches and local comic data, and clear them safely.',
          howTo: [
            'Click "Refresh stats" to measure "Rebuildable caches" and "Local comic data".',
            'Clear thumbnails from other workspaces or library metadata caches (rebuilt on next scan).',
            'Clear old comic history per project (keeping the current canvas) or reclaim unused comic images.',
          ],
          tips: [
            'Current workspace thumbnails and images still linked by local comic projects are protected.',
          ],
          steps: {},
        },
      },
    },
    {
      // 依据：SettingsModal.tsx shortcuts 页、keys.*
      id: 'settings-shortcuts',
      icon: Keyboard,
      settingsTab: 'shortcuts',
      steps: [],
      text: {
        zh: {
          title: '快捷键',
          summary: '查看全局、视图、修改照片与星级旗标的常用键盘快捷键。',
          howTo: [
            '`F1` 打开手册，`Ctrl+,` 设置，`G` 图库，`D` 修改照片。',
            '`Ctrl+S` 保存，`Ctrl+Shift+E` 导出。',
            '`Ctrl+Z` 撤销，`Ctrl+Y` 重做。',
            '`R` 裁剪、`M` 蒙版、`O` 叠加、`W` 吸管、`Y` 对比。',
            '`P` 留用、`X` 排除、`U` 取消、`1`–`5` 星级、`0` 清除。',
          ],
          steps: {},
        },
        'zh-Hant': {
          title: '快捷鍵',
          summary: '一覽導覽、檢視、修圖與標記照片所需的鍵盤快捷鍵。',
          howTo: [
            '`F1` 開啟手冊、`Ctrl+,` 設定、`G` 前往圖庫、`D` 前往修圖。',
            '`Ctrl+S` 儲存、`Ctrl+Shift+E` 匯出。',
            '`Ctrl+Z` 復原、`Ctrl+Y` 重做、`W` 白平衡吸管。',
            '`R` 裁切、`M` 遮色片、`O` 覆蓋、`W` 白平衡、`Y` 對照。',
            '`P` 精選、`X` 排除、`U` 取消、`1`–`5` 星等、`0` 清除。',
          ],
          steps: {},
        },
        ja: {
          title: 'ショートカット',
          summary: '一般・表示・画像編集・評価とフラグの主なショートカット一覧を確認できます。',
          howTo: [
            '`F1` でガイド、`Ctrl+,` で設定、`G` でライブラリ、`D` で画像編集を開きます。',
            '`Ctrl+S`保存、`Ctrl+Shift+S`すべて保存、`Ctrl+Shift+E`書き出し。',
            '`Ctrl+Z` 元に戻す、`Ctrl+Y` やり直し、`W` ホワイトバランス。',
            '`R` 切り抜き、`M` マスク、`O` 選択範囲表示、`Y` 比較、`\\` 補正前。',
            '`P` フラグ、`X` 除外、`U` 解除、`1`〜`5` 評価、`0` 評価クリア。',
          ],
          steps: {},
        },
        en: {
          title: 'Shortcuts',
          summary: 'Reference list of keyboard shortcuts for navigation, viewing, editing, and marking photos.',
          howTo: [
            '`F1` opens the guide, `Ctrl+,` opens settings, `G` goes to Library, and `D` goes to Develop.',
            '`Ctrl+S` saves the photo, `Ctrl+Shift+S` saves all, and `Ctrl+Shift+E` opens Export.',
            '`Ctrl+Z` undoes, `Ctrl+Y` redoes, and `Ctrl+Shift+C` / `V` copies or pastes settings.',
            '`R` Crop, `M` Masking, `O` Mask overlay, `W` White balance, `Y` Before/After, `\\` Original.',
            '`P` Pick, `X` Reject, `U` Unflag, `1`–`5` Star rating, and `0` clears stars.',
          ],
          steps: {},
        },
      },
    },
  ],
};
