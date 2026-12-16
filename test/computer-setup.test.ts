import assert from "node:assert/strict";
import test from "node:test";
import { sshTarget, joinResult } from "../src/client/computer-setup.js";
import { routeOf } from "../src/client/MachinesMap.js";

test("SSH setup accepts aliases, Tailscale names and a pasted simple command", () => {
  for (const address of ["lima-default", "colima", "orb", "me@studio.tailnet.ts.net", "ubuntu@192.0.2.10"]) {
    assert.equal(sshTarget(address), address);
    assert.equal(sshTarget(` ssh  ${address} \n`), address);
  }
  for (const value of ["", "-p", "ssh -p 2200 vm", "ssh user@vm ls", "me@", "ssh://vm", "C:\\work\\vm"]) assert.equal(sshTarget(value), "");
});

test("link completion keeps the server's fix or warning and names the linked computer", () => {
  assert.equal(joinResult({ ok: false, error: "Check SSH." }, "home"), "Check SSH.");
  assert.match(joinResult({ ok: true, linked: "Studio", warn: "Restart manually." }, "home"), /Studio.*Work in.*Restart manually/);
  assert.match(joinResult({ ok: true }, "home"), /home is linked/);
});

test("the map distinguishes a relay from a direct or disconnected link", () => {
  assert.equal(routeOf("relay", true), "Friday relay");
  assert.equal(routeOf("relay", false), "Not connected");
  assert.equal(routeOf("100.64.1.2", true), "Tailscale");
});
