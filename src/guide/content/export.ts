import { Columns3, Palette, Send, Share2, ShieldAlert } from 'lucide-react';
import type { GuideCategory } from '../types';

export const guideExport: GuideCategory = {
  id: 'export',
  icon: Share2,
  title: { zh: '导出与分享', 'zh-Hant': '匯出與分享', ja: '書き出しと共有', en: 'Export & share' },
  topics: [
    {
      // 依据：ExportModal.tsx、ExportSettingsForm.tsx、export.*
      id: 'export-photo',
      icon: Send,
      requires: ['photo'],
      settingsTab: 'export',
      steps: [
        { id: 'export', target: 'top-export', prepare: [{ type: 'module', mode: 'develop' }] },
        { id: 'save', target: 'top-save', prepare: [{ type: 'module', mode: 'develop' }] },
      ],
      text: {
        zh: {
          title: '导出照片',
          summary: '将修好的照片渲染输出为 JPEG、PNG 或 WebP 新图片，支持尺寸调整、水印与文件命名规则。',
          howTo: [
            '点击顶栏「导出」或按 `Ctrl+Shift+E` 打开导出窗口。',
            '设置「图像格式」「品质」「调整图像大小」「水印」及「导出位置」「文件命名」。',
            '需要时可勾选「保存为默认导出设置」，然后点击「导出」。',
          ],
          tips: [
            '「导出」会生成新图片文件；「保存」只把修改参数写入 .vrcpa 记录文件，不生成新图。',
            '可在「设置 → 默认导出」预先配置每次打开导出窗口的默认值。',
          ],
          steps: {
            export: {
              title: '打开导出窗口',
              body: '点击「导出」或按 `Ctrl+Shift+E`，可设置格式、品质、输出尺寸、水印及桌面版导出位置与重名处理。',
            },
            save: {
              title: '导出与保存的区别',
              body: '「导出」生成包含所有修改的成品图片；「保存」（`Ctrl+S`）只保存 .vrcpa 修改记录。',
            },
          },
        },
        'zh-Hant': {
          title: '匯出照片',
          summary: '將修好的照片算圖為新的 JPEG、PNG 或 WebP 檔案，並支援尺寸、命名與浮水印設定。',
          howTo: [
            '點擊「匯出」或按 `Ctrl+Shift+E` 開啟匯出對話框。',
            '設定「圖片格式」、「畫質」、「影像尺寸」、「浮水印」、「匯出位置」與命名。',
            '可視需要勾選「儲存為預設匯出設定」，再點擊「匯出」。',
          ],
          tips: [
            '「匯出」會產生新的圖片檔；「儲存」只會更新原圖旁的 .vrcpa 編輯紀錄。',
            '隨時可在「設定 → 匯出預設值」修改預設匯出參數。',
          ],
          steps: {
            export: {
              title: '匯出按鈕',
              body: '點擊「匯出」或按 `Ctrl+Shift+E` 設定格式、畫質、尺寸、浮水印與輸出位置。',
            },
            save: {
              title: '匯出與儲存的差別',
              body: '「匯出」會算圖輸出成品圖片；「儲存」（`Ctrl+S`）僅寫入 .vrcpa 編輯紀錄檔。',
            },
          },
        },
        ja: {
          title: '写真の書き出し',
          summary: '補正した写真を JPEG・PNG・WebP の新しい画像ファイルとして書き出します。サイズ変更や透かしにも対応します。',
          howTo: [
            '上部の「書き出し」または `Ctrl+Shift+E` で書き出しダイアログを開きます。',
            '「画像形式」「画質」「画像のサイズ調整」「透かし」「書き出し先」「ファイル名の設定」を確認します。',
            '必要に応じて「この設定を書き出しの既定値として保存」にチェックして「書き出し」を押します。',
          ],
          tips: [
            '「書き出し」は新しい画像を作成し、「保存」は .vrcpa に調整内容だけを記録します。',
            '既定の設定は「環境設定 → 書き出しの既定値」でいつでも変更できます。',
          ],
          steps: {
            export: {
              title: '書き出しダイアログ',
              body: '「書き出し」（`Ctrl+Shift+E`）で形式、画質、サイズ変更、透かし、保存先などを指定して出力します。',
            },
            save: {
              title: '書き出しと保存の違い',
              body: '「書き出し」は完成画像を出力し、「保存」（`Ctrl+S`）は .vrcpa 記録ファイルのみを更新します。',
            },
          },
        },
        en: {
          title: 'Exporting photos',
          summary: 'Render edited photos to new JPEG, PNG, or WebP files with resize, naming, watermark, and location options.',
          howTo: [
            'Click "Export" or press `Ctrl+Shift+E` to open the Export dialog.',
            'Choose "Image format", "Quality", "Image Sizing", "Watermark", "Export Location", and "File Naming".',
            'Optionally check "Save these as the default export settings" and click "Export".',
          ],
          tips: [
            '"Export" creates a new image file; "Save" only updates the .vrcpa edit record next to the original.',
            'Change your default export values anytime in "Settings → Export Defaults".',
          ],
          steps: {
            export: {
              title: 'Export button',
              body: 'Click "Export" or press `Ctrl+Shift+E` to configure format, quality, resize, watermark, and destination.',
            },
            save: {
              title: 'Export vs. Save',
              body: '"Export" renders a finished image file, while "Save" (`Ctrl+S`) writes only the .vrcpa sidecar record.',
            },
          },
        },
      },
    },
    {
      // 依据：RightDevelopDock.tsx、useCanvasInteraction.ts、useExportActions.ts、ExportModal.tsx、crop.x*
      id: 'export-x-split',
      icon: Columns3,
      requires: ['photo'],
      steps: [
        { id: 'tool', target: 'dock-tools', prepare: [{ type: 'tool', tool: 'crop' }] },
        { id: 'split', target: 'dock-crop-xsplit', prepare: [{ type: 'tool', tool: 'crop' }] },
        { id: 'frame', target: 'stage', prepare: [{ type: 'tool', tool: 'crop' }] },
        { id: 'export', target: 'top-export', prepare: [{ type: 'module', mode: 'develop' }] },
      ],
      text: {
        zh: {
          title: '按 X 分割',
          summary: '将一张横图横向等分为多张连续图片，在 X 帖子中左右滑动无缝衔接浏览，导出时自动按顺序编号。',
          howTo: [
            '在「修改照片」点右侧「裁剪」（`R`），打开「按 X 分割」开关。',
            '设置「张数」（2–20），再选「保持高度」或固定「单张比例」。',
            '在画面拖动裁剪框并观察分割线，确认每张构图后按 `Enter` 完成。',
            '点「导出」（`Ctrl+Shift+E`）按顺序导出多图。',
          ],
          tips: [
            '「保持高度」只按宽度等分且可自由调整裁剪框；选用 3:4、4:5、1:1、20:17 等固定比例时，每张不宽于 20:17，在 X 上完整显示不裁切。',
            '9:16 在 X App 中完整显示，网页版可能会裁掉上下部分；开启期间画面会保留浅色分割线便于继续调色。',
            '导出文件会自动加上 _01of03 等顺序后缀，发帖时按编号上传即可；关闭「按 X 分割」可恢复单图。',
          ],
          steps: {
            tool: {
              title: '进入裁剪工具',
              body: '点击右侧工具栏的「裁剪」或按 `R`，打开「裁剪与几何」面板。',
            },
            split: {
              title: '设置分割张数与比例',
              body: '打开「按 X 分割」开关后，可调整「张数」（2–20）和「单张比例」，下方会实时显示每张输出像素尺寸。',
            },
            frame: {
              title: '调整构图与分割线',
              body: '拖动裁剪框调整取景，使主体避开竖向分割线；按 `Enter` 退出裁剪后仍会保留浅色分割线参考。',
            },
            export: {
              title: '按顺序导出多图',
              body: '点击「导出」（`Ctrl+Shift+E`）会自动切分并按从左到右编号输出；可在导出窗口选择「X (Twitter)」预设。',
            },
          },
        },
        'zh-Hant': {
          title: 'X 貼文分割',
          summary: '將寬幅照片水平等分為可滑動瀏覽的多圖輪播，並依由左至右的順序自動編號匯出。',
          howTo: [
            '在「修圖」右側開啟「裁切」（`R`）並打開「X 貼文分割」。',
            '設定「張數」（2–20），選擇「保持高度」或固定「每張圖片長寬比」。',
            '在照片上拖曳裁切框調整垂直分隔線位置，完成後按 `Enter`。',
            '點擊「匯出」（`Ctrl+Shift+E`）依序輸出所有分割圖片。',
          ],
          tips: [
            '「保持高度」僅等分寬度並可自由裁切；固定比例（3:4 至 20:17）在 X 皆可完整顯示。',
            '9:16 在 X App 中完整顯示，網頁版可能裁切上下邊緣；離開裁切後仍會保留參考分隔線。',
            '匯出檔會自動加上 _01of03 等序號後綴；關閉「X 貼文分割」即可恢復單圖匯出。',
          ],
          steps: {
            tool: {
              title: '開啟裁切工具',
              body: '點擊右側工具列的「裁切」或按 `R` 開啟「裁切與幾何」。',
            },
            split: {
              title: '設定張數與長寬比',
              body: '開啟「X 貼文分割」設定「張數」（2–20）與「每張圖片長寬比」，下方會顯示單張尺寸。',
            },
            frame: {
              title: '調整構圖與分隔線',
              body: '拖曳裁切框讓主體避開垂直分隔線；按 `Enter` 完成後仍會保留淡淡的分隔線參考。',
            },
            export: {
              title: '依序匯出多圖',
              body: '點擊「匯出」（`Ctrl+Shift+E`）依由左至右編號輸出；也可選用「X（Twitter）」預設集。',
            },
          },
        },
        ja: {
          title: 'X 用に分割',
          summary: '横長の 1 枚をスワイプで見られる複数枚に等分し、左から順番に連番付きで書き出せます。',
          howTo: [
            '「画像編集」で右側の「切り抜き」（`R`）を開き、「X 用に分割」をオンにします。',
            '「枚数」（2〜20）と「1 枚の縦横比」（または「高さを保持」）を選びます。',
            'キャンバス上で枠を動かして分割線の位置を確認し、`Enter` で確定します。',
            '「書き出し」（`Ctrl+Shift+E`）で順番どおりに書き出します。',
          ],
          tips: [
            '「高さを保持」は幅だけを等分し、切り抜き枠を自由に調整できます。3:4・4:5・1:1・20:17 は 20:17 以下のため X で切り取られずに表示されます。',
            '9:16 は X アプリでは全体が表示されますが、Web 版では上下が切れることがあります。切り抜き終了後も薄い分割線で位置を確認できます。',
            '書き出しファイルには _01of03 のような連番が自動で付きます。解除するときは「X 用に分割」をオフにします。',
          ],
          steps: {
            tool: {
              title: '切り抜きツールを開く',
              body: '右側の「切り抜き」または `R` キーで「切り抜きと変形」パネルを開きます。',
            },
            split: {
              title: '枚数と縦横比を設定',
              body: '「X 用に分割」をオンにして「枚数」（2〜20）と「1 枚の縦横比」を設定します。下部に 1 枚あたりのピクセル数が出ます。',
            },
            frame: {
              title: '構図と分割線を確認',
              body: '枠をドラッグして被写体と分割線の重なりを調整します。`Enter` で確定した後も薄い分割線が表示されます。',
            },
            export: {
              title: '連番で分割書き出し',
              body: '「書き出し」（`Ctrl+Shift+E`）で左から順に連番付きで出力します。必要に応じて「X (Twitter)」プリセットを選べます。',
            },
          },
        },
        en: {
          title: 'Split for X',
          summary: 'Divide a wide photo horizontally into swipeable carousel panels for X, automatically exported in left-to-right order.',
          howTo: [
            'Open "Crop" (`R`) on the right in "Develop" and turn on "Split for X".',
            'Choose "Images" (2–20) and pick "Keep height" or a fixed "Ratio of each image".',
            'Drag the crop box on the photo to align the vertical seams, then press `Enter`.',
            'Click "Export" (`Ctrl+Shift+E`) to save all panels in order.',
          ],
          tips: [
            '"Keep height" splits only the width while letting you resize the crop freely; fixed ratios (3:4, 4:5, 1:1, 20:17) stay no wider than 20:17 so X shows each image uncropped.',
            '9:16 displays uncropped in the X app, while X on the web may trim the top and bottom. Subtle seam lines stay visible after leaving Crop.',
            'Exported panels get sequential suffixes such as _01of03 so you can attach them in order. Turn off "Split for X" to return to single-image export.',
          ],
          steps: {
            tool: {
              title: 'Open the Crop tool',
              body: 'Click "Crop" in the right toolbar or press `R` to open "Crop & Geometry".',
            },
            split: {
              title: 'Set image count & ratio',
              body: 'Turn on "Split for X" to set "Images" (2–20) and "Ratio of each image"; per-panel pixel dimensions appear below.',
            },
            frame: {
              title: 'Frame around the seams',
              body: 'Drag the crop box to keep subjects clear of the vertical split seams; subtle seam lines remain visible after pressing `Enter`.',
            },
            export: {
              title: 'Export panels in order',
              body: 'Click "Export" (`Ctrl+Shift+E`) to split into numbered files from left to right; pick the "X (Twitter)" preset if needed.',
            },
          },
        },
      },
    },
    {
      // 依据：LutExportDialog.tsx、lutExport.*
      id: 'export-lut',
      icon: Palette,
      requires: ['photo'],
      steps: [
        { id: 'import', target: 'left-lut-import', prepare: [{ type: 'showLutPresets' }] },
        { id: 'presets', target: 'left-preset-cats', prepare: [{ type: 'module', mode: 'develop' }, { type: 'section', side: 'left', key: 'presets' }] },
        { id: 'export', target: 'top-export', prepare: [{ type: 'module', mode: 'develop' }] },
      ],
      text: {
        zh: {
          title: 'LUT 导入与导出',
          summary: '导入 .cube 调色查找表作为预设，或把当前调色导出为通用 .cube 与 Unity LDR 贴图 PNG。',
          howTo: [
            '在左侧预设的「LUT」分类，点击「导入 .cube LUT」。',
            '在「LUT」分类点击套用，并用「预设浓度」调节强度。',
            '在「导出」点「导出 LUT」选 `.cube` 或 Unity 贴图 PNG。',
          ],
          tips: [
            'LUT 包含白平衡、曝光、对比度、黑白场、曲线、HSL、饱和度、颜色分级与已套用 LUT（高光/阴影为近似）。',
            '去朦胧、纹理/清晰度、细节、人像精修、柔光/虚化、蒙版、暗角/颗粒不会写入 LUT；Unity 适用于 Post Processing LDR 与 URP，不支持 HDRP。',
          ],
          steps: {
            import: {
              title: '导入 .cube LUT',
              body: '点击高亮的「导入 .cube LUT」并选择文件。导入的 LUT 会出现在下方列表中。',
            },
            presets: {
              title: '套用 LUT 预设',
              body: '在预设区选择「LUT」分类即可看到已导入的 LUT，点击套用并通过「预设浓度」控制强弱。',
            },
            export: {
              title: '导出 LUT 文件',
              body: '打开「导出」窗口点击「导出 LUT」，可导出 `.cube` 或用于 Unity Post Processing（LDR）/ URP 的 PNG 贴图。',
            },
          },
        },
        'zh-Hant': {
          title: '匯入與匯出 LUT',
          summary: '匯入 .cube LUT 作為預設集使用，或將目前調色匯出為 .cube 與 Unity LDR 查找貼圖。',
          howTo: [
            '在左側「預設集」面板開啟「LUT」分類，點擊「匯入 .cube LUT」。',
            '在「LUT」分類點擊套用，並用「預設集強度」滑桿調整濃淡。',
            '開啟「匯出」點擊「匯出 LUT」，選 `.cube` 或 Unity 貼圖。',
          ],
          tips: [
            '包含白平衡、曝光、對比、黑白場、曲線、HSL、飽和度與色彩分級（亮部／陰影為近似）。',
            '不含去朦朧、清晰度、細節、人像、柔光、遮色片與暗角；Unity 適用 LDR 與 URP。',
          ],
          steps: {
            import: {
              title: '匯入 .cube LUT',
              body: '點擊高亮度標示的「匯入 .cube LUT」按鈕並選取檔案，匯入後將顯示於下方清單。',
            },
            presets: {
              title: '從 LUT 分類套用',
              body: '依「LUT」分類篩選預設集，點擊即可套用，並可透過強度滑桿微調比例。',
            },
            export: {
              title: '匯出 LUT',
              body: '開啟「匯出」點擊「匯出 LUT」，即可匯出 `.cube` 或 Unity LDR / URP 用的 PNG 貼圖。',
            },
          },
        },
        ja: {
          title: 'LUT の読み込みと書き出し',
          summary: '.cube LUT をプリセットとして読み込み、現在の色補正を .cube または Unity 用 PNG として書き出せます。',
          howTo: [
            '左の「LUT」カテゴリで「.cube LUT を読み込む」を選びます。',
            '「LUT」カテゴリからクリックして適用し、適用量スライダーで強さを調整します。',
            '「書き出し」下の「LUT を書き出す」で形式を選びます。',
          ],
          tips: [
            'ホワイトバランス、露光量、コントラスト、白/黒レベル、カーブ、HSL、彩度、カラーグレーディング等が含まれます（ハイライト/シャドウは近似）。',
            'かすみの除去、明瞭度、ディテール、ポートレート、ぼかし/グロー、マスク、粒子等は含まれません。Unity は LDR / URP 向け（HDRP 非対応）です。',
          ],
          steps: {
            import: {
              title: '.cube LUT を読み込む',
              body: '強調表示された「.cube LUT を読み込む」でファイルを選ぶと、下の一覧に追加されます。',
            },
            presets: {
              title: 'LUT を適用する',
              body: '「LUT」カテゴリから選択して適用し、適用量スライダーで強度を調整できます。',
            },
            export: {
              title: 'LUT を書き出す',
              body: '「書き出し」ダイアログの「LUT を書き出す」で、汎用 `.cube` または Unity LDR / URP 用 PNG を出力します。',
            },
          },
        },
        en: {
          title: 'Importing & exporting LUTs',
          summary: 'Import .cube LUTs as presets, or export your color grade as a .cube file or Unity LDR lookup PNG.',
          howTo: [
            'In the left Presets panel, open the "LUT" category and click "Import .cube LUT".',
            'Select the "LUT" category in Presets to apply it and adjust preset intensity.',
            'Open "Export" and click "Export LUT" at the bottom to save `.cube` or "Unity texture (PNG)".',
          ],
          tips: [
            'Includes white balance, exposure, contrast, whites/blacks, tone curve, HSL, vibrance/saturation, color grading, and active LUT (highlights/shadows approximated).',
            'Excludes dehaze, clarity/texture, detail, portrait, glow/blur, masks, and vignette/grain. Unity PNG targets Post Processing LDR and URP, not HDRP.',
          ],
          steps: {
            import: {
              title: 'Import .cube LUT',
              body: 'Click the highlighted "Import .cube LUT" button and select your files. The imported LUTs appear in the list below.',
            },
            presets: {
              title: 'Apply from LUT category',
              body: 'Filter presets by "LUT", click to apply, and adjust the intensity slider.',
            },
            export: {
              title: 'Export LUT',
              body: 'Open "Export" and click "Export LUT" to export `.cube` or a Unity Post Processing LDR / URP texture PNG.',
            },
          },
        },
      },
    },
    {
      // 依据：McpSettingsPanel.tsx、VrcInfoCard.tsx、sb.*、mcp.terms.9
      id: 'export-shadowban',
      icon: ShieldAlert,
      requires: ['desktop'],
      settingsTab: 'mcp',
      steps: [
        { id: 'result', target: 'vrc-card', prepare: [{ type: 'tool', tool: 'develop' }] },
      ],
      text: {
        zh: {
          title: 'Shadowban 检测',
          summary: '由你指定的 AI 根据调整后的预览图，估计发布到 X 时被限制曝光的几率，结果仅供发布前参考。',
          howTo: [
            '在「设置 → AI 接入」同意协议后，开启「Shadowban 检测」。',
            '选择 AI 服务商并填入模型名称与 API Key。',
            '打开照片进入「修改照片」后会自动检测一次，结果将显示在右上角「图片信息」卡片中。',
          ],
          tips: [
            '隐私说明：仅向所选 AI 发送调整后的预览图（JPEG，长边 1024 px），不发送文件名和玩家名。',
            '结果只是 AI 根据画面做出的估计，不代表 X 的实际处理。',
          ],
          steps: {
            result: {
              title: '查看检测结果',
              body: '开启功能后，当前照片的估计几率会显示在右上角「图片信息」卡片中，可悬停查看原因或点「重新检测」。',
            },
          },
        },
        'zh-Hant': {
          title: 'Shadowban 檢測',
          summary: '交由您指定的 AI 依據修圖後的預覽圖推估在 X 遭限制觸及的機率，供發文前參考。',
          howTo: [
            '在「設定 → AI 存取」同意條款後開啟 Shadowban 檢測。',
            '選擇 AI 供應商並填入模型名稱與 API 金鑰。',
            '在「修圖」中開啟照片，推估結果會顯示在右上角「照片資訊」卡片中。',
          ],
          tips: [
            '隱私說明：僅傳送修圖後的預覽圖（JPEG，長邊 1024 px），絕不傳送檔名或玩家名稱。',
            '這僅為 AI 依據影像所做的推估，不代表 X 實際對貼文的處理方式。',
          ],
          steps: {
            result: {
              title: '結果顯示位置',
              body: '啟用後，推估結果會顯示在右上角「照片資訊」卡片中，可查看原因說明與「重新檢測」。',
            },
          },
        },
        ja: {
          title: '投稿前チェック（シャドウバン）',
          summary: '選択した AI が補正後のプレビュー画像から X での表示制限リスクを推定し、投稿前の目安として表示します。',
          howTo: [
            '「環境設定 → AI 連携」で利用規約に同意し、「シャドウバン判定」を開いて有効にします。',
            'AI サービス（Claude、GPT、Gemini、互換 API）とキーを設定。',
            '「画像編集」で写真を開くと自動で判定され、右上の「写真情報」カードに結果が表示されます。',
          ],
          tips: [
            '送信されるのは補正後のプレビュー画像（JPEG・長辺 1024 px）のみで、ファイル名やプレイヤー名は送信しません。',
            '結果は AI による参考値の推定であり、X の実際の判定を示すものではありません。',
          ],
          steps: {
            result: {
              title: '判定結果の表示位置',
              body: '機能を有効にすると、右上の「写真情報」カードに推定確率が表示され、理由の確認や「再判定」ができます。',
            },
          },
        },
        en: {
          title: 'Pre-publish check (Shadowban)',
          summary: 'Have an AI provider of your choice estimate X reach-limit risk from your edited preview before posting.',
          howTo: [
            'Open "Settings → AI Access", accept the agreement, and turn on "Enable Shadowban check".',
            'Choose an AI provider (Claude, GPT, Gemini, or OpenAI-compatible API) and enter your API key.',
            'Open a photo in "Develop"; the estimate appears in the top-right "Photo Info" card.',
          ],
          tips: [
            'Privacy: only the edited preview image (JPEG, 1024 px long edge) is sent; file names and player names are never sent.',
            'This is only an AI estimate based on the image and does not reflect how X will actually treat the post.',
          ],
          steps: {
            result: {
              title: 'Where results appear',
              body: 'Once enabled, the estimate appears inside the "Photo Info" card at top right, with a reason tooltip and "Re-check".',
            },
          },
        },
      },
    },
  ],
};
