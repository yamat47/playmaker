import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import {
  CURRENT_PLAY_DATA_VERSION,
  type PlayData,
  type PlayDataInput,
  Playmaker,
  type PlaymakerOptions,
  renderPlayToPng,
} from "./playmaker.js";
import { must } from "./test-support/must.js";

// A width at which the toolbar's three parts do not fit in one row, so the selection's part takes
// the place of the ball position and the flip while it holds something. Tall enough to leave room
// for players on the canvas under the toolbar.
const CONTAINER_WIDTH = 800;
const CONTAINER_HEIGHT = 600;

// Positions from the top-left corner of the canvas. Both fall inside the zone's window.
const SPOT = { x: 300, y: 250 };
const OTHER_SPOT = { x: 300, y: 120 };

const mounted: { container: HTMLElement; playmaker: Playmaker }[] = [];

afterEach(() => {
  for (const { container, playmaker } of mounted.splice(0)) {
    playmaker.dispose();
    container.remove();
  }
});

function mount(options?: PlaymakerOptions): { container: HTMLElement; playmaker: Playmaker } {
  const container = document.createElement("div");
  container.style.width = `${CONTAINER_WIDTH}px`;
  container.style.height = `${CONTAINER_HEIGHT}px`;
  document.body.appendChild(container);
  const playmaker = new Playmaker(container, options);
  const entry = { container, playmaker };
  mounted.push(entry);
  return entry;
}

function canvasIn(container: HTMLElement): HTMLCanvasElement {
  return must(container.querySelector("canvas"));
}

function button(name: string) {
  return page.getByRole("button", { name, exact: true });
}

/** Clicks SPOT on the canvas with the Player tool, placing one player. */
async function addPlayerAtSpot(container: HTMLElement): Promise<void> {
  await button("Player").click();
  await userEvent.click(canvasIn(container), { position: SPOT });
}

describe("Placed elements", () => {
  it("places the canvas and the toolbar in the container in edit mode", () => {
    const { container } = mount();

    expect(container.querySelector("canvas")).not.toBeNull();
    expect(container.querySelector(".playmaker-toolbar")).not.toBeNull();
    expect(container.querySelector(".playmaker-root")).toHaveAttribute("lang", "en");
  });

  it("places only the canvas in view mode, without the toolbar", () => {
    const { container } = mount({ mode: "view" });

    expect(container.querySelector("canvas")).not.toBeNull();
    expect(container.querySelector(".playmaker-toolbar")).toBeNull();
  });

  it("sizes the canvas drawing buffer to the displayed size times the DPR", async () => {
    const { container } = mount();
    const canvas = canvasIn(container);

    await expect
      .poll(() => canvas.width)
      .toBe(Math.round(canvas.clientWidth * window.devicePixelRatio));
    expect(canvas.height).toBe(Math.round(canvas.clientHeight * window.devicePixelRatio));
  });

  it("removes every element placed in the container on dispose", () => {
    const { container, playmaker } = mount();

    playmaker.dispose();

    expect(container.childElementCount).toBe(0);
  });
});

