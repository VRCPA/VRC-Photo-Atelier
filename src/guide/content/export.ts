import { Columns3, Palette, Send, Share2, ShieldAlert, Twitter } from 'lucide-react';
import type { GuideCategory } from '../types';

export const guideExport: GuideCategory = {
  id: 'export',
  icon: Share2,
  title: { zh: '导出与分享', ja: '書き出しと共有', en: 'Export & share' },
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
            '「导出」会生成新图片文件；「保存」只把修改参数写入 .rps 记录文件，不生成新图。',
            '可在「设置 → 默认导出」预先配置每次打开导出窗口的默认值。',
          ],
          steps: {
            export: {
              title: '打开导出窗口',
              body: '点击「导出」或按 `Ctrl+Shift+E`，可设置格式、品质、输出尺寸、水印及桌面版导出位置与重名处理。',
            },
            save: {
              title: '导出与保存的区别',
              body: '「导出」生成包含所有修改的成品图片；「保存」（`Ctrl+S`）只保存 .rps 修改记录。',
            },
          },
        },
        ja: {
          title: '写真の書き出し',
          summary: '補正した写真を JPEG・PNG・WebP の新しい画像ファイルとして書き出します。サイズ変更や透かしにも対応します。',
          howTo: [
            '上部の「書き出し」または `Ctrl+Shift+E` で書き出しダイアログを開きます。',
            '「画像形式」「画質」「画像のサイズ調整」「透かし」「書き出し先」「ファイルの名前」を設定します。',
            '必要に応じて「この設定を書き出しの既定値として保存」にチェックして「書き出し」を押します。',
          ],
          tips: [
            '「書き出し」は新しい画像を作成し、「保存」は .rps に調整内容だけを記録します。',
            '既定の設定は「設定 → 書き出しの既定値」でいつでも変更できます。',
          ],
          steps: {
            export: {
              title: '書き出しダイアログ',
              body: '「書き出し」（`Ctrl+Shift+E`）で形式、画質、サイズ変更、透かし、保存先などを指定して出力します。',
            },
            save: {
              title: '書き出しと保存の違い',
              body: '「書き出し」は完成画像を出力し、「保存」（`Ctrl+S`）は .rps 記録ファイルのみを更新します。',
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
            '"Export" creates a new image file; "Save" only updates the .rps edit record next to the original.',
            'Change your default export values anytime in "Settings → Export Defaults".',
          ],
          steps: {
            export: {
              title: 'Export button',
              body: 'Click "Export" or press `Ctrl+Shift+E` to configure format, quality, resize, watermark, and destination.',
            },
            save: {
              title: 'Export vs. Save',
              body: '"Export" renders a finished image file, while "Save" (`Ctrl+S`) writes only the .rps sidecar record.',
            },
          },
        },
      },
    },
    {
      // 依据：top.exportX*、crop.x*、RightDevelopDock.tsx
      id: 'export-x',
      icon: Twitter,
      requires: ['photo'],
      steps: [
        { id: 'export', target: 'top-export-x', prepare: [{ type: 'module', mode: 'develop' }] },
        { id: 'split', target: 'dock-crop-xsplit', prepare: [{ type: 'tool', tool: 'crop' }] },
      ],
      text: {
        zh: {
          title: '导出到 X',
          summary: '一键按 X 平台推荐规格导出 JPEG，并支持将横图切分为在 X 上可左右滑动的多图。',
          howTo: [
            '点击顶栏「导出到 X」或按 `Ctrl+Shift+X` 快速按 X 规格导出。',
            '需要制作左右滑动多图时，在「裁剪」工具开启「按 X 分割」。',
            '设置分割张数（2–20）和单张比例（或「保持高度」），再导出即可。',
          ],
          tips: [
            '「导出到 X」固定使用 JPEG，长边不超过 4096 px，每张小于 5 MB。',
          ],
          steps: {
            export: {
              title: '一键导出到 X',
              body: '点击「导出到 X」（`Ctrl+Shift+X`）自动以 JPEG、长边 4096 px 以内且每张小于 5 MB 导出。',
            },
            split: {
              title: '按 X 分割横图',
              body: '在裁剪工具开启「按 X 分割」，设置张数与单张比例，导出时会切分成多张在 X 上可左右滑动的图片。',
            },
          },
        },
        ja: {
          title: 'X 用に書き出し',
          summary: 'X 向けの推奨規格で素早く JPEG を書き出したり、横長の写真をカルーセル用の複数枚に分割したりできます。',
          howTo: [
            '上部の「X 用に書き出し」または `Ctrl+Shift+X` で X 向け設定のまま書き出します。',
            'スワイプで見る複数枚を作るときは、「切り抜き」ツールで「X 用に分割」をオンにします。',
            '枚数（2〜20）と 1 枚の縦横比（または「高さを保持」）を選び、通常どおり書き出します。',
          ],
          tips: [
            '「X 用に書き出し」は JPEG 形式で、長辺 4096 px 以下・1 枚 5 MB 未満に自動調整されます。',
          ],
          steps: {
            export: {
              title: 'X 用に書き出し',
              body: '「X 用に書き出し」（`Ctrl+Shift+X`）で、JPEG・長辺 4096 px 以下・5 MB 未満に自動で合わせて出力します。',
            },
            split: {
              title: 'X 用に分割',
              body: '切り抜きパネルで「X 用に分割」を有効にし、枚数と縦横比を指定すると複数枚の画像として書き出せます。',
            },
          },
        },
        en: {
          title: 'Export for X',
          summary: 'Export JPEG images tuned for X in one click, or split a wide shot into swipeable multi-image panels.',
          howTo: [
            'Click "Export for X" or press `Ctrl+Shift+X` to export with X-ready limits.',
            'To make a swipeable carousel, turn on "Split for X" inside the "Crop" tool.',
            'Choose the number of images (2–20) and panel ratio (or "Keep height"), then export.',
          ],
          tips: [
            '"Export for X" outputs JPEG with a 4096 px max long edge and stays under 5 MB per image.',
          ],
          steps: {
            export: {
              title: 'Export for X button',
              body: 'Click "Export for X" (`Ctrl+Shift+X`) for JPEG output capped at 4096 px long edge and under 5 MB.',
            },
            split: {
              title: 'Split for X',
              body: 'Enable "Split for X" in Crop, pick image count and panel ratio, and export all slices at once.',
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
        { id: 'export-x', target: 'top-export-x', prepare: [{ type: 'module', mode: 'develop' }] },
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
            '点「导出到 X」（`Ctrl+Shift+X`）按顺序导出多图。',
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
            'export-x': {
              title: '按 X 规格导出多图',
              body: '点击「导出到 X」（`Ctrl+Shift+X`）以 JPEG、长边 4096 px 以内、单张小于 5 MB 按顺序切分导出。',
            },
            export: {
              title: '常规导出也支持分割',
              body: '需要 PNG、WebP 或自定义尺寸时，点「导出」（`Ctrl+Shift+E`）同样会自动切分并按从左到右编号输出。',
            },
          },
        },
        ja: {
          title: 'X 用に分割',
          summary: '横長の 1 枚をスワイプで見られる複数枚に等分し、左から順番に連番付きで書き出せます。',
          howTo: [
            '「現像」で右側の「切り抜き」（`R`）を開き、「X 用に分割」をオンにします。',
            '「枚数」（2〜20）と「1 枚の縦横比」（または「高さを保持」）を選びます。',
            'キャンバス上で枠を動かして分割線の位置を確認し、`Enter` で確定します。',
            '「X 用に書き出し」（`Ctrl+Shift+X`）で順番どおりに書き出します。',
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
            'export-x': {
              title: 'X 用規格で分割書き出し',
              body: '「X 用に書き出し」（`Ctrl+Shift+X`）で JPEG・長辺 4096 px 以下・5 MB 未満のまま順番に出力します。',
            },
            export: {
              title: '通常の書き出しでも分割',
              body: 'PNG・WebP や任意のサイズで出力したい場合も、「書き出し」（`Ctrl+Shift+E`）でそのまま連番分割されます。',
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
            'Click "Export for X" (`Ctrl+Shift+X`) or "Export" to save all panels in order.',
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
            'export-x': {
              title: 'Export panels for X',
              body: 'Click "Export for X" (`Ctrl+Shift+X`) to export every panel in order as JPEG, up to 4096 px long edge and under 5 MB each.',
            },
            export: {
              title: 'Regular export also splits',
              body: 'For PNG, WebP, or custom sizing, "Export" (`Ctrl+Shift+E`) also splits the photo into numbered files from left to right.',
            },
          },
        },
      },
    },
    {
      // 依据：LutExportDialog.tsx、lutExport.*、task/todo-22.md §3.1 / §11.3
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
        ja: {
          title: '投稿前チェック（シャドウバン）',
          summary: '選択した AI が補正後のプレビュー画像から X での表示制限リスクを推定し、投稿前の目安として表示します。',
          howTo: [
            '「設定 → AI 連携」で利用規約に同意し、「シャドウバン判定」を開いて有効にします。',
            'AI サービス（Claude、GPT、Gemini、互換 API）とキーを設定。',
            '「現像」で写真を開くと自動で判定され、右上の「写真情報」カードに結果が表示されます。',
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
