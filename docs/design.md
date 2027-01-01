# Playmaker design

This document describes the shape of the current code and why it is that way. The requirements are in `docs/prd.md`, and the test conventions are in `.claude/rules/testing.md`.
Paths are written relative to `library/`.

## Layer split

The code uses a lightened version of VSCode's layer separation. Lower layers do not depend on upper layers.

| Layer | Location | Contents |
|---|---|---|
| common | `src/common/` | Logic that does not touch the DOM. Data, coordinates, editing, commands, export dimensions, the shapes of line decorations |
| browser | `src/browser/` | Canvas rendering, theme reading, pointer and key input, the toolbar |
| Public entry | `src/playmaker.ts` | The `Playmaker` class that wires the two layers together, `renderPlayToPng`, which wires them for one image, and re-exports of the types and values shown to the consumer |

For new logic, first consider whether it can go in common. The more decisions move into common, the thinner the browser shell can be.

browser depends on interfaces (`IPlayModel`, `IEditorController`, `ILayerRenderer`, and so on) rather than on the concrete classes of common, and goes through commands instead of writing to the Model directly. Dependencies are passed as constructor arguments. There are no decorators and no service container. Event subscriptions and DOM listeners are registered with their owner through `_register` of `Disposable` and released together by `dispose()`.

The direction of dependencies is enforced mechanically in 2 places.

- tsconfigs are split by purpose and type-checked together with `tsc -b`. `tsconfig.common.json` has only ES2022 in lib and an empty types, so writing `document` or `window` in common is a type error
- `noRestrictedImports` in `biome.jsonc` rejects imports of browser and `playmaker.ts` from common. `src/test-support/` is outside the build, so imports of it from the main code are rejected as well

| tsconfig | Target | lib and types |
|---|---|---|
| `tsconfig.base.json` | Shared compilerOptions | ES2022, no types |
| `tsconfig.common.json` | `src/common` (excluding tests) | As in base |
| `tsconfig.browser.json` | `src/browser`, `src/playmaker.ts`, `demo` | DOM, vite/client |
| `tsconfig.test.json` | Tests that run on node, and `src/test-support` | As in base |
| `tsconfig.browser-test.json` | `*.browser.test.ts` | DOM, vite/client, @vitest/browser-playwright |
| `tsconfig.tooling.json` | `vite.config.ts` | node |
| `tsconfig.build.json` | The range from which vite-plugin-dts emits type definitions | DOM, vite/client |

`tsconfig.json` only bundles the 5 configs other than the build one through references.

The common Emitter forwards listener exceptions to `console.error`. common has no type for console, so `base/event.ts` declares only `error` on `declare const console` inside the file. Declaring it globally would clash with the console of the DOM or @types/node. The option of having no default destination was not taken, because it would mean injecting an error destination into every Emitter in common.

## Data

### PlayData

`PlayData` has 4 parts: the version, the field, the players, and the lines. All types are readonly, so a consumer modifying a value it received does not affect the diagram.

```ts
interface PlayData {
  readonly version: 2;
  readonly field: { readonly zone: FieldZone; readonly losYard: number };
  readonly players: readonly Player[];
  readonly lines: readonly Line[];
}
```

Players and lines are drawn in array order, and later elements are stacked on top.

- A player has an id, a position, a shape, a label, and an optional color and fill. The fill is either outline (`outline`, the default) or solid (`solid`), and is held independently of the shape. Offense and defense and roles are told apart by this fill, and the presets omit both color and fill and draw with the defaults. The shapes are limited to 2 kinds, `circle` and `square`. Many kinds make the diagram cluttered, and both can be hit-tested with their circumscribed circle, so the hit-test does not need to branch on shape
- A line has an id, a kind (`route` / `block` / `motion`), the id of the start player, a sequence of waypoints, an end point, an interpolation (`straight` / `bezier`), and an optional color. The start is held as a player id rather than a coordinate, so moving the player moves the root of the line with it. A drag also moves the rest of the player's lines by the same distance, as one edit, so a route keeps its shape when the receiver's split changes; with Option or Alt held, the player moves alone
- Lines have no width setting; every line of a kind is drawn at the same width, and emphasis is left to color. A `thickness` that version 0.2 and earlier saved is dropped on load, without bumping `CURRENT_PLAY_DATA_VERSION`, and the line is drawn at the default width
- Players and lines with color or fill omitted are drawn with the theme color and the default fill. The first swatch in the toolbar, painted in the theme color, returns them to the omitted state. A separate "default" button sat beside a black swatch that the default theme draws the same way, which left two choices that look alike
- The player color in the toolbar is chosen from 8 swatches, the outline and solid versions of the default color and each of 3 colors. Making "solid or outline" a separate choice would mean choosing twice, so it is chosen together with the color in one step. There is no free color input. The choice is limited to the same colors as lines, whose default swatch follows the kind's theme color

### Coordinates

The vertical axis of the field is thought of in absolute yards. The own goal line is 0 and the opponent's goal line is 100. Including the end zones, the range is -10 to 110. Larger is the direction of attack, which is up on the screen.

The positions of players and lines are held relative to the LOS, not in absolute yards.

- `lateralYard` is the distance from the left sideline (0 to `FIELD_WIDTH_YARDS`)
- `downfieldYard` is the distance from the LOS. Positive is the direction of attack, negative is the backfield