describe("Pointer editing", () => {
  it("adds one player and calls onChange once when the canvas is clicked with Player", async () => {
    const onChange = vi.fn<(data: PlayData) => void>();
    const { container } = mount({ onChange });

    await addPlayerAtSpot(container);

    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.lastCall?.[0].players).toHaveLength(1);
  });

  it("moves the player downfield when it is dragged up the canvas and released", async () => {
    const { container, playmaker } = mount();
    await addPlayerAtSpot(container);
    await button("Select").click();
    const before = must(playmaker.getPlayData().players[0]).position.downfieldYard;

    const canvas = canvasIn(container);
    await userEvent.dragAndDrop(canvas, canvas, {
      sourcePosition: SPOT,
      targetPosition: OTHER_SPOT,
    });

    expect(must(playmaker.getPlayData().players[0]).position.downfieldYard).toBeGreaterThan(before);
  });

  it("adds one line when Route starts at a player and ends with a double-click", async () => {
    const { container, playmaker } = mount();
    await addPlayerAtSpot(container);
    const canvas = canvasIn(container);

    await button("Route").click();
    await userEvent.click(canvas, { position: SPOT });
    await userEvent.dblClick(canvas, { position: OTHER_SPOT });

    expect(playmaker.getPlayData().lines).toHaveLength(1);
  });

  it("shows on the canvas cursor that a player under the pointer can be grabbed", async () => {
    const { container } = mount();
    await addPlayerAtSpot(container);
    const canvas = canvasIn(container);

    await userEvent.hover(canvas, { position: OTHER_SPOT });
    await userEvent.hover(canvas, { position: SPOT });

    expect(canvas.style.cursor).toBe("grab");
  });

  it("adds no player on a canvas click after switching to view mode", async () => {
    const { container, playmaker } = mount();
    await button("Player").click();

    playmaker.setMode("view");
    await userEvent.click(canvasIn(container), { position: SPOT });

    expect(playmaker.getPlayData().players).toEqual([]);
  });
});

describe("Keyboard", () => {
  it("undoes the last edit when Ctrl+Z is pressed after a click on the canvas", async () => {
    const { container, playmaker } = mount();
    await addPlayerAtSpot(container);

    await userEvent.keyboard("{Control>}z{/Control}");

    expect(playmaker.getPlayData().players).toEqual([]);
  });

  it("deletes the selected player when Delete is pressed after a click on the canvas", async () => {
    const { container, playmaker } = mount();
    await addPlayerAtSpot(container);

    await userEvent.keyboard("{Delete}");

    expect(playmaker.getPlayData().players).toEqual([]);
  });

  it("finishes the line with Enter after Undo is clicked mid-drawing", async () => {
    const { container, playmaker } = mount();
    await addPlayerAtSpot(container);
    const canvas = canvasIn(container);
    await button("Route").click();
    await userEvent.click(canvas, { position: SPOT });
    await userEvent.click(canvas, { position: { x: 360, y: 200 } });
    await userEvent.click(canvas, { position: OTHER_SPOT });

    await button("Undo").click();
    await userEvent.keyboard("{Enter}");

    expect(playmaker.getPlayData().lines).toHaveLength(1);
    expect(must(playmaker.getPlayData().lines[0]).waypoints).toEqual([]);
  });

  it("undoes the last edit with Ctrl+Z right after a toolbar button is pressed", async () => {
    const { container, playmaker } = mount();
    await addPlayerAtSpot(container);

    await button("Select").click();
    await userEvent.keyboard("{Control>}z{/Control}");

    expect(playmaker.getPlayData().players).toEqual([]);
  });
});

describe("Toolbar", () => {
  it("switches the field zone when a ball position is chosen, and hands the keys back to the canvas", async () => {
    const { container, playmaker } = mount();

    await page.getByRole("combobox", { name: "Ball position" }).selectOptions("Own red zone");

    expect(playmaker.fieldZone).toBe("own-redzone");
    expect(document.activeElement).toBe(canvasIn(container));
  });

  it("mirrors the play when Flip left and right is pressed", async () => {
    const { container, playmaker } = mount();
    await addPlayerAtSpot(container);
    const before = must(playmaker.getPlayData().players[0]).position.lateralYard;
    // The placed player is selected, and its controls stand where the flip is.
    await userEvent.keyboard("{Escape}");

    await button("Flip left and right").click();

    expect(must(playmaker.getPlayData().players[0]).position.lateralYard).toBe(53 - before);
  });

  it("finishes the line being drawn as the kind it was drawn in when Finish the line is double-clicked", async () => {
    const { container, playmaker } = mount();
    await addPlayerAtSpot(container);
    const canvas = canvasIn(container);
    await button("Block").click();
    await userEvent.click(canvas, { position: SPOT });
    await userEvent.click(canvas, { position: OTHER_SPOT });

    // The second click lands on what took the button's place, the kinds of the finished line.
    await userEvent.dblClick(button("Finish the line"));

    expect(playmaker.getPlayData().lines.map((line) => line.kind)).toEqual(["block"]);
  });

  it("keeps the canvas where it was when a selection brings its controls to the toolbar", async () => {
    const { container } = mount();
    const canvas = canvasIn(container);
    const before = canvas.getBoundingClientRect().toJSON();

    await addPlayerAtSpot(container);

    await expect.element(page.getByRole("textbox", { name: "Label" })).toBeVisible();
    expect(canvas.getBoundingClientRect().toJSON()).toEqual(before);
  });
});

