import { describe, expect, it } from "vitest";
import { backOnScreen } from "../src/place";

describe("a window back on its screen", () => {
  const screen = { sx: 0, sy: 32, sw: 1470, sh: 924 };
  it("moves a window that sits below the screen's bottom edge (9 Nov 2026)", () => {
    expect(backOnScreen({ x: 0, y: 956, w: 1464, h: 732, ...screen })).toEqual({ left: 0, top: 32, width: 1464, height: 732 });
  });
  it("fits a window larger than the screen to its work area", () => {
    expect(backOnScreen({ x: -3000, y: 0, w: 1920, h: 1200, ...screen })).toEqual({ left: 0, top: 32, width: 1470, height: 924 });
  });
  it("leaves a window that is mostly on screen", () => {
    expect(backOnScreen({ x: 0, y: 32, w: 1470, h: 924, ...screen })).toBeNull();
    expect(backOnScreen({ x: 300, y: 400, w: 1000, h: 800, ...screen })).toBeNull();
  });
  it("does nothing with numbers that are not a window", () => {
    expect(backOnScreen({ x: 0, y: 0, w: 0, h: 0, ...screen })).toBeNull();
    expect(backOnScreen({ x: NaN, y: 0, w: 100, h: 100, ...screen })).toBeNull();
  });
});
