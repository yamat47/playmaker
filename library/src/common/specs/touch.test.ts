import { describe, expect, it, vi } from "vitest";
import { playData, player, positionOf, twoPlayersWithRoute } from "../../test-support/fixtures.js";
import { FINGER, openPlay, yd } from "../../test-support/play-driver.js";

function openWithFinger(data = twoPlayersWithRoute()) {
  return openPlay(data, { pointer: FINGER });
}

describe("Pressing with a finger", () => {
  it("selects the player beside a tap that lands on nothing", () => {
    const play = openWithFinger();

    play.click(yd(10, -3));

    expect(play.editor.getViewState().selection).toEqual({ kind: "player", id: "a" });
  });

  it("selects the nearer of two players a tap lands between", () => {
    const play = openWithFinger(playData([player("a", 10, 0), player("b", 14, 0)]));

    play.click(yd(12.4, -1));

    expect(play.editor.getViewState().selection).toEqual({ kind: "player", id: "b" });
  });

  it("selects the line beside a tap when no player is nearer", () => {
    const play = openWithFinger();

    play.click(yd(22, 6));

    expect(play.editor.getViewState().selection).toEqual({ kind: "line", id: "l" });
  });

  it("selects the player rather than its line when the tap is nearer the player", () => {
    const play = openWithFinger();

    play.click(yd(9, 1.5));

    expect(play.editor.getViewState().selection).toEqual({ kind: "player", id: "a" });
  });

  it("selects the line a tap lands on, even with a player's marker beside it", () => {
    const play = openWithFinger();

    play.click(yd(11.5, 0.6));

    expect(play.editor.getViewState().selection).toEqual({ kind: "line", id: "l" });
  });

  it("clears the selection when a tap lands farther from everything than a fingertip reaches", () => {
    const play = openWithFinger();
    play.click(yd(10, 0));

    play.click(yd(10, -6));

    expect(play.editor.getViewState().selection).toEqual({ kind: "none" });
  });

  it("leaves the player where it is when the finger rolls during a tap", () => {
    const play = openWithFinger();

    play.drag(yd(10, 0), yd(11, 0));

    expect(positionOf(play.session.getPlayData(), "a")).toEqual(yd(10, 0));
    expect(play.onChange).not.toHaveBeenCalled();
  });

  it("moves the player by as much as the finger when it is grabbed from beside", () => {
    const play = openWithFinger();

    play.drag(yd(10, -3), yd(10, 1));

    expect(positionOf(play.session.getPlayData(), "a")).toEqual(yd(10, 4));
  });

  it("moves a waypoint of the selected line when the finger presses beside its handle", () => {
    const play = openWithFinger();
    play.click(yd(25, 5));

    play.drag(yd(15, 0), yd(15, 4));

    expect(play.editor.getSelectedLine()?.waypoints).toEqual([yd(15, 6)]);
  });

  it("removes the waypoint beside a double tap", () => {
    const play = openWithFinger();
    play.click(yd(25, 5));

    play.click(yd(15, 0));
    play.click(yd(15.5, 0));
    play.editor.doubleClick(yd(15.5, 0));

    expect(play.editor.getSelectedLine()?.waypoints).toEqual([]);
  });

  it("asks for the label of the player beside a double tap", () => {
    const play = openWithFinger();
    const requested = vi.fn();
    play.editor.onDidRequestLabelEdit(requested);

    play.click(yd(10, -3));
    play.click(yd(10, -3));
    play.editor.doubleClick(yd(10, -3));

    expect(requested).toHaveBeenCalledOnce();
    expect(play.editor.getSelectedPlayer()?.id).toBe("a");
  });

  it("starts a line from the player beside a tap and leaves it open when the finger rolls", () => {
    const play = openWithFinger();

    play.editor.setTool("route");
    play.drag(yd(20, -3), yd(21, -3));

    expect(play.editor.getViewState().isDrawing).toBe(true);
    expect(play.session.getPlayData().lines).toHaveLength(1);
  });

  it("draws a straight line when the finger is dragged away from the player it pressed beside", () => {
    const play = openWithFinger();

    play.editor.setTool("route");
    play.drag(yd(20, -3), yd(30, 8));

    expect(play.editor.getSelectedLine()).toMatchObject({ startPlayerId: "b", end: yd(30, 8) });
  });

  it("places a player beside another with the add-player tool instead of grabbing that one", () => {
    const play = openWithFinger();

    play.editor.setTool("add-player");
    play.click(yd(12.5, 0));

    expect(play.session.getPlayData().players).toHaveLength(3);
    expect(positionOf(play.session.getPlayData(), "a")).toEqual(yd(10, 0));
  });
});

describe("Asking whether a press would land on empty space", () => {
  it("says it would where a fingertip reaches no player and no line", () => {
    const play = openWithFinger();

    expect(play.editor.pressesEmptySpace(yd(10, -6), FINGER)).toBe(true);
  });

  it("says it would not beside a player a finger would take, though a mouse there would", () => {
    const play = openWithFinger();

    expect(play.editor.pressesEmptySpace(yd(10, -3), FINGER)).toBe(false);
    expect(play.editor.pressesEmptySpace(yd(10, -3))).toBe(true);
  });

  it("says it would not with the add-player tool, which places a player there", () => {
    const play = openWithFinger();

    play.editor.setTool("add-player");

    expect(play.editor.pressesEmptySpace(yd(10, -6), FINGER)).toBe(false);
  });

  it("says it would not while a line is being drawn, where a press places its next point", () => {
    const play = openWithFinger();

    play.startLine(yd(20, 0));
    play.editor.pointerUp(yd(20, 0));

    expect(play.editor.pressesEmptySpace(yd(10, -6), FINGER)).toBe(false);
  });
});

describe("Pressing with a mouse", () => {
  it("clears the selection when a click lands beside a player", () => {
    const play = openPlay(twoPlayersWithRoute());
    play.click(yd(10, 0));

    play.click(yd(10, -3));

    expect(play.editor.getViewState().selection).toEqual({ kind: "none" });
  });
});
