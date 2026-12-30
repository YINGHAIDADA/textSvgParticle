import assert from "node:assert/strict";
import { test } from "node:test";
import { HALF_DEPTH, HALF_WIDTH, MOLDS, SandBed } from "../experiments/sand-table/sand.ts";

const center = { x: 0, z: 0 };
const sum = bed => bed.heights.reduce((total, h) => total + h, bed.charge + bed.shovelLoad);
const within = (value, wanted, tolerance = 0.015) => assert.ok(Math.abs(value - wanted) < tolerance, `${value} should be near ${wanted}`);
const relax = (bed, count) => { for (let i = 0; i < count; i++) bed.relax(); };
const fill = (bed, mold) => {
  for (let i = 0; i < 17 && bed.freeSpace(mold) > 0.001; i++) {
    bed.scoop({ x: -4 + (i % 5) * 0.72, z: -2 + Math.floor(i / 5) * 0.72 }, 0.64);
    bed.fillBucket(mold);
  }
};

test("a stick carves a furrow with a berm, even at the edge, without losing sand", () => {
  const bed = new SandBed();
  bed.reset();
  const initial = sum(bed);
  const before = bed.sample(center);
  bed.groove(center, 0.25, { x: 1, z: 0 });
  assert.ok(bed.sample(center) < before - 0.10);
  assert.ok(bed.sample({ x: 0, z: 0.36 }) > before);
  for (const x of [-HALF_WIDTH, HALF_WIDTH]) {
    for (const z of [-HALF_DEPTH, HALF_DEPTH]) bed.groove({ x, z }, 0.24, { x: 1, z: 0 });
  }
  relax(bed, 25);
  within(sum(bed), initial);
  assert.ok(Math.min(...bed.heights) >= 0);
});

test("shovel, either bucket mold, and smashing all keep the same amount of sand", () => {
  const bed = new SandBed();
  const initial = sum(bed);
  for (const mold of Object.keys(MOLDS)) {
    bed.reset();
    assert.ok(!bed.cast(center, mold));
    fill(bed, mold);
    within(bed.charge, MOLDS[mold].capacity);
    assert.ok(bed.shovelLoad > 0);
    assert.equal(bed.fillBucket(mold), 0);
    assert.ok(!bed.cast({ x: HALF_WIDTH, z: 0 }, mold));
    within(sum(bed), initial);
    const flat = bed.sample(center);
    assert.ok(bed.cast(center, mold));
    assert.equal(bed.charge, 0);
    relax(bed, 50);
    assert.ok(Math.max(...bed.heights) > flat + 0.45);
    const peak = Math.max(...bed.heights);
    bed.smash(center, 0.79);
    relax(bed, 100);
    assert.ok(Math.max(...bed.heights) < peak - 0.15);
    within(sum(bed), initial);
    assert.ok(Math.min(...bed.heights) >= 0);
  }
});

test("a partially filled bucket creates a shorter mold; dry loose sand slumps more", () => {
  function form(moisture, full) {
    const bed = new SandBed();
    bed.reset();
    bed.moisture = moisture;
    if (full) fill(bed, "tower");
    else {
      bed.scoop({ x: -2, z: 0 }, 0.64);
      bed.fillBucket("tower");
    }
    assert.ok(bed.cast(center, "tower"));
    relax(bed, 160);
    return { peak: Math.max(...bed.heights), spill: bed.sample({ x: 0.9, z: 0 }) };
  }
  const packed = form(0.9, true);
  const dry = form(0.06, true);
  assert.ok(packed.peak > form(0.9, false).peak + 0.3);
  assert.ok(packed.peak > dry.peak + 0.07);
  assert.ok(dry.spill > packed.spill + 0.025);
});

test("scooping leaves sand on the shovel until it is dumped or transferred into the bucket", () => {
  const bed = new SandBed();
  bed.reset();
  const initial = sum(bed);
  const gathered = bed.scoop(center, 0.66);
  assert.ok(gathered > 10);
  assert.equal(bed.charge, 0);
  assert.equal(bed.shovelLoad, gathered);
  assert.equal(bed.scoop({ x: 2, z: 0 }, 0.66), 0);
  assert.equal(bed.unloadShovel({ x: 99, z: 99 }), 0);
  assert.equal(bed.shovelLoad, gathered);
  assert.equal(bed.unloadShovel({ x: HALF_WIDTH, z: HALF_DEPTH }), gathered);
  assert.equal(bed.shovelLoad, 0);
  within(sum(bed), initial);
  fill(bed, "tower");
  assert.ok(bed.shovelLoad > 0);
  const remainder = bed.shovelLoad;
  assert.equal(bed.fillBucket("fort"), 0);
  assert.equal(bed.shovelLoad, remainder);
  assert.ok(bed.cast({ x: 1.8, z: 1.2 }, "fort"));
  assert.equal(bed.fillBucket("tower"), remainder);
  assert.equal(bed.shovelLoad, 0);
  within(sum(bed), initial);
});
