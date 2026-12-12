import { Columns2, FolderArchive, Frame, IdCard, LayoutGrid, MessageSquare } from 'lucide-react';
import type { GuideCategory } from '../types';

const comicGalleryFallback = { target: 'comic-template-start', hintKey: 'guide.comicChooseTemplate' } as const;

export const guideMore: GuideCategory = {
  id: 'more',
  icon: LayoutGrid,
  title: { zh: '更多功能', 'zh-Hant': '更多功能', ja: 'その他の機能', en: 'More' },
  topics: [
    {
      // 依据：MoreFeaturesView.tsx、ComicToolbar.tsx、ComicEditor.tsx、ComicInspector.tsx
      id: 'more-comic-layout',
      icon: Columns2,
      steps: [
        { id: 'nav', target: 'more-tab-comic', prepare: [{ type: 'more', feature: 'comic' }] },
        { id: 'template', target: 'comic-template', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
        { id: 'stage', target: 'comic-stage', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
        { id: 'layout', target: 'comic-layout-mode', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
        { id: 'inspector', target: 'comic-inspector', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
      ],
      text: {
        zh: {
          title: '漫画：模板与分格',
          summary: '选择漫画分格模板，在画布上自由添加、合并分格并调整分隔线位置与倾斜角度。',
          howTo: [
            '进入「更多功能 → 漫画分格」。',
            '从模板库选一种分格版式。进入编辑器后，点「模板」可重新打开模板库。',
            '在画布点击选中分格，在右侧检查器向上下左右「添加分格」或「与相邻格合并」。',
            '开启「调整布局」后可拖动分隔线改变大小、拖动端点调整倾斜。',
          ],
          steps: {
            nav: {
              title: '漫画分格入口',
              body: '在「更多功能」左侧导航切到「漫画分格」，无需预先有图库照片即可开始排版。',
            },
            template: {
              title: '选择模板',
              body: '进入编辑器后，点「模板」可重新打开模板库，切换分格版式。',
            },
            stage: {
              title: '漫画画布',
              body: '点击画布上的任意分格即可选中；在「调整布局」模式下可直接拖动分隔线。',
            },
            layout: {
              title: '调整布局模式',
              body: '开启「调整布局」后，可拖动分隔线调整分格大小，拖动端点调整斜切角度。',
            },
            inspector: {
              title: '分格与页面检查器',
              body: '选中分格时可向四周「添加分格」或「与相邻格合并」，下方可调页面边距、间距与边框。',
            },
          },
        },
        'zh-Hant': {
          title: '漫畫：範本與分鏡',
          summary: '挑選漫畫分鏡範本，新增或合併分鏡格，並拖曳分隔線調整大小與傾斜角度。',
          howTo: [
            '前往「更多功能 → 漫畫分鏡」。',
            '從範本庫選擇一種版面；進入編輯器後可點「範本」重新開啟範本庫。',
            '在畫布點擊分鏡格後，於右側屬性面板「新增分鏡格」或「與相鄰格合併」。',
            '開啟「調整版面」即可拖曳分隔線調整大小，或拖曳端點傾斜角度。',
          ],
          steps: {
            nav: {
              title: '漫畫分鏡分頁',
              body: '於左側切換至「漫畫分鏡」。即使圖庫目前為空，也能先開始設計頁面版面。',
            },
            template: {
              title: '選擇範本',
              body: '在編輯器中點擊「範本」可重新開啟範本庫，隨時切換其他分鏡配置。',
            },
            stage: {
              title: '漫畫畫布',
              body: '點擊畫布上的任一分鏡格即可選取；開啟調整版面時可直接拖曳分隔線。',
            },
            layout: {
              title: '調整版面切換',
              body: '開啟「調整版面」後，可拖曳分隔線縮放分鏡格，或拖曳端點調整傾斜角度。',
            },
            inspector: {
              title: '分鏡與頁面面板',
              body: '可往四個方向新增分鏡格、合併相鄰格，並調整頁面邊界、格間距與邊框。',
            },
          },
        },
        ja: {
          title: 'マンガ：テンプレートとコマ割り',
          summary: 'テンプレートからコマ割りを選び、コマの追加・結合や区切り線の位置・傾きを自在に調整できます。',
          howTo: [
            '「その他の機能 → マンガコマ割り」を開きます。',
            '一覧からコマ割りを選びます。編集画面の「テンプレート」で一覧を開けます。',
            'キャンバスでコマを選択し、右側のインスペクターで「コマを追加」や「隣のコマと結合」を行います。',
            '「レイアウト調整」をオンにすると、区切り線をドラッグして大きさや傾きを変えられます。',
          ],
          steps: {
            nav: {
              title: 'マンガ機能を開く',
              body: '「その他の機能」左側から「マンガコマ割り」に切り替えます。写真がなくてもレイアウトを始められます。',
            },
            template: {
              title: 'テンプレート選択',
              body: '編集画面の「テンプレート」から一覧を開き、コマ割りを変更できます。',
            },
            stage: {
              title: 'マンガキャンバス',
              body: 'キャンバス上のコマをクリックして選択します。レイアウト調整時は区切り線を直接ドラッグできます。',
            },
            layout: {
              title: 'レイアウト調整モード',
              body: '「レイアウト調整」をオンにすると、区切り線の移動や端点ドラッグでの傾き調整が行えます。',
            },
            inspector: {
              title: 'コマとページの設定',
              body: '選択中のコマへの「コマを追加」「隣のコマと結合」や、ページ全体の余白・間隔・枠線を調整します。',
            },
          },
        },
        en: {
          title: 'Comics: templates & panels',
          summary: 'Pick a comic template, add or merge panels, and drag dividers to adjust sizes and angles.',
          howTo: [
            'Open "More → Comic Panels".',
            'Pick a layout from the gallery. In the editor, click "Templates" to reopen the gallery.',
            'Click a panel on the canvas, then use the inspector to "Add a panel" or "Merge with neighbor".',
            'Toggle "Adjust layout" to drag dividers and tilt their endpoints.',
          ],
          steps: {
            nav: {
              title: 'Comic Panels tab',
              body: 'Select "Comic Panels" on the left of More. You can start laying out pages even with an empty library.',
            },
            template: {
              title: 'Choose a template',
              body: 'In the editor, click "Templates" to reopen the gallery and change the panel layout.',
            },
            stage: {
              title: 'Comic canvas',
              body: 'Click any panel on the canvas to select it, or drag dividers directly when layout mode is on.',
            },
            layout: {
              title: 'Adjust layout toggle',
              body: 'Turn on "Adjust layout" to drag dividers to resize panels or drag endpoints to tilt them.',
            },
            inspector: {
              title: 'Panel & page inspector',
              body: 'Add panels in four directions, merge with neighbors, and set page margins, gutters, and borders.',
            },
          },
        },
      },
    },
    {
      // 依据：ComicCanvas.tsx、ComicInspector.tsx、ComicToolbar.tsx
      id: 'more-comic-content',
      icon: MessageSquare,
      steps: [
        { id: 'photo', target: 'comic-stage', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
        { id: 'edit', target: 'comic-inspector', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
        { id: 'bubble', target: 'comic-bubble', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
        { id: 'sfx', target: 'comic-sfx', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
        { id: 'text', target: 'comic-stage', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
      ],
      text: {
        zh: {
          title: '漫画：照片与文字',
          summary: '向分格放入图库或本地照片并一键跳转修图，再添加对白气泡与拟声字。',
          howTo: [
            '双击空分格或拖入图片，可从图库或本地文件放入照片并拖动缩放构图。',
            '选中带图库照片的分格时，可在检查器点「修改图片」跳去修图并同步更新分格画面。',
            '点击顶栏「对白」或「拟声字」插入文字图层。',
            '双击画布上的文字直接输入编辑，在检查器调整气泡形状、字体与描边。',
          ],
          steps: {
            photo: {
              title: '放入与调整照片',
              body: '双击空分格（或拖放照片）可从图库或本地选图；放入后直接在格内拖动、缩放构图。',
            },
            edit: {
              title: '修改分格照片',
              body: '选中放入图库照片的分格后，点检查器「修改图片」可跳到「修改照片」调色，改完会自动反映到分格。',
            },
            bubble: {
              title: '插入对白',
              body: '点击「对白」选择气泡样式插入画布，支持椭圆、喊叫、思考、方框等多种外观。',
            },
            sfx: {
              title: '插入拟声字',
              body: '点击「拟声字」快速插入带倾斜、描边和阴影效果的漫画音效字。',
            },
            text: {
              title: '编辑画布文字',
              body: '双击画布上的对白或拟声字即可直接输入修改（`Ctrl+Enter` 完成），也可在右侧检查器细调样式。',
            },
          },
        },
        'zh-Hant': {
          title: '漫畫：照片與文字',
          summary: '將圖庫或本機照片置入分鏡格、跳轉至修圖即時同步，並加入對話框與效果音。',
          howTo: [
            '雙擊空白分鏡格（或拖放圖片）從圖庫或本機選圖，並拖曳縮放調整構圖。',
            '置入圖庫照片後，可在屬性面板點擊「編輯照片」前往修圖並同步更新。',
            '點擊工具列「對話框」或「效果音」即可插入文字圖層。',
            '雙擊畫布上的文字可直接編輯內容，或於右側面板調整氣泡形狀與字型。',
          ],
          steps: {
            photo: {
              title: '置入與構圖',
              body: '雙擊空白分鏡格或拖曳圖片至格內，從圖庫或本機選圖後自由拖曳縮放構圖。',
            },
            edit: {
              title: '編輯分鏡照片',
              body: '選取含圖庫照片的分鏡格後，點「編輯照片」可前往「修圖」調色並同步更新。',
            },
            bubble: {
              title: '對話框氣泡',
              body: '點擊「對話框」可插入橢圓、喊叫、內心獨白、旁白框、顫抖聲或集中線氣泡。',
            },
            sfx: {
              title: '效果音文字',
              body: '點擊「效果音」可加入具備傾斜、手繪抖動、外框與陰影的效果音文字。',
            },
            text: {
              title: '畫布直接編輯文字',
              body: '雙擊畫布上的對話或效果音即可輸入修改（`Ctrl+Enter` 確認），並於右側調整樣式。',
            },
          },
        },
        ja: {
          title: 'マンガ：写真と文字',
          summary: 'コマにライブラリやローカルの写真を入れてそのまま編集し、セリフや効果音を追加できます。',
          howTo: [
            '空のコマをダブルクリック（またはドロップ）して、ライブラリや端末から画像を入れます。',
            'ライブラリの写真を配置したコマは、右の「画像を編集」から画像編集画面を開いて補正できます。',
            '上部の「セリフ」や「効果音」からテキスト要素を追加します。',
            'キャンバス上の文字をダブルクリックして直接入力し、インスペクターで書式を整えます。',
          ],
          steps: {
            photo: {
              title: '写真の配置と調整',
              body: '空のコマをダブルクリックしてライブラリまたはローカル画像を入れ、ドラッグやズームで位置を合わせます。',
            },
            edit: {
              title: 'コマの写真を編集',
              body: 'ライブラリの写真を入れたコマでは、インスペクターの「画像を編集」から画像編集画面へ移動できます。',
            },
            bubble: {
              title: 'セリフの追加',
              body: '「セリフ」メニューから吹き出しのスタイルを選んでページに追加します。',
            },
            sfx: {
              title: '効果音の追加',
              body: '「効果音」メニューから傾きや縁取り付きの描き文字を追加できます。',
            },
            text: {
              title: '文字の直接編集',
              body: 'キャンバス上のセリフや効果音をダブルクリックして入力でき（`Ctrl+Enter` で確定）、右で細部を整えます。',
            },
          },
        },
        en: {
          title: 'Comics: photos & text',
          summary: 'Fill panels from your Library or local files, jump to Develop to edit them, and add dialogue or sound effects.',
          howTo: [
            'Double-click an empty panel (or drop an image) to pick a Library photo or local file and drag/zoom to frame.',
            'For Library photos, click "Edit photo" in the inspector to adjust them in Develop and sync back.',
            'Click "Dialogue" or "Sound effect" in the toolbar to insert text layers.',
            'Double-click text on the canvas to edit inline, or style bubbles and fonts in the inspector.',
          ],
          steps: {
            photo: {
              title: 'Place & frame photos',
              body: 'Double-click an empty panel or drop a file to insert a Library or local image, then drag and zoom inside.',
            },
            edit: {
              title: 'Edit panel photo',
              body: 'With a Library photo selected, click "Edit photo" in the inspector to jump to Develop and keep edits synced.',
            },
            bubble: {
              title: 'Dialogue bubbles',
              body: 'Click "Dialogue" to insert oval, shout, thought, box, wavy, or flash speech bubbles.',
            },
            sfx: {
              title: 'Sound effects',
              body: 'Click "Sound effect" to add stylized SFX text with skew, jitter, outlines, and shadows.',
            },
            text: {
              title: 'Edit text inline',
              body: 'Double-click any dialogue or SFX on the canvas to edit text (`Ctrl+Enter` commits), and style it on the right.',
            },
          },
        },
      },
    },
    {
      // 依据：ComicEditor.tsx、ComicToolbar.tsx、ComicProjectMenu.tsx、src/comic/storage.ts
      id: 'more-comic-project',
      icon: FolderArchive,
      steps: [
        { id: 'history', target: 'comic-history-tab', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
        { id: 'project', target: 'comic-project-menu', prepare: [{ type: 'more', feature: 'comic' }] },
        { id: 'new', target: 'comic-new', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
        { id: 'export', target: 'comic-export', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
      ],
      text: {
        zh: {
          title: '漫画：项目与导出',
          summary: '管理漫画独立历史记录、导入导出 .vrcpacomic 项目文件，并将成品导出为图片。',
          howTo: [
            '在右侧切换到「历史记录」标签查看并恢复漫画的任意历史版本。',
            '点击「项目」打开本机项目列表，或导入导出 `.vrcpacomic` 项目文件。',
            '点击「新建」开启空白单格页面（原漫画仍保留在本机）。',
            '点击「导出图片」选择格式与输出尺寸导出成品。',
          ],
          tips: [
            '漫画会自动保存在本机浏览器数据库中；导出项目时可选择随项目打包图片或仅保存文件名。',
          ],
          steps: {
            history: {
              title: '漫画历史记录',
              body: '漫画拥有独立的历史记录，可随时点击恢复之前的任意排版或文字版本。',
            },
            project: {
              title: '项目菜单',
              body: '可切换本机已保存的漫画项目，或导入、导出 `.vrcpacomic`（可选择打包图片或仅存文件名）。',
            },
            new: {
              title: '新建漫画',
              body: '点击「新建」从单个满版分格重新开始，当前漫画会保留在本机项目列表中。',
            },
            export: {
              title: '导出图片',
              body: '点击「导出图片」设置输出格式、尺寸倍率与文件名，将漫画渲染导出。',
            },
          },
        },
        'zh-Hant': {
          title: '漫畫：專案與匯出',
          summary: '管理漫畫獨立歷史紀錄、匯入匯出 .vrcpacomic 專案檔，並將成品匯出為圖片。',
          howTo: [
            '切換至右側「歷史紀錄」分頁，即可還原至漫畫的任一先前版本。',
            '點擊「專案」開啟本機專案，或匯入／匯出 `.vrcpacomic` 壓縮檔。',
            '點擊「新增」開啟單格新頁面（目前的漫畫仍會保留於本機）。',
            '點擊「匯出圖片」選擇輸出格式與尺寸倍率。',
          ],
          tips: [
            '漫畫會自動儲存於本機瀏覽器資料庫；匯出專案時可選擇封裝圖片或僅存檔名。',
          ],
          steps: {
            history: {
              title: '漫畫歷史紀錄',
              body: '漫畫保有獨立的版本歷史紀錄，可隨時跳回先前的任一分鏡或文字狀態。',
            },
            project: {
              title: '專案選單',
              body: '可切換本機專案，或匯入／匯出 `.vrcpacomic` 檔（支援封裝圖片或僅存檔名）。',
            },
            new: {
              title: '新增漫畫',
              body: '從單一滿版分鏡格建立新頁面，原本的漫畫仍會保留於本機裝置上。',
            },
            export: {
              title: '匯出圖片',
              body: '點擊「匯出圖片」即可設定輸出格式、尺寸倍率與檔名並匯出成品。',
            },
          },
        },
        ja: {
          title: 'マンガ：プロジェクトと書き出し',
          summary: 'マンガ専用の履歴管理、.vrcpacomic ファイルの入出力、完成画像の書き出しを行います。',
          howTo: [
            '右側の「履歴」タブから、マンガの過去のバージョンへ戻せます。',
            '「プロジェクト」で切り替えや `.vrcpacomic` の読み込み・書き出しができます。',
            '「新規」で新しいページを始めます（現在のマンガも端末内に残ります）。',
            '「画像を書き出す」で形式や出力サイズを選んで書き出します。',
          ],
          tips: [
            'マンガは端末内のデータベースに自動保存されます。プロジェクト書き出し時は画像同梱かファイル名のみを選べます。',
          ],
          steps: {
            history: {
              title: 'マンガの履歴',
              body: 'マンガ専用の履歴が記録され、以前のコマ割りや文字の状態へいつでも戻れます。',
            },
            project: {
              title: 'プロジェクトメニュー',
              body: '端末内プロジェクトの切替や `.vrcpacomic` の入出力（画像同梱／ファイル名のみ）が行えます。',
            },
            new: {
              title: '新規マンガ',
              body: '「新規」を押すと全面 1 コマから新しく始められます。元のプロジェクトも端末に残ります。',
            },
            export: {
              title: '画像を書き出す',
              body: '「画像を書き出す」から形式と出力サイズを指定して完成画像を保存します。',
            },
          },
        },
        en: {
          title: 'Comics: projects & export',
          summary: 'Browse comic history, import or export .vrcpacomic archives, start new pages, and export finished images.',
          howTo: [
            'Switch to the "History" tab on the right to restore any earlier comic revision.',
            'Click "Projects" to open local projects or import/export `.vrcpacomic` archives.',
            'Click "New" to start a fresh single-panel page (your current comic stays saved locally).',
            'Click "Export image" to choose format and output size.',
          ],
          tips: [
            'Comics auto-save locally in IndexedDB; project export lets you package images or save filenames only.',
          ],
          steps: {
            history: {
              title: 'Comic history tab',
              body: 'Comics keep an independent version history so you can jump back to any earlier state.',
            },
            project: {
              title: 'Projects menu',
              body: 'Switch local comic projects or import/export `.vrcpacomic` files (with images packaged or filenames only).',
            },
            new: {
              title: 'New comic',
              body: 'Start a fresh page from a full-page panel while keeping your previous comic saved locally.',
            },
            export: {
              title: 'Export image',
              body: 'Click "Export image" to set output format, size scale, and file name.',
            },
          },
        },
      },
    },
    {
      // 依据：PersonalCardPanel.tsx、src/cards/personalCard.ts、card.*
      id: 'more-card',
      icon: IdCard,
      steps: [
        { id: 'nav', target: 'more-tab-card', prepare: [{ type: 'more', feature: 'card' }] },
        { id: 'template', target: 'card-template', prepare: [{ type: 'more', feature: 'card' }] },
        { id: 'images', target: 'card-images', prepare: [{ type: 'more', feature: 'card' }] },
        { id: 'fields', target: 'card-fields', prepare: [{ type: 'more', feature: 'card' }] },
        { id: 'preview', target: 'card-preview', prepare: [{ type: 'more', feature: 'card' }] },
        { id: 'export', target: 'card-export', prepare: [{ type: 'more', feature: 'card' }] },
      ],
      text: {
        zh: {
          title: '个人卡片',
          summary: '使用你的照片和个人介绍制作并导出 PNG 个人主页卡片，草稿会自动保存在本机。',
          howTo: [
            '在「更多功能」切到「个人卡片」。',
            '选择模板风格与主题色。',
            '为 Banner（3:1）和头像选择图库照片或本地图片并拖动裁切构图。',
            '填写名称、简介与标签文字，确认右侧预览后点击「导出 PNG」。',
          ],
          tips: [
            '导出的 PNG 固定宽 1500 像素，高度随文字内容自适应；草稿会自动保存在本机。',
          ],
          steps: {
            nav: {
              title: '个人卡片入口',
              body: '在「更多功能」左侧切到「个人卡片」，即可排版个人主页展示图。',
            },
            template: {
              title: '模板与主题色',
              body: '切换 VRChat 或 X 卡片模板，并选取强调主题色。',
            },
            images: {
              title: 'Banner 与头像',
              body: '分别为 Banner（3:1）和头像从图库或本地选图，并在槽内拖动与缩放调整构图。',
            },
            fields: {
              title: '填写文字信息',
              body: '输入名称、账号、简介、详情、数据统计与备注等文字，支持留空不显示。',
            },
            preview: {
              title: '实时预览',
              body: '右侧实时显示最终卡片排版与圆角效果，随编辑即时刷新。',
            },
            export: {
              title: '导出 PNG',
              body: '点击「导出 PNG」保存宽 1500 像素的成品卡片图片，当前草稿会自动保存在本机。',
            },
          },
        },
        'zh-Hant': {
          title: '個人資料卡',
          summary: '結合您的照片與個人簡介，製作並匯出寬度 1500 px 的 PNG 資料卡；草稿會自動儲存在本機。',
          howTo: [
            '前往「更多功能 → 個人資料卡」。',
            '挑選範本樣式與強調色。',
            '為橫幅（3:1）與頭像選擇圖庫照片或本機圖片，並拖曳縮放調整構圖。',
            '填寫名稱、簡介與補充欄位，確認預覽後點擊「匯出 PNG」。',
          ],
          tips: [
            '匯出為寬度 1500 px 的 PNG（高度隨文字自動調整），草稿自動存於本機資料庫。',
          ],
          steps: {
            nav: {
              title: '個人資料卡分頁',
              body: '於「更多功能」左側切換至「個人資料卡」，設計專屬的個人簡介卡片。',
            },
            template: {
              title: '範本與強調色',
              body: '可切換 VRChat 與 X 風格範本，並自由選擇搭配的強調色。',
            },
            images: {
              title: '橫幅與頭像',
              body: '為 3:1 橫幅與 1:1 頭像挑選圖庫或本機圖片，並透過拖曳與縮放調整構圖。',
            },
            fields: {
              title: '填寫文字欄位',
              body: '輸入名稱、帳號、簡介、補充資訊、統計與備註；留空的欄位不會顯示。',
            },
            preview: {
              title: '即時預覽',
              body: '於右側即時檢視完整的圓角卡片排版效果。',
            },
            export: {
              title: '匯出 PNG',
              body: '點擊「匯出 PNG」儲存 1500 px 寬的圖片；編輯草稿會自動儲存於本機。',
            },
          },
        },
        ja: {
          title: 'プロフィールカード',
          summary: '写真と自己紹介をまとめて 1500 px 幅の PNG カードを作成・書き出しできます。下書きは自動保存されます。',
          howTo: [
            '「その他の機能」から「プロフィールカード」を開きます。',
            '「テンプレート」とアクセントカラーを選びます。',
            'バナー（3:1）とアイコンの画像を選び、切り抜く位置と倍率を調整します。',
            '名前や紹介文を入力し、プレビューを確認して「PNG を書き出す」を押します。',
          ],
          tips: [
            '書き出しは幅 1500 px の PNG（高さは文章量に応じて自動調整）で、下書きは端末に自動保存されます。',
          ],
          steps: {
            nav: {
              title: 'プロフィールカード',
              body: '「その他の機能」左側の「プロフィールカード」からカード作成画面を開きます。',
            },
            template: {
              title: 'テンプレートと色',
              body: 'VRChat 風と X 風のテンプレート、およびアクセントカラーを切り替えられます。',
            },
            images: {
              title: 'バナーとアイコン',
              body: 'バナー（3:1）とアイコンにライブラリや端末内の画像を設定し、ドラッグと拡大・縮小で構図を調整します。',
            },
            fields: {
              title: 'テキスト項目の入力',
              body: '名前、ID、自己紹介、詳細、ステータスなどを入力します。空欄の項目は非表示になります。',
            },
            preview: {
              title: 'リアルタイムプレビュー',
              body: '編集中のカード全体のレイアウトを右側のプレビューで即座に確認できます。',
            },
            export: {
              title: 'PNG を書き出す',
              body: '「PNG を書き出す」で幅 1500 px の PNG を保存します。入力内容は端末に自動保存されます。',
            },
          },
        },
        en: {
          title: 'Personal card',
          summary: 'Build and export a 1500 px wide PNG profile card from your photos and bio; drafts auto-save locally.',
          howTo: [
            'Open "More → Personal card".',
            'Pick a template style and accent color.',
            'Choose Library photos or local images for the Banner (3:1) and Avatar, then drag and zoom to frame.',
            'Fill in your name, bio, and detail fields, check the preview, and click "Export PNG".',
          ],
          tips: [
            'Exports a 1500 px wide PNG whose height adapts to your text; drafts auto-save locally in IndexedDB.',
          ],
          steps: {
            nav: {
              title: 'Personal card tab',
              body: 'Switch to "Personal card" on the left of More to design a shareable profile card.',
            },
            template: {
              title: 'Template & accent color',
              body: 'Switch between VRChat and X templates and choose an accent color.',
            },
            images: {
              title: 'Banner & Avatar',
              body: 'Pick Library or local images for the 3:1 Banner and 1:1 Avatar, then drag and zoom to frame.',
            },
            fields: {
              title: 'Text fields',
              body: 'Enter name, handle, bio, details, stats, and notes; empty sections are omitted.',
            },
            preview: {
              title: 'Live preview',
              body: 'Preview the finished rounded card layout in real time on the right.',
            },
            export: {
              title: 'Export PNG',
              body: 'Click "Export PNG" to save a 1500 px wide PNG; your draft auto-saves on this device.',
            },
          },
        },
      },
    },
    {
      // 依据：BorderPanel.tsx、BorderStyleGallery.tsx、BorderInspector.tsx、BorderExportDialog.tsx
      id: 'more-border',
      icon: Frame,
      steps: [
        { id: 'nav', target: 'more-tab-border', prepare: [{ type: 'more', feature: 'border' }] },
        { id: 'gallery', target: 'border-gallery', prepare: [{ type: 'more', feature: 'border' }] },
        { id: 'photo', target: 'border-inspector-photo', prepare: [{ type: 'more', feature: 'border' }] },
        { id: 'text', target: 'border-inspector-text', prepare: [{ type: 'more', feature: 'border' }] },
        { id: 'autofill', target: 'border-autofill', prepare: [{ type: 'more', feature: 'border' }] },
        { id: 'stamp', target: 'border-stamp', prepare: [{ type: 'more', feature: 'border' }] },
        { id: 'export', target: 'border-export', prepare: [{ type: 'more', feature: 'border' }] },
      ],
      text: {
        zh: {
          title: '纪念边框',
          summary: '给照片加上带拍摄信息的边框，整张照片完整保留，可直接导出或复制分享。',
          howTo: [
            '在「更多功能」切到「纪念边框」，或右键图库照片选择「制作纪念边框」。',
            '在左侧挑一个样式，缩略图会直接展示当前照片的效果。',
            '在右侧调整文字模板、插入拍摄信息，或打开世界纪念章。',
            '确认画布预览后，点右上角「复制」或「导出」保存成品图。',
          ],
          tips: [
            '文字支持自动读取世界名、拍摄者、时间与相机参数，编辑草稿会自动保存在本机。',
          ],
          steps: {
            nav: {
              title: '纪念边框入口',
              body: '纪念边框在这里。给照片加上世界名、拍摄者和时间，整张照片完整保留。',
            },
            gallery: {
              title: '选择边框样式',
              body: '先挑一个样式，缩略图就是你这张照片的实际效果。',
            },
            photo: {
              title: '选择图库照片',
              body: '从图库里选照片，修图效果会一起带过来。',
            },
            text: {
              title: '编辑文字信息',
              body: '每一行文字都会自动读取照片信息，也可以直接改，或点下面的小标签插入。',
            },
            autofill: {
              title: '一键自动填写',
              body: '改乱了？点这里按照片信息重新填写。',
            },
            stamp: {
              title: '世界纪念章',
              body: '打开世界纪念章，像在护照上盖章一样留个纪念。',
            },
            export: {
              title: '复制与导出',
              body: '导出图片，或者直接复制到剪贴板去发帖。',
            },
          },
        },
        'zh-Hant': {
          title: '紀念邊框',
          summary: '在不裁切照片的情況下加上帶有中繼資料的紀念邊框，並匯出或複製至剪貼簿分享。',
          howTo: [
            '開啟「更多功能 → 紀念邊框」，或右鍵點擊照片選擇「製作紀念邊框」。',
            '在左側挑選樣式，縮圖會以您目前的照片即時預覽套用效果。',
            '在右側編輯文字範本、插入中繼資料欄位，或啟用世界印章。',
            '確認預覽畫面後，點擊頂部「複製」或「匯出」。',
          ],
          tips: [
            '範本會自動填入世界名稱、攝影師、日期與相機資訊；草稿自動儲存在本機。',
          ],
          steps: {
            nav: {
              title: '紀念邊框分頁',
              body: '紀念邊框位於此處。可完整保留照片，並在外圍加上世界名稱、攝影師與日期。',
            },
            gallery: {
              title: '挑選邊框樣式',
              body: '先選擇一種邊框樣式，每張縮圖都會即時呈現您目前照片的實際套用效果。',
            },
            photo: {
              title: '選擇照片',
              body: '從圖庫中任選一張照片，原有的修圖調整也會一併帶入邊框中。',
            },
            text: {
              title: '編輯文字欄位',
              body: '各欄位會自動讀取照片資訊，也可手動輸入或點擊下方標籤插入中繼資料。',
            },
            autofill: {
              title: '一鍵自動填入',
              body: '想恢復預設內容嗎？點擊此處即可依照片中繼資料重新填入所有欄位。',
            },
            stamp: {
              title: '世界印章',
              body: '開啟世界印章後，就能像在護照上蓋章一樣為照片留下紀念印記。',
            },
            export: {
              title: '複製與匯出',
              body: '可將加上邊框的照片匯出為檔案，或直接複製到剪貼簿即時分享。',
            },
          },
        },
        ja: {
          title: '記念フレーム',
          summary: '写真の外側に撮影情報入りのフレームを追加します。元の写真を切り抜かずにそのまま書き出しやコピーができます。',
          howTo: [
            '「その他の機能」から「記念フレーム」を開くか、写真を右クリックして開きます。',
            '左のスタイル一覧から好みのデザインを選びます。',
            '右のパネルで文字の編集、撮影情報の挿入、ワールドスタンプの設定を行います。',
            'プレビューを確認し、右上の「コピー」または「書き出し」を押します。',
          ],
          tips: [
            'テキストはワールド名・撮影者・日時・カメラ情報を自動入力でき、下書きは端末に自動保存されます。',
          ],
          steps: {
            nav: {
              title: '記念フレームを開く',
              body: '記念フレームはここから開きます。ワールド名や撮影者、日時を添えて写真を切り抜かずに残せます。',
            },
            gallery: {
              title: 'スタイルを選ぶ',
              body: 'まずスタイルを選びます。サムネイルには現在の写真を使った仕上がりが表示されます。',
            },
            photo: {
              title: '写真を選ぶ',
              body: 'ライブラリから写真を選びます。画像編集で加えた調整もそのまま反映されます。',
            },
            text: {
              title: 'テキストを編集',
              body: '各項目には写真情報が自動入力されます。直接書き換えたり、下のボタンから情報を挿入したりできます。',
            },
            autofill: {
              title: '一括自動入力',
              body: '内容をやり直したいときは、ここを押して写真の情報から入れ直せます。',
            },
            stamp: {
              title: 'ワールドスタンプ',
              body: 'ワールドスタンプをオンにすると、パスポートの印のように記念のスタンプを押せます。',
            },
            export: {
              title: 'コピーと書き出し',
              body: '画像を書き出すか、クリップボードにコピーしてそのまま投稿できます。',
            },
          },
        },
        en: {
          title: 'Memory borders',
          summary: 'Add a metadata border around your photo without cropping it, then export or copy to the clipboard.',
          howTo: [
            'Open "More → Memory borders" or right-click a photo and choose "Make memory border".',
            'Pick a style on the left; thumbnails preview how each style looks on your photo.',
            'Edit text templates, insert metadata tokens, or enable the world stamp on the right.',
            'Check the preview and click "Copy" or "Export" in the top bar.',
          ],
          tips: [
            'Templates fill in world name, photographer, date, and camera data automatically; drafts auto-save locally.',
          ],
          steps: {
            nav: {
              title: 'Memory borders tab',
              body: 'Find Memory borders here. Add world name, photographer, and date around your photo while keeping the full image intact.',
            },
            gallery: {
              title: 'Pick a style',
              body: 'Choose a border style first. Each thumbnail shows a live preview using your selected photo.',
            },
            photo: {
              title: 'Choose a photo',
              body: 'Pick any photo from your library; its develop edits come along automatically.',
            },
            text: {
              title: 'Edit text fields',
              body: 'Each line reads photo metadata automatically. You can also type custom text or click the chips below to insert fields.',
            },
            autofill: {
              title: 'Auto-fill all',
              body: 'Need a fresh start? Click here to refill all lines from the photo metadata.',
            },
            stamp: {
              title: 'World stamp',
              body: 'Turn on the world stamp to mark your border like a travel passport stamp.',
            },
            export: {
              title: 'Copy & export',
              body: 'Export the framed image to a file, or copy it straight to your clipboard for sharing.',
            },
          },
        },
      },
    },
  ],
};
