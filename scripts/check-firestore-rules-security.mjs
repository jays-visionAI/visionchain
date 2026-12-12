#!/usr/bin/env node
/**
 * Behavioural checks for the account-security collections in firestore.rules,
 * against the real Firestore emulator.
 *
 *   npm i --no-save --legacy-peer-deps @firebase/rules-unit-testing
 *   npx firebase emulators:exec --only firestore --project demo-rules \
 *     'node scripts/check-firestore-rules-security.mjs'
 *
 * Why this exists. Until 2026-11-24 the catch-all let any signed-in user read
 * and write password_reset_tokens, security_totp and the rest of the list
 * below. A throwaway account could plant a reset code for any address, switch
 * off its authenticator, and take the account over through the public
 * completePasswordReset. These collections are server-only now: the Admin SDK
 * bypasses the rules, and no client code touches them.
 */
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, deleteDoc } from 'firebase/firestore';

const CLOSED = [
  'password_reset_tokens',
  'security_totp',
  'rate_limits',
  'security_rate_limits',
  'security_audit_log',
  'security_devices',
  'security_ip_history',
  'wallets_encrypted',
];

const env = await initializeTestEnvironment({
  projectId: 'demo-rules',
  firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') },
});

// Seed one document per collection, bypassing the rules.
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  for (const col of CLOSED) await setDoc(doc(db, col, 'victim@example.test'), { seeded: true });
  await setDoc(doc(db, 'some_open_collection', 'x'), { seeded: true });
});

const anon = env.unauthenticatedContext().firestore();
const user = env.authenticatedContext('attacker', { email: 'attacker@example.test', email_verified: true }).firestore();
const owner = env.authenticatedContext('victim', { email: 'victim@example.test', email_verified: true }).firestore();

let pass = 0, fail = 0;
async function check(name, p) {
  try {
    await p;
    pass += 1;
  } catch (e) {
    fail += 1;
    console.log('FAIL', name, '-', e.message.split('\n')[0]);
  }
}

for (const col of CLOSED) {
  for (const [who, db] of [['signed out', anon], ['another user', user], ['the owner', owner]]) {
    await check(`${who} cannot read ${col}`, assertFails(getDoc(doc(db, col, 'victim@example.test'))));
    await check(`${who} cannot write ${col}`, assertFails(setDoc(doc(db, col, 'victim@example.test'), { codeHash: 'x', used: false })));
    await check(`${who} cannot delete ${col}`, assertFails(deleteDoc(doc(db, col, 'victim@example.test'))));
  }
}
// The catch-all itself is unchanged for other collections.
await check('a signed-in user still reads an ordinary collection', assertSucceeds(getDoc(doc(user, 'some_open_collection', 'x'))));
await check('a signed-in user still writes an ordinary collection', assertSucceeds(setDoc(doc(user, 'some_open_collection', 'y'), { a: 1 })));

await env.cleanup();
console.log(`account-security rules: ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
