/**
 * Password-reset codes: checking one, and counting every wrong guess.
 *
 * P0 SECURITY (2026-11-24): only verifyResetCode used to count wrong codes;
 * completePasswordReset re-checked the code without counting, so it could be
 * called with every 6-digit code in turn. Both now go through checkResetCode,
 * which counts inside a transaction and burns the token at maxAttempts. A
 * wrong authenticator or backup code counts too (countResetFailure), and
 * completePasswordReset consumes the code in the same kind of transaction
 * before it changes the password, so two concurrent requests cannot both use
 * it.
 *
 * It lives in its own file so it can be tested against the Firestore emulator
 * without loading index.js. See test/passwordReset.test.cjs.
 */

/**
 * @param {object} deps
 * @param {object} deps.db a Firestore instance (Admin SDK)
 * @param {object} deps.crypto node:crypto
 * @param {number} [deps.maxAttempts] wrong guesses before a token is burnt
 * @return {{checkResetCode: Function, countResetFailure: Function, maxAttempts: number}}
 */
function createResetCodes({ db, crypto, maxAttempts = 5 }) {
  const tokenRef = (emailLower) => db.collection("password_reset_tokens").doc(emailLower);

  /**
   * Checks a code, counting a wrong guess.
   *
   * @param {string} emailLower the account
   * @param {string} code the code the caller sent
   * @param {{consume?: boolean}} [opts] consume: mark the code used on success
   * @return {Promise<{ok: boolean, error?: string, tooMany?: boolean}>}
   */
  async function checkResetCode(emailLower, code, { consume = false } = {}) {
    const ref = tokenRef(emailLower);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) {
        return { ok: false, error: "No password reset request found. Please request a new code." };
      }
      const t = snap.data();
      if (t.used) return { ok: false, error: "This code has already been used. Please request a new one." };
      if (Date.now() > t.expiresAt) return { ok: false, error: "Code has expired. Please request a new one." };
      const attempts = t.attempts || 0;
      if (attempts >= maxAttempts) {
        tx.update(ref, { used: true });
        return { ok: false, tooMany: true, error: "Too many failed attempts. Please request a new code." };
      }
      const given = crypto.createHash("sha256").update(String(code)).digest();
      const stored = Buffer.from(String(t.codeHash || ""), "hex");
      if (stored.length !== given.length || !crypto.timingSafeEqual(stored, given)) {
        const next = attempts + 1;
        tx.update(ref, next >= maxAttempts ? { attempts: next, used: true } : { attempts: next });
        return { ok: false, tooMany: next >= maxAttempts, error: "Invalid code. Please check and try again." };
      }
      if (consume) tx.update(ref, { used: true, usedAt: Date.now() });
      return { ok: true };
    });
  }

  /**
   * Counts a failed second factor against the token, like a wrong code.
   *
   * @param {string} emailLower the account
   * @return {Promise<void>}
   */
  async function countResetFailure(emailLower) {
    const ref = tokenRef(emailLower);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return;
      const next = (snap.data().attempts || 0) + 1;
      tx.update(ref, next >= maxAttempts ? { attempts: next, used: true } : { attempts: next });
    });
  }

  return { checkResetCode, countResetFailure, maxAttempts };
}

module.exports = { createResetCodes };
