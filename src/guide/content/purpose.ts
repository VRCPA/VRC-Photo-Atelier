import { Compass } from 'lucide-react';
import type { GuideCategoryDef } from '../types';
export const guidePurpose: GuideCategoryDef = {
  "id": "purpose",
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
      "requires": [
        "desktop"
      ]
    }
  ]
};