describe("Controls of the selection", () => {
  it("takes the typed label right after a player is placed, and Enter applies it", async () => {
    const { container, playmaker } = mount();
    await addPlayerAtSpot(container);

    await userEvent.keyboard("QB{Enter}");

    expect(must(playmaker.getPlayData().players[0]).label).toBe("QB");
    expect(document.activeElement).toBe(canvasIn(container));
  });

  it("keeps a label still being typed when Square is pressed", async () => {
    const { container, playmaker } = mount();
    await addPlayerAtSpot(container);

    await userEvent.keyboard("QB");
    await button("Square").click();

    expect(playmaker.getPlayData().players[0]).toMatchObject({ label: "QB", shape: "square" });
  });

  it("keeps focus on the next control when the label is committed with Tab", async () => {
    const { container } = mount();
    await addPlayerAtSpot(container);

    await page.getByRole("textbox", { name: "Label" }).fill("QB");
    await userEvent.tab();

    expect(document.activeElement).toBe(button("Circle").element());
  });

  it("sets the swatch color set on an ancestor after refresh", async () => {
    const { container, playmaker } = mount();
    await addPlayerAtSpot(container);
    container.style.setProperty("--playmaker-swatch-2", "#b71c1c");
    playmaker.refresh();

    await page.getByRole("button", { name: "Red solid" }).click();

    expect(playmaker.getPlayData().players[0]).toMatchObject({ color: "#b71c1c", fill: "solid" });
  });
});

describe("Locale", () => {
  it("shows the toolbar in Japanese and marks the root as Japanese when the locale is ja", () => {
    const { container } = mount({ locale: "ja" });

    expect(container.querySelector(".playmaker-root")).toHaveAttribute("lang", "ja");
    expect(button("選手").element()).toBeInTheDocument();
  });
});

describe("Reload", () => {
  it("still edits with the toolbar and pointer after a reload with setPlayData", async () => {
    const { container, playmaker } = mount();

    playmaker.setPlayData(playmaker.getPlayData());
    await addPlayerAtSpot(container);

    expect(playmaker.getPlayData().players).toHaveLength(1);
  });

  it("moves focus to the canvas when a reload happens while the toolbar has focus", () => {
    const { container, playmaker } = mount();
    button("Select").element().focus();

    playmaker.setPlayData(playmaker.getPlayData());

    expect(document.activeElement).toBe(canvasIn(container));
  });
});

describe("PNG export", () => {
  it("renders from renderPlayToPng alone the PNG that exportToPng renders at the same width", async () => {
    const play: PlayDataInput = {
      version: CURRENT_PLAY_DATA_VERSION,
      field: { zone: "middle" },
      players: [
        {
          id: "qb",
          position: { lateralYard: 26.5, downfieldYard: -5 },
          shape: "circle",
          label: "QB",
        },
      ],
      lines: [],
    };

    const alone = await renderPlayToPng(play, { width: 400 });
    const { playmaker } = mount();
    playmaker.setPlayData(play);
    const fromEditor = await playmaker.exportToPng({ width: 400 });

    const image = await createImageBitmap(alone);
    expect(alone.type).toBe("image/png");
    // The middle zone window is 53 yards wide and 30 yards long, so the height follows that ratio.
    expect([image.width, image.height]).toEqual([400, 226]);
    expect(new Uint8Array(await alone.arrayBuffer())).toEqual(
      new Uint8Array(await fromEditor.arrayBuffer()),
    );
  });
});
