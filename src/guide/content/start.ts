import { Compass, FolderOpen, LayoutDashboard, Save } from 'lucide-react';
import type { GuideCategory } from '../types';

export const guideStart: GuideCategory = {
  id: 'start',
  icon: Compass,
  title: { zh: '入门', 'zh-Hant': '入門指南', ja: 'はじめに', en: 'Getting started' },
  topics: [
    {
      id: 'start-quickstart',
      icon: Compass,
      steps: [
        { id: 'open-photo', target: 'lib-first-card', fallback: { target: 'top-import', hintKey: 'guide.quickstart.openPhotoFallback' }, prepare: [{ type: 'module', mode: 'library' }], advanceWhen: 'enterDevelop' },
        { id: 'presets', target: 'left-presets', prepare: [{ type: 'module', mode: 'develop' }, { type: 'section', side: 'left', key: 'presets' }] },
        { id: 'mcp', target: 'top-mcp', fallback: { target: 'top-settings', hintKey: 'guide.quickstart.mcpFallback' }, secondaryAction: { type: 'openSettings', tab: 'mcp', labelKey: 'guide.openMcpSettings' } },
        { id: 'manual', target: 'top-manual', primaryFinishAction: { type: 'openManual', labelKey: 'guide.openManual' } },
      ],
      text: {
        zh: {
          title: '快速上手',
          summary: '从打开照片开始，了解预设、AI 接入与手册，找到适合自己的修图起点。',
          howTo: ['双击图库照片，或点「下一步」打开第一张。', '展开预设选择风格，再了解 AI 接入和手册。'],
          tips: ['目录为空时可等待照片同步，或先继续了解界面。'],
          steps: {
            'open-photo': { title: '打开一张照片', body: '双击照片进入「修改照片」后会自动继续。也可以点「下一步」打开第一张；暂无照片时仍可继续。' },
            presets: { title: '使用预设', body: '这里已展开预设区。选择一种风格作为起点，之后还可以在右侧微调。' },
            mcp: { title: 'AI 接入（MCP）', body: '连接支持 MCP 的 AI 助手，让它协助调整照片。可先打开设置了解接入方式，关掉设置后继续本步骤。' },
            manual: { title: '随时打开手册', body: '手册提供各项功能的说明与交互引导。点击「打开手册」继续探索，或点「完成」开始使用。' },
          },
        },
        'zh-Hant': {
          title: '快速上手',
          summary: '從開啟照片開始，認識預設集、AI 連線與手冊，找到適合您的修圖起點。',
          howTo: ['雙擊圖庫照片，或點擊「下一步」開啟第一張。', '探索預設集，再了解 AI 連線與使用手冊。'],
          tips: ['資料夾為空時可等待照片同步，或繼續探索介面。'],
          steps: {
            'open-photo': { title: '開啟一張照片', body: '雙擊照片進入「修圖」即會自動前進；點「下一步」可開啟第一張或略過繼續。' },
            presets: { title: '使用預設集', body: '已展開預設集區。可先挑選喜歡的風格作為起點，再到右側微調參數。' },
            mcp: { title: 'AI 連線（MCP）', body: '連接支援 MCP 的 AI 助手協助調色。可先開啟設定了解方式，關閉設定後繼續。' },
            manual: { title: '隨時開啟手冊', body: '手冊提供功能說明與互動導覽。點擊「開啟手冊」繼續探索，或按「完成」結束。' },
          },
        },
        ja: {
          title: 'クイックスタート',
          summary: '写真を開き、プリセット、AI 連携、マニュアルを順に確認します。',
          howTo: ['写真をダブルクリックするか「次へ」で最初の写真を開きます。', 'プリセットを確認し、AI 連携とマニュアルへ進みます。'],
          tips: ['写真がなくても、同期を待つかガイドを続けられます。'],
          steps: {
            'open-photo': { title: '写真を開く', body: '写真をダブルクリックして画像編集画面に入ると自動で進みます。「次へ」でも最初の写真を開けます。写真がなくても続けられます。' },
            presets: { title: 'プリセットを使う', body: 'プリセット欄を開きました。好みのスタイルを選び、右側のパネルで調整できます。' },
            mcp: { title: 'AI 連携（MCP）', body: 'MCP 対応の AI アシスタントと連携し、写真の調整を相談できます。設定を閉じるとこのステップに戻ります。' },
            manual: { title: 'マニュアルを開く', body: '各機能の説明とガイドを確認できます。「マニュアルを開く」で続きを見るか、「完了」でガイドを終了します。' },
          },
        },
        en: {
          title: 'Quick start',
          summary: 'Open a photo, explore presets and AI connections, then find the manual for your next steps.',
          howTo: ['Double-click a photo, or choose Next to open the first one.', 'Explore presets, then AI connections and the manual.'],
          tips: ['With an empty folder, wait for photos to sync or continue exploring the interface.'],
          steps: {
            'open-photo': { title: 'Open a photo', body: 'Double-click a photo to enter Develop and advance automatically. Next opens the first photo for you, or continues if the folder is empty.' },
            presets: { title: 'Use presets', body: 'The presets section is open. Choose a look as a starting point, then fine-tune it with the controls on the right.' },
            mcp: { title: 'AI connections (MCP)', body: 'Connect an MCP-compatible AI assistant to help adjust your photos. Open settings to explore the connection options, then close them to resume this step.' },
            manual: { title: 'Open the manual', body: 'The manual has feature descriptions and interactive tours. Choose Open manual to explore, or Done to finish this tour.' },
          },
        },
      },
    },
    {
      // 依据：App.tsx、LeftSidebar.tsx、RightDevelopDock.tsx、Filmstrip.tsx
      id: 'start-overview',
      icon: LayoutDashboard,
      steps: [
        { id: 'modules', target: 'top-modules', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'left', target: 'left-panel', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'stage', target: 'stage', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'dock', target: 'dock', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'strip', target: 'strip', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'manual', target: 'top-manual' },
      ],
      text: {
        zh: {
          title: '界面总览',
          summary: '了解窗口五个主要区域的分工，快速找到浏览照片、修图工具和手册入口。',
          howTo: [
            '在顶部切换「图库」「修改照片」「更多功能」三个模块。',
            '中间区域在图库显示照片网格，在修改照片显示当前画面。',
            '左右两侧分别放置预设历史与直方图调色面板，底部为胶片栏。',
            '随时点击顶栏「手册」或按 `F1` 重新打开本手册。',
          ],
          steps: {
            modules: {
              title: '顶部模块切换',
              body: '在「图库」浏览整理照片，在「修改照片」调色，在「更多功能」制作漫画或个人卡片。',
            },
            left: {
              title: '左侧面板',
              body: '这里集中了「预设」「快照」与「历史记录」，方便套用风格和回退步骤。',
            },
            stage: {
              title: '中间主画布',
              body: '在图库模式显示照片网格；进入修图后显示当前照片，支持缩放、平移与对比。',
            },
            dock: {
              title: '右侧工具区',
              body: '上方是直方图，下方可切换「全局调整」「裁剪」「蒙版」「图层」工具。',
            },
            strip: {
              title: '底部胶片栏',
              body: '快速切换照片，或使用「复制参数」「粘贴参数」和旗标星级筛选。',
            },
            manual: {
              title: '手册入口',
              body: '随时点击「手册」或按 `F1` 打开引导手册，查看各功能说明与引导。',
            },
          },
        },
        'zh-Hant': {
          title: '介面總覽',
          summary: '認識視窗五個主要區域的分工，快速找到瀏覽照片、修圖與使用手冊入口。',
          howTo: [
            '在頂部切換「圖庫」、「修圖」與「更多」三個模組。',
            '中央區域於圖庫顯示照片格線，於修圖顯示目前照片。',
            '左側為預設集與歷史紀錄，右側為直方圖與修圖面板，底部為底片列。',
            '隨時點擊頂欄「使用手冊」或按 `F1` 重新開啟本指南。',
          ],
          steps: {
            modules: {
              title: '模組切換列',
              body: '在「圖庫」瀏覽照片、在「修圖」調色，在「更多」製作漫畫與個人資料卡。',
            },
            left: {
              title: '左側面板',
              body: '集中放置「預設集」、「快照」與「歷史紀錄」，方便套用風格並隨時還原。',
            },
            stage: {
              title: '中央主畫布',
              body: '圖庫模式顯示照片格線；修圖模式顯示目前照片，並支援縮放、平移與對照。',
            },
            dock: {
              title: '右側工具區',
              body: '上方為直方圖，下方可切換「編輯」、「裁切」、「遮色片」與「圖層」工具。',
            },
            strip: {
              title: '底部底片列',
              body: '快速切換照片，複製或貼上參數，並依旗標、星等、標籤或顏色篩選。',
            },
            manual: {
              title: '使用手冊入口',
              body: '隨時點擊「使用手冊」或按 `F1` 檢視功能摘要或啟動互動導覽。',
            },
          },
        },
        ja: {
          title: '画面の見かた',
          summary: 'ウィンドウの主な 5 つのエリアの役割と、写真の閲覧・画像編集・ガイドへの入口を確認します。',
          howTo: [
            '上部で「ライブラリ」「画像編集」「その他の機能」を切り替えます。',
            '中央にはライブラリの一覧、または画像編集中の写真が表示されます。',
            '左側にプリセットと履歴、右側にヒストグラムと補正パネル、下部にフィルムストリップがあります。',
            '上部の「マニュアル」または `F1` でいつでもこのガイドを開けます。',
          ],
          steps: {
            modules: {
              title: '上部のモジュール切替',
              body: '「ライブラリ」で写真を整理し、「画像編集」で色を調整し、「その他の機能」でマンガやカードを作ります。',
            },
            left: {
              title: '左パネル',
              body: '「プリセット」「スナップショット」「履歴」がまとまっています。',
            },
            stage: {
              title: '中央の表示エリア',
              body: 'ライブラリでは写真一覧、画像編集では選択中の写真を表示します。拡大・移動・比較もここで行います。',
            },
            dock: {
              title: '右パネル',
              body: '上部にヒストグラムがあり、その下で「補正」「切り抜き」「マスク」「レイヤー」を切り替えます。',
            },
            strip: {
              title: 'フィルムストリップ',
              body: '写真を切り替えたり、設定のコピー・貼り付けやフラグ・評価での絞り込みに使います。',
            },
            manual: {
              title: 'ガイドの入口',
              body: 'いつでも「マニュアル」または `F1` を押して、機能の説明やガイドを開けます。',
            },
          },
        },
        en: {
          title: 'Interface overview',
          summary: 'See how the five main areas of the window are organized so you can browse, edit, and open the guide.',
          howTo: [
            'Switch between "Library", "Develop", and "More" at the top.',
            'The center shows the photo grid in Library or the active photo in Develop.',
            'Presets and history sit on the left, histogram and edit tools on the right, and the filmstrip below.',
            'Click "Guide" in the top bar or press `F1` anytime to reopen this guide.',
          ],
          steps: {
            modules: {
              title: 'Module switcher',
              body: 'Use "Library" to browse photos, "Develop" to edit them, and "More" for comics and profile cards.',
            },
            left: {
              title: 'Left sidebar',
              body: 'Holds Presets, Snapshots, and History so you can apply looks and step back through edits.',
            },
            stage: {
              title: 'Center stage',
              body: 'Displays the grid in Library or the current photo in Develop, with zoom, pan, and compare.',
            },
            dock: {
              title: 'Right develop dock',
              body: 'Shows the histogram on top and switches between "Edit", "Crop", "Masking", and "Layers".',
            },
            strip: {
              title: 'Bottom filmstrip',
              body: 'Switch photos quickly, copy or paste settings, and filter by flags, stars, labels, or tags.',
            },
            manual: {
              title: 'Guide button',
              body: 'Click "Guide" or press `F1` anytime to read feature summaries or start a guided tour.',
            },
          },
        },
      },
    },
    {
      // 依据：welcome.*、vrcWs.*、top.import*、lib.refresh*、App.tsx 拖放处理
      id: 'start-workspace',
      icon: FolderOpen,
      requires: ['desktop'],
      steps: [
        { id: 'workspace', target: 'top-workspace', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'import', target: 'top-import', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'drop', target: 'stage', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'refresh', target: 'lib-refresh', prepare: [{ type: 'module', mode: 'library' }] },
      ],
      text: {
        zh: {
          title: '工作目录与导入照片',
          summary: '桌面版以文件夹作为工作目录，工作目录内的照片会自动出现在图库中。',
          howTo: [
            '点击顶栏工作目录按钮切换或新建文件夹。',
            '点击「导入」或按 `Ctrl+Shift+I` 选择照片导入。',
            '也可以把照片或文件夹直接拖进窗口导入。',
            '在资源管理器增删文件后，点击「刷新」重新扫描。',
          ],
          tips: [
            '导入会把照片复制到工作目录，不会改动原文件位置。',
            '不建议直接把 VRChat 照片目录设为工作目录，以免误删原片或混入 .vrcpa 文件。',
          ],
          steps: {
            workspace: {
              title: '切换工作目录',
              body: '这里显示当前工作目录名称，点击可切换到其他文件夹。目录内的照片会自动加载到图库。',
            },
            import: {
              title: '导入照片按钮',
              body: '点击「导入」或按 `Ctrl+Shift+I` 选择文件。导入的照片会复制到当前工作目录中。',
            },
            drop: {
              title: '拖放导入',
              body: '把电脑里的照片或文件夹直接拖到窗口内，同样会复制到工作目录并加入图库。',
            },
            refresh: {
              title: '刷新图库',
              body: '如果在系统资源管理器里增删或移动了文件，点击「刷新」重新扫描当前工作目录。',
            },
          },
        },
        'zh-Hant': {
          title: '工作區與匯入照片',
          summary: '桌面版以資料夾作為工作區，工作區內的照片會自動顯示於圖庫中。',
          howTo: [
            '點擊頂部工作區按鈕可切換或建立資料夾。',
            '點擊「匯入」或按 `Ctrl+Shift+I` 選擇照片。',
            '也可直接將照片或資料夾拖曳至視窗中匯入。',
            '在檔案總管異動檔案後，點擊「重新整理」重新掃描。',
          ],
          tips: [
            '匯入會將照片複製到工作區資料夾中。',
            '避免直接將 VRChat 照片資料夾設為工作區，以免原檔受 .vrcpa 或刪除影響。',
          ],
          steps: {
            workspace: {
              title: '切換工作區',
              body: '顯示目前的工作區資料夾，點擊可切換至其他資料夾；照片會自動載入圖庫。',
            },
            import: {
              title: '匯入照片按鈕',
              body: '點擊「匯入」或按 `Ctrl+Shift+I` 選擇照片，檔案會複製到目前工作區中。',
            },
            drop: {
              title: '拖曳匯入',
              body: '將電腦中的照片或資料夾拖曳至視窗任一處，即可複製到工作區並加入圖庫。',
            },
            refresh: {
              title: '重新整理圖庫',
              body: '在應用程式外新增或移除檔案後，點擊「重新整理」即可重新掃描工作區。',
            },
          },
        },
        ja: {
          title: 'ワークスペースと読み込み',
          summary: 'デスクトップ版ではフォルダーをワークスペースとして使い、中の写真を自動でライブラリに表示します。',
          howTo: [
            '上部のワークスペース名をクリックしてフォルダーを切り替えます。',
            '「読み込み」または `Ctrl+Shift+I` で写真を追加します。',
            '写真やフォルダーをウィンドウにドラッグして読み込むこともできます。',
            'エクスプローラーでファイルを変更したら「再読み込み」を押します。',
          ],
          tips: [
            '読み込んだ写真はワークスペースにコピーされます。',
            '元の写真の誤削除を防ぐため、VRChat の写真フォルダーとは別のワークスペースを使うことをおすすめします。',
          ],
          steps: {
            workspace: {
              title: 'ワークスペースの切替',
              body: '現在のフォルダー名を表示しています。クリックすると別のワークスペースに切り替えられます。',
            },
            import: {
              title: '写真の読み込み',
              body: '「読み込み」または `Ctrl+Shift+I` で写真を選びます。ファイルはワークスペースにコピーされます。',
            },
            drop: {
              title: 'ドラッグ＆ドロップ',
              body: '写真やフォルダーをウィンドウへ直接ドロップしても、ワークスペースにコピーして読み込めます。',
            },
            refresh: {
              title: '再読み込み',
              body: 'エクスプローラー側でファイルを追加・削除したときは、「再読み込み」で再スキャンしてください。',
            },
          },
        },
        en: {
          title: 'Workspaces & importing photos',
          summary: 'The desktop app uses a folder as your workspace and automatically shows photos inside it.',
          howTo: [
            'Click the workspace button at the top to switch or create a folder.',
            'Click "Import" or press `Ctrl+Shift+I` to pick photos.',
            'You can also drag and drop photos or folders onto the window.',
            'Click "Refresh" after adding or removing files in Explorer.',
          ],
          tips: [
            'Importing copies photos into the workspace folder.',
            'Avoid using your VRChat photo folder directly as a workspace so originals stay untouched by .vrcpa files or deletes.',
          ],
          steps: {
            workspace: {
              title: 'Workspace switcher',
              body: 'Shows the active folder. Click it to switch to another workspace; photos inside load automatically.',
            },
            import: {
              title: 'Import button',
              body: 'Click "Import" or press `Ctrl+Shift+I` to select photos. Files are copied into the workspace.',
            },
            drop: {
              title: 'Drag and drop',
              body: 'Drop photo files or folders anywhere on the window to copy them into the workspace.',
            },
            refresh: {
              title: 'Refresh library',
              body: 'Click "Refresh" to rescan the workspace after changing files outside the app.',
            },
          },
        },
      },
    },
    {
      // 依据：welcome.desc2、top.save*、strip.unsavedTip、settings.autoSave* / saveOnSwitch* / historyLimit*
      id: 'start-save',
      icon: Save,
      requires: ['desktop'],
      settingsTab: 'saving',
      steps: [
        { id: 'save', target: 'top-save', prepare: [{ type: 'module', mode: 'develop' }] },
        { id: 'unsaved', target: 'strip-photos', prepare: [{ type: 'module', mode: 'develop' }] },
        { id: 'settings', target: 'top-settings' },
      ],
      text: {
        zh: {
          title: '保存与自动保存',
          summary: '修图参数不会改动原图，而是保存在照片旁的同名 .vrcpa 文件中，支持手动保存与自动保存。',
          howTo: [
            '按 `Ctrl+S` 或点击「保存」保存当前照片的修改。',
            '按 `Ctrl+Shift+S` 一次保存所有未保存的照片。',
            '在「设置 → 保存」开启自动保存或切换照片时自动保存。',
          ],
          tips: [
            '历史记录和快照也会随 .vrcpa 文件一起保存，可在设置中调整保留步数。',
          ],
          steps: {
            save: {
              title: '保存修改记录',
              body: '点击「保存」或按 `Ctrl+S` 保存当前照片，按 `Ctrl+Shift+S` 保存全部。会在原图旁生成 .vrcpa 文件。',
            },
            unsaved: {
              title: '未保存标记',
              body: '胶片栏缩略图上的标记表示该照片有尚未保存的修改，保存后会更新为已保存状态。',
            },
            settings: {
              title: '自动保存设置',
              body: '在「设置 → 保存」中可设置定时自动保存、切换照片时自动保存，以及保留的历史步数。',
            },
          },
        },
        'zh-Hant': {
          title: '儲存與自動儲存',
          summary: '編輯不會覆寫原始影像，而是儲存在照片旁的 .vrcpa 附屬檔案中，支援自動儲存。',
          howTo: [
            '點擊「儲存」或按 `Ctrl+S` 儲存目前照片的編輯。',
            '按 `Ctrl+Shift+S` 一次儲存所有未儲存的照片。',
            '可在「設定 → 儲存」開啟定時自動儲存或切換照片時儲存。',
          ],
          tips: [
            '歷史紀錄與快照會存在 .vrcpa 檔內，可在「儲存」設定中調整保留步數上限。',
          ],
          steps: {
            save: {
              title: '儲存按鈕',
              body: '點擊「儲存」或按 `Ctrl+S` 儲存目前照片，`Ctrl+Shift+S` 可儲存全部未儲存照片。',
            },
            unsaved: {
              title: '未儲存標記',
              body: '底部底片列的縮圖標記代表照片尚有未儲存的變更，儲存後會更新狀態。',
            },
            settings: {
              title: '儲存設定',
              body: '開啟「設定 → 儲存」可設定自動儲存間隔、切換時儲存與 .vrcpa 歷史步驟數。',
            },
          },
        },
        ja: {
          title: '保存と自動保存',
          summary: '補正内容は元画像を書き換えず、写真と同じ場所の .vrcpa ファイルに記録されます。',
          howTo: [
            '`Ctrl+S` または「保存」で現在の写真を保存します。',
            '`Ctrl+Shift+S` で未保存の写真をすべて保存します。',
            '「環境設定 → 保存」で自動保存や切替時の保存を有効にできます。',
          ],
          tips: [
            '履歴やスナップショットも .vrcpa に保存され、残すステップ数を設定で選べます。',
          ],
          steps: {
            save: {
              title: '変更の保存',
              body: '「保存」または `Ctrl+S` で現在の写真を、`Ctrl+Shift+S` で全写真を保存します。同名の .vrcpa が作られます。',
            },
            unsaved: {
              title: '未保存の目印',
              body: 'フィルムストリップのサムネイルに付くマークで、未保存の変更がある写真を確認できます。',
            },
            settings: {
              title: '自動保存の設定',
              body: '「環境設定 → 保存」では、一定間隔の自動保存、写真切替時の保存、履歴の保存数を調整できます。',
            },
          },
        },
        en: {
          title: 'Saving & auto save',
          summary: 'Edits never overwrite your original image; they are saved in a sidecar .vrcpa file next to each photo.',
          howTo: [
            'Click "Save" or press `Ctrl+S` to save the current photo.',
            'Press `Ctrl+Shift+S` to save all unsaved photos at once.',
            'Enable timed auto save or save-on-switch in "Settings → Saving".',
          ],
          tips: [
            'History steps and snapshots are stored inside .vrcpa files; you can set the step limit in Saving settings.',
          ],
          steps: {
            save: {
              title: 'Save button',
              body: 'Click "Save" or press `Ctrl+S` for the current photo, or `Ctrl+Shift+S` for all unsaved photos.',
            },
            unsaved: {
              title: 'Unsaved indicator',
              body: 'Thumbnails in the filmstrip show an indicator when a photo has unsaved changes.',
            },
            settings: {
              title: 'Saving preferences',
              body: 'Open Settings to configure auto save intervals, save on photo switch, and .vrcpa history depth.',
            },
          },
        },
      },
    },
  ],
};
