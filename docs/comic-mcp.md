# Comic MCP tools

The comic editor exposes 21 `comic_*` tools alongside the existing photo tools. Restart the desktop app after updating, then reconnect the MCP client so it fetches the new tool list. HTTP authentication and the existing stdio bridge are unchanged.

Manage tool availability in **Settings → AI Access → MCP tools**. Photo editing and Comic panels are separate categories, with category checkboxes and individual switches. All tools are enabled by default, including when upgrading existing settings. Changes are saved immediately; disabled tools disappear from `tools/list` and cached calls are rejected. Refresh the client's tool list or reconnect if it caches tools. Comic workflows that use library photos also need the photo tool `list_photos` to be enabled.

Comic edits activate **More features → Comic Panels**, update the visible editor, autosave to IndexedDB and share the UI's undo history. Read-only discovery, state and preview tools leave the current module unchanged. Photo tools `get_preview`, `undo` and `redo` continue to target photos; use the `comic_*` equivalents for comics.

| Tools | Purpose |
| --- | --- |
| `comic_get_state` | Live project, selected item, page, panel polygons/bounds, split paths, text styles and overflow, save/history state |
| `comic_list_templates` | Template IDs, localized names, category, page sizes and layouts |
| `comic_list_fonts` | Four font presets and detected installed families; no browser permission prompt |
| `comic_create_project` | Create an undoable replacement from a template; optional name and image retention |
| `comic_set_template` | Change layout, keeping text and (by default) filling images in reading order |
| `comic_update_page` | Rename; change page dimensions, paper color, margins, gutters and border |
| `comic_set_panel_image` | Place a `photo_id` from `list_photos`, remove an image, or change its scale/offset/rotation/flip and panel fill |
| `comic_import_image` | Put base64 PNG/JPEG/WebP data into a panel as a persistent uploaded asset |
| `comic_swap_panel_images` | Swap assignments/transforms between two panels, including uploads or empty panels |
| `comic_split_panel`, `comic_merge_panel` | Split a leaf, or remove it and expand its sibling |
| `comic_update_split` | Set a divider's ratio/tilt using its 0/1 child-index path |
| `comic_add_text`, `comic_update_text` | Six bubble shapes, four SFX presets, content, typography, vertical layout, position, size, tails, strokes, shadow and jitter |
| `comic_text_layer` | Reorder, duplicate or delete text layers |
| `comic_select` | Select a panel/text item or clear selection in the UI |
| `comic_undo`, `comic_redo` | Move through comic history, including edits made manually in the UI |
| `comic_save` | Wait for local persistence of all pending edits |
| `comic_get_preview` | Bounded PNG through the shared renderer, excluding handles and guides |
| `comic_export_png` | Export via the normal save dialog/workspace flow, or browser download |

## Example workflow

1. Call `comic_list_templates` and `list_photos` to obtain stable IDs.
2. Create a project:

   ```json
   {"template_id":"yonkoma-classic","name":"A short story"}
   ```

3. Call `comic_set_panel_image` for each panel:

   ```json
   {"panel_id":"p1","photo_id":"photo.png","scale":1.5,"rotation":5,"offset":{"x":0,"y":20}}
   ```

4. Call `comic_add_text`:

   ```json
   {"preset":"thought","text":"え！？","properties":{"center":{"x":450,"y":380},"size":{"w":360,"h":440},"style":{"font":"gothic","size":48,"vertical":true}}}
   ```

5. Inspect `comic_get_preview` and `comic_get_state`. Use the returned `text_id` for `comic_update_text`; check the `overflow` field rather than assuming the text fits.
6. Export with `comic_export_png`:

   ```json
   {"filename":"story.png","scale":2,"location":"workspace"}
   ```

## Coordinates, assets and history

- Positions, image offsets, font sizes and line widths use **design page pixels**, not normalized or screen coordinates. Tool rotations and SFX skew use **degrees**; the renderer's internal radians are converted at the API boundary.
- A split path is an array of `0`/`1` indices; `[]` identifies the root. Read valid paths from `project.splits`. `direction=h` creates top/bottom children; `v` creates left/right children. Returned panel IDs determine subsequent calls.
- `comic_set_panel_image` accepts existing library IDs only. `photo_id=null` removes an image; omitting it preserves the asset and patches its transform. Scale is 1–8. Rotated cover offsets are clamped against the actual panel polygon.
- `comic_import_image` takes raw base64 without a data URL prefix; `mime_type` must match the file signature. Limit: 3 MiB decoded and 64 megapixels. Larger images can be imported through the normal UI/library. Upload keys persist across reloads and are never exposed to the MCP client.
- `comic_get_state` does not include image data URLs, source URLs or absolute paths. Uploaded image `available` is `null` because state inspection does not decode its blob; preview/export check actual asset availability. Missing-image previews report a count; export rejects missing assets.
- Bubble movement keeps the tail tip fixed by default; `move_tail=true` moves it with the body. Set `tail=null` to remove it. Text properties not applicable to the item's kind are rejected.
- Changing a template preserves text positions in page pixels. Adjust them when switching to a differently sized page. Extra images beyond the new panel count are omitted from that layout, recoverable with undo.
- Mutations share one queue with photo tools. Each document mutation is one comic undo step; pending manual drafts are committed first. History is session-local; reload restores the document and creates a new history baseline. `comic_select` and read-only calls do not add history.
- Open UI dialogs prevent mutating MCP calls, so the client cannot modify content behind a modal. State and preview remain readable.
- System fonts are device-specific, with preset fallback stacks retained. Font files are not bundled or transmitted.
- PNG output is capped by the existing side/pixel limits. Desktop `location=ask` defaults to the native save dialog; `workspace` requires an open workspace and renames on conflicts. The tool has no arbitrary output directory parameter. Web builds download instead.

## Development checks

`npx electron scripts/test-comic-mcp.cjs` starts an isolated App and authenticated HTTP MCP server, then tests discovery, editing, shared UI/history, image imports/swaps, invalid input, previews, PNG downloads, persistence and missing assets. Artifacts go to `task/screenshots/comic-mcp/`; test files and profiles stay under the workspace's `tmp/` directory.
