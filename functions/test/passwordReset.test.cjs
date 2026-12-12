/**
 * Reset-code checks (functions/passwordReset.js) against the Firestore emulator.
 *
 *   firebase emulators:exec --only firestore --project demo-reset \
 *     'node functions/test/passwordReset.test.cjs'
 *
 * Needs firebase-admin (functions/node_modules). The case that matters most:
 * after maxAttempts wrong codes the right code no longer works, whichever
 * endpoint the guesses went to.
 */
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const admin = require("firebase-admin");
const { createResetCodes } = require("../passwordReset");

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error("Run this under the Firestore emulator (FIRESTORE_EMULATOR_HOST is not set).");
  process.exit(2);
}

admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || "demo-reset" });
const db = admin.firestore();
const { checkResetCode, countResetFailure, maxAttempts } = createResetCodes({ db, crypto });
const hash = (c) => crypto.createHash("sha256").update(c).digest("hex");
const tokens = db.collection("password_reset_tokens");

let n = 0;
async function seed(email, code, extra = {}) {
  await tokens.doc(email).set({
    codeHash: hash(code), expiresAt: Date.now() + 15 * 60 * 1000, attempts: 0, used: false, createdAt: Date.now(), ...extra,
  });
}
async function token(email) {
  return (await tokens.doc(email).get()).data();
}
async function test(name, fn) {
  await fn();
  n += 1;
  console.log("ok", n, name);
}

(async () => {
  await test("no request: refused", async () => {
    const r = await checkResetCode("none@example.test", "123456");
    assert.equal(r.ok, false);
  });

  await test("right code without consume: accepted, still usable", async () => {
    await seed("a@example.test", "111111");
    assert.equal((await checkResetCode("a@example.test", "111111")).ok, true);
    assert.equal((await token("a@example.test")).used, false);
  });

  await test("consume: accepted once, then refused", async () => {
    await seed("b@example.test", "222222");
    assert.equal((await checkResetCode("b@example.test", "222222", { consume: true })).ok, true);
    assert.equal((await token("b@example.test")).used, true);
    assert.equal((await checkResetCode("b@example.test", "222222", { consume: true })).ok, false);
  });

  await test(`${maxAttempts} wrong codes burn the token; the right code then fails`, async () => {
    await seed("c@example.test", "333333");
    for (let i = 0; i < maxAttempts; i++) {
      const r = await checkResetCode("c@example.test", String(100000 + i));
      assert.equal(r.ok, false);
      assert.equal(r.tooMany, i === maxAttempts - 1);
    }
    const t = await token("c@example.test");
    assert.equal(t.attempts, maxAttempts);
    assert.equal(t.used, true);
    assert.equal((await checkResetCode("c@example.test", "333333", { consume: true })).ok, false);
  });

  await test("a brute force of 50 codes gets at most maxAttempts tries", async () => {
    await seed("d@example.test", "444444");
    const codes = Array.from({ length: 50 }, (_, i) => String(400000 + i));
    codes[30] = "444444";   // the right one, after the limit
    let accepted = 0;
    for (const c of codes) if ((await checkResetCode("d@example.test", c, { consume: true })).ok) accepted += 1;
    assert.equal(accepted, 0);
    assert.equal((await token("d@example.test")).attempts, maxAttempts);
  });

  await test("expired: refused", async () => {
    await seed("e@example.test", "555555", { expiresAt: Date.now() - 1000 });
    assert.equal((await checkResetCode("e@example.test", "555555")).ok, false);
  });

  await test("a failed second factor counts like a wrong code", async () => {
    await seed("f@example.test", "666666");
    for (let i = 0; i < maxAttempts; i++) await countResetFailure("f@example.test");
    assert.equal((await token("f@example.test")).used, true);
    assert.equal((await checkResetCode("f@example.test", "666666")).ok, false);
  });

  await test("two concurrent consumes: exactly one wins", async () => {
    await seed("g@example.test", "777777");
    const rs = await Promise.all([1, 2, 3].map(() => checkResetCode("g@example.test", "777777", { consume: true })));
    assert.equal(rs.filter((r) => r.ok).length, 1);
  });

  await test("a malformed stored hash never matches", async () => {
    await tokens.doc("h@example.test").set({ codeHash: "zz", expiresAt: Date.now() + 60000, attempts: 0, used: false });
    assert.equal((await checkResetCode("h@example.test", "")).ok, false);
  });

  console.log(`passwordReset: ${n}/${n} passed`);
  process.exit(0);
})().catch((e) => {
  console.error("FAIL", e);
  process.exit(1);
});
