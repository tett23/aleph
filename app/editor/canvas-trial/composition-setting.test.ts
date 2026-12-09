import { test } from "node:test";
import assert from "node:assert/strict";
import { createCompositionSetting } from "./composition-setting.ts";

const loose = { kinsoku: "loose", hanging: true } as const;
const strict = { kinsoku: "strict", hanging: false } as const;

const harness = () => {
  const options = { strict: true, hanging: false };
  const env = { composing: false, resent: 0, scroll: { top: 0, left: 0 } };
  const setting = createCompositionSetting(options, {
    composing: () => env.composing,
    resend: () => {
      env.resent++;
      env.scroll = { top: 0, left: 0 };
    },
    scroll: () => ({ ...env.scroll }),
    scrollTo: (s) => void (env.scroll = { ...s }),
  });
  return { options, env, setting };
};

test("ADR 0229 I2: the values received set strict and hanging", () => {
  const { options, env, setting } = harness();
  setting.set(loose);
  assert.deepEqual(options, { strict: false, hanging: true });
  assert.equal(env.resent, 1);
  setting.set(strict);
  assert.deepEqual(options, { strict: true, hanging: false });
  assert.equal(env.resent, 2);
});

test("ADR 0229 I2: the values received during a composition are sent when it ends", () => {
  const { options, env, setting } = harness();
  env.composing = true;
  setting.set(loose);
  assert.deepEqual(options, { strict: true, hanging: false });
  assert.equal(env.resent, 0);
  env.composing = false;
  setting.flush();
  assert.deepEqual(options, { strict: false, hanging: true });
  assert.equal(env.resent, 1);
  setting.flush();
  assert.equal(env.resent, 1);
});

test("ADR 0229 I2: the last of the values received during a composition wins", () => {
  const { options, env, setting } = harness();
  env.composing = true;
  setting.set({ kinsoku: "loose", hanging: false });
  setting.set(loose);
  env.composing = false;
  setting.flush();
  assert.deepEqual(options, { strict: false, hanging: true });
  assert.equal(env.resent, 1);
});

test("ADR 0229 I3: the same values are not sent again", () => {
  const { env, setting } = harness();
  setting.set(strict);
  assert.equal(env.resent, 0);
  setting.set(loose);
  setting.set(loose);
  assert.equal(env.resent, 1);
});

test("ADR 0229 I4: the scroll stays where it was", () => {
  const { env, setting } = harness();
  env.scroll = { top: 500, left: 0 };
  setting.set(loose);
  assert.equal(env.resent, 1);
  assert.deepEqual(env.scroll, { top: 500, left: 0 });
});
