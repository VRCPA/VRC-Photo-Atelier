# Comic engine integration

`types.ts` preserves the TODO-05 contract. All positions, image offsets, strokes,
and font sizes are in design page pixels. CSS pixels and device pixels are view concerns.

## Geometry (TODO-06 / TODO-08 / TODO-09)

- `computePanels(page, layout)` returns a `Map<string, Vec2[]>`. Positive-winding convex
  polygons are inset by half the gutter on every edge, including the page boundary.
  Excessive gutters are reduced per panel instead of removing the panel.
- `panelBounds(poly)` returns `{ x, y, width, height }`.
- `coverTransform(image, bounds)` returns `{ center, scale, rotation, flipX, width, height }`.
  `width` and `height` are the final image drawing dimensions. `scale` is the final
  source-pixel multiplier, including cover and the user's zoom. Rotation-aware cover
  at user `scale = 1` covers all four corners of the panel bounding rectangle.
- Assign `image.offset = clampImageOffset(image, poly)` after translating, rotating,
  resizing, or changing the panel. The function also accepts a bounds rectangle.
  It returns an offset; it does not mutate the input image. Mirroring is around the image center.
- `findSplitHandles(page, layout)` returns `{ path, start, end, dir, ratio, tilt }[]`.
  Paths contain child indices (`[]` is the root; `[1, 0]` is the second child's first child).
  Handles use the same effective split geometry as panel generation, before gutter insets.
- `splitPanel`, `removePanel`, and `setSplitParams` return new trees. Splitting keeps the
  original ID in child 0 by default and allocates a collision-free ID in child 1.
  `placement = 'before'` places the new child first, for top/left additions. Removing promotes
  the sibling subtree; removing the sole remaining panel is a no-op. The caller must
  reconcile `project.panels` with the new tree (create empty panels / remove orphan records).

For a horizontal split, `ratio` locates the line midpoint in the current polygon's
bounding height. Its endpoint height difference is `tilt * bounds.height`.
For a vertical split, the midpoint uses bounding width and the endpoint horizontal
difference is `tilt * bounds.width`. Input ratios and tilts are clamped; invalid
skinny splits progressively reduce tilt. Development builds warn when geometry
needs adjustment. Duplicate panel IDs and excessive layout depth are rejected.

## Rendering (TODO-06 / TODO-07 / TODO-09)

`renderComic(ctx, project, { scale, images, selection?, showGuides? })` is the only
page renderer. Use `comicImageKey(image)` for the image map. Library sources use
the photo ID, and uploads use their stored source key.
`selection` is `{ panelId?: string | null, color?: string }`; the UI can pass its
resolved accent color. `showGuides` and selection default off. Do not pass them to exports.

Use `resizeComicPreview(canvas, cssWidth, cssHeight, pageWidth, devicePixelRatio)`
and pass its return value as the renderer's scale. Fit the CSS dimensions to the
page's aspect ratio. `exportComicImage` renders to PNG, JPEG, or WebP and takes a
quality value for JPEG and WebP. `exportComicPng(project, images, scale)` is its
PNG wrapper. Export clamps sides to 16384 and total area to 64 Mi pixels.
`comicExportSize` exposes the effective dimensions and scale for export dialogs.

The text module is now the default renderer. A shared override can still be installed using:

```ts
const unregister = registerComicTextDrawer((ctx, item) => drawTextItem(ctx, item, options));
// On disposal: unregister();
```

A preview can alternatively supply `opts.drawTextItem`. Export uses the registered
override or the default `text/draw.ts` and awaits system fonts before drawing.
`ComicSfx.jitter?: number` is a backwards-compatible extension for deterministic
letter offsets; omitted values behave as zero.

`loadComicImages(project, photos)` returns `{ images, sizes, missingSources }`.
Library links resolve the current Develop adjustments by photo ID, including
saved sidecars loaded on demand. Apply `withComicImageSizes(project, sizes)` before
painting so that changed crops use the correct cover geometry. RAW uses the
embedded JPEG as its source. Uploads retain their encoded pixels, and temporary
object URLs are revoked after decoding. Missing sources get a hatched placeholder.

## Storage and history (TODO-06 / TODO-09)

- `saveComicImage(blob)` accepts PNG/JPEG/WebP and returns a stable `comic-blob:…` key.
  Assign this key to `PanelImage.src`; never store a temporary `blob:` URL in a project.
  `loadComicImage(key)` returns the stored `Blob`, or null.
- `saveComicProject(project, timeline?, images?)` writes the document and active
  pointer atomically, including any supplied history and imported assets. All writes
  share a recovering serial queue. Explicit saves supersede pending autosaves.
- `scheduleComicSave(project, delay = 300)` coalesces snapshots per project in windows
  of at least 300ms, including during continuous pointer drags. Await or catch its returned
  promise to surface quota/write errors. `flushComicSaves()` commits pending autosaves;
  call it when deactivating the feature and before a controlled close.
- `loadComicSession(id?)` restores the given or last active document with its
  timeline and selected revision. Old records get an initial revision from the
  saved canvas. `listComicProjects()` returns newest-first documents.
- `resolveProjectPhotos(project, photos)` returns a detached document with refreshed
  library URLs and a `missingSources` set. Missing images remain recorded for relinking.
- `jumpTo(history, index)` moves the cursor while preserving the rest of the
  timeline. A new edit from an older revision drops the redo branch. Capacity is
  100 snapshots including the current state. Commit a drag at pointerup.
- A `.vrcpacomic` archive stores the timeline. It can embed images from all revisions
  with current Develop adjustments, or save filenames as references. Reference
  imports match unique filenames in the current library and show the standard
  missing-image placeholder until the matching file is scanned or replaced.

## Verification

Run `npx electron scripts/test-comic.cjs` from the repository root. The runner creates
an isolated profile and local Vite server, tests geometry/rendering/storage/history,
then tests App module integration and writes the required TODO-02 screenshots.
Use `--engine-only` to skip App checks. The 14 delivered `COMIC_TEMPLATES` are
automatically included in the geometry tests.

## Canvas and text integration for TODO-09

### Layout editing

**Start with one panel** in the gallery and the toolbar's **New** action create a full-page
single-panel document (`collage-custom`) with layout mode enabled and the panel selected.
Selecting a panel in layout mode reveals four HeroUI + controls inside its cardinal
edges. They subdivide that panel's region toward the requested direction; top/left
place the new child before the original, bottom/right after it. The original image
stays with its ID and is clamped to the resized region; the new neighbor starts empty
and becomes selected. Other regions remain unchanged. The same four actions are always
available in the inspector, including when a panel is too small on screen for overlay
controls. Directional additions require both child panels to retain at least 48 page
pixels of width/height and 48² of area and are capped at 64 panels. Layout stays in the
existing v1 split tree, so parallel neighboring edges, global gutters, history, storage
and export use the same geometry as templates.

The production toolbar's **Adjust layout** HeroUI toggle switches from image/text editing
to divider editing. Drag a line or its center grip to resize its neighboring regions;
drag either endpoint along the split axis to change its tilt. The selected divider
highlights all affected descendant panels. Its position and tilt can also be entered
with HeroUI NumberField/Slider controls in the inspector; Center and Straighten reset
the individual parameters. Arrow keys on a focused grip/endpoint nudge by one page
pixel (Shift: ten). Escape rolls back an active drag. Completed drags create one undo
step and use the normal project autosave/export paths.

`layoutEdit.ts` converts clipped endpoint geometry using each divider's parent bounds
and constrains every affected descendant to a minimum width/height of 48 page pixels
and area of 48² (existing smaller panels may retain their original dimensions).
Image offsets are clamped when resizing. The document remains version 1; editing mode
and divider selection are view state. Page spacing, margins and border controls remain
available for every selection and apply globally.

`ComicCanvas` additionally accepts `layoutEditing`, `selectedSplitPath` and `onSplitSelect`.
`SplitHandle` includes the parent `bounds` and affected `panelIds`. Run
`npx electron scripts/test-comic-layout.cjs` for all-template constraints, native mouse
and keyboard interactions, exact numeric edits, history, persistence, PNG parity and
Chinese/Japanese/English light/dark screenshots at 1280px and compact layout at 1024px.

`ComicCanvas` takes `{ project, photos, active?, onChange, onCommit, selection?,
onSelectionChange?, onViewChange?, onRendered?, onEditPhoto?, ref? }`.
`onEditPhoto(photoId)` opens Develop from a selected panel with a library link.
`onChange(next)` applies transient drag state. `onCommit(next)` receives exactly the
completed document to pass to `push(history, next)`. Keep parent history separate
from live drag state. Selection is `null | { kind: 'panel' | 'text', id: string }`.
The component works with internal selection when the controlled prop is omitted.

Its ref exposes `fit()`, `actualSize()`, `zoomAt(clientPoint, factor)`,
`screenToPage(clientPoint)`, `pageToScreen(pagePoint)`, `getView()`, and `finishEditing()`.
Mapping points use viewport/client coordinates, while view `pan` uses local CSS pixels.
`getView().scale` is CSS pixels per page pixel; `zoom` is relative to fit. 100% means
one page pixel per CSS pixel. A new document ID resets the view to fit; deactivating
the same document retains view and selection. Pass active=false when the containing
feature panel is hidden so observers, painting, and canvas drop listeners pause.

Pointer behavior: click selects; drag translates; Shift-drag rotates; Alt-drag swaps
images. Wheel/pinch zoom the selected image around the pointer; physical Control/Meta
plus wheel zooms the view. Space-drag pans. Arrow keys nudge, Shift increases the step,
Delete clears, and Escape deselects. Input/textarea shortcuts stay local to text editing.
The parent editor owns undo/redo. The canvas flushes wheel edits before bubbling those
keys; use functional history updates and call `finishEditing()` before toolbar undo.

The task contained two meanings for double-click on an existing photo. The interaction
distinguishes them: double-click an unselected panel to replace its photo; double-click
an already-selected photo to reset cover. Shift-double-click always replaces. The
selected panel also exposes explicit replace/reset buttons. Double-click text edits
in place; blur or Ctrl/Meta+Enter commits, Escape cancels.

`PanelPicker` takes `{ open, photos, onClose, onSelect }`, and returns a complete
`PanelImage`. Selection closes immediately after decoding. Uploads use IndexedDB
stable keys. More than 500 photos uses `VirtualGrid`. Drag payload type is exported as
`COMIC_PHOTO_DRAG`; its value is a current library photo ID. Canvas drop handling also
routes recognized payloads crossing the picker's modal portal. RAW uses the existing
embedded JPEG path. Preview downsampling is independent of full-resolution export;
use `loadComicImages(project, photos)` for the latter.

`drawTextItem(ctx, item, options?)` returns `{ overflow }`. Bubble outlines use local
coordinates and stored tails use page coordinates. Fonts load with `loadComicFonts`.
`hitTestTextItem` and `textItemBounds` include transforms; text must be hit-tested in
reverse drawing order before panels. `TextTransformLayer` emits live/committed text
items with fixed-screen handles and uses the existing overlay rotation helper.
Preset factories are in `text/presets.ts` and all labels exist in three languages.

Templates expose `getTemplate`, `createComicProject`, and `renderTemplateThumb`.
IDs `p1`, `p2`, etc. follow reading order; child 0/1 and record insertion order follow
geometric left/right or top/bottom. Sort numeric panel IDs when sequentially reassigning
photos by reading order.

Run `npx electron scripts/test-comic-features.cjs` for native mouse gestures, font/layout
tests, picker performance, and screenshots for TODO-03/06/07/08. The React harness is
test-only; the production editor toolbar/inspector belongs to TODO-09. Feature shell
card/editor content remains the specified placeholder until TODO-04/TODO-09 is integrated.
