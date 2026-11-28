import { Compass } from 'lucide-react';
import type { GuideCategory } from '../types';
export const guidePurpose: GuideCategory = {
  "id": "purpose",
  "title": {
    "zh": "从目标出发",
    "ja": "やりたいことから始める",
    "en": "Start with a goal"
  },
  "icon": Compass,
  "topics": [
    {
      "id": "purpose-edit",
      "icon": Compass,
      "steps": [
        {
          "id": "copy",
          "target": "top-settings",
          "secondaryAction": {
            "type": "openSettings",
            "tab": "general",
            "labelKey": "settings.general"
          }
        },
        {
          "id": "photo",
          "target": "lib-first-card",
          "prepare": [
            {
              "type": "module",
              "mode": "library"
            }
          ],
          "advanceWhen": "enterDevelop",
          "fallback": {
            "target": "top-import",
            "hintKey": "guide.quickstart.openPhotoFallback"
          }
        },
        {
          "id": "basic",
          "target": "dock-sec-basic",
          "prepare": [
            {
              "type": "tool",
              "tool": "develop"
            },
            {
              "type": "section",
              "side": "right",
              "key": "basic"
            }
          ]
        },
        {
          "id": "tools",
          "target": "dock-tools"
        },
        {
          "id": "color",
          "target": "dock-sec-grading",
          "prepare": [
            {
              "type": "tool",
              "tool": "develop"
            },
            {
              "type": "section",
              "side": "right",
              "key": "grading"
            }
          ]
        },
        {
          "id": "mcp",
          "target": "top-settings",
          "secondaryAction": {
            "type": "openSettings",
            "tab": "mcp",
            "labelKey": "guide.openMcpSettings"
          }
        },
        {
          "id": "export",
          "target": "top-export"
        }
      ],
      "text": {
        "zh": {
          "title": "快速修好 VRChat 照片",
          "summary": "从自动同步照片到调色出片，带你走一遍轻松高效的修图流程，让每张留念都更出彩。",
          "howTo": [
            "开启相册自动同步，拍完照不用手动翻文件夹找图。",
            "打开照片，先调亮度和色调，把整体氛围拉起来。",
            "用裁剪、蒙版和图层，精修构图、人物和画面细节。",
            "试试曲线、HSL 或找 AI 帮手聊思路，调出你的专属风格。",
            "满意后直接导出成图，随时分享给好友。"
          ],
          "steps": {
            "copy": {
              "title": "让照片自动进工作区",
              "body": "开启 VRChat 相册自动复制后，新拍的图会自动收进工作区，还不碰原片，省去每次找图的麻烦。点下方按钮配好，关掉设置就能继续。"
            },
            "photo": {
              "title": "挑一张想修的照片",
              "body": "双击图库里喜欢的照片，就能进入修图界面大显身手。如果图库还是空的，先点导入把照片加进来就行。"
            },
            "basic": {
              "title": "先定好整体明暗和色调",
              "body": "修图不用一上来就纠结复杂参数。先微调白平衡和曝光，再拉一下高光和阴影，随时对比原图，画面很快就会通透起来。"
            },
            "tools": {
              "title": "构图、局部修图与加料",
              "body": "想换构图就用裁剪；想单独提亮人物或虚化背景就用蒙版；想加贴图、文字或边框就用图层，把画面打磨得更有层次。"
            },
            "color": {
              "title": "玩出你的专属氛围感",
              "body": "想让照片更有辨识度，可以试试曲线、HSL 和色彩分级。预设是很好用的灵感起点，大胆多拉几下滑块看看变化，慢慢就能调出自己的味道。"
            },
            "mcp": {
              "title": "卡壳了？让 AI 帮你出主意",
              "body": "不确定怎么调更好看也没关系。连上支持 MCP 的 AI 助手，直接问它参数怎么用，或者让它帮你试调一版，边看效果边交流超省心。"
            },
            "export": {
              "title": "保存方案，导出成片去分享",
              "body": "点保存会记下你的调色方案，原图完好无损，以后随时还能回来改。修满意了就点导出，选好格式和画质，发给好友或发帖晒图吧。"
            }
          }
        },
        "ja": {
          "title": "VRChat 写真を素敵に仕上げる",
          "summary": "写真の自動取り込みから色調整、書き出しまでを一気に体験。思い出の1枚をもっと魅力的に仕上げましょう。",
          "howTo": [
            "自動コピーをオンにして、撮った写真を手間なくワークスペースへ。",
            "写真を開き、明るさと色味から整えて全体の雰囲気を作る。",
            "切り抜き・マスク・レイヤーで構図や主役をぐっと引き立てる。",
            "カーブや HSL、AI 相談も活用して自分らしい色合いを見つける。",
            "納得できたら書き出して、フレンドや SNS にシェアする。"
          ],
          "steps": {
            "copy": {
              "title": "写真を自動で取り込む",
              "body": "一般設定で自動コピーをオンにすると、撮った写真が元データを傷つけず自動で届きます。設定できたら閉じて次へ進みましょう。"
            },
            "photo": {
              "title": "仕上げたい写真を選ぶ",
              "body": "ライブラリから気になる写真をダブルクリックして現像へ進みます。まだ写真がないときは、先に読み込みから追加してみてください。"
            },
            "basic": {
              "title": "まずは明るさと色味から",
              "body": "いきなり難しく考えなくて大丈夫です。ホワイトバランスと露出、ハイライトとシャドウを少しずつ動かして元画像と比べると変化が楽しくなります。"
            },
            "tools": {
              "title": "構図・部分補正・重ね表現",
              "body": "構図を整える切り抜き、人物だけ明るくするマスク、文字や枠を重ねるレイヤー。目的に合わせて使い分けると仕上がりが一段上がります。"
            },
            "color": {
              "title": "自分らしい色合いを探す",
              "body": "カーブや HSL、カラーグレーディングで写真の空気感を自在に作れます。プリセットをきっかけに色々試して、好みの色を見つけてみてください。"
            },
            "mcp": {
              "title": "迷ったら AI に相談",
              "body": "どう直せばいいか迷うときは MCP で対応 AI と連携できます。パラメーターの意味を聞いたり、調整案を試しながら楽しく進められます。"
            },
            "export": {
              "title": "保存して作品として書き出す",
              "body": "保存は調整内容を記録するので後からやり直せます。お気に入りに仕上がったら形式と画質を選んで書き出し、みんなに見てもらいましょう。"
            }
          }
        },
        "en": {
          "title": "Make VRChat photos shine",
          "summary": "Go from auto-syncing shots to polished exports in one smooth flow, and turn everyday VRChat moments into keepers.",
          "howTo": [
            "Turn on auto-copy so new VRChat shots show up automatically without digging through folders.",
            "Open a favorite shot and dial in brightness and color to set the mood.",
            "Refine framing, spotlight your subject, or add overlays with Crop, Masking, and Layers.",
            "Explore Curves, HSL, or an AI assistant to discover your own signature look.",
            "Export a crisp finished image ready to share with friends."
          ],
          "steps": {
            "copy": {
              "title": "Auto-sync your VRChat shots",
              "body": "Turn on VRChat photo auto-copy in General settings so new captures land in your workspace automatically while originals stay untouched. Close settings when done to continue."
            },
            "photo": {
              "title": "Pick a photo to edit",
              "body": "Double-click any photo in your library to jump into Develop. If your library is still empty, import a few shots first to get started."
            },
            "basic": {
              "title": "Set the light and mood first",
              "body": "Start with white balance and exposure, then balance highlights and shadows. Compare with the original as you go—small tweaks can bring a flat shot right to life."
            },
            "tools": {
              "title": "Frame, spotlight, and layer",
              "body": "Use Crop to nail the framing, Masking to brighten a face or soften a background, and Layers to add text, frames, or stickers."
            },
            "color": {
              "title": "Find your own color style",
              "body": "Curves, HSL, and Color Grading let you shape the vibe with precision. Presets are a great springboard—play around with the sliders until the mood feels unmistakably yours."
            },
            "mcp": {
              "title": "Stuck? Team up with AI",
              "body": "Connect an MCP-compatible AI assistant in MCP settings. Ask what a control does or let it suggest edits while you review the results side by side."
            },
            "export": {
              "title": "Save edits and export to share",
              "body": "Save keeps your edit recipe non-destructive so you can tweak anytime. When it looks great, hit Export, pick your format and quality, and share it out."
            }
          }
        }
      },
      "requires": [
        "desktop"
      ]
    },
    {
      "id": "purpose-vl2",
      "icon": Compass,
      "steps": [
        {
          "id": "install",
          "target": null,
          "links": [
            {
              "label": "VRCPA FOR UNITY",
              "href": "https://github.com/sukiromu52/VRCPA_For_Unity/releases"
            }
          ]
        },
        {
          "id": "require",
          "target": null,
          "links": [
            {
              "label": "VirtualLens2 · BOOTH",
              "href": "https://booth.pm/ja/items/2280136"
            },
            {
              "label": "VirtualLens2 · Docs",
              "href": "https://vlens2.logilabo.dev/"
            }
          ]
        },
        {
          "id": "enter",
          "target": "livecam-stage",
          "prepare": [
            {
              "type": "enterLiveCam"
            }
          ]
        }
      ],
      "text": {
        "zh": {
          "title": "用 VL2 遥控拍照",
          "summary": "把 VRChat 里的 VirtualLens2 接到软件里，边看大屏实时调色边遥控机位，拍出大片感。",
          "howTo": [
            "给你的 Avatar 装上 VRCPA FOR UNITY 插件并上传。",
            "确认模型已搭载 VirtualLens2，再开启本软件的 VL2 模式。",
            "进界面确认 OSC 与连接状态全绿，就能开始大屏取景遥控拍照。"
          ],
          "steps": {
            "install": {
              "title": "给模型装 Unity 插件",
              "body": "把 VRCPA FOR UNITY 装进你的 Avatar 工程，照着说明配好并重新上传，软件就能直接和游戏里的相机对话了。"
            },
            "require": {
              "title": "需搭配 VL2 使用",
              "body": "这套遥控拍照玩法需要搭配 VirtualLens2。点下一步就会自动帮你开启 VL2 模式，进界面后还能看到完整的安装指引和链接。"
            },
            "enter": {
              "title": "进入 VL2 界面准备开拍",
              "body": "进游戏打开 OSC，核对一下连接清单，状态亮起来就能开始玩了。第一次连上还会弹出功能导览，不想看随时跳过就行。"
            }
          }
        },
        "ja": {
          "title": "VL2 でリモート撮影を始める",
          "summary": "VRChat の VirtualLens2 をつないで、大きな画面で色を見ながらカメラ操作と撮影を楽しめます。",
          "howTo": [
            "アバターに VRCPA FOR UNITY プラグインを導入してアップロードする。",
            "VirtualLens2 を用意し、このアプリの VL2 モードをオンにする。",
            "OSC と接続状態を確認できたら、リアルタイムプレビューで撮影スタート。"
          ],
          "steps": {
            "install": {
              "title": "Unity プラグインを入れる",
              "body": "アバターの Unity プロジェクトに VRCPA FOR UNITY を導入してアップロードすると、アプリからカメラを操作できるようになります。"
            },
            "require": {
              "title": "VirtualLens2 を用意",
              "body": "この機能は VirtualLens2 と組み合わせて使います。次へ進むと自動で VL2 モードがオンになり、初回案内からも導入リンクを開けます。"
            },
            "enter": {
              "title": "VL2 画面で撮影スタート",
              "body": "ゲーム側で OSC をオンにして接続状態を確認しましょう。初回接続時にはいつでもスキップできる機能ツアーも始まるので安心です。"
            }
          }
        },
        "en": {
          "title": "Remote shoot with VirtualLens2",
          "summary": "Link VirtualLens2 to preview live on a big screen, grade colors in real time, steer the camera, and snap great shots.",
          "howTo": [
            "Add VRCPA FOR UNITY to your Avatar project and upload it.",
            "Make sure your Avatar has VirtualLens2, then enable VL2 mode here.",
            "Check OSC and connection status in the VL2 view, and start shooting."
          ],
          "steps": {
            "install": {
              "title": "Install the Unity plugin",
              "body": "Add VRCPA FOR UNITY to your Avatar's Unity project, follow the quick setup guide, and upload your Avatar so the app can talk to your in-game camera."
            },
            "require": {
              "title": "Pair it with VirtualLens2",
              "body": "This workflow runs alongside VirtualLens2. Hit Next to turn on VL2 mode automatically—you'll also find direct setup links on the welcome screen."
            },
            "enter": {
              "title": "Jump into the VL2 view",
              "body": "Turn on OSC in VRChat and check the connection list. Once everything lights up, you're ready to shoot—a skippable tour will walk you around on your first connection."
            }
          }
        }
      },
      "requires": [
        "desktop"
      ]
    },
    {
      "id": "purpose-vl2-tour",
      "icon": Compass,
      "steps": [
        {
          "id": "preview",
          "target": "livecam-stage",
          "prepare": [
            {
              "type": "enterLiveCam"
            }
          ],
          "livecamTab": "grade"
        },
        {
          "id": "move",
          "target": "livecam-move",
          "prepare": [
            {
              "type": "enterLiveCam"
            }
          ],
          "livecamTab": "grade"
        },
        {
          "id": "lens",
          "target": "livecam-lens",
          "prepare": [
            {
              "type": "enterLiveCam"
            }
          ],
          "livecamTab": "grade"
        },
        {
          "id": "panel",
          "target": "livecam-panel",
          "prepare": [
            {
              "type": "enterLiveCam"
            }
          ],
          "livecamTab": "grade"
        },
        {
          "id": "print",
          "target": "livecam-print",
          "livecamTab": "camera",
          "prepare": [
            {
              "type": "enterLiveCam"
            }
          ]
        },
        {
          "id": "vcam",
          "target": "livecam-vcam",
          "livecamTab": "camera",
          "prepare": [
            {
              "type": "enterLiveCam"
            }
          ]
        },
        {
          "id": "camera-focus",
          "target": "livecam-camera-focus",
          "livecamTab": "camera",
          "prepare": [
            {
              "type": "enterLiveCam"
            }
          ]
        },
        {
          "id": "visible",
          "target": "livecam-visible",
          "livecamTab": "camera",
          "prepare": [
            {
              "type": "enterLiveCam"
            }
          ]
        },
        {
          "id": "resolution",
          "target": "livecam-resolution",
          "livecamTab": "camera",
          "prepare": [
            {
              "type": "enterLiveCam"
            }
          ]
        },
        {
          "id": "fixes",
          "target": "livecam-fixes",
          "livecamTab": "camera",
          "prepare": [
            {
              "type": "enterLiveCam"
            }
          ]
        },
        {
          "id": "bookmarks",
          "target": "livecam-bookmarks",
          "livecamTab": "shots",
          "prepare": [
            {
              "type": "enterLiveCam"
            }
          ]
        },
        {
          "id": "path",
          "target": "livecam-path",
          "livecamTab": "shots",
          "prepare": [
            {
              "type": "enterLiveCam"
            }
          ]
        },
        {
          "id": "curve",
          "target": "livecam-curve",
          "livecamTab": "shots",
          "prepare": [
            {
              "type": "enterLiveCam"
            }
          ]
        },
        {
          "id": "motion",
          "target": "livecam-motion",
          "livecamTab": "shots",
          "prepare": [
            {
              "type": "enterLiveCam"
            }
          ]
        },
        {
          "id": "lock",
          "target": "livecam-lock",
          "livecamTab": "shots",
          "prepare": [
            {
              "type": "enterLiveCam"
            }
          ]
        },
        {
          "id": "shots",
          "target": "livecam-shots",
          "livecamTab": "shots",
          "prepare": [
            {
              "type": "enterLiveCam"
            }
          ]
        },
        {
          "id": "play",
          "target": "livecam-play",
          "livecamTab": "shots",
          "prepare": [
            {
              "type": "enterLiveCam"
            }
          ]
        },
        {
          "id": "shot",
          "target": "livecam-shutter",
          "prepare": [
            {
              "type": "enterLiveCam"
            }
          ],
          "livecamTab": "grade"
        }
      ],
      "text": {
        "zh": {
          "title": "VL2 界面快速导览",
          "summary": "带你快速认全预览、机位、镜头、推流输出、构图书签和自动运镜，上手就能拍出电影感。随时可跳过或从手册重看。",
          "howTo": [
            "看主画面取景，用下方控制台丝滑挪动镜头和调光圈。",
            "在相机页按需开启虚拟摄像头、调对焦速度或隐藏路人与 UI。",
            "摆好神仙机位就存成构图书签，一键切回不重摆。",
            "挑个运镜轨迹加拍照点，让相机自己走位出片。",
            "按下快门直接把调好色的成片送进修图区。"
          ],
          "steps": {
            "preview": {
              "title": "大屏实时预览",
              "body": "这里就是你的实时取景器，打开构图线和安全框能帮你把人物摆在黄金位置。开拍前先瞄一眼画面和连接状态是不是正常。"
            },
            "move": {
              "title": "丝滑挪动相机机位",
              "body": "用这里微调相机的位置和角度，比在游戏里手举着稳多了。轻轻推拉边看构图，如果发现点不动，先确认连接和接管状态。"
            },
            "lens": {
              "title": "焦距、虚化与明暗",
              "body": "拉焦距定远近，调光圈拍出奶油虚化，调曝光控制明暗。对好焦记得放大看一眼主角的眼睛清不清晰。"
            },
            "panel": {
              "title": "右侧拍摄百宝箱",
              "body": "对焦、画面显示、推流输出和自动运镜全收在这里。个别灰掉的选项通常需要新版插件或对应的 Avatar 参数支持。"
            },
            "shot": {
              "title": "按下快门，直接出片",
              "body": "点快门等几秒导入，开了拍后编辑还能带着实时调色直接进修图区。导览到这里就全认识啦，随时可以关闭，以后还能从手册重温。"
            },
            "print": {
              "title": "自动切 Print 模式",
              "body": "有 VRChat+ 的话，开启它就能在推流时自动切到 Print 模式。它不影响 Spout 推流，平时正常拍照不用开。"
            },
            "vcam": {
              "title": "变身虚拟摄像头",
              "body": "想把游戏画面直接喂给直播软件或视频通话？先点安装驱动（需管理员权限），再开开关就行。这里的分辨率和帧率只管视频流，不影响照片尺寸。"
            },
            "camera-focus": {
              "title": "对焦和追脸速度",
              "body": "AF 速度管焦点切换有多干脆；人脸追踪速度管跟丢后多快找下一张脸。选快档切得利索，但人多时也更容易切到旁边好友。"
            },
            "visible": {
              "title": "谁该入镜你说了算",
              "body": "想拍纯风景、清掉头顶名牌，或者藏掉路人和道具，直接在这里一键勾选。开关如果是灰的，先看连接是否正常或模型支不支持。"
            },
            "resolution": {
              "title": "照片清晰度别设岔了",
              "body": "VL2 分辨率管画面细节，最终图片多大由 VRChat 相机决定。记得在游戏里选成同一档，拍一张后看这里的提示就能确认有没有对齐。"
            },
            "fixes": {
              "title": "救场用的画面修正",
              "body": "远景莫名消失、深度滤镜穿帮，或者世界自带景深乱入？展开这里调远裁切、深度写入和清理就能救回来。平时画面正常就不用动。"
            },
            "bookmarks": {
              "title": "好机位存成构图书签",
              "body": "辛苦摆出的神仙机位别浪费，点保存就能记住位置和镜头参数。按 Ctrl+数字存，按数字键就能丝滑飞回去，随时重命名或删掉。"
            },
            "path": {
              "title": "一键玩出电影运镜",
              "body": "环绕转圈、前后推进、上下升降、左右摇摄都能自动走位，调好时长和幅度就行。选自定义路线时，记得至少存两个机位关键帧。"
            },
            "curve": {
              "title": "细调运镜快慢节奏",
              "body": "想让镜头起停更有呼吸感？打开曲线窗口就能微调速度节奏和镜头变化。自定义运镜要先存够至少两个关键帧才能编辑曲线。"
            },
            "motion": {
              "title": "操控与运镜的流畅度",
              "body": "自动档平时 30 Hz、运镜 60 Hz；操控优先全程 30 Hz；运镜优先全程 60 Hz。觉得手动转向太冲，切到操控优先会顺手很多。"
            },
            "lock": {
              "title": "开拍前锁稳相机位置",
              "body": "打开后，播运镜前会自动请求世界固定，这样你动来动去相机也不会跟着晃。模型不支持时会显示不可用，开播前先确认好构图。"
            },
            "shots": {
              "title": "运镜途中自动抓拍",
              "body": "点加号设定在第几秒自动按快门，点已有时间就能删掉。不加点就纯运镜预览；加了拍照点记得确认相机处于可拍摄状态。"
            },
            "play": {
              "title": "预览运镜并随时叫停",
              "body": "参数满意就点播放，相机真的会按路线动起来并在设定秒数自动拍照，随时可点停止。放心，本导览不会替你自动点播放。"
            }
          }
        },
        "ja": {
          "title": "VL2 画面のクイック案内",
          "summary": "プレビュー、カメラ移動、レンズ、仮想カメラ、構図ブックマーク、自動カメラワークまで一気に紹介。いつでもスキップできます。",
          "howTo": [
            "大きなプレビューで構図を見ながら、下段でカメラとレンズを操作。",
            "カメラタブで仮想カメラやフォーカス速度、写り込みを調整。",
            "お気に入りのアングルは構図ブックマークに保存して一発呼び出し。",
            "カメラワークと撮影タイミングを組んで、映画のような動きを演出。",
            "シャッターを切れば、色調整ごとそのまま現像へ進める。"
          ],
          "steps": {
            "preview": {
              "title": "大きなライブプレビュー",
              "body": "リアルタイムの映像を見ながら構図を決められます。構図線やセーフフレームを重ねて、撮影前に接続状態もさっと確認しましょう。"
            },
            "move": {
              "title": "カメラを滑らかに動かす",
              "body": "ここでカメラの位置と向きを細かく動かせます。少しずつ動かしてベストアングルを探しましょう。動かないときは接続と制御状態を確認します。"
            },
            "lens": {
              "title": "ズーム・ボケ・明るさ",
              "body": "ズームで画角を決め、絞りで背景ボケ、露出で明るさを整えます。ピントを合わせたら主役がくっきり写っているかチェックしましょう。"
            },
            "panel": {
              "title": "撮影設定のまとめパネル",
              "body": "フォーカス、写り込み、出力、カメラワークがここに集まっています。押せない項目は対応バージョンやアバター設定が必要な機能です。"
            },
            "shot": {
              "title": "シャッターでそのまま現像へ",
              "body": "シャッターを押して読み込みを待ちます。撮影後編集をオンにすれば色調整ごと現像へ進めます。ガイドはいつでも閉じられ、マニュアルから再開できます。"
            },
            "print": {
              "title": "Print モード自動切替",
              "body": "オンにすると配信開始時に自動で Print モードへ切り替わります（VRChat+ が必要）。Spout には影響しないので通常撮影ではオフで大丈夫です。"
            },
            "vcam": {
              "title": "仮想カメラとして出力",
              "body": "映像を配信ソフトや通話アプリへ送れます。管理者権限でドライバーを入れてオンにするだけ。解像度と fps は動画用で、写真サイズとは別です。"
            },
            "camera-focus": {
              "title": "フォーカスと追従の速さ",
              "body": "AF 速度はピント移動の速さ、顔追従は顔を見失った後に次の顔を探す速さです。速いほど機敏ですが、人が多いと隣のフレンドに移りやすくなります。"
            },
            "visible": {
              "title": "写すものを自在に選ぶ",
              "body": "自分、他のプレイヤー、UI やネームプレート、アイテムの表示を個別に切り替えられます。変更できない項目は接続やアバター対応を確認してください。"
            },
            "resolution": {
              "title": "写真の解像度をそろえる",
              "body": "VL2 は映像の細かさを、VRChat カメラは写真の大きさを決めます。ゲーム側も同じ設定にして、1枚撮った後のサイズ一致表示を確認しましょう。"
            },
            "fixes": {
              "title": "困ったときの画面修正",
              "body": "遠くが消える、深度シェーダーが乱れる、ワールドのボケが混ざる時に展開して調整します。普通に写っているときは触らなくて大丈夫です。"
            },
            "bookmarks": {
              "title": "神アングルをブックマーク",
              "body": "決まった構図とレンズ設定をそのまま保存できます。Ctrl+数字で保存、数字キーで滑らかに呼び出せて、名前の変更や削除も自由です。"
            },
            "path": {
              "title": "映画のようなカメラワーク",
              "body": "周回・ドリー・クレーン・パンから動きを選び、時間や距離を調整できます。カスタム軌道を作るには最低 2 つの位置キーを保存してください。"
            },
            "curve": {
              "title": "動きの緩急をカーブで調整",
              "body": "カーブ画面を開くと、カメラの加減速やレンズ変化を思い通りに整えられます。カスタム軌道は 2 つ以上キーを置いてから編集できます。"
            },
            "motion": {
              "title": "操作と動きの送信レート",
              "body": "自動は手動 30 Hz・カメラワーク 60 Hz。操作優先は常に 30 Hz、動作優先は常に 60 Hz です。手動操作が速すぎるときは操作優先が快適です。"
            },
            "lock": {
              "title": "再生前にカメラを固定",
              "body": "オンにすると再生前にワールド固定を要求し、アバターが動いてもカメラがぶれなくなります。非対応時は無効になるので、再生前に構図を確認しましょう。"
            },
            "shots": {
              "title": "動きながら自動シャッター",
              "body": "＋で撮影したい秒数を追加し、時刻クリックで削除できます。空なら移動のみ再生します。撮影点を入れたらカメラが撮れる状態か確認しておきましょう。"
            },
            "play": {
              "title": "再生して撮影、いつでも停止",
              "body": "準備ができたら再生を押すと実際にカメラが動き、設定した秒数で撮影します。必要ならすぐ停止できます。このガイドで勝手に再生はしません。"
            }
          }
        },
        "en": {
          "title": "Quick tour of the VL2 workspace",
          "summary": "Meet the live preview, camera controls, virtual cam, composition bookmarks, and motion paths—skip anytime or replay from the guide.",
          "howTo": [
            "Frame your shot in the live preview and steer the camera and lens below.",
            "Use the Camera tab for virtual cam output, focus speed, and what shows up in frame.",
            "Save favorite angles as composition bookmarks so you can jump back in one tap.",
            "Pick a motion path and add timed shots for smooth cinematic moves.",
            "Hit the shutter to bring your graded shot straight into Develop."
          ],
          "steps": {
            "preview": {
              "title": "Live big-screen preview",
              "body": "This is your live viewfinder. Turn on composition guides and safe frames to nail placement, and glance at the connection status before shooting."
            },
            "move": {
              "title": "Steer the camera smoothly",
              "body": "Nudge camera position and angle with way more steadiness than holding it in-game. Make small moves while watching the frame; if controls lock, check connection and takeover status."
            },
            "lens": {
              "title": "Zoom, bokeh, and exposure",
              "body": "Zoom sets framing, aperture shapes background blur, and exposure dials in brightness. After focusing, check that your subject's eyes look sharp."
            },
            "panel": {
              "title": "All-in-one shooting controls",
              "body": "Focus, visibility, output, and motion tools live right here. Grayed-out items usually mean a newer plugin version or matching Avatar parameter is needed."
            },
            "shot": {
              "title": "Snap and jump right into editing",
              "body": "Press the shutter and wait a moment for import. With post-capture editing on, your shot opens in Develop with live grading intact. Close this tour anytime or replay it from the guide."
            },
            "print": {
              "title": "Auto Print mode",
              "body": "When enabled, streaming automatically switches to Print mode (requires VRChat+). It doesn't affect Spout streaming, so leave it off for regular photography."
            },
            "vcam": {
              "title": "Use as a virtual camera",
              "body": "Send your live feed into streaming or video apps. Install the driver first (Windows admin approval required), then flip it on. Resolution and FPS here only affect video, not photo size."
            },
            "camera-focus": {
              "title": "Focus & face tracking speed",
              "body": "AF speed controls how snappy focus transitions feel; tracking speed sets how quickly it looks for another face after losing your target. Faster feels brisk but can jump to nearby friends."
            },
            "visible": {
              "title": "Choose what's in the shot",
              "body": "Toggle yourself, other players, UI/nameplates, and props in or out of frame. Disabled switches usually mean no active connection or missing Avatar support."
            },
            "resolution": {
              "title": "Keep photo resolution matched",
              "body": "VL2 sets image detail while VRChat's camera sets the final photo size. Match the same tier in-game, then take a test shot to check the size-match indicator here."
            },
            "fixes": {
              "title": "Quick fixes for visual glitches",
              "body": "Expand this if distant scenery vanishes, depth shaders misbehave, or world depth-of-field bleeds in. Adjust far clip, depth write, or cleaner only when you actually spot an issue."
            },
            "bookmarks": {
              "title": "Save favorite angles as bookmarks",
              "body": "Found a killer angle? Save its camera pose and lens settings here. Press Ctrl+number to save and number keys to glide right back—rename or delete slots anytime."
            },
            "path": {
              "title": "Cinematic motion paths",
              "body": "Pick orbit, dolly, crane, or pan, then dial in duration, radius, angle, or distance. For a custom path, save at least two position keyframes first."
            },
            "curve": {
              "title": "Fine-tune motion rhythm",
              "body": "Open the curve editor to ease starts and stops and choreograph lens changes. Custom paths need at least two keyframes before you can edit curves."
            },
            "motion": {
              "title": "Control & motion send rate",
              "body": "Auto runs 30 Hz manually and 60 Hz for paths; Control priority stays at 30 Hz; Motion priority runs 60 Hz throughout. If manual turning feels too twitchy, try Control priority."
            },
            "lock": {
              "title": "World-lock before rolling",
              "body": "Requests world lock before playback so the camera stays rock-steady even if your Avatar moves. Unavailable when unsupported; double-check framing before hitting Play."
            },
            "shots": {
              "title": "Auto-snap along the path",
              "body": "Click + to schedule shutter moments in seconds, or click a timestamp to remove it. Leave it empty for a pure motion preview, or make sure the camera is ready to shoot."
            },
            "play": {
              "title": "Play, watch, and stop anytime",
              "body": "Hit Play to move the camera along the path and snap at your scheduled times, and press Stop whenever you like. Don't worry—this tour won't trigger playback automatically."
            }
          }
        }
      },
      "requires": [
        "desktop"
      ]
    }
  ]
};
