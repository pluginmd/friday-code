// The crew's faces after the pixel characters went (Arun, 2026-12-12: "can we go back to the old mascots"): a look saved as a pixel
// character is drawn as one of the round faces, each character its own colour; any other look is drawn as it always was.
import assert from "node:assert/strict";
import test from "node:test";
import { ALL_COLOURS, faceSeed, pinnedColour, teamColour } from "../src/teammate-look.js";

test("a pixel look is drawn as a round face, each its own colour; other looks are untouched", () => {
  assert.equal(faceSeed("Nova"), "Nova");
  assert.equal(faceSeed("v2:Rex~c3"), "v2:Rex~c3");
  assert.equal(faceSeed("px:tubey"), "v2:tubey~c0");
  assert.equal(faceSeed("px:boo~c5"), "v2:boo~c5", "a colour picked for it stays");
  const five = ["px:tubey", "px:boo", "px:pip", "px:gloop", "px:drop"];
  assert.equal(new Set(five.map(teamColour)).size, 5, "Arun's five mates keep five colours");
  assert.equal(teamColour("px:pip"), ALL_COLOURS[pinnedColour(faceSeed("px:pip"))!]);
});
