import {
  Blend,
  Copy,
  Crop,
  Eye,
  History,
  Layers,
  SlidersHorizontal,
  SlidersVertical,
  Sparkles,
  WandSparkles,
} from 'lucide-react';
import type { GuideCategory } from '../types';

export const guideDevelop: GuideCategory = {
  id: 'develop',
  icon: SlidersHorizontal,
  title: { zh: '修改照片', 'zh-Hant': '修圖', ja: '画像編集', en: 'Develop' },
  topics: [
    {
      // 依据：App.tsx 快捷键、Histogram.tsx、top.*
      id: 'develop-view',
      icon: Eye,
      requires: ['photo'],
      steps: [
        { id: 'tab', target: 'top-modules', prepare: [{ type: 'module', mode: 'develop' }] },
        { id: 'stage', target: 'stage', prepare: [{ type: 'module', mode: 'develop' }] },
        { id: 'compare', target: 'top-compare', prepare: [{ type: 'module', mode: 'develop' }] },
        { id: 'original', target: 'top-original', prepare: [{ type: 'module', mode: 'develop' }] },
        { id: 'history', target: 'top-history', prepare: [{ type: 'module', mode: 'develop' }] },
        { id: 'histogram', target: 'dock-histogram', prepare: [{ type: 'module', mode: 'develop' }] },
      ],
      text: {
        zh: {
          title: '进入修图与查看画面',
          summary: '掌握缩放、抓手平移、修改前后对比、撤销重做与直方图剪切警告等基础视图操作。',
          howTo: [
            '在图库双击照片，或点顶栏「修改照片」（`D`）进入修图。',
            '用 `Ctrl+=` / `-` 或 `Z` 缩放，按 `Space` 平移。',
            '按 `Y` 切换「修改前后」分屏对比，按住 `\\` 临时查看「原片」。',
            '用 `Ctrl+Z` / `Ctrl+Y` 撤销重做，按 `J` 切换剪切警告。',
          ],
          steps: {
            tab: {
              title: '进入修改照片',
              body: '在图库双击照片，或点击「修改照片」（`D`）即可打开当前选中照片开始调色。',
            },
            stage: {
              title: '缩放与平移画布',
              body: '用滚轮或 `Ctrl+=` / `Ctrl+-` 缩放，`Z` 切换 1:1 视图，`Ctrl+0` 适合窗口；按住 `Space` 拖动平移。',
            },
            compare: {
              title: '修改前后对比',
              body: '点击「修改前后」或按 `Y`，左右分屏对比调色前后的画面效果。',
            },
            original: {
              title: '查看原片',
              body: '按住「原片」按钮或按住 `\\` 键可临时查看未修改的原图，松开恢复。',
            },
            history: {
              title: '撤销与重做',
              body: '点顶栏箭头或按 `Ctrl+Z` 撤销、`Ctrl+Y`（或 `Ctrl+Shift+Z`）重做。',
            },
            histogram: {
              title: '直方图与剪切警告',
              body: '查看画面亮度与 RGB 分布；按 `J` 或点右上角按钮开启高光过曝与暗部死黑警告。',
            },
          },
        },
        'zh-Hant': {
          title: '進入修圖與檢視畫面',
          summary: '掌握縮放、平移、修圖前後對照、復原重做與直方圖色階裁切警示等基礎檢視操作。',
          howTo: [
            '在圖庫雙擊照片，或點擊頂欄「修圖」（`D`）進入修圖介面。',
            '用 `Ctrl+=` / `-` 或 `Z` 縮放，按 `Space` 平移。',
            '按 `Y` 切換「前後對照」分割檢視，按住 `\\` 暫時檢視「原圖」。',
            '按 `Ctrl+Z` 復原、`Ctrl+Y` 重做，按 `J` 切換裁切警示。',
          ],
          steps: {
            tab: {
              title: '進入修圖模組',
              body: '在圖庫雙擊照片，或點擊「修圖」（`D`）開啟目前選取的照片開始調色。',
            },
            stage: {
              title: '縮放與平移畫布',
              body: '滾輪或 `Ctrl+=` / `-` 縮放，`Z` 切換 1:1，`Ctrl+0` 符合視窗，按住 `Space` 拖曳平移。',
            },
            compare: {
              title: '前後對照檢視',
              body: '點擊「前後對照」或按 `Y`，左右分割比較調整前後的畫面效果。',
            },
            original: {
              title: '原圖預覽',
              body: '按住「原圖」按鈕或按住 `\\` 鍵暫時檢視未編輯的原圖，放開即恢復。',
            },
            history: {
              title: '復原與重做',
              body: '點擊頂欄箭頭或按 `Ctrl+Z` 復原、`Ctrl+Y`（`Ctrl+Shift+Z`）重做。',
            },
            histogram: {
              title: '直方圖與裁切警示',
              body: '檢視明暗與 RGB 分布；按 `J` 或點擊右上角圖示切換高光與陰影裁切警示。',
            },
          },
        },
        ja: {
          title: '画像編集と画面の確認',
          summary: '拡大・縮小、画像の移動、補正前後の比較、操作の取り消し、ヒストグラムのクリッピング表示を確認します。',
          howTo: [
            'ライブラリで写真をダブルクリックするか、上部の「画像編集」（`D`）を押します。',
            '`Ctrl+=` / `-` / `0` や `Z` で拡大縮小し、`Space` ドラッグで移動。',
            '`Y` で「補正前/補正後」の分割比較、`\\` を押している間は「補正前」を表示します。',
            '`Ctrl+Z` 元に戻す、`Ctrl+Y` やり直し、`J` 白飛び・黒つぶれ警告の切り替え。',
          ],
          steps: {
            tab: {
              title: '画像編集を開く',
              body: 'ライブラリから写真をダブルクリック、または「画像編集」（`D`）で編集画面へ切り替えます。',
            },
            stage: {
              title: 'ズームと移動',
              body: 'ホイールや `Ctrl+=` / `-` で拡大縮小、`Z` で 1:1 表示、`Ctrl+0` で全体表示、`Space` ドラッグで移動します。',
            },
            compare: {
              title: '補正前/補正後の比較',
              body: '「補正前/補正後」または `Y` キーで、編集前後の画像を左右に並べて比較できます。',
            },
            original: {
              title: '補正前の確認',
              body: '「補正前」ボタンまたは `\\` キーを押し続けている間だけ元の写真を確認できます。',
            },
            history: {
              title: '元に戻す・やり直し',
              body: '上部の矢印ボタン、または `Ctrl+Z` で操作を元に戻し、`Ctrl+Y`（`Ctrl+Shift+Z`）でやり直せます。',
            },
            histogram: {
              title: 'ヒストグラムと警告',
              body: '明暗と RGB の分布を確認します。`J` キーや右上ボタンで白飛び・黒つぶれ警告を切り替えられます。',
            },
          },
        },
        en: {
          title: 'Entering Develop & viewing',
          summary: 'Zoom, pan, compare before and after, undo/redo, and check histogram clipping warnings.',
          howTo: [
            'Double-click a photo in Library or click "Develop" (`D`) to start editing.',
            'Zoom with `Ctrl+=`, `Ctrl+-`, `Ctrl+0`, or `Z` (1:1), and hold `Space` to drag and pan.',
            'Press `Y` for a "Before/After" split view, or hold `\\` to preview the "Original".',
            'Undo with `Ctrl+Z`, redo with `Ctrl+Y`, and toggle clipping warnings with `J`.',
          ],
          steps: {
            tab: {
              title: 'Develop module',
              body: 'Double-click any photo in Library or click "Develop" (`D`) to open it for editing.',
            },
            stage: {
              title: 'Zoom & pan canvas',
              body: 'Scroll or press `Ctrl+=` / `-` to zoom, `Z` for 1:1, `Ctrl+0` to fit, and hold `Space` to pan.',
            },
            compare: {
              title: 'Before/After split',
              body: 'Click "Before/After" or press `Y` to compare original and edited sides.',
            },
            original: {
              title: 'Original preview',
              body: 'Hold "Original" or the `\\` key to temporarily inspect the unedited image.',
            },
            history: {
              title: 'Undo & redo',
              body: 'Use the top-bar arrows or press `Ctrl+Z` to undo and `Ctrl+Y` (`Ctrl+Shift+Z`) to redo.',
            },
            histogram: {
              title: 'Histogram & clipping',
              body: 'Inspect tonal distribution and press `J` or click the warning icon to highlight clipped areas.',
            },
          },
        },
      },
    },
    {
      // 依据：LeftSidebar.tsx、App.tsx handleApplyPreset / handleSaveCustomPreset
      id: 'develop-presets',
      icon: Sparkles,
      requires: ['photo'],
      steps: [
        { id: 'list', target: 'left-presets', prepare: [{ type: 'module', mode: 'develop' }, { type: 'section', side: 'left', key: 'presets' }] },
        { id: 'cats', target: 'left-preset-cats', prepare: [{ type: 'module', mode: 'develop' }, { type: 'section', side: 'left', key: 'presets' }] },
        { id: 'intensity', target: 'left-preset-intensity', prepare: [{ type: 'module', mode: 'develop' }, { type: 'section', side: 'left', key: 'presets' }] },
        { id: 'new', target: 'left-preset-new', prepare: [{ type: 'module', mode: 'develop' }, { type: 'section', side: 'left', key: 'presets' }] },
        { id: 'import', target: 'top-import-preset', prepare: [{ type: 'module', mode: 'develop' }] },
      ],
      text: {
        zh: {
          title: '预设与预设浓度',
          summary: '一键套用内置或导入的调色预设，并用「预设浓度」调节强弱，也可将当前参数存为预设。',
          howTo: [
            '在左侧「预设」面板按分类浏览，点击任意预设即可套用。',
            '拖动「预设浓度」滑块调节预设效果的强弱。',
            '点击「新建」把当前全局参数存为「我的预设」（仅当前会话有效）。',
            '点击顶栏「导入预设」导入 `.json` 预设或 `.cube` LUT 文件。',
          ],
          tips: [
            '套用预设会重置全局调整，但会保留当前照片的裁剪、蒙版和图层。',
            '需要长期保存自定义预设时，可在导出窗口点「导出调整参数为预设 (.json)」。',
          ],
          steps: {
            list: {
              title: '预设列表',
              body: '点击列表中的预设即可套用；会重置全局调整，并保留当前的裁剪、蒙版和图层。',
            },
            cats: {
              title: '预设分类筛选',
              body: '可按 VRChat、人像、胶片、日系、电影、风光、黑白、我的预设、LUT 等分类筛选。',
            },
            intensity: {
              title: '预设浓度',
              body: '拖动「预设浓度」滑块，调整已套用预设（或 LUT）的整体影响强度。',
            },
            new: {
              title: '新建自定义预设',
              body: '将当前全局调整存为「我的预设」（不含裁剪、蒙版与图层，关闭软件后不保留）。',
            },
            import: {
              title: '导入预设或 LUT',
              body: '点击顶栏「导入预设」导入 `.json` 预设或 `.cube` LUT；导入的 LUT 会保留在「LUT」分类。',
            },
          },
        },
        'zh-Hant': {
          title: '預設集與預設集強度',
          summary: '一鍵套用內建或匯入的調色預設集，以滑桿調整套用強度，也可儲存目前參數。',
          howTo: [
            '在左側「預設集」面板依分類瀏覽，點擊任一預設集即可套用。',
            '拖曳「預設集強度」滑桿調整整體效果的強弱。',
            '點擊「新增」將目前全域調整存為此次工作階段的「使用者預設集」。',
            '點擊「匯入預設集」載入 `.json` 或 `.cube` 檔案。',
          ],
          tips: [
            '套用預設集會重設全域調整，但會保留您目前的裁切、遮色片與圖層。',
            '若要永久保留自訂預設集，可從匯出視窗匯出為 `.json` 檔案。',
          ],
          steps: {
            list: {
              title: '預設集清單',
              body: '點擊清單中的預設集即可套用；全域參數將被替換，裁切、遮色片與圖層維持不變。',
            },
            cats: {
              title: '分類篩選標籤',
              body: '可依 VRChat、人像、底片、空氣感、電影感、風景、黑白、使用者或 LUT 篩選。',
            },
            intensity: {
              title: '預設集強度',
              body: '調整此滑桿可平滑控制已套用預設集或 LUT 的整體濃淡強度。',
            },
            new: {
              title: '新增自訂預設集',
              body: '將目前全域調整存為工作階段用的「使用者預設集」（不含裁切、遮色片與圖層）。',
            },
            import: {
              title: '匯入預設集或 LUT',
              body: '點擊「匯入預設集」載入 `.json` 或 `.cube` 檔；匯入的 LUT 會跨次保留。',
            },
          },
        },
        ja: {
          title: 'プリセットと適用量',
          summary: '内蔵・読み込み済みのプリセットをワンクリックで適用し、適用量スライダーで強さを調整できます。',
          howTo: [
            '左の「プリセット」パネルでカテゴリを絞り、プリセットをクリックして適用します。',
            '適用量スライダーでプリセットの効果の強さを調整します。',
            '「新規」で現在の全体補正を「ユーザープリセット」へ保存できます（起動中のみ保持）。',
            '上部の「プリセットを読み込み」から `.json` または `.cube` LUT を読み込みます。',
          ],
          tips: [
            'プリセット適用時は全体補正が置き換わり、切り抜き・マスク・レイヤーは保持されます。',
            'プリセットをファイルに残したい場合は、書き出し画面の「設定をプリセットとして書き出し（.json）」を使えます。',
          ],
          steps: {
            list: {
              title: 'プリセット一覧',
              body: 'クリックするだけで適用できます。全体補正のみ置き換わり、切り抜き・マスク・レイヤーは残ります。',
            },
            cats: {
              title: 'カテゴリ絞り込み',
              body: 'VRChat、ポートレート、フィルム、映画風、風景、モノクロ、ユーザープリセット、LUT 等で絞り込めます。',
            },
            intensity: {
              title: 'プリセットの適用量',
              body: 'スライダーを動かして、適用したプリセットや LUT の強さを調整します。',
            },
            new: {
              title: '新規プリセット作成',
              body: '現在の全体補正を「ユーザープリセット」に保存します（切り抜き・マスクは含まず、再起動で消えます）。',
            },
            import: {
              title: 'プリセット・LUT の読み込み',
              body: '上部の「プリセットを読み込み」で `.json` や `.cube` を追加でき、LUT は再起動後も残ります。',
            },
          },
        },
        en: {
          title: 'Presets & intensity',
          summary: 'Apply built-in or imported looks in one click, scale their strength, or save your own preset.',
          howTo: [
            'Browse categories in the left Presets panel and click a preset to apply it.',
            'Drag the preset intensity slider to dial the look up or down.',
            'Click New to save current global edits to "User Presets" for this session.',
            'Click "Import Preset" in the top bar to load `.json` presets or `.cube` LUTs.',
          ],
          tips: [
            'Applying a preset resets global adjustments while preserving your crop, masks, and layers.',
            'To keep a custom preset permanently, export it from the Export dialog as `.json`.',
          ],
          steps: {
            list: {
              title: 'Presets list',
              body: 'Click any preset to apply it. Global edits are replaced while crop, masks, and layers stay intact.',
            },
            cats: {
              title: 'Category chips',
              body: 'Filter by VRChat, Portrait, Film, Airy, Cinematic, Landscape, B&W, User Presets, or LUT.',
            },
            intensity: {
              title: 'Preset intensity',
              body: 'Adjust this slider to blend the applied preset or LUT smoothly.',
            },
            new: {
              title: 'Save custom preset',
              body: 'Saves global adjustments to "User Presets" for the current session (crop, masks, and layers excluded).',
            },
            import: {
              title: 'Import preset or LUT',
              body: 'Click "Import Preset" to load `.json` presets or `.cube` LUT files; imported LUTs persist across restarts.',
            },
          },
        },
      },
    },
    {
      // 依据：RightDevelopDock.tsx、src/ai/optionalModels.ts、tool.*
      id: 'develop-auto',
      icon: WandSparkles,
      requires: ['photo'],
      steps: [
        { id: 'auto', target: 'dock-auto', prepare: [{ type: 'tool', tool: 'develop' }] },
        { id: 'portrait', target: 'dock-ai-portrait', prepare: [{ type: 'tool', tool: 'develop' }] },
        { id: 'portrait-panel', target: 'dock-sec-portrait', prepare: [{ type: 'tool', tool: 'develop' }, { type: 'section', side: 'right', key: 'portrait' }] },
        { id: 'wb', target: 'dock-wb-picker', prepare: [{ type: 'tool', tool: 'develop' }] },
      ],
      text: {
        zh: {
          title: '自动调整与 AI 一键人像',
          summary: '用「自动」一键平衡曝光与高光阴影，用「AI 一键人像」自动美化皮肤并可在面板微调。',
          howTo: [
            '点击「自动」自动平衡曝光、高光和阴影。',
            '点击「AI 一键人像」识别人脸并自动磨皮、匀肤、亮眼或美牙。',
            '在「AI 人像精修」面板微调各项人像参数。',
            '点击白平衡吸管（`W`）点选画面中应为中性灰或白色的区域校准偏色。',
          ],
          tips: [
            '「设置 → 常规 → 自动调整风格」可切换 VRChat（保护夜景与霓虹）或通用风格。',
            '基础磨皮与瘦脸内置可用；亮眼、美牙需要下载「增强人脸解析」可选模型。',
          ],
          steps: {
            auto: {
              title: '自动调整按钮',
              body: '根据直方图自动平衡曝光、高光和阴影；可在「设置 → 常规 → 自动调整风格」切换 VRChat 与通用风格。',
            },
            portrait: {
              title: 'AI 一键人像',
              body: '自动识别人脸皮肤、眼睛与牙齿并应用磨皮、提亮等精修参数，适合快速人像处理。',
            },
            'portrait-panel': {
              title: 'AI 人像精修面板',
              body: '在「AI 人像精修」中可逐项微调磨皮、肤色、瘦脸等；亮眼和美牙需下载「增强人脸解析」模型。',
            },
            wb: {
              title: '白平衡选择器',
              body: '点击吸管或按 `W`，再点击画面中本应为中性灰或白色的位置即可校准色温与色调。',
            },
          },
        },
        'zh-Hant': {
          title: '自動調色與 AI 人像',
          summary: '用「自動」一鍵平衡曝光與反差，用「AI 人像」修飾膚質，並可使用白平衡吸管。',
          howTo: [
            '點擊「自動」自動平衡曝光、亮部與陰影。',
            '點擊「AI 人像」偵測臉孔並自動套用肌膚平滑與提亮修飾。',
            '展開「AI 人像」面板微調各項人像修飾滑桿。',
            '使用白平衡選擇器（`W`）點擊畫面中的中性灰或白色區域。',
          ],
          tips: [
            '可在「設定 → 一般 → 自動調色風格」切換 VRChat（保護夜景與霓虹）或標準風格。',
            '基礎柔膚與臉型修飾已內建；雙眼提亮與牙齒美白需在擴充功能下載人臉增強模型。',
          ],
          steps: {
            auto: {
              title: '自動按鈕',
              body: '依據直方圖平衡曝光、亮部與陰影；可在「設定 → 一般」切換 VRChat 與標準風格。',
            },
            portrait: {
              title: 'AI 人像按鈕',
              body: '自動偵測皮膚、眼睛與牙齒，套用一鍵式人像精修參數。',
            },
            'portrait-panel': {
              title: 'AI 人像面板',
              body: '細調柔膚、膚色與臉型修飾；雙眼與牙齒滑桿需安裝選用的人臉增強模型。',
            },
            wb: {
              title: '白平衡選擇器',
              body: '點擊吸管或按 `W`，接著點擊照片中應為中性灰或白色的位置以校準色偏。',
            },
          },
        },
        ja: {
          title: '自動補正と AI ポートレート',
          summary: '「自動」で露出やハイライトを自動調整し、「AI ポートレート」で肌や目・歯をワンクリック補正できます。',
          howTo: [
            '「自動」をクリックして露出・ハイライト・シャドウのバランスを整えます。',
            '「AI ポートレート」で顔を検出し、肌のスムージングなどを適用します。',
            '「AI ポートレート」パネルの各スライダーで細かく調整します。',
            'ホワイトバランス選択ツール（`W`）で無彩色のグレーや白を選び、色かぶりを補正します。',
          ],
          tips: [
            '「環境設定 → 一般 → 自動補正のスタイル」で VRChat（夜景とネオン保護）と標準を切り替えられます。',
            '肌補正、目の明るさ補正、歯のホワイトニングは内蔵機能です。追加モデルのダウンロードは不要です。',
          ],
          steps: {
            auto: {
              title: '自動補正ボタン',
              body: 'ヒストグラムから露出などを自動調整します。「環境設定 → 一般」で VRChat 向けと標準を切り替えられます。',
            },
            portrait: {
              title: 'AI ポートレートボタン',
              body: '肌・目・歯を検出して自動でポートレート補正を適用します。',
            },
            'portrait-panel': {
              title: 'AI ポートレートパネル',
              body: '肌のなめらかさ、肌色、輪郭、目の明るさ、歯の白さを個別に調整できます。',
            },
            wb: {
              title: 'ホワイトバランス選択ツール',
              body: '`W` キーまたはアイコンを押してから、画像内の白や無彩色のグレーをクリックして色温度を合わせます。',
            },
          },
        },
        en: {
          title: 'Auto tone & AI Portrait',
          summary: 'Balance exposure automatically with "Auto", retouch faces in one click with "AI Portrait", and calibrate white balance.',
          howTo: [
            'Click "Auto" to balance exposure, highlights, and shadows.',
            'Click "AI Portrait" to detect faces and apply skin smoothing and brightening.',
            'Fine-tune individual sliders inside the "AI Portrait" panel.',
            'Use the white balance picker (`W`) and click a neutral gray or white area.',
          ],
          tips: [
            'Switch between VRChat (protects night scenes and neon) and Standard in "Settings → General → Auto style".',
            'Basic skin/face retouching is built in; eye brightening and teeth whitening need the optional Face Parsing model.',
          ],
          steps: {
            auto: {
              title: 'Auto button',
              body: 'Balances exposure, highlights, and shadows; switch between VRChat and Standard in "Settings → General".',
            },
            portrait: {
              title: 'AI Portrait button',
              body: 'Detects skin, eyes, and teeth to apply one-click portrait retouching.',
            },
            'portrait-panel': {
              title: 'AI Portrait panel',
              body: 'Fine-tune smoothing, skin tone, and slimming; eye and teeth sliders require the optional Face Parsing model.',
            },
            wb: {
              title: 'White balance selector',
              body: 'Click the eyedropper or press `W`, then click a neutral gray or white spot in the photo.',
            },
          },
        },
      },
    },
    {
      // 依据：RightDevelopDock.tsx、ProSlider.tsx、basic.*、panel.*
      id: 'develop-global',
      icon: SlidersVertical,
      requires: ['photo'],
      steps: [
        { id: 'tool', target: 'dock-tools', prepare: [{ type: 'tool', tool: 'develop' }] },
        { id: 'wb', target: 'dock-sec-basic', prepare: [{ type: 'tool', tool: 'develop' }, { type: 'section', side: 'right', key: 'basic' }] },
        { id: 'exposure', target: 'dock-sec-basic', prepare: [{ type: 'tool', tool: 'develop' }, { type: 'section', side: 'right', key: 'basic' }] },
        { id: 'tone', target: 'dock-sec-basic', prepare: [{ type: 'tool', tool: 'develop' }, { type: 'section', side: 'right', key: 'basic' }] },
        { id: 'color', target: 'dock-sec-basic', prepare: [{ type: 'tool', tool: 'develop' }, { type: 'section', side: 'right', key: 'basic' }] },
        { id: 'more', target: 'dock-sec-curve', prepare: [{ type: 'tool', tool: 'develop' }, { type: 'section', side: 'right', key: 'curve' }] },
      ],
      text: {
        zh: {
          title: '全局调整',
          summary: '在「全局调整」中对整张照片进行白平衡、影调、色彩与曲线等精细调整。',
          howTo: [
            '确认右侧工具栏选中「全局调整」。',
            '在「基本」面板先调「色温」「色调」，再调「曝光度」「高光」「阴影」。',
            '用「鲜艳度」「饱和度」控制整体色彩浓淡。',
            '展开下方的「色调曲线」「混色器」等面板做进一步调色。',
          ],
          tips: [
            '双击任意滑块可立即复位该项参数；每个面板标题右侧也有复位按钮。',
          ],
          steps: {
            tool: {
              title: '全局调整工具',
              body: '「全局调整」作用于整张照片，适合先定好整体明暗与色调基调。',
            },
            wb: {
              title: '色温与色调',
              body: '「色温」控制画面偏冷蓝或偏暖黄，「色调」修正偏绿或偏洋红。',
            },
            exposure: {
              title: '曝光度与对比度',
              body: '「曝光度」调节整体明暗，「对比度」拉开或柔和亮暗反差。',
            },
            tone: {
              title: '高光与阴影',
              body: '「高光」压低过亮细节，「阴影」提亮暗部。VRChat 夜景灯光多时，先压高光再提曝光更自然。',
            },
            color: {
              title: '鲜艳度与饱和度',
              body: '「鲜艳度」优先增强低饱和色并保护肤色，「饱和度」均匀改变所有颜色浓度。',
            },
            more: {
              title: '更多调色面板',
              body: '下方还有「色调曲线」「混色器」「颜色分级」「虚化与光晕」「光影特效」「细节」「效果与镜头校正」，点标题展开、右侧可复位。',
            },
          },
        },
        'zh-Hant': {
          title: '全域調整',
          summary: '使用「編輯」工具對整張照片進行白平衡、色調、色彩與曲線等精細調整。',
          howTo: [
            '確認右側工具列已選取「編輯」。',
            '在「基本」面板先調「色溫」「色調」，再平衡「曝光」「亮部」與「陰影」。',
            '利用「自然飽和度」與「飽和度」控制整體色彩濃淡。',
            '展開下方的「色調曲線」、「混色器」等面板進行更細膩的調色。',
          ],
          tips: [
            '雙擊任一滑桿即可重設數值，或點擊各面板標題右側的重設圖示。',
          ],
          steps: {
            tool: {
              title: '編輯工具',
              body: '「編輯」會對整張照片套用全域調整，適合先建立整體明暗與色調基調。',
            },
            wb: {
              title: '色溫與色調',
              body: '「色溫」調整冷藍與暖黃傾向，「色調」修正偏綠或洋紅的色偏。',
            },
            exposure: {
              title: '曝光與對比',
              body: '「曝光」控制整體明暗，「對比」拉開或柔化亮暗之間的反差。',
            },
            tone: {
              title: '亮部與陰影',
              body: 'VRChat 霓虹夜景光源強烈時，先拉低「亮部」再提高「曝光」，高光過渡更自然。',
            },
            color: {
              title: '自然飽和度與飽和度',
              body: '「自然飽和度」優先提升低彩度色彩並保護膚色，「飽和度」則均勻調整所有顏色。',
            },
            more: {
              title: '更多調色面板',
              body: '可展開「色調曲線」「混色器」「色彩分級」「模糊與柔光」「光影特效」「細節」「效果與光學」，標題皆可重設。',
            },
          },
        },
        ja: {
          title: '全体の補正',
          summary: '「補正」ツールで写真全体のホワイトバランス、階調、カラー、カーブなどを調整します。',
          howTo: [
            '右のツール切替で「補正」が選ばれていることを確認します。',
            '「基本補正」で「色温度」「色かぶり補正」、次に「露光量」「ハイライト」「シャドウ」を整えます。',
            '「自然な彩度」「彩度」で発色を調整します。',
            '下の「トーンカーブ」や「カラーミキサー」などのパネルを開いて細かく仕上げます。',
          ],
          tips: [
            '各スライダーはダブルクリックでリセットでき、各パネル右上のボタンでパネル単位のリセットも可能です。',
          ],
          steps: {
            tool: {
              title: '補正ツール',
              body: '「補正」は写真全体に適用されるツールです。最初に全体の明るさと色味を整えます。',
            },
            wb: {
              title: '色温度と色かぶり補正',
              body: '「色温度」で青みと暖かみを、「色かぶり補正」で緑とマゼンタのバランスを調整します。',
            },
            exposure: {
              title: '露光量とコントラスト',
              body: '「露光量」で全体の明るさを、「コントラスト」で明暗の差を調整します。',
            },
            tone: {
              title: 'ハイライトとシャドウ',
              body: 'VRChat のネオンなど明るい光源が多い場面では、先に「ハイライト」を下げてから「露光量」を上げると自然です。',
            },
            color: {
              title: '自然な彩度と彩度',
              body: '「自然な彩度」は肌色を守りつつ淡い色を強調し、「彩度」はすべての色を均等に強めます。',
            },
            more: {
              title: 'その他のパネル',
              body: '「トーンカーブ」「カラーミキサー」「カラーグレーディング」「ぼかしとグロー」「光のエフェクト」「ディテール」「効果とレンズ補正」をタイトルで開閉できます。',
            },
          },
        },
        en: {
          title: 'Global adjustments',
          summary: 'Adjust white balance, tone, color, and curves across the entire photo using the "Edit" tool.',
          howTo: [
            'Make sure "Edit" is selected in the right dock toolbar.',
            'In "Basic", start with "Temp" and "Tint", then balance "Exposure", "Highlights", and "Shadows".',
            'Control color intensity with "Vibrance" and "Saturation".',
            'Expand "Tone Curve", "Color Mixer", and other panels below for finer control.',
          ],
          tips: [
            'Double-click any slider to reset it, or click the reset icon in any panel header.',
          ],
          steps: {
            tool: {
              title: 'Edit tool',
              body: '"Edit" applies global adjustments across the whole photo.',
            },
            wb: {
              title: 'Temp & Tint',
              body: 'Shift "Temp" between cool blue and warm amber, and "Tint" between green and magenta.',
            },
            exposure: {
              title: 'Exposure & Contrast',
              body: '"Exposure" sets overall brightness while "Contrast" controls separation between light and dark.',
            },
            tone: {
              title: 'Highlights & Shadows',
              body: 'In bright VRChat neon scenes, pull down "Highlights" before raising "Exposure" to keep lights from clipping.',
            },
            color: {
              title: 'Vibrance & Saturation',
              body: '"Vibrance" boosts muted colors while protecting skin tones; "Saturation" scales all colors equally.',
            },
            more: {
              title: 'Additional panels',
              body: 'Expand "Tone Curve", "Color Mixer", "Color Grading", "Blur & Glow", "Light Effects", "Detail", and "Effects & Optics"; each has a header reset button.',
            },
          },
        },
      },
    },
    {
      // 依据：RightDevelopDock.tsx、crop.*
      id: 'develop-crop',
      icon: Crop,
      requires: ['photo'],
      steps: [
        { id: 'tool', target: 'dock-tools', prepare: [{ type: 'tool', tool: 'crop' }] },
        { id: 'frame', target: 'stage', prepare: [{ type: 'tool', tool: 'crop' }] },
        { id: 'aspect', target: 'dock-crop-aspect', prepare: [{ type: 'tool', tool: 'crop' }] },
        { id: 'rotate', target: 'dock-crop-rotate', prepare: [{ type: 'tool', tool: 'crop' }] },
        { id: 'straighten', target: 'dock-crop-straighten', prepare: [{ type: 'tool', tool: 'crop' }] },
        { id: 'xsplit', target: 'dock-crop-xsplit', prepare: [{ type: 'tool', tool: 'crop' }] },
      ],
      text: {
        zh: {
          title: '裁剪',
          summary: '裁切构图比例、旋转或翻转画面、拉直水平线，以及将横图切分为 X 多图。',
          howTo: [
            '点右侧「裁剪」或按 `R` 打开裁剪工具。',
            '在画面拖动裁剪框边角调整构图，按 `Enter` 完成。',
            '在「裁剪与几何」面板选择比例、旋转翻转或拖动「拉直角度」。',
          ],
          steps: {
            tool: {
              title: '切换裁剪工具',
              body: '点击「裁剪」图标或按 `R` 进入裁剪模式。',
            },
            frame: {
              title: '拖动裁剪框',
              body: '拖动画面上的裁剪框边角或内部移动位置，按 `Enter` 或 `Esc` 退出裁剪模式。',
            },
            aspect: {
              title: '裁剪比例',
              body: '可选择「原始比例」「自由」或 1:1、4:5、16:9 等常见比例。',
            },
            rotate: {
              title: '旋转与翻转',
              body: '支持「左转 90°」「右转 90°」「水平翻转」与「垂直翻转」。',
            },
            straighten: {
              title: '拉直角度',
              body: '拖动「拉直角度」滑块校正倾斜的地平线或建筑线条。',
            },
            xsplit: {
              title: '按 X 分割',
              body: '开启「按 X 分割」可将横图等分为多张图，在 X 上左右滑动浏览，详见「按 X 分割」。',
            },
          },
        },
        'zh-Hant': {
          title: '裁切與幾何',
          summary: '依比例重新構圖、旋轉或翻轉畫面、拉直水平線，以及將寬圖分割為 X 多圖輪播。',
          howTo: [
            '點擊右側「裁切」或按 `R` 開啟裁切工具。',
            '在照片上拖曳裁切框邊角調整構圖，完成後按 `Enter`。',
            '在「裁切與幾何」面板選擇長寬比、旋轉翻轉或調整「拉直」。',
          ],
          steps: {
            tool: {
              title: '裁切工具',
              body: '點擊「裁切」按鈕或按 `R` 即可進入裁切模式。',
            },
            frame: {
              title: '調整裁切框',
              body: '在畫布上拖曳邊緣或角落重新構圖；按 `Enter` 或 `Esc` 結束裁切模式。',
            },
            aspect: {
              title: '長寬比',
              body: '可選「原始比例」、「自由比例」或 1:1、4:5、3:2、4:3、16:9、9:16 等比例。',
            },
            rotate: {
              title: '旋轉與翻轉',
              body: '可使用「向左旋轉」、「向右旋轉」、「水平翻轉」與「垂直翻轉」。',
            },
            straighten: {
              title: '拉直角度',
              body: '拖曳「拉直」滑桿即可校正傾斜的地平線或建築線條。',
            },
            xsplit: {
              title: 'X 貼文分割',
              body: '開啟「X 貼文分割」可將寬幅照片等分為多圖輪播；詳見「X 貼文分割」指南。',
            },
          },
        },
        ja: {
          title: '切り抜き',
          summary: '構図の切り抜き、回転・反転、角度補正、さらに X 用の複数枚分割を行えます。',
          howTo: [
            '右側の「切り抜き」または `R` キーで切り抜きツールを開きます。',
            '画像上の枠や角をドラッグして範囲を決め、`Enter` で確定します。',
            '「切り抜きと変形」パネルで縦横比、回転・反転、「角度補正」を調整します。',
          ],
          steps: {
            tool: {
              title: '切り抜きツール',
              body: '「切り抜き」アイコンまたは `R` キーで切り抜きモードに入ります。',
            },
            frame: {
              title: '切り抜き枠の調整',
              body: '画像上の枠をドラッグして範囲や位置を調整し、`Enter` または `Esc` で終了します。',
            },
            aspect: {
              title: '縦横比の選択',
              body: '「元の比率」「自由な比率」のほか、1:1、4:5、16:9 などを選べます。',
            },
            rotate: {
              title: '回転と反転',
              body: '「左回転」「右回転」「左右反転」「上下反転」をワンクリックで実行できます。',
            },
            straighten: {
              title: '角度補正',
              body: '「角度補正」スライダーで水平・垂直の傾きを整えられます。',
            },
            xsplit: {
              title: 'X 用に分割',
              body: '横長の写真を X でスワイプできる複数枚へ等分します。詳しくは「X 用に分割」を参照してください。',
            },
          },
        },
        en: {
          title: 'Crop & geometry',
          summary: 'Reframe with aspect ratios, rotate or flip, straighten horizons, and split wide shots for X.',
          howTo: [
            'Click "Crop" or press `R` to open the crop tool.',
            'Drag the crop frame corners on the photo and press `Enter` when done.',
            'Choose an aspect ratio, rotate/flip buttons, or adjust "Straighten" in "Crop & Geometry".',
          ],
          steps: {
            tool: {
              title: 'Crop tool',
              body: 'Click the "Crop" button or press `R` to enter crop mode.',
            },
            frame: {
              title: 'Adjust crop frame',
              body: 'Drag edges or corners on the stage to reframe; press `Enter` or `Esc` to exit crop mode.',
            },
            aspect: {
              title: 'Aspect ratio',
              body: 'Pick "Original", "Free", or presets like 1:1, 4:5, 3:2, 4:3, 16:9, or 9:16.',
            },
            rotate: {
              title: 'Rotate & flip',
              body: 'Use "Rotate Left", "Rotate Right", "Flip Horizontal", and "Flip Vertical".',
            },
            straighten: {
              title: 'Straighten angle',
              body: 'Drag the "Straighten" slider to level tilted horizons.',
            },
            xsplit: {
              title: 'Split for X',
              body: 'Turn on "Split for X" to divide a wide shot into swipeable panels; see the "Split for X" guide for details.',
            },
          },
        },
      },
    },
    {
      // 依据：MaskingPanel.tsx、src/ai/optionalModels.ts、mask.*
      id: 'develop-mask',
      icon: Blend,
      requires: ['photo'],
      steps: [
        { id: 'tool', target: 'dock-tools', prepare: [{ type: 'tool', tool: 'mask' }] },
        { id: 'create', target: 'mask-create', prepare: [{ type: 'tool', tool: 'mask' }] },
        { id: 'draw', target: 'stage', prepare: [{ type: 'tool', tool: 'mask' }] },
        { id: 'list', target: 'mask-list', prepare: [{ type: 'tool', tool: 'mask' }] },
        { id: 'combine', target: 'mask-combine', prepare: [{ type: 'tool', tool: 'mask' }] },
        { id: 'adjust', target: 'mask-adjust', prepare: [{ type: 'tool', tool: 'mask' }] },
        { id: 'overlay', target: 'mask-overlay', prepare: [{ type: 'tool', tool: 'mask' }] },
      ],
      text: {
        zh: {
          title: '蒙版',
          summary: '用画笔、渐变、范围或 AI 识别选出局部区域，单独调节光影色彩或添加遮挡效果。',
          howTo: [
            '点右侧「蒙版」或按 `M` 进入蒙版工具。',
            '在「创建新蒙版」选择 AI 识别、画笔、线性渐变、径向渐变或颜色/亮度范围。',
            '在画面涂抹或拖动控制点后，在下方调节该蒙版的曝光、色温等参数。',
            '按 `O` 切换「显示叠加 (O)」，查看选区覆盖范围。',
          ],
          tips: [
            '基础人物部位识别内置可用；主体/背景、天空/风景及眉毛/眼睛/嘴唇/牙齿需在「设置 → 额外功能」下载模型。',
            '单张照片最多支持 12 个蒙版；画笔状态下按住 `Alt` 擦除、`[` `]` 调大小。',
          ],
          steps: {
            tool: {
              title: '蒙版工具',
              body: '点击「蒙版」或按 `M` 切换到局部蒙版模式，只对照片的选定区域做调整。',
            },
            create: {
              title: '新建蒙版方式',
              body: '支持「画笔」「线性渐变」「径向渐变」「颜色范围」「亮度范围」以及 AI 主体、天空、背景、人物和风景识别。',
            },
            draw: {
              title: '在画面上选区',
              body: '在画布涂抹、拖动渐变点或点击取样；使用画笔时按住 `Alt` 可擦除，`[` 和 `]` 调画笔大小。',
            },
            list: {
              title: '蒙版列表',
              body: '新建蒙版后，这里会列出全部蒙版，可切换选中、开关显示、反相或删除。',
            },
            combine: {
              title: '添加与减去组件',
              body: '选中蒙版后，这里会显示「添加」「减去」按钮，用来叠加或挖空多个选区组件。',
            },
            adjust: {
              title: '蒙版局部参数',
              body: '选中蒙版后，下方会出现专属滑块，可单独调节该区域的曝光、色彩、柔化皮肤或马赛克/圣光遮挡。',
            },
            overlay: {
              title: '显示蒙版叠加',
              body: '新建蒙版后，可在此开关红色半透明叠加预览（快捷键 `O`），看清选区范围。',
            },
          },
        },
        'zh-Hant': {
          title: '遮色片',
          summary: '運用筆刷、漸層、顏色／明度範圍或 AI 偵測選取局部區域，進行獨立調色或遮蔽。',
          howTo: [
            '點擊「遮色片」或按 `M` 開啟遮色片工具。',
            '選擇 AI 遮色片、「筆刷」、「線性／放射狀漸層」、「顏色／明度範圍」。',
            '在畫布塗抹或拖曳控制點，再於下方調整光線、色彩或遮蔽效果。',
            '按 `O` 切換「顯示覆蓋（O）」以檢視實際涵蓋範圍。',
          ],
          tips: [
            '基礎人物部位已內建；主體／背景、天空／景觀與眼唇齒需於「設定 → 擴充功能」下載。',
            '每張照片最多支援 12 個遮色片；筆刷時按住 `Alt` 擦除、`[` / `]` 調大小。',
          ],
          steps: {
            tool: {
              title: '遮色片工具',
              body: '點擊「遮色片」或按 `M`，即可針對照片中的特定區域進行局部調整。',
            },
            create: {
              title: '建立新遮色片',
              body: '可選擇筆刷、漸層、顏色／明度範圍，或 AI 主體、天空、背景、人物與景觀。',
            },
            draw: {
              title: '在畫布塗抹或取樣',
              body: '在照片塗抹、拖曳漸層或取樣顏色；按住 `Alt` 可擦除，`[` / `]` 可調整筆刷大小。',
            },
            list: {
              title: '遮色片清單',
              body: '建立遮色片後會列於此處，可供選取、隱藏、反轉或刪除。',
            },
            combine: {
              title: '相加與減去',
              body: '選取遮色片後，可在此使用「相加」或「減去」組合多個選取元件。',
            },
            adjust: {
              title: '遮色片調整',
              body: '選取遮色片後，可調整局部光線、色彩、柔膚，或馬賽克／聖光遮蔽效果。',
            },
            overlay: {
              title: '顯示覆蓋預覽',
              body: '建立遮色片後，可在此或按 `O` 切換紅色半透明覆蓋預覽，確認確切範圍。',
            },
          },
        },
        ja: {
          title: 'マスク',
          summary: 'ブラシ、グラデーション、範囲選択、AI 検出で一部だけを選び、明るさや色、ぼかし等を個別に調整します。',
          howTo: [
            '「マスク」または `M` キーでマスクツールを開きます。',
            'AI 検出、ブラシ、線形・円形グラデーション、カラー・輝度範囲から新規マスクを作成します。',
            '写真上で塗るか範囲を調整し、下のスライダーでその部分だけを補正します。',
            '`O` キーで「オーバーレイを表示 (O)」を切り替え、選択範囲を確認します。',
          ],
          tips: [
            '人物や目・眉・唇・歯のマスクは内蔵です。被写体・背景、空・風景には「環境設定 → 追加機能」のモデルが必要です。',
            '1 枚につき最大 12 個まで作成できます。ブラシ中は `Alt` で消去、`[` `]` でサイズ変更します。',
          ],
          steps: {
            tool: {
              title: 'マスクツール',
              body: '「マスク」または `M` キーで部分補正モードに切り替え、写真の一部だけを調整できます。',
            },
            create: {
              title: '新規マスクの作成',
              body: 'ブラシ、線形/円形グラデーション、カラー/輝度範囲、AI による被写体・空・背景・人物・風景を使えます。',
            },
            draw: {
              title: '写真上で範囲を指定',
              body: 'ブラシで塗るかポイントをドラッグします。ブラシ中は `Alt` で消去、`[` と `]` でサイズを変更できます。',
            },
            list: {
              title: 'マスク一覧',
              body: '作成したマスクが一覧に表示されます。選択、効果の有効・無効の切り替え、反転、削除ができます。',
            },
            combine: {
              title: '追加と減算',
              body: 'マスク選択中に表示され、「追加」「減算」で複数の要素を組み合わせて範囲を作れます。',
            },
            adjust: {
              title: 'マスクの補正',
              body: '選んだマスクの範囲だけに、明るさ・色・肌の補正や、モザイク・光による目隠しを適用できます。',
            },
            overlay: {
              title: 'オーバーレイ表示',
              body: 'マスク作成後、`O` キーまたはこのスイッチで選択範囲のオーバーレイ表示を切り替えられます。',
            },
          },
        },
        en: {
          title: 'Masking',
          summary: 'Target part of a photo using brushes, gradients, color/luminance ranges, or AI selection and adjust it independently.',
          howTo: [
            'Click "Masking" or press `M` to open the masking tool.',
            'Choose an AI mask, "Brush", "Linear Gradient", "Radial Gradient", "Color Range", or "Luminance Range".',
            'Paint or drag handles on the canvas, then adjust exposure, color, or cover effects below.',
            'Press `O` to toggle "Show Overlay (O)" and inspect the selected area.',
          ],
          tips: [
            'Basic people parts are built in; Subject/Background, Sky/Landscape, and brow/eye/lip/tooth masks need optional models from "Settings → Extra features".',
            'Up to 12 masks per photo. With the brush active, hold `Alt` to erase and use `[` / `]` to resize.',
          ],
          steps: {
            tool: {
              title: 'Masking tool',
              body: 'Click "Masking" or press `M` to edit specific regions of your photo.',
            },
            create: {
              title: 'Create New Mask',
              body: 'Start with Brush, Gradients, Color/Luminance Range, or AI Subject, Sky, Background, People, and Landscape.',
            },
            draw: {
              title: 'Paint or place on canvas',
              body: 'Paint, drag gradient handles, or sample colors on the photo; hold `Alt` to erase and `[` / `]` to resize.',
            },
            list: {
              title: 'Mask list',
              body: 'Once you create a mask, it appears here so you can select, hide, invert, or delete it.',
            },
            combine: {
              title: 'Add & Subtract',
              body: 'With a mask selected, use Add or Subtract here to combine multiple components.',
            },
            adjust: {
              title: 'Mask Adjustments',
              body: 'With a mask selected, adjust its local light, color, skin softening, or mosaic/glow cover.',
            },
            overlay: {
              title: 'Show Overlay',
              body: 'When masks exist, toggle the red overlay preview here or with `O` to see exact coverage.',
            },
          },
        },
      },
    },
    {
      // 依据：LayersPanel.tsx、layers.*
      id: 'develop-layers',
      icon: Layers,
      requires: ['photo'],
      steps: [
        { id: 'tool', target: 'dock-tools', prepare: [{ type: 'tool', tool: 'layers' }] },
        { id: 'add', target: 'layers-add', prepare: [{ type: 'tool', tool: 'layers' }] },
        { id: 'move', target: 'stage', prepare: [{ type: 'tool', tool: 'layers' }] },
        { id: 'frames', target: 'layers-frames', prepare: [{ type: 'tool', tool: 'layers' }] },
        { id: 'list', target: 'layers-list', prepare: [{ type: 'tool', tool: 'layers' }] },
      ],
      text: {
        zh: {
          title: '图层',
          summary: '在照片上叠加透明 PNG 贴纸、文字、对话框、漫画效果标与装饰边框。',
          howTo: [
            '在右侧工具栏切到「图层」。',
            '点击添加 PNG 图片、文字、对话框、爆炸框、惊讶标或愤怒标。',
            '在画布上直接拖动、缩放或旋转图层位置。',
            '也可点击「边框」预设一键套用主题边框。',
          ],
          tips: [
            '最多支持 64 个图层；导入的 PNG 需小于 20 MB 且不超过 6400 万像素。',
          ],
          steps: {
            tool: {
              title: '图层工具',
              body: '在右侧切到「图层」，为照片叠加 PNG 素材、文字气泡和装饰边框。',
            },
            add: {
              title: '添加图层元素',
              body: '可添加本地 PNG、文字、对话框、爆炸框、惊讶标和愤怒标，添加后可在下方编辑文字与样式。',
            },
            move: {
              title: '画布调整位置',
              body: '在中间画布直接拖动、缩放或旋转已选中的图层元素。',
            },
            frames: {
              title: '边框预设',
              body: '一键套用相机取景、手机摄像、通透玻璃、日系写真与夜景舞台边框。',
            },
            list: {
              title: '图层列表与顺序',
              body: '添加图层后会显示在此处，列表上方的图层会覆盖在下方图层之上，可调整顺序或显隐。',
            },
          },
        },
        'zh-Hant': {
          title: '圖層',
          summary: '在照片上疊加透明 PNG 圖片、文字、對話框、漫畫效果符號與裝飾相框。',
          howTo: [
            '在右側工具列切換至「圖層」。',
            '加入 PNG 圖片、「文字」、「對話框」、「爆炸框」、「驚訝框」或「憤怒框」。',
            '直接在畫布上拖曳、縮放或旋轉所選取的圖層。',
            '也可從「相框樣式」一鍵套用裝飾邊框。',
          ],
          tips: [
            '最多支援 64 個圖層；匯入的 PNG 須小於 20 MB 且不超過 6,400 萬像素。',
          ],
          steps: {
            tool: {
              title: '圖層工具',
              body: '選擇「圖層」即可在照片上方疊加 PNG 素材、文字、對話框與相框。',
            },
            add: {
              title: '新增圖層按鈕',
              body: '可插入本機 PNG、文字、對話框、爆炸框、驚訝框與憤怒框，並在下方自訂樣式。',
            },
            move: {
              title: '於畫布排列調整',
              body: '直接在照片畫布上拖曳、縮放或旋轉使用中的圖層元素。',
            },
            frames: {
              title: '相框樣式',
              body: '點擊即可套用相機觀景窗、手機錄影、液態玻璃、人像手帳或舞台夜景相框。',
            },
            list: {
              title: '圖層堆疊順序',
              body: '新增的圖層會列於此，上層會覆蓋下層；可調整順序並控制顯示／隱藏。',
            },
          },
        },
        ja: {
          title: 'レイヤー',
          summary: '写真の上に PNG 画像、テキスト、吹き出し、集中線などの効果やフレームを重ねられます。',
          howTo: [
            '右側のツール切替で「レイヤー」を選びます。',
            'PNG 画像、テキスト、吹き出し、集中線、驚き、怒りの各ボタンから要素を追加します。',
            'キャンバス上でレイヤーを直接ドラッグして移動・拡大縮小します。',
            '「フレーム」プリセットからテーマ枠をワンクリックで重ねられます。',
          ],
          tips: [
            'レイヤーは最大 64 個まで追加できます。PNG は 20 MB・6400 万画素以下に対応しています。',
          ],
          steps: {
            tool: {
              title: 'レイヤーツール',
              body: '「レイヤー」に切り替えて、PNG 素材や文字・吹き出し・フレームを重ねます。',
            },
            add: {
              title: 'レイヤーを追加',
              body: 'PNG、テキスト、吹き出し、集中線、驚き、怒りを追加できます。追加後は下で書式を変更できます。',
            },
            move: {
              title: 'キャンバス上で配置',
              body: '選択したレイヤーを写真上で直接ドラッグして位置や大きさを調整します。',
            },
            frames: {
              title: 'フレームプリセット',
              body: 'カメラ・スマホ撮影風、透明ガラス、ポートレート、夜景向けフレームをワンクリックで適用できます。',
            },
            list: {
              title: 'レイヤーの重なり順',
              body: 'レイヤーを追加するとここに一覧表示され、上のレイヤーほど前面に重なります。',
            },
          },
        },
        en: {
          title: 'Layers',
          summary: 'Overlay transparent PNGs, text, speech bubbles, comic symbols, and decorative frames on your photo.',
          howTo: [
            'Switch to "Layers" in the right dock toolbar.',
            'Add a PNG image, "Text", "Speech bubble", "Burst", "Surprise", or "Anger" layer.',
            'Drag, resize, or rotate the selected layer directly on the canvas.',
            'Apply one-click decorative borders from the "Frame" presets.',
          ],
          tips: [
            'Supports up to 64 layers; imported PNGs must be under 20 MB and 64 megapixels.',
          ],
          steps: {
            tool: {
              title: 'Layers tool',
              body: 'Select "Layers" to add PNG overlays, text, bubbles, and frames on top of your photo.',
            },
            add: {
              title: 'Add layer buttons',
              body: 'Insert local PNGs, text, speech bubbles, bursts, surprise, or anger marks and customize them below.',
            },
            move: {
              title: 'Arrange on canvas',
              body: 'Drag, scale, or rotate the active layer directly on the photo canvas.',
            },
            frames: {
              title: 'Frame presets',
              body: 'Click a frame style to apply translucent camera, mobile viewfinder, liquid glass, portrait, or stage borders.',
            },
            list: {
              title: 'Layer stack',
              body: 'Added layers appear here; higher items render on top of lower ones, with reorder and visibility controls.',
            },
          },
        },
      },
    },
    {
      // 依据：LeftSidebar.tsx、src/workspace/workspace.ts、settings.historyLimit*
      id: 'develop-snapshots',
      icon: History,
      requires: ['photo'],
      steps: [
        { id: 'snapshots', target: 'left-snapshots', prepare: [{ type: 'module', mode: 'develop' }, { type: 'section', side: 'left', key: 'snapshots' }] },
        { id: 'history', target: 'left-history', prepare: [{ type: 'module', mode: 'develop' }, { type: 'section', side: 'left', key: 'history' }] },
      ],
      text: {
        zh: {
          title: '快照与历史记录',
          summary: '用「快照」定格喜欢的版本随时切换对比，用「历史记录」回到任意操作步或一键复位。',
          howTo: [
            '调出满意的效果后，在左侧「快照」点「新建」保存当前状态。',
            '继续尝试其他风格，点击任意快照即可瞬间切回对比。',
            '在「历史记录」点击任意步骤回到当时状态，或点标题右侧复位全部参数。',
          ],
          tips: [
            '保存照片时，快照与历史记录会一并写入 .vrcpa 文件，保留步数可在「设置 → 保存」调整。',
          ],
          steps: {
            snapshots: {
              title: '快照面板',
              body: '点击「新建」把当前全套参数定格为一个快照，随时点击不同快照切换比较版本。',
            },
            history: {
              title: '历史记录与全部复位',
              body: '列出每一步修改，点击任意步即可回到当时状态；面板标题右侧按钮可「复位全部参数」。',
            },
          },
        },
        'zh-Hant': {
          title: '快照與歷史紀錄',
          summary: '透過「快照」定格階段性版本以便快速比較，或從「歷史紀錄」回到任一編輯步驟。',
          howTo: [
            '點擊左側「快照」面板的「新增」，將目前的調色定格儲存。',
            '繼續嘗試其他調整後，點擊任一快照即可隨時切回對照。',
            '點擊「歷史紀錄」中的任一步驟回到該狀態，或點標題按鈕重設全部設定。',
          ],
          tips: [
            '快照與歷史紀錄會寫入 .vrcpa 檔中；步驟上限可在「設定 → 儲存」調整。',
          ],
          steps: {
            snapshots: {
              title: '快照面板',
              body: '為目前所有參數建立具名里程碑快照，方便點擊切換並比較不同版本。',
            },
            history: {
              title: '歷史紀錄與全部重設',
              body: '列出每個編輯步驟，點擊即可跳回當時狀態；標題圖示可重設所有設定。',
            },
          },
        },
        ja: {
          title: 'スナップショットと履歴',
          summary: '「スナップショット」で途中の状態を保存して比較し、「履歴」で任意の操作へ戻れます。',
          howTo: [
            '左側の「スナップショット」で「新規」を押し、現在の補正状態を記録します。',
            '別の調整を試したあとでも、スナップショットをクリックすればすぐ戻せます。',
            '「履歴」の任意の行をクリックして戻るか、パネル右上からすべてリセットします。',
          ],
          tips: [
            '写真を保存すると、スナップショットと履歴も .vrcpa に保存されます（上限は「環境設定 → 保存」で変更可）。',
          ],
          steps: {
            snapshots: {
              title: 'スナップショット',
              body: '現在の設定に名前を付けて記録し、別の調整パターンとワンクリックで比較できます。',
            },
            history: {
              title: '履歴と全リセット',
              body: '操作の履歴から任意の時点へ戻れます。ヘッダー右側のボタンで「すべての設定をリセット」できます。',
            },
          },
        },
        en: {
          title: 'Snapshots & History',
          summary: 'Save milestone versions with Snapshots for quick comparison, or step back to any edit in History.',
          howTo: [
            'Click New in the left Snapshots panel to capture your current look.',
            'Try further edits and click any snapshot to switch back and compare.',
            'Click any step in History to revert to that point, or use the header button to reset all settings.',
          ],
          tips: [
            'Snapshots and history are saved inside the photo’s .vrcpa file; adjust the step limit in "Settings → Saving".',
          ],
          steps: {
            snapshots: {
              title: 'Snapshots panel',
              body: 'Capture a named milestone of all current settings and click between snapshots to compare.',
            },
            history: {
              title: 'History & reset all',
              body: 'Lists each edit step; click any entry to jump back, or click the header icon to "Reset all settings".',
            },
          },
        },
      },
    },
    {
      // 依据：RightDevelopDock.tsx、LightSourceHandle.tsx、panel.light / light.* / fx.bokeh* / detail.quality*
      id: 'develop-light',
      icon: Sparkles,
      requires: ['photo'],
      steps: [
        {
          id: 'section',
          target: 'dock-sec-light',
          prepare: [{ type: 'tool', tool: 'develop' }, { type: 'section', side: 'right', key: 'light' }],
        },
      ],
      text: {
        zh: {
          title: '光影特效与画质修复',
          summary: '一键加入彩虹眩光、穿过人物身后的体积光、夜景星芒和逆光轮廓，并修复锯齿与色带。',
          howTo: [
            '展开右侧「光影特效」，拉开「彩色眩光」或「体积光」强度，光源会自动定位最亮处。',
            '拖动画面上的光源标记移动位置；拖到画外可做出画外阳光射入效果。',
            '「星芒与拉丝」适合夜景与舞台，只有灯点出芒，白墙和天空不会。',
            '开启「背景虚化」后，可在「散景光斑」将背景灯点变为圆形、六边形或爱心。',
            '在「细节 → 画质修复 → 一键修复」可平滑锯齿边缘、消除天空和雾气色带。',
          ],
          tips: [
            '「轮廓光」需要「主体识别」扩展功能：选好光线方向，人物朝光一侧的边缘和发丝会发光。',
            '也可点击「自动找光源」重新定位光源，或拖到画面边缘外侧制造侧逆光。',
          ],
          steps: {
            section: {
              title: '光影特效分区',
              body: '在此调节彩色眩光、漏光、体积光、星芒与拉丝及轮廓光；散景光斑在「虚化与光晕」，一键修复在「细节」。',
            },
          },
        },
        'zh-Hant': {
          title: '光影特效與畫質修復',
          summary: '一鍵加入彩虹耀光、人物背後的耶穌光、夜景星芒與逆光輪廓光，並修復鋸齒與色帶。',
          howTo: [
            '在右側開啟「光影特效」，調高「鏡頭耀光」或「耶穌光」即會自動定位最亮處。',
            '拖曳畫面上的光源標記移動位置；拖到畫面外可營造畫外陽光射入的效果。',
            '「星芒與光線條紋」適合夜景與舞台：只對點光源產生星芒，不影響白牆或天空。',
            '開啟「背景模糊」後，可用「亮部散景」將背景光點變為圓形、六角形或愛心。',
            '透過「細節 → 畫質修復 → 自動修復」平滑鋸齒邊緣並消除天空與霧氣的色帶。',
          ],
          tips: [
            '「輪廓光」需安裝「主體去背」擴充功能；選擇方向後人物迎光邊緣與髮絲會發光。',
            '隨時可點擊「定位光源」重新尋找最亮光點，或拖出邊緣製造側逆光。',
          ],
          steps: {
            section: {
              title: '光影特效面板',
              body: '可調鏡頭耀光、漏光、耶穌光、星芒與輪廓光；散景在「模糊與柔光」，自動修復在「細節」。',
            },
          },
        },
        ja: {
          title: '光のエフェクトと画質補正',
          summary: '虹色のフレア、人物の後ろを通る光芒、夜景の光条、逆光の輪郭光をワンタッチで追加し、ギザギザやバンディングも補正できます。',
          howTo: [
            '「光のエフェクト」でレンズフレアや光芒の強さを上げると、最も明るい位置に光源が配置されます。',
            '写真上の光源マーカーをドラッグして移動できます。画面外に置くと外から差し込む光になります。',
            '「光条とストリーク」は夜景やステージ向けです。光の点だけに光条が出て、壁や空には出ません。',
            '「背景ぼかし」をオンにすると、「玉ボケ」で背景の光を円・六角形・ハートにできます。',
            '「ディテール → 画質補正 → ワンクリック補正」でギザギザと空や霧のバンディングを補正できます。',
          ],
          tips: [
            '「リムライト」には被写体検出（追加機能）が必要です。光の方向を選ぶと、人物の光側の輪郭と髪が光ります。',
            '「光源を自動検出」で再配置でき、画面外へドラッグすれば斜めからの逆光も表現できます。',
          ],
          steps: {
            section: {
              title: '光のエフェクトパネル',
              body: 'レンズフレア・光漏れ・光芒・光条とストリーク・リムライトを調整します。玉ボケは「ぼかしとグロー」、ワンクリック補正は「ディテール」にあります。',
            },
          },
        },
        en: {
          title: 'Light effects & clean-up',
          summary: 'Add rainbow lens flare, rays passing behind the subject, starbursts for night shots and backlit rim light in one move — and clean up jagged edges and banding.',
          howTo: [
            'Open "Light Effects" on the right and raise "Lens flare" or "God rays" — the light jumps to the brightest spot.',
            'Drag the light marker on the photo to move it, or drag outside the frame for sunlight coming in from off-screen.',
            '"Stars & streaks" suit night scenes and stages: only point lights get stars, not white walls or sky.',
            'With "Background Blur" on, use "Bokeh highlights" to turn background lights into circles, hexagons or hearts.',
            'Use "Detail → Clean-up → Auto fix" to smooth jagged edges and remove banding in skies and fog.',
          ],
          tips: [
            '"Rim light" needs the subject detection add-on. Pick a direction and the lit side of the subject’s outline and hair will glow.',
            'Click "Find light source" anytime to re-detect the brightest light spot.',
          ],
          steps: {
            section: {
              title: 'Light Effects panel',
              body: 'Adjust Lens flare, Light leak, God rays, Stars & streaks, and Rim light here. Bokeh highlights live in "Blur & Glow" and Auto fix in "Detail".',
            },
          },
        },
      },
    },
    {
      // 依据：App.tsx handleCopySettings / handlePasteSettings、Filmstrip.tsx
      id: 'develop-copy-paste',
      icon: Copy,
      requires: ['photo'],
      steps: [
        { id: 'copy', target: 'strip-copy-paste', prepare: [{ type: 'module', mode: 'develop' }] },
        { id: 'photos', target: 'strip-photos', prepare: [{ type: 'module', mode: 'develop' }] },
      ],
      text: {
        zh: {
          title: '复制与粘贴参数',
          summary: '将当前照片的调色、预设、蒙版与图层参数复制到另一张照片，快速统一一组照片风格。',
          howTo: [
            '在底部胶片栏点击「复制参数」或按 `Ctrl+Shift+C`。',
            '在胶片栏点击目标照片切换过去。',
            '点击「粘贴参数」或按 `Ctrl+Shift+V` 套用到当前照片。',
          ],
          tips: [
            '粘贴会套用全局调色、预设、LUT、蒙版与图层，但会保留目标照片自己的裁剪。',
            '每次粘贴作用于当前打开的这一张照片。',
          ],
          steps: {
            copy: {
              title: '复制与粘贴按钮',
              body: '点击「复制参数」（`Ctrl+Shift+C`）记下当前参数，切到目标照片后点「粘贴参数」（`Ctrl+Shift+V`）。',
            },
            photos: {
              title: '在胶片栏切换照片',
              body: '在胶片栏选中目标照片后执行粘贴；粘贴会保留目标照片原本的裁剪。',
            },
          },
        },
        'zh-Hant': {
          title: '複製與貼上設定',
          summary: '將一張照片的調色、預設集、遮色片與圖層設定複製下來，快速貼上套用到另一張照片。',
          howTo: [
            '點擊底片列的「複製」或按 `Ctrl+Shift+C`。',
            '在底片列點選目標照片切換過去。',
            '點擊「貼上」或按 `Ctrl+Shift+V` 套用設定。',
          ],
          tips: [
            '貼上會套用全域編輯、預設集、LUT、遮色片與圖層，並保留目標照片原本的裁切。',
            '每次貼上會套用至目前正在檢視的單張照片。',
          ],
          steps: {
            copy: {
              title: '複製與貼上按鈕',
              body: '在來源照片按「複製」（`Ctrl+Shift+C`），切至目標後按「貼上」（`Ctrl+Shift+V`）。',
            },
            photos: {
              title: '切換目標照片',
              body: '貼上前在底片列點選目標縮圖；目標照片原本的裁切範圍不會被覆蓋。',
            },
          },
        },
        ja: {
          title: '設定のコピーと貼り付け',
          summary: '現在の写真の補正・プリセット・マスク・レイヤーを別の写真へコピーし、同じテイストを素早く適用します。',
          howTo: [
            'フィルムストリップの「コピー」または `Ctrl+Shift+C` で設定をコピーします。',
            'フィルムストリップで適用先の写真に切り替えます。',
            '「貼り付け」または `Ctrl+Shift+V` で現在の写真に貼り付けます。',
          ],
          tips: [
            '貼り付け時は全体補正・プリセット・LUT・マスク・レイヤーが適用され、切り抜きは元のまま保たれます。',
            '貼り付けは現在選択中の 1 枚に対して行われます。',
          ],
          steps: {
            copy: {
              title: 'コピーと貼り付け',
              body: '「コピー」（`Ctrl+Shift+C`）で設定をコピーし、別の写真で「貼り付け」（`Ctrl+Shift+V`）を押します。',
            },
            photos: {
              title: 'フィルムストリップで切替',
              body: '適用先の写真をここで選びます。貼り付け先自身の切り抜き範囲は上書きされません。',
            },
          },
        },
        en: {
          title: 'Copy & paste settings',
          summary: 'Copy adjustments, presets, masks, and layers from one photo and paste them onto another.',
          howTo: [
            'Click "Copy" in the filmstrip or press `Ctrl+Shift+C`.',
            'Select the target photo in the filmstrip.',
            'Click "Paste" or press `Ctrl+Shift+V` to apply.',
          ],
          tips: [
            'Pasting applies global edits, presets, LUTs, masks, and layers while keeping the target photo’s own crop.',
            'Paste applies to the currently active photo one at a time.',
          ],
          steps: {
            copy: {
              title: 'Copy & Paste buttons',
              body: 'Click "Copy" (`Ctrl+Shift+C`) on the source photo, then "Paste" (`Ctrl+Shift+V`) on the target.',
            },
            photos: {
              title: 'Switch target photo',
              body: 'Click another thumbnail in the filmstrip before pasting; its existing crop stays untouched.',
            },
          },
        },
      },
    },
  ],
};