Switching the zone moves the LOS to the default position for that zone (`LOS_YARD_BY_ZONE`: middle 50, opponent's RZ 85, own RZ 10). Because positions are relative to the LOS, the diagram moves with it while keeping its shape. When positions were held in absolute coordinates, a diagram drawn at midfield disappeared outside the window in the red zone.

`field.losYard` is included in the saved data, but on load it is decided again from the zone and the passed value is not used. The value is held so that the absolute positions of players can be restored from the saved data alone. An API that lets the consumer place the LOS anywhere will be considered once there is a request for it.

Both positions are limited to grid points at 0.5 yards (`GRID_STEP_YARDS`). The grid has the sideline as its origin horizontally and the LOS vertically, and `snapToGrid` moves a position to the nearest grid point. Snapping to the grid happens in 2 places: `parseFieldPosition`, the entry point for positions from outside (`setPlayData`, `replacePlayData`, `restorePlayData`, and the formation and play presets), and `clampToField` in `EditorController`, which decides positions from the pointer. These 2 are the only places that make positions from outside values; moving a player's lines along with it shifts them by the distance between two grid points, and flipping the play mirrors them across the center line, which is a grid point, so both keep them on the grid, and there is no off-grid position inside the model. Patches from the toolbar carry only the label, shape, color, and fill, and have no position. This is the mechanism for aligning rows and columns without building an operation that aligns elements to each other, and there is no way to leave the grid and place freely. When positions were held as continuous values, the only way to align them was by eye.

The field width is 53 yards (`FIELD_WIDTH_YARDS`), not the regulation 53⅓ yards. This puts the center (26.5) on a grid point so that symmetric placements can be written on the grid, and the difference is only 1 foot. The hash positions are rounded to grid points for the same reason.

The zone window is decided by `fieldZoneWindow`. The middle shows 30 yards vertically, and the red zones show from 25 yards before the goal line through the end zone. The red zone window is deeper than the actual 20 yards to keep the 20-yard line off the edge of the window, where the yard numbers would be cut off.
Positions placed by dragging or clicking are moved inside the window by `clampToZoneWindow` before snapping to the grid, so players and points are never placed where they cannot be seen. Every window edge is a grid point, so rounding after clamping does not leave the window.

`FieldGeometry` fits the window into the viewport, or shows the part of it a `FieldView` asks for: a zoom of 1 to `MAX_FIELD_ZOOM` (4) times the fitted size, and the point of the field at the center of the viewport. On a phone held upright the fitted field is 7 px to the yard, where a marker is 12 px across and the linemen stand 16 px apart; at 4 times a marker is as wide as a fingertip. The geometry moves the center it is given so that the viewport shows no more of the margin around the field than it does at the fitted size, and `viewMovedBy` works out the view after a gesture that takes one point of the field to another and scales the zoom. Both are in common because they are arithmetic on yards that the coverage gate can hold; the view itself is state of `CanvasSurface`, not of the diagram. It is not saved, not in the history, and the PNG export builds a geometry of its own without it.

### Values received from outside

All values from outside are received as `unknown` and normalized before they enter. The entry points and contracts are as follows.

| Entry point | Accepted type | Passes through |
|---|---|---|
| `new Playmaker(container, { initialData })`, `restorePlayData(raw)` | `unknown` | `migratePlayData` |
| `setPlayData(data)`, `replacePlayData(data)` | `PlayDataInput` | `migratePlayData` (even when the type matches, duplicate ids and count limits are normalized) |
| `loadFormation(formation)` | `Formation` | `normalizeFormation` |
| `exportToPng({ width })` | `ImageExportOptions` | `resolveImageExportSize` |
| `renderPlayToPng(data, { width, themeFrom })` | `PlayDataInput`, `RenderPlayToPngOptions` | `migratePlayData` for the diagram, `resolveImageExportSize` for the width |

Constructor options (`mode`, `locale`, `onChange`) are not normalized; their TypeScript types are the contract, and a value outside them is a caller bug.

`migratePlayData` does not throw. It reads the written version (treated as 0 if it is not a number), passes the data through each migration step newer than that version in order, and finally shapes it with `resolvePlayData`. Old versions, data without a version, and future versions all become `PlayData` of the current version. Only unreadable elements are dropped, and missing values are filled with defaults.

- Players whose position is not a finite number, lines whose start player does not exist, and lines whose end point cannot be read are dropped
- Players and lines without an id get an id from their array position, and for duplicate ids the second and later ones are reassigned to unused ids
- Players, lines, and waypoints per line are read only up to `MAX_PLAYERS`, `MAX_LINES`, and `MAX_WAYPOINTS_PER_LINE`. Only the first elements of the array up to the limit are examined, and unreadable elements count toward the limit. Even when a huge array or a sparse array is passed, the amount read stops at the limit

A real diagram has about 22 players and 20 lines, so the limits exist to keep rendering from stalling on broken or malicious data. The limits cannot be exceeded through editing either (see below).

Adding an optional key does not bump the version; `resolvePlayData` fills the missing value with the default (the player `fill` is an example). Removing an optional key does not bump it either; normalization drops the key (the line `thickness` is an example). When the meaning of an existing item changes, bump `CURRENT_PLAY_DATA_VERSION` by 1, add a step to `PLAY_DATA_MIGRATIONS` that converts from the previous version, and write tests for that step. A step only needs to convert the items whose meaning changes in the next version; `resolvePlayData` shapes the rest. The v1 to v2 step subtracts the zone's LOS from the v1 absolute yards to make them LOS-relative.

`Formation` writes player positions relative to the LOS. No migration is applied to custom formations written in v1 absolute yards. Players whose position cannot be read are dropped, and `loadFormation` returns false if there is not a single player that can be placed.

### Presets

Formations (`FORMATION_PRESETS`) and plays with lines drawn in (`PLAY_PRESETS`) are bundled. Both return frozen values as they are. They cannot be modified either at the type level or at runtime, so they are not copied on each hand-off.

- A formation is passed to `loadFormation` and appends players to the current diagram. Offensive and defensive formations can be layered one after another
- A play's `data` is a `PlayData` that can be passed directly to `setPlayData`, or to `replacePlayData` to apply it as an edit, accompanied by a name, offense or defense, type, personnel, and a one-line description. How to show them in a list is up to the consumer, so they carry no color
- Alignments are held in one place, `presets/alignments.ts`, and both formations and plays are built from there. The defensive line is set on the shoulders of the OL (shaded), and block end points are placed on the edge of the opponent's marker, so it is readable who covers which gap and who blocks whom. Every defensive player also gets a label

## Editing

### PlayModel

`PlayModel` (`IPlayModel`) is the only place that holds the diagram state, and it emits `onDidChange` once on every change. It has the following invariants, and rejects changes that break them by throwing.

- Player and line ids are not duplicated
- The start of a line points to an existing player. Deleting a player also deletes the lines that start from that player, and Undo restores the original order
- The numbers of players, lines, and waypoints do not exceed the limits. Changes that increase a count go through a single commit, where the limit is checked
- Deletion records carry the index used to restore the original order. When the index points outside the current order, it throws instead of clamping to the end

The state is replaced on every change, so `getSnapshot` returns it without copying. Deep copies are made only for `getData`, which hands data out, and right before notifying the consumer.

### Commands and history

All edits are expressed as `ICommand` (`apply` / `undo`). There are commands for adding, deleting, updating, and moving players, adding, deleting, and updating lines, switching the zone, loading a formation, flipping the play, and replacing the whole play.

- `apply` returns true when it changed the Model. An operation that changes nothing returns false without touching the Model, and `CommandService` does not push it onto the history. Undo never becomes a no-op step after a patch with unchanged values or a zone switch
- The previous state needed for the inverse operation is remembered by each command itself when `apply` runs. redo calls `apply` again
- Updates are passed as patches. Omitted keys keep the current value, and `null` clears the value of an optional key (color and fill). The rule lives in one place, `commands/patch.ts`
- An edit after which an id may name a different element (`reassignsIds`), which only replacing the whole play does, clears the selection when it is applied, undone, or redone: the selection is held by id, and would otherwise move to whatever element now has that id
- An edit that changes many elements at once, such as moving a player with its lines or flipping the play, computes the next diagram as a pure function (`movePlayer`, `flipPlay`), puts it in with `replaceAll`, and puts the previous diagram back on Undo. Edits are undone in reverse order, so the diagram at that point is always the one the edit produced, and the Model needs no operation per kind of bulk change

`UndoRedoService` is a linear history, and pushing a new edit discards the redo history. undo and redo take the function to run, and rearrange the history after it returns, so the history seen by a notified listener is always committed.

### EditorController

`EditorController` (`IEditorController`) knows nothing about the DOM. It receives the tool, the selection, and gestures in yard coordinates, and assembles commands. The browser input and UI call only this.

- The interface is split into reading (`IEditorScene`), gestures (`IEditorGestures`), and operations from the toolbar and the keys (`IEditorActions`). The toolbar receives `IEditorUi`, which knows nothing about gestures
- The selection is a desired id, and is not cleared when the target disappears. Existence is checked on read. "Nothing selected" is expressed as `kind: "none"`, the same as for overlays, and null and undefined are not used
- A drag or a drawing in progress is held as state in `interaction.ts` without emitting commands. `preview.ts` builds the diagram with the in-progress state layered over the committed diagram, plus the overlay, and rendering uses that. Neither the history nor `onChange` moves until the edit is committed
- The line tools are named after the line kinds (`route`, `block`, `motion`). The tool stays after a line is committed, because the lines of a play are drawn in runs, and the committed line is selected so the toolbar can adjust it before the next press starts another line. A line tool starts a line only on a press on a player; any other press works as with the select tool (a handle, a line, empty space), so the line just drawn can be adjusted without leaving the tool. At the line limit, a press on a player with a line tool does nothing
- A press acts on the first of these under the pointer (`pressTargetAt`): the end or a waypoint handle of the selected line, a player, an insert handle, a line, empty space. The add-player tool skips the handles and the lines, so a player can be placed on a line. An insert handle gives way to a player because it only offers a place for a new waypoint, while the end and the waypoints are points of the line that have to stay reachable where they overlap a player
- A press carries how precisely its position is known (`PointerPrecision`, `slackYards`): 0 for a mouse or a pen, and for a finger the yards that 20px cover at the scale the field is drawn, half the width of the target a fingertip is given on a touch screen. Where a press lands on nothing, it takes the nearest of what `pressTargetAt` would take within that reach, by the distance beyond each one's own hit area: a handle of the selected line before a player, and a player before a line, at the same distance. What the press lands on exactly still wins, so a line between two markers stays selectable, and the add-player tool reaches for nothing, so a player can be placed beside another. The slack is in yards, not in px, because the controller knows no px; browser converts it on every press, so it shrinks as the field is zoomed and a tap between two markers stops reaching once they stand a fingertip apart
- A press counts as a click until the pointer has traveled `CLICK_SLOP_YARDS` (a quarter of a yard), or half the slack of the press where that is more (10px for a finger, which rolls as it is lifted), and a drag leaves its target where it is until then. A click that trembles a little therefore does not move a handle that sits off the grid (an insert handle, or the end of a line that stops at a marker) to the nearest grid point. A double-click whose last press traveled that far is ignored: a browser reports one for a click followed by a quick drag, which must not remove the bend it moved
- A patch is compared with the current values by content, so dragging the end of a line back onto the point it already has, which reaches it from the off-grid handle at the marker's edge, records nothing
- Whether a dragged player takes its lines along follows the modifier keys of the last move, so the drop matches what was last drawn. `PointerInput` replays the last pointer position when Option (Alt) is pressed or released mid-press, so the key takes effect without moving the pointer
- The press that starts a drawing finishes a straight line when it is released where a point can go, once the pointer has traveled `CLICK_SLOP_YARDS`. Released on the start player, or after a mere tremble, it leaves the drawing open, and later presses place points on press (their releases do nothing). No first point is placed for a press on the start player, even where its grid point lies just outside the marker, nor on a grid point inside the marker, where the line would begin hidden
- The selected line shows an insert handle halfway between each pair of adjacent points (`segmentMidpoints`, on the curve for a curved line), and dragging one inserts a waypoint there. Until the pointer leaves the click slop, the line is drawn as it was, so a click on a handle never shows a bend. Where insert handles overlap, the one drawn on top is grabbed. A line at the waypoint limit shows none. Pressing a waypoint picks it, and Delete then removes that waypoint rather than the whole line; a double-click on a waypoint removes it directly. Any other press, and Undo or Redo, lets go of the picked waypoint, because the waypoints may have changed under its index
- A new player takes the shape, color, and fill of the player last styled in the toolbar, and a new line takes the curve and color of the line last styled. The whole style of that element is remembered, not each value as it was chosen. Only a change of style updates the memory, not a label edit, and Undo leaves it as it is
- The frame marks what a press at the pointer would act on, found by the same `pressTargetAt` the press uses, and carries a cursor keyword that says what the press would do. The controller keeps only the pointer position and works the mark out when the frame is read, so the mark follows a change to the diagram, the selection, or the tool while the pointer rests. A pointer event notifies a redraw only when the mark or the cursor changes, so moving within a player costs nothing. browser draws the mark and sets the cursor on the canvas
- Starting a drawing clears the selection. Left selected, the toolbar and the handles would keep pointing at another element while the line is drawn, and the toolbar shows the buttons that finish and cancel the line instead
- A change to the diagram that a drag or drawing did not commit itself (Undo, a zone switch, a load, a deletion by key) ends that drag or drawing. Their own commits clear them before running, so a drag or drawing never sees its target change, and neither the drop nor the commit checks for a vanished or moved target
- Adding a player, starting a drawing, placing a point, and loading a formation do nothing when the limit is reached. The tool checks are gathered in `isToolAvailable` in `editor.ts` and shared with the check that disables the toolbar buttons. A formation that does not fit places no player at all, and `loadFormation` returns false so the host can tell
- Notifications are bundled by `EditorNotifier`. Every public operation is wrapped in one batch, and however many times the Model, history, selection, and in-progress state change, `onDidChangeScene` and `onDidChangeViewState` are each emitted once at the end of the operation. The view state notification is emitted only when the value changes, so the toolbar is not synchronized during a drag

ids are assigned by `IdFactory`, which increases monotonically per prefix. Deleted ids are not reused, so they do not collide with elements restored by Undo.

Gesture interpretation and command assembly remain in the same class, and `editor-controller.ts` is about 800 lines. Splitting gestures into a separate class will be considered when the kinds of input grow.

### PlaySession

`PlaySession` holds the full set of parts for one diagram (Model, history, controller). `setPlayData` rebuilds the parts entirely, clears the history, and emits `onDidReset`. The option of keeping one controller and swapping only the Model was not taken, because it assumes the controller can swap its Model.

The session forwards `onDidChangeScene` and `onDidChangeViewState` of the current controller, so rendering does not need to resubscribe after a rebuild. The toolbar and pointer input hold the controller, so they reattach on `onDidReset`.

`onDidChange` passes a deep copy of the latest diagram once per committed edit. The copy is made per listener, so one listener modifying it does not affect the other listeners.

`PlaySession` and `IEditorController` are not public. Freezing a gesture-level API with compatibility guarantees has no benefit for the current consumer.

## Rendering

### Layers

`CanvasSurface` is responsible only for the canvas size, the DPR, and the timing of redraws. What to draw is left to the layers.

- A layer implements `ILayerRenderer { draw(ctx, frame) }`. `SurfaceLayers` has 4 stages: field (the field), backdrop (the grid and the hover mark, laid down only while editing), play (lines and players), and editor (selection highlights and handles overlaid only while editing). They are drawn in this order, which puts lines under players, and the hover mark under what it marks so its halo never covers a line's color
- The diagram layers (field and play) receive only `RenderFrame` (geometry, metrics, diagram, theme). The overlay (selection highlights and handles) is received only by the editor layer through `EditorRenderFrame`, so the type system makes it impossible for a diagram layer to draw the overlay
- The editing-only layers (backdrop and editor) are drawn only when decorations (the overlay and the hover mark) are passed to `setScene`. view mode does not pass them, so neither the grid, the selection highlight, nor the hover mark appears. The grid is a separate stage rather than part of play because it has to lie above the field and below lines and players, and because it must stay out of the export
- `draw` is declared as a function-typed property rather than a method. With method syntax, parameters are compared bivariantly, and putting an editor layer into an array of diagram layers would not be a type error
- Redraws are batched into one with `requestAnimationFrame`. When the size changes, the buffer is lost, so it draws immediately without waiting
- geometry is not held as state. It is computed each time from the host size and the zone, when drawing and when converting coordinates

The shapes of lines and players are decided in common, and browser only draws them. Curves convert Catmull-Rom to bezier and sample it into a polyline in yard space (`sampleLinePath`). A line that ends on another player is cut where it enters the circle the hit test uses around that player (`drawnLinePath`), just outside the drawn marker, because lines are drawn under the players and the arrowhead or the block bar would be hidden; the end point itself stays where it was placed. Rendering, hit-testing, and the end handle use this same polyline, which is kept per line and players array, since an edit replaces those rather than changing them. The arrowhead, the T of `block`, the trimming before the arrowhead (`line-decoration.ts`), and the outline of the player marker (`player-marker.ts`) are also in common and tested on node. How each line kind is drawn is in PRD 5.3.

### Theme

Colors, the UI font, and the shape of the toolbar can be overridden with the CSS variables `--playmaker-<part>-<component>`.

- The default colors are chosen from the Material Design palette. The field is drawn as white grass with only shades of gray, so that the player and line colors are the focus of the diagram. The selection color is an orange that is not in the palette, so it is not confused with line colors
- The default values of the colors drawn on the Canvas are written in only one place, `THEME_TOKENS` in `browser/theme/tokens.ts`. The variables are read with `getComputedStyle` before drawing, and a value that is empty or cannot be read as a color falls back to the default. Read values are normalized by `normalizeCssColor` so that they can be compared with the toolbar's swatches
- The toolbar's colors are decided by CSS alone, so their defaults are written once in the internal variables (`--_playmaker-ui-*`) of `styles.css`
- The toolbar's shape is the host's to match with its own controls: the divider (its outline, and the lines between its groups and between the buttons of a segment), the radius of a control, and the shadow are public variables too. Every radius in the toolbar is derived from the one variable, so a host that sets `0px` gets a square toolbar and no control keeps a rounded corner. The color swatches stay round, because they stand for the players' rings, and their rim keeps its own light color, since it is there to show a light swatch and is not one of the toolbar's lines. The root clips what it holds, so of a host's shadow only the part under the toolbar shows
- The public variables are not declared on `.playmaker-root`. Declaring them there would cancel the values the consumer sets on an ancestor element
- The browser does not notify when a CSS variable changes, so the consumer calls `refresh()` to read them again

The yard numbers and player labels are fixed to the bundled font (`src/assets/`, rebuilt with `make font`) and cannot be overridden. Canvas `ctx.font` does not interpret CSS `var()`, so the font is assembled from constants rather than variables. The font name is library-specific so that it does not collide with the fonts of the host page. The font is registered from JS with `FontFace`, not with `@font-face` in `styles.css`. This lets a PNG exported before the consumer loads the CSS still be drawn with the bundled font. The woff2 is embedded in the JS as a data URI at build time, so the consumer does not need to place a font file.

### PNG export

Export and on-screen rendering draw the diagram layers with the same `paintLayers`. Export does not go through the editing-only layers, so the grid, selection highlights, handles, and in-progress drawing shapes are not included. The toolbar is an element outside the canvas, so it is never included in the first place.

The whole export is one function, `renderSceneToPng` in `browser/rendering/export-png.ts`: it resolves the size, waits for the bundled font, draws the diagram layers on a canvas of its own, and turns that canvas into a Blob. It takes the diagram, a `ThemeReader`, and the layers, and touches no `CanvasSurface`, so it runs with nothing mounted. `CanvasSurface.exportToPngBlob` passes it the theme read from its host and its own layers, and `renderPlayToPng` passes the theme read from `options.themeFrom` and the default layers, so the two entry points draw the same image. Both callers read the theme before the font is awaited, so the colors are those at call time even if the host changes a variable while the font loads.

- When the width exceeds `MAX_EXPORT_WIDTH`, it is clamped rather than rejected. The limit is a value that fits within the canvas area limit of Safari on iOS for every zone
- It rejects when a canvas cannot be allocated, when the image cannot be turned into a PNG, and after dispose. When the font cannot be loaded, it does not reject and draws with a fallback font

## Input and built-in UI

- `PointerInput` checks the pointer button and accepts only the primary button, and cancels the in-progress operation on `pointercancel`. The canvas in edit mode gets `touch-action: none` so that drags are not taken by page scrolling, which also keeps the browser's own pinch from it.
- A touch is not passed to the controller when it lands. `PointerInput` holds it back until it has traveled 10px, which makes it a drag, or has been lifted, which makes it a tap, and only then sends the press (and for a tap the release with it). The first of two fingers that zoom would otherwise place a point of the line being drawn, or a player, before the second one lands. The 10px are the finger's click slop, so up to there the controller would have shown nothing of the drag anyway. A second finger turns the gesture into a pinch: the point of the field between the fingers follows them and the zoom follows their distance (`CanvasSurface.moveView`). A press already passed on is aborted as by `pointercancel`, which keeps a drawing and its points. What is left on the glass after one finger of a pinch is lifted does nothing until every finger is up. While the field is zoomed, one finger that drags from where a press would act on nothing (`pressesEmptySpace`, the same `pressTargetAt` with the same slack) moves the field instead of clearing the selection; at the fitted size there is nowhere to move it to and the drag is an ordinary press. A mouse and a pen press at once, as before, and have no zoom: a screen they are used on shows the whole field at a size that can be pressed (PRD 8.1)
- While a part of the field is shown, a button at the top right corner of the stage (`ZoomControl`) brings the whole of it back. Two fingers sliding together do the same, but they stop at the whole field without saying so. It is an element over the canvas, not drawn on it, and is hidden at the fitted size. Switching to view mode shows the whole field, because what zooms and what ends a zoom go away with the editing UI. Key bindings are decided by `resolveKeyAction` in `common/input/keymap.ts`. The only shortcuts are Undo and Redo, Delete and Backspace to delete the selection, Enter to commit a drawing, Esc to step back, and typing a character to edit the selected player's label. Esc backs out one level per press (the drag or drawing in progress, then the picked waypoint, then the selection, then the tool), so pressing it repeatedly always lands on the select tool with nothing selected
- The canvas takes the focus on every press, because the shortcuts are read from the element that has it. It shows no focus ring: the focus is where the keys go, not something the user chose, and a ring around the field reads as the field being selected. The toolbar's controls show theirs
- Typing a character with a player selected asks the toolbar to focus its label input during the keydown, without preventing it, so the character goes into the input. Typing in the input shows the label on the diagram as a draft, and leaving the input commits it as one edit; Enter commits and hands the keys back to the canvas, Esc drops the draft, and keys that confirm an IME conversion are left alone. The draft is held by `EditorController` apart from drags and drawings, which any change to the diagram ends, and is committed before any other edit, Undo, Redo, press on the canvas, tool switch, or mode switch, so a typed label is never lost to a button pressed while typing. The label input is not focused when a player is placed, so Delete and Undo still act on the diagram right after a placement
- Every string the toolbar carries comes from a `Messages` dictionary in `browser/i18n/`. Its buttons show pictures, so most of the strings are names: the `aria-label` assistive technology reads, and the `title` the pointer shows, which adds the shortcut where there is one. `en` is the default and `ja` is bundled; `PlaymakerOptions.locale` picks one at construction, and `Playmaker` sets `lang` on its root to the same value. Sentences whose word order differs between languages (a swatch name, a limit reason) are functions in the dictionary. Both dictionaries are a few kilobytes, so both are bundled rather than loaded on demand. There is no `setLocale`: the host knows its language at start-up, and switching means constructing again with the same data. Error messages, `console.warn`, command labels, and the preset summaries are English only and not in the dictionary, because developers read them
- The toolbar is one bar, split left and right. At the left is the palette (the select tool, the player, and the three kinds of line) with Undo and Redo: what adds to the diagram, and what takes back. At the right is what is acted on, in two parts. One acts on the play as a whole: the ball position and the flip. The other belongs to what is selected: a player's label, shape, and color, a line's kind, path, and color, and the button that deletes either. With nothing selected it is empty. While it holds something, it is laid on a tint. The line tools and the kinds of a selected line are the same three pictures, and on one surface the two parts read as one set of buttons shown twice; the tint marks the part that changes what is selected apart from the tools, which add something new. The tint is `ui-accent` mixed into `ui-surface`, so it follows the host's theme without a variable of its own. The properties sat in a panel beside the diagram before. The panel took 220px of the field's width whether or not anything was selected, and with nothing selected it was filled with hints
- The buttons show pictures and no words. A tool that places something shows that thing: a marker for the player, and for each line tool the line it draws, with the arrowhead of a route, the bar of a block, and the dashes of a motion. The pictures are paths on a 24 by 24 grid in `browser/ui/icons.ts`, drawn in the text color, so no icon font or image is loaded
- No text explains the gestures. While a line is drawn, the selection's part holds a button that finishes it and one that cancels it. They are how a first look at the screen shows that a line is open and how to close it; a double-click, Enter, and Esc stay the fast way. Finish cannot be pressed until a point is placed (`canFinishLine` in the view state): a drawing that has only its starting player is dropped by a commit, as by Cancel. Until then it has no accent fill, because the dim picture of a disabled button cannot be read on the accent. The selection's part drops the second click of a double-click, because its controls are rebuilt under the pointer: Finish gives way to the kinds of the line it finished, and the second click would turn a block into a route. Anything more is left to the host, which can hand a new user a diagram to try things on
- The toolbar is as tall with something selected as with nothing: each part has the height of one control whether or not it holds any, so the field under it does not move when a click selects a player. The tint under the selection's part reaches 4px past it as a shadow, which takes no room. From 704px of root width the toolbar is one row (46px), and its right end holds one of the two parts: the selection's while it holds something, the play's otherwise. The ball position and the flip are set for the play as a whole, rarely with something selected, and Esc or a press on empty space brings them back. Side by side the two parts do not fit under 920px with a player selected, and a host with a list or notes beside the diagram keeps the editor under that on most screens. Showing both where they fit would make the right end behave differently from one window to the next, and a second row for the selection's part, which the toolbar had under 920px before, is empty most of the time. Below 704px a selected player's part does not fit beside the tools, and the toolbar has two rows (84px) at all times, with the selection's part in the second. The switch is a container query on the root, not a wrap, because a wrap would add the second row only while something is selected. One thing follows for the host, and the README states it: a query container does not take its width from its content, so the host's container needs a width of its own. PRD 8.1 leaves the limits of the container's size to the host
- Below 480px of root width, a phone held upright, the toolbar is under the field instead of above it, where the thumb of the hand that holds the phone reaches, and its controls are 36px instead of 32px (two rows, 92px, with the same 12px between it and the field). The order of its rows turns with it: the row that changes with the selection is next to the field, and the tools with Undo and Redo are at the bottom edge, spread over the width. The upper row holds one of the two parts, as the right end of the one-row toolbar does. A selected player's part is wider than a phone (478px), so that row scrolls sideways, with the button that deletes pinned at its right end: on a phone there is no Delete key, and a button scrolled out of sight would leave no way to delete a player. A color stays a dot of 24px, since a dot as large as a control would be the largest thing in the row, and the room around it that takes the finger is 36px, with the dots 12px apart so that no two rooms overlap. Inputs have a 16px font there, because iOS zooms the page into an input with a smaller one
- The ball position is a native `select`. A select keeps the focus after a choice and jumps to the option that starts with a typed character, so a label typed next would change the zone. The focus goes back to the canvas once a zone is chosen, and before a character key reaches the select. Where a browser changes a closed select with every arrow key, the focus therefore leaves after one step; keyboard access to the toolbar is out of scope (PRD 8.3)
- The toolbar is built with vanilla DOM. The selection's part remembers the kind and id of the element being shown, and while the same element is shown it writes only the values without rebuilding the controls, so focus is not lost while typing
- When a limit is reached, the player and line tools are made unpressable, and the reason takes the place of the name in the tooltip. Buttons use `aria-disabled` rather than `disabled`, so they stay in the focus and Tab order. Setting `disabled` right after a press drops focus to the body
- The toolbar has no formation picker. Which formations to offer, and how to list them, is the host's decision; the host loads the chosen one with `loadFormation`
- The root in edit mode is a grid of three rows (toolbar, stage, and a row under the stage that is empty from 480px), with 12px between the toolbar and the diagram. The 12px are a margin of the toolbar and not a gap of the grid, which would also open before the empty row. The canvas is drawn at the size of the remaining area and does not overlap the UI. view mode builds no UI, and the stage occupies the whole root

## Public API

The consumer touches only the `Playmaker` class, the function `renderPlayToPng`, and the types and values re-exported from `playmaker.ts`. The list of members is in the README.

- `setMode` keeps the `PlaySession`, which holds the diagram and history, and attaches or detaches only the bundle of editing UI, pointer input, and key input. Switching to view cancels the in-progress operation and does not draw the selection highlight. The selection itself is kept, so switching back to edit brings the highlight back
- The input types are split in 2: `restorePlayData(raw: unknown)`, which restores a persisted value without checking its shape, and `setPlayData(data: PlayDataInput)`, which takes a diagram assembled with types. `PlayDataInput` can omit `field.losYard`. Both are loads, not edits, so they clear the history and do not emit `onDidChange`
- `replacePlayData(data: PlayDataInput)` replaces the whole diagram as an edit (`ReplacePlayCommand`, through `PlayModel.replaceAll`): the session and its history stay, Undo brings the previous diagram back, and `onDidChange` fires. A diagram equal to the current one is not an edit, so applying the same template twice adds no step for Undo. It is for applying a template to the diagram being edited. Opening a different saved play stays a load, because with an edit, Undo would bring the previous play's contents into the newly opened one and `onChange` would save them under it
- `renderPlayToPng(data: PlayDataInput, options?)` is a function beside the class, not a method, because it needs no instance: a host that publishes a playbook renders a snapshot of every changed play in one go, and constructing a `Playmaker` per play would place a container, a canvas, and a `ResizeObserver` on the page for each one only to export and dispose. The input goes through `migratePlayData` like `setPlayData`. With no root element of its own, the `--playmaker-*` variables are read from `options.themeFrom`, `document.documentElement` by default, which is where a host that themes the whole page declares them
- Changes are subscribed to with `onDidChange: Event<PlayData>`, and disposing the returned `IDisposable` unsubscribes. `options.onChange` only registers with this at construction
- Changes after dispose do nothing and do not throw. `getPlayData` and `fieldZone` return the diagram as of dispose, and `exportToPng` rejects because it cannot return a Blob. Only in development does it report this with `console.warn`. Whether it is development is decided by `process.env.NODE_ENV`, which the bundler replaces; when loaded without the replacement, it is treated as production
- `Playmaker` does not extend `Disposable` and implements `IDisposable` instead. Extending would expose internal members such as `_register` in the type definitions

## Distribution

- Published to npm as `@yamat47/playmaker` (MIT). The package root is `library/`, and `files` is only `dist/`, so build artifacts are not committed. The LICENSE and the README for npm are placed at the package root, and the same LICENSE that GitHub reads is also placed at the repository root
- The version is `version` in `library/package.json` and the git tag `vX.Y.Z`. Pushing a tag makes `release.yml` run typecheck, lint, the node tests, and build before publishing. Publishing is irreversible, so tags are put only on main commits that have passed CI. Authentication is npm trusted publishing (OIDC), with no token. It is bound to the Actions environment `release`, and the environment is declared by infra-github
- A trusted publisher can only be registered for a package that already exists in the registry, so only 0.1.0 was published with a granular access token, and after that the trusted publisher (this repository, `release.yml`, environment `release`) was registered in the package settings on npmjs.com. Only `npm publish` is allowed; `npm dist-tag` is not (the workflow does not use it). `npm stage publish` is always allowed but not used. The verification before pushing the tag is enough, and there is no value in adding another approval step
- For consumers loading from a CDN (jsDelivr), `jsdelivr` and `unpkg` make the URL without a file name return the ESM. There are no dependencies and the font is bundled in the JS, so 2 URLs from the CDN, the JS and the CSS, are enough
- The output is ESM only. The consumer goes through a bundler, so CJS is not needed, and emitting CJS as well would hand ESM types to a consumer who uses require, making the types and the actual code diverge
- The CSS is loaded separately as `@yamat47/playmaker/styles.css`. `sideEffects` specifies only the CSS
- Type definitions are emitted by vite-plugin-dts and bundled by api-extractor into a single file, `dist/playmaker.d.ts`. The build-only `tsconfig.build.json` is used to fix the root at `src`


## Toolchain

### Development environment and CI

Node and pnpm are not installed on the host; they run inside a Docker container. The entry point for commands is the `Makefile`, and the procedures are in `CLAUDE.md`. In the cloud version of Claude Code, a SessionStart hook sets up the environment instead of Docker (this is also in `CLAUDE.md`).

CI (`.github/workflows/ci.yml`) runs 2 jobs side by side: `verify`, with type checking, lint, tests, and build, and `browser-test`, which runs the browser tests in Chromium. CI runs directly on the runner, because the pnpm store cache of setup-node is faster than running in the container.

Actions are pinned by SHA as a rule, but `yamat47/github-toolkit`, which the author maintains, follows `@main`. SHA pinning of upstream actions and updates through Dependabot are done on the toolkit side. Changes to the toolkit's main enter from the next CI run without going through review, so this exception holds only while the author maintains the toolkit.

### tsconfig

The enabled checks are in `tsconfig.base.json`. `module` is `preserve` because the bundler produces the output. In line with `erasableSyntaxOnly`, Biome's `noParameterProperties` also forbids constructor parameter properties.

`noPropertyAccessFromIndexSignature` is not adopted. Index signature types appear only at the normalization boundary, where values from outside are narrowed to `Record<string, unknown>` with `isRecord`. The values read there are `unknown` and go through a type guard as soon as they are read, so forcing bracket notation finds no errors. Biome's `useLiteralKeys` also suggests changing bracket notation to dot notation. This will be reconsidered if index signatures with typed values come into use outside the boundary.

### Biome

Lint and format are done with Biome, with `recommended` and `--error-on-warnings` so that warnings also fail CI.

- `useImportType` is turned off. tsc finds imports used only as types that lack `type` through `verbatimModuleSyntax`, so the same report would come from 2 places
- Promise handling and switch exhaustiveness are checked with Biome's nursery rules `noFloatingPromises`, `noMisusedPromises`, and `useExhaustiveSwitchCases`, without adding typescript-eslint. This keeps the lint tooling to one tool. Nursery rules may change their names or behavior with Biome updates. When they move to the stable group, move the configuration there. If false positives or misses make them unusable, switch to the type-aware rules of typescript-eslint

### TypeScript 7 workaround

TypeScript 7.0 is a native implementation, and the `typescript` package no longer bundles the JS API (`ts.createProgram` and so on) and `lib.*.d.ts`. Type checking (`tsc -b`) works on TS 7, but generating type definitions needs the JS API.

- vite-plugin-dts (unplugin-dts) reads from the official TypeScript compatibility package `@typescript/typescript6` when `typescript` has no JS API. That is why `@typescript/typescript6` is in devDependencies
- When api-extractor bundles the type definitions, unplugin-dts passes the location of the `typescript` package as the lib location. TS 7 has no `lib.*.d.ts` and cannot resolve `Omit` and the like, so `bundleTypes.invokeOptions.typescriptCompilerFolder` in `vite.config.ts` points it to `@typescript/old` (the typescript@6 that `@typescript/typescript6` depends on)

Two options were rejected. Replacing unplugin-dts's `typescript` with 6 through pnpm overrides removes the compatibility package and the workaround, but the workaround becomes hidden in the pnpm configuration and hard to find. The npm alias from the TS 7.0 announcement (making `typescript` point to `@typescript/typescript6`) makes the name `typescript` disagree with the TS 7 used for type checking, and the compatibility package has no `lib.*.d.ts` either, so the same workaround is needed.

Once unplugin-dts supports the TS 7.1 and later API and the `typescript` package alone can generate and bundle type definitions, remove the `typescriptCompilerFolder` setting and `@typescript/typescript6`.

Editor type checking is changed for the same reason. The TS 7 `typescript` package does not bundle tsserver, so the Dev Container installs the `TypeScriptTeam.native-preview` extension and uses tsgo through `typescript.experimental.useTsgo`. Once VS Code's built-in TypeScript extension uses the TS 7 language server by default, remove the extension and the `useTsgo` setting.

## Testing

Locations, writing style, and the coverage gate are in `.claude/rules/testing.md`. Editing behavior is verified by specification tests with `PlaySession` and `IEditorController` as the boundary, so changing the internal split does not require rewriting the tests. Moving decisions into common is also for running these tests and the coverage gate without the DOM.

## What the library does not have

As stated in PRD 4.1, ease of embedding comes first and richness of expression is narrowed. The following are deliberately not included.

- Visual refinement that matches tactical notation (wavy motion lines, arrowheads per route type). Final visual adjustments resume after trying the library in the commercial software
- UI frameworks, external drawing libraries, Shadow DOM, DI containers. Dependencies are limited to manual constructor injection
- Drawing the LOS, zoom and pan with a mouse or keys, multi-select, copy and paste (PRD 8.1)
