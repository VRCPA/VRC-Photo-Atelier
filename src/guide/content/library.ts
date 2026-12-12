import { Bookmark, Filter, FolderSync, Grid2x2, Images, Info } from 'lucide-react';
import type { GuideCategory } from '../types';

export const guideLibrary: GuideCategory = {
  id: 'library',
  icon: Images,
  title: { zh: '图库', 'zh-Hant': '圖庫', ja: 'ライブラリ', en: 'Library' },
  topics: [
    {
      // 依据：LibraryView.tsx、settings.libraryMode*、lib.*
      id: 'library-browse',
      icon: Grid2x2,
      requires: ['photo'],
      settingsTab: 'general',
      steps: [
        { id: 'tab', target: 'top-modules', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'group', target: 'lib-group-by', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'breadcrumbs', target: 'lib-breadcrumbs', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'sort', target: 'lib-sort', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'open', target: 'lib-first-card', prepare: [{ type: 'module', mode: 'library' }] },
      ],
      text: {
        zh: {
          title: '浏览方式与分组切换',
          summary: '图库支持「VRChat 模式」按文件夹分组浏览，以及「常规模式」直接平铺全部照片，可在「设置 → 常规」切换。',
          howTo: [
            '点击顶栏「图库」或按 `G` 回到图库浏览。',
            'VRChat 模式下用「世界」「好友」「日期」将照片分组成文件夹。',
            '点击文件夹进入查看，使用顶部面包屑或返回按钮回到上一级。',
            '在文件夹内可按时间或文件名排序，并切换升序、降序。',
            '双击任意照片即可进入「修改照片」开始调色。',
          ],
          tips: [
            '切换到「常规模式」后，分组切换、文件夹和面包屑不会显示，改为顶部筛选菜单。',
          ],
          steps: {
            tab: {
              title: '进入图库模块',
              body: '在「图库」中浏览工作目录内的所有照片，也可按 `G` 随时返回这里。',
            },
            group: {
              title: '分组方式切换',
              body: 'VRChat 模式下可按「世界」「好友」「日期」自动分组；常规模式下此控件不显示。',
            },
            breadcrumbs: {
              title: '面包屑导航',
              body: 'VRChat 模式下可通过面包屑和左侧返回按钮退回上一级，或返回全部列表。',
            },
            sort: {
              title: '排序与升降序',
              body: '进入文件夹后可在此选择按「时间」或「文件名」排序，并切换升序或降序。',
            },
            open: {
              title: '打开照片修图',
              body: '双击照片卡片即可进入「修改照片」模块；单击则选中照片并在底部胶片栏同步。',
            },
          },
        },
        'zh-Hant': {
          title: '瀏覽模式與分組切換',
          summary: '圖庫支援依資料夾分類的「VRChat 模式」與平鋪顯示的「標準模式」，可在「設定 → 一般」切換。',
          howTo: [
            '點擊頂欄「圖庫」或按 `G` 回到圖庫瀏覽。',
            'VRChat 模式下可依「世界」、「好友」、「日期」將照片分組為資料夾。',
            '點擊資料夾檢視內容，並使用麵包屑或返回按鈕回到上一層。',
            '在資料夾內可依「時間」或「名稱」排序，並切換遞增與遞減。',
            '雙擊任一張照片即可進入「修圖」開始調色。',
          ],
          tips: [
            '切換至「標準模式」後，分組切換與麵包屑會隱藏，並改為「篩選」下拉選單。',
          ],
          steps: {
            tab: {
              title: '進入圖庫模組',
              body: '在「圖庫」瀏覽工作區內的所有照片，也可隨時按 `G` 返回此處。',
            },
            group: {
              title: '切換分組依據',
              body: 'VRChat 模式下可依「世界」、「好友」或「日期」自動分組；標準模式會隱藏此項。',
            },
            breadcrumbs: {
              title: '麵包屑導覽列',
              body: 'VRChat 模式下可透過麵包屑或左側返回箭頭回到上層資料夾或總覽列表。',
            },
            sort: {
              title: '排序與順序',
              body: '進入資料夾後，可選擇依「時間」或「名稱」排序，並切換遞減或遞增。',
            },
            open: {
              title: '開啟照片修圖',
              body: '雙擊照片卡片即可進入「修圖」；單擊則選取照片並在底部底片列同步定位。',
            },
          },
        },
        ja: {
          title: '閲覧モードとグループ切替',
          summary: 'ライブラリはグループ表示の「VRChat モード」と一覧表示の「標準モード」に対応し、「環境設定 → 一般」で切り替えられます。',
          howTo: [
            '上部の「ライブラリ」または `G` でライブラリへ移動します。',
            'VRChat モードでは「ワールド」「フレンド」「日付」でグループ表示できます。',
            'フォルダーを開いた後は、パンくずリストや戻るボタンで上の階層に戻れます。',
            'フォルダー内では「日時」「ファイル名」の並び替えと昇順・降順を切り替えられます。',
            '写真をダブルクリックすると「画像編集」へ移ります。',
          ],
          tips: [
            '「標準モード」ではグループ切替とパンくずは非表示になり、代わりにフィルターメニューが表示されます。',
          ],
          steps: {
            tab: {
              title: 'ライブラリを開く',
              body: '「ライブラリ」でワークスペースの写真を一覧表示します。`G` キーでも戻れます。',
            },
            group: {
              title: 'グループ分けの切替',
              body: 'VRChat モードでは「ワールド」「フレンド」「日付」で分類します。標準モードでは表示されません。',
            },
            breadcrumbs: {
              title: 'パンくずナビゲーション',
              body: 'VRChat モードでフォルダーに入ったあと、上の階層へ戻るのに使います。',
            },
            sort: {
              title: '並び替えと順序',
              body: 'フォルダー内で「日時」または「ファイル名」を基準に、降順・昇順を切り替えられます。',
            },
            open: {
              title: '写真を画像編集で開く',
              body: '写真カードをダブルクリックすると「画像編集」モジュールでその写真を開きます。',
            },
          },
        },
        en: {
          title: 'Browsing & grouping modes',
          summary: 'Library supports "VRChat mode" (grouped folders) and "Standard mode" (flat grid), switchable in "Settings → General".',
          howTo: [
            'Click "Library" or press `G` to view your workspace photos.',
            'In VRChat mode, group photos into folders by "World", "Friends", or "Date".',
            'Use the breadcrumbs or back button to move back up from a folder.',
            'Inside a folder, sort by "Time" or "Name" in ascending or descending order.',
            'Double-click any photo card to open it in "Develop".',
          ],
          tips: [
            'In Standard mode, group-by and breadcrumbs are hidden and replaced by the Filter dropdown.',
          ],
          steps: {
            tab: {
              title: 'Library module',
              body: 'Browse all photos in your workspace here, or press `G` anytime to return to Library.',
            },
            group: {
              title: 'Group by switcher',
              body: 'In VRChat mode, group photos by "World", "Friends", or "Date". Hidden in Standard mode.',
            },
            breadcrumbs: {
              title: 'Breadcrumbs bar',
              body: 'In VRChat mode, click the back arrow or a breadcrumb segment to return to parent folders.',
            },
            sort: {
              title: 'Sort & order',
              body: 'Inside a folder, switch between sorting by "Time" or "Name" and toggle ascending or descending.',
            },
            open: {
              title: 'Open photo to edit',
              body: 'Double-click a photo card to open it in "Develop". Single-clicking selects it in the filmstrip.',
            },
          },
        },
      },
    },
    {
      // 依据：LibraryView.tsx、Filmstrip.tsx、lib.filter*、strip.*
      id: 'library-filter',
      icon: Filter,
      requires: ['photo'],
      steps: [
        { id: 'filter', target: 'lib-filter', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'strip', target: 'strip-filters', prepare: [{ type: 'module', mode: 'library' }] },
      ],
      text: {
        zh: {
          title: '筛选照片',
          summary: '在常规模式的图库可按 VRChat 世界和同房好友多选筛选，底部胶片栏可按旗标、星级和标签筛选。',
          howTo: [
            '在「常规模式」图库右上角点击「筛选」，勾选世界或同房好友。',
            '在底部胶片栏点击「留用」「排除」、星级、颜色标签或自定义标签。',
          ],
          tips: [
            '「筛选」菜单仅在「常规模式」下显示；胶片栏筛选只过滤胶片栏本身，不影响图库网格。',
          ],
          steps: {
            filter: {
              title: '图库筛选菜单',
              body: '在常规模式下点击「筛选」，可多选 VRChat 世界或同房好友，快速缩小图库网格范围。',
            },
            strip: {
              title: '胶片栏筛选',
              body: '无论在哪个模块，都可以在这里按「留用」「排除」、最低星级、颜色标签和自定义标签过滤胶片栏。',
            },
          },
        },
        'zh-Hant': {
          title: '篩選照片',
          summary: '標準模式下的圖庫可依 VRChat 世界或同房好友複選篩選，底部底片列則可依旗標、星等與標籤篩選。',
          howTo: [
            '在標準模式的圖庫點擊「篩選」，複選 VRChat 世界或同房好友。',
            '在底部底片列依「已精選」、「已排除」、最低星等、顏色標籤或標籤篩選。',
          ],
          tips: [
            '「篩選」按鈕僅在標準模式顯示；底片列篩選只作用於底片列，不影響圖庫格線。',
          ],
          steps: {
            filter: {
              title: '圖庫篩選選單',
              body: '於標準模式點擊「篩選」，可複選 VRChat 世界或同房好友來縮小圖庫範圍。',
            },
            strip: {
              title: '底片列篩選',
              body: '無論在任何模組，都能在此依精選／排除旗標、最低星等、顏色或標籤篩選照片。',
            },
          },
        },
        ja: {
          title: '写真の絞り込み',
          summary: '標準モードのライブラリではワールドやフレンドで絞り込め、フィルムストリップではフラグ・星・タグで絞り込めます。',
          howTo: [
            '標準モードのライブラリで「フィルター」を開き、ワールドやフレンドを複数選択します。',
            'フィルムストリップで「フラグ付き」「除外」、評価、カラーラベル、タグを選びます。',
          ],
          tips: [
            '「フィルター」ボタンは標準モードのみ表示されます。フィルムストリップの絞り込みは一覧グリッドには影響しません。',
          ],
          steps: {
            filter: {
              title: 'ライブラリのフィルター',
              body: '標準モードで「フィルター」をクリックすると、VRChat ワールドや同じインスタンスのフレンドで絞り込めます。',
            },
            strip: {
              title: 'フィルムストリップの絞り込み',
              body: 'どのモジュールでも、フラグ、最低評価、カラーラベル、タグでフィルムストリップを絞り込めます。',
            },
          },
        },
        en: {
          title: 'Filtering photos',
          summary: 'Filter the Library grid by VRChat world or friends in Standard mode, and filter the filmstrip by flags, stars, and tags.',
          howTo: [
            'In Standard mode, click "Filter" to multi-select VRChat worlds or friends.',
            'In the bottom filmstrip, filter by "Picked", "Rejected", minimum stars, color labels, or tags.',
          ],
          tips: [
            'The "Filter" button appears only in Standard mode. Filmstrip filters apply only to the filmstrip, not the Library grid.',
          ],
          steps: {
            filter: {
              title: 'Library filter dropdown',
              body: 'Available in Standard mode to filter the grid by VRChat worlds or friends in the instance.',
            },
            strip: {
              title: 'Filmstrip filters',
              body: 'Filter the filmstrip anytime by Picked/Rejected flags, minimum star rating, color label, or tag.',
            },
          },
        },
      },
    },
    {
      // 依据：ctx.*、keys.*、App.tsx 键盘处理、SettingsModal.tsx general 标签页
      id: 'library-marks',
      icon: Bookmark,
      requires: ['photo'],
      settingsTab: 'general',
      steps: [
        { id: 'menu', target: 'lib-first-card', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'keys', target: 'strip-photos', prepare: [{ type: 'module', mode: 'develop' }] },
        { id: 'filter', target: 'strip-filters', prepare: [{ type: 'module', mode: 'develop' }] },
      ],
      text: {
        zh: {
          title: '旗标、星级、标签与删除',
          summary: '用旗标、星级、颜色标签和自定义标签整理照片，也可将不需要的照片移到回收站。',
          howTo: [
            '右键照片打开「图片标记」，可设置标记或删除。',
            '快捷键：`P` 留用、`X` 排除、`U` 取消、`1`–`5` 星级。',
            '在「设置 → 常规 → 标签」中管理自定义标签。',
          ],
          tips: [
            '删除会把照片和它的 .vrcpa 文件一起移到系统回收站，可从回收站还原。',
          ],
          steps: {
            menu: {
              title: '右键图片标记菜单',
              body: '在照片卡片或缩略图上右键打开「图片标记」，可设置旗标、星级、颜色标签、标签或「删除照片」。',
            },
            keys: {
              title: '快捷键快速标记',
              body: '选中照片后按 `P` 留用、`X` 排除、`U` 取消旗标，按 `1`–`5` 打星级、`0` 清除星级。',
            },
            filter: {
              title: '按标记筛选',
              body: '标记完成后，在胶片栏的筛选区即可快速筛选出留用照片或指定星级与标签。',
            },
          },
        },
        'zh-Hant': {
          title: '旗標、星等、標籤與刪除',
          summary: '使用旗標、星等、顏色標籤與自訂標籤整理照片，也可將不需要的照片移至資源回收筒。',
          howTo: [
            '在圖庫或底片列對照片點擊右鍵，開啟「照片標記」或刪除照片。',
            '快捷鍵：`P` 精選、`X` 排除、`U` 取消、`1`–`5` 評分。',
            '可在「設定 → 一般 → 標籤」中新增、重新命名或刪除自訂標籤。',
          ],
          tips: [
            '刪除會將照片與其 .vrcpa 檔案一併移至資源回收筒，日後仍可從中還原。',
          ],
          steps: {
            menu: {
              title: '右鍵照片標記選單',
              body: '右鍵點擊照片卡片或縮圖，可設定旗標、星等、顏色標籤、標籤或「刪除照片」。',
            },
            keys: {
              title: '快捷鍵快速標記',
              body: '選取照片後按 `P` 精選、`X` 排除、`U` 取消、`1`–`5` 評分或 `0` 清除。',
            },
            filter: {
              title: '依標記篩選',
              body: '完成標記後，即可在底片列的篩選列中快速挑出精選照片、星等或標籤。',
            },
          },
        },
        ja: {
          title: 'フラグ・評価・タグと削除',
          summary: 'フラグ、評価、カラーラベル、タグで写真を整理し、不要な写真はゴミ箱へ移動できます。',
          howTo: [
            '写真を右クリックして「写真のマーク」を開き、各種マークや削除を行います。',
            '`P` フラグ、`X` 除外、`U` 解除、`1`〜`5` 評価、`0` 消去。',
            '「環境設定 → 一般 → タグ」でタグの追加・名前変更・削除ができます。',
          ],
          tips: [
            '削除すると画像と .vrcpa ファイルがまとめてシステムのゴミ箱に移動し、あとから元に戻せます。',
          ],
          steps: {
            menu: {
              title: '右クリックメニュー',
              body: '写真を右クリックして「写真のマーク」からフラグ、評価、カラーラベル、タグ、削除を実行できます。',
            },
            keys: {
              title: 'ショートカットでマーク',
              body: '`P` でフラグ、`X` で除外、`U` で解除、`1`〜`5` で星評価、`0` で評価クリアができます。',
            },
            filter: {
              title: 'マークで絞り込む',
              body: 'マークしたあとはフィルムストリップのフィルターから目的の写真をすぐ見つけられます。',
            },
          },
        },
        en: {
          title: 'Flags, ratings, tags & delete',
          summary: 'Organize photos with flags, star ratings, color labels, and custom tags, or move unwanted shots to the Recycle Bin.',
          howTo: [
            'Right-click a photo in Library or the filmstrip to open "Photo marks" or delete it.',
            'Press `P` to Pick, `X` to Reject, `U` to unflag, `1`–`5` to rate, and `0` to clear stars.',
            'Add, rename, or remove custom tags in "Settings → General → Tags".',
          ],
          tips: [
            'Deleting moves both the image and its .vrcpa file to the Recycle Bin so you can restore them later.',
          ],
          steps: {
            menu: {
              title: 'Right-click photo marks',
              body: 'Right-click any photo card or thumbnail to set flags, stars, color labels, tags, or choose "Delete photo".',
            },
            keys: {
              title: 'Quick keyboard marking',
              body: 'With a photo active, press `P` (Pick), `X` (Reject), `U` (Unflag), `1`–`5` (Stars), or `0` (Clear).',
            },
            filter: {
              title: 'Filter by marks',
              body: 'After marking photos, use the filmstrip filter bar to isolate picks, ratings, or tags.',
            },
          },
        },
      },
    },
    {
      // 依据：VrcInfoCard.tsx、vrc.*
      id: 'library-vrc-info',
      icon: Info,
      requires: ['vrcPhoto'],
      steps: [
        { id: 'card', target: 'vrc-card', prepare: [{ type: 'tool', tool: 'develop' }] },
        { id: 'copy', target: 'vrc-card', prepare: [{ type: 'tool', tool: 'develop' }] },
      ],
      text: {
        zh: {
          title: 'VRChat 图片信息',
          summary: '查看 VRChat 截图内置的世界名称、拍摄者、拍摄时间、区域和同房玩家列表。',
          howTo: [
            '打开带 VRChat 信息的照片，右上角显示「图片信息」卡片。',
            '点击卡片标题栏可展开或收起内容，点击玩家人数可展开同房玩家列表。',
            '点击世界名、拍摄者或玩家名即可复制到剪贴板。',
          ],
          tips: [
            '当照片包含世界 ID 时，世界名称旁会显示「打开世界页面」按钮，可直接在浏览器打开。',
          ],
          steps: {
            card: {
              title: '图片信息卡片',
              body: '展示世界、拍摄者、拍摄时间、区域与同房玩家；点击卡片顶部可收起或展开。',
            },
            copy: {
              title: '复制信息与打开世界',
              body: '点击世界名、拍摄者或同房玩家名字即可复制；有世界 ID 时可点击「打开世界页面」跳转。',
            },
          },
        },
        'zh-Hant': {
          title: 'VRChat 照片資訊',
          summary: '檢視 VRChat 截圖內嵌的世界名稱、攝影師、拍攝時間、地區與同房玩家列表。',
          howTo: [
            '在「修圖」開啟含 VRChat 資訊的照片，右上角會顯示「照片資訊」卡片。',
            '點擊卡片標題列可展開或收合；點擊玩家列可切換同房玩家清單。',
            '點擊世界名稱、攝影師或任一玩家名稱即可複製到剪貼簿。',
          ],
          tips: [
            '若照片包含世界 ID，點擊世界名稱旁的「開啟世界頁面」即可在瀏覽器開啟。',
          ],
          steps: {
            card: {
              title: '照片資訊卡片',
              body: '顯示世界、攝影師、拍攝時間、地區與玩家列表；點擊標題列即可收合或展開。',
            },
            copy: {
              title: '複製資訊與開啟世界',
              body: '點擊名稱即可複製到剪貼簿，或點擊外連圖示開啟該世界的網頁。',
            },
          },
        },
        ja: {
          title: 'VRChat の写真情報',
          summary: 'VRChat スクリーンショットに埋め込まれたワールド名、撮影者、撮影日時、リージョン、プレイヤーを確認できます。',
          howTo: [
            '「画像編集」で VRChat メタデータ付きの写真を開くと、右上に「写真情報」カードが表示されます。',
            'ヘッダーでカードを折りたたみ、プレイヤー欄で同じインスタンスにいたプレイヤーの一覧を開閉できます。',
            'ワールド名・撮影者・プレイヤー名をクリックするとコピーできます。',
          ],
          tips: [
            'ワールド ID がある場合は、ワールド名の横の「ワールドのページを開く」からページを開けます。',
          ],
          steps: {
            card: {
              title: '写真情報カード',
              body: 'ワールド、撮影者、撮影日時、リージョン、プレイヤー一覧を表示します。ヘッダーで開閉できます。',
            },
            copy: {
              title: '情報のコピーとワールドの確認',
              body: 'テキストをクリックするとクリップボードにコピーでき、アイコンからワールドのページも開けます。',
            },
          },
        },
        en: {
          title: 'VRChat photo info',
          summary: 'Inspect the VRChat world, photographer, capture time, region, and instance players stored in a screenshot.',
          howTo: [
            'Open a photo with VRChat metadata in "Develop" to see the "Photo Info" card at top right.',
            'Click the card header to collapse or expand it, and click the players row to toggle the player list.',
            'Click any world, photographer, or player name to copy it.',
          ],
          tips: [
            'When a world ID is present, click "Open the world page" next to the world name to open it in your browser.',
          ],
          steps: {
            card: {
              title: 'Photo Info card',
              body: 'Displays world, photographer, capture time, region, and players; click the header to collapse or expand.',
            },
            copy: {
              title: 'Copy & open world page',
              body: 'Click any name to copy it to the clipboard, or click the external link icon to open the world page.',
            },
          },
        },
      },
    },
    {
      // 依据：VrcImportSettings.tsx、electron/vrc-import.cjs、vrcImport.*
      id: 'library-vrc-import',
      icon: FolderSync,
      requires: ['desktop'],
      settingsTab: 'general',
      steps: [],
      text: {
        zh: {
          title: 'VRChat 相册自动复制',
          summary: '自动将 VRChat 照片目录中的截图复制到当前工作目录的 VRC_Photos 文件夹，并保留原有子目录结构。',
          howTo: [
            '在「设置 → 常规」开启「自动复制 VRChat 照片」。',
            '核对自动识别到的 VRChat 相册路径或手动选择来源目录并确认。',
            '设置扫描频率：仅手动、每次启动或每 1 / 5 / 10 分钟。',
            '需要立刻同步时，点击「立即同步」即可。',
          ],
          tips: [
            '复制方向为单向从 VRChat 相册复制到工作目录的 VRC_Photos，不会改动或删除 VRChat 原文件。',
          ],
          steps: {},
        },
        'zh-Hant': {
          title: 'VRChat 相簿自動複製',
          summary: '自動將 VRChat 照片資料夾中的截圖複製到工作區的 VRC_Photos，並保留原有子資料夾結構。',
          howTo: [
            '在「設定 → 一般」開啟「自動複製 VRChat 照片」。',
            '確認自動偵測到的 VRChat 相簿資料夾，或手動指定來源。',
            '選擇掃描頻率：僅手動、每次啟動，或開啟期間每 1 / 5 / 10 分鐘。',
            '隨時點擊「立即同步」即可馬上執行複製。',
          ],
          tips: [
            '複製為單向從 VRChat 資料夾寫入 VRC_Photos，絕不會修改或刪除原始截圖。',
          ],
          steps: {},
        },
        ja: {
          title: 'VRChat アルバムの自動コピー',
          summary: 'VRChat の写真フォルダーからワークスペースの VRC_Photos へ、フォルダー構造を保って自動コピーします。',
          howTo: [
            '「環境設定 → 一般 → VRChat アルバム」で自動コピーをオンにします。',
            '検出されたフォルダーを確認するか手動で選択して確定します。',
            'スキャン頻度を「手動のみ」「起動ごとに 1 回」「1 / 5 / 10 分ごと」から選びます。',
            'すぐ取り込みたいときは「今すぐ同期」をクリックします。',
          ],
          tips: [
            'コピーは VRChat アルバムから VRC_Photos への一方向のみで、元の VRChat ファイルは変更・削除されません。',
          ],
          steps: {},
        },
        en: {
          title: 'Auto-copy VRChat album',
          summary: 'Automatically copy screenshots from your VRChat photo folder into VRC_Photos in the workspace, keeping subfolders.',
          howTo: [
            'With a workspace open, go to "Settings → General → VRChat album" and turn on "Automatically copy VRChat photos".',
            'Confirm the detected VRChat album folder or choose it manually.',
            'Pick a scan frequency: "Manual only", "Once per launch", or every 1, 5, or 10 minutes while open.',
            'Click "Sync now" anytime to run an immediate copy.',
          ],
          tips: [
            'Copying goes strictly from your VRChat folder into VRC_Photos; original VRChat files are never modified or deleted.',
          ],
          steps: {},
        },
      },
    },
  ],
};
