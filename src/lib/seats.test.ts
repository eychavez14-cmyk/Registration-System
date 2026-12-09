import { test } from "node:test";
import assert from "node:assert/strict";
import { overCapacity, seatsLeft, seatsTaken } from "./seats.ts";

const items = [{ id: "reg", label: "Regular Delegate", price: 800, capacity: 30 }, { id: "sr", label: "Senior", price: 600 }];

test("pending and confirmed hold slots, rejected give them back; no capacity = unlimited", () => {
  const taken = seatsTaken([{ fees: { reg: 20, sr: 5 }, status: "confirmed" }, { fees: { reg: 7 }, status: "pending" }, { fees: { reg: 9 }, status: "rejected" }, { fees: null, status: "pending" }]);
  assert.deepEqual(taken, { reg: 27, sr: 5 });
  assert.deepEqual(seatsLeft(items, taken), { reg: 3, sr: null });
  assert.deepEqual(seatsLeft(items, { reg: 31 }), { reg: 0, sr: null }); // never below 0 (e.g. capacity lowered later)
});

test("requests over the slots left are refused with a clear message", () => {
  assert.equal(overCapacity(items, { reg: 3, sr: 50 }, { reg: 3, sr: null }), null);
  assert.equal(overCapacity(items, { reg: 4 }, { reg: 3, sr: null }), "Only 3 Regular Delegate slots left.");
  assert.equal(overCapacity(items, { reg: 2 }, { reg: 1, sr: null }), "Only 1 Regular Delegate slot left.");
  assert.equal(overCapacity(items, { reg: 1 }, { reg: 0, sr: null }), "Regular Delegate is sold out.");
  assert.equal(overCapacity(items, { sr: 1 }, { reg: 0, sr: null }), null); // other categories still open
});
