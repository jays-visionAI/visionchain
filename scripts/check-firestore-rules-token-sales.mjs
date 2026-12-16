#!/usr/bin/env node
/**
 * Behavioural checks for token_sales in firestore.rules, against the real
 * Firestore emulator.
 *
 *   npm i --no-save --legacy-peer-deps @firebase/rules-unit-testing
 *   npx firebase emulators:exec --only firestore --project demo-rules \
 *     'node scripts/check-firestore-rules-token-sales.mjs'
 *
 * Why this exists. Until 2026-12-12 token_sales fell to the catch-all: any
 * signed-in user (sign-up is open) could read every investor's allocation,
 * rewrite amountToken, partnerCode or the vesting terms, or delete a record.
 * Now an admin (the `admin` claim) does everything, and an investor may only
 * read their own record and move its status / record the wallet they made,
 * which is all the browser does (userRegister, activateAccountWithToken,
 * updateWalletStatus in services/firebaseService.ts).
 */
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, limit } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-rules',
  firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') },
});

const SALE = {
  email: 'investor@example.test', partnerCode: 'P1', amountToken: 100000, status: 'Pending',
  walletAddress: null, unlockRatio: 10, vestingPeriod: 12, date: '2026-03-01',
};
async function seed() {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'token_sales', 'investor@example.test'), SALE);
    await setDoc(doc(db, 'token_sales', 'other@example.test'), { ...SALE, email: 'other@example.test' });
  });
}
await seed();

const anon = env.unauthenticatedContext().firestore();
const stranger = env.authenticatedContext('s', { email: 'stranger@example.test' }).firestore();
const investor = env.authenticatedContext('i', { email: 'investor@example.test' }).firestore();
const investorMixedCase = env.authenticatedContext('i2', { email: 'Investor@Example.test' }).firestore();
const claimAdmin = env.authenticatedContext('a', { email: 'boss@example.test', admin: true, firebase: { sign_in_provider: 'password', sign_in_second_factor: 'totp' } }).firestore();
// The same claim from a sign-in that skipped the authenticator-app step.
const claimAdminNo2fa = env.authenticatedContext('a', { email: 'boss@example.test', admin: true, firebase: { sign_in_provider: 'password' } }).firestore();
const listedNoClaim = env.authenticatedContext('l', { email: 'listed@example.test' }).firestore(); // an address with no claim

const mine = (db) => doc(db, 'token_sales', 'investor@example.test');
const theirs = (db) => doc(db, 'token_sales', 'other@example.test');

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

// Outsiders: nothing.
for (const [who, db] of [['signed out', anon], ['a stranger', stranger], ['a formerly listed address without the claim', listedNoClaim]]) {
  await check(`${who} cannot read an investor's record`, assertFails(getDoc(mine(db))));
  await check(`${who} cannot list token_sales`, assertFails(getDocs(query(collection(db, 'token_sales'), limit(5)))));
  await check(`${who} cannot change amountToken`, assertFails(updateDoc(mine(db), { amountToken: 999999999 })));
  await check(`${who} cannot create a record`, assertFails(setDoc(doc(db, 'token_sales', 'stranger@example.test'), { ...SALE, email: 'stranger@example.test' })));
  await check(`${who} cannot delete a record`, assertFails(deleteDoc(mine(db))));
}

// The investor: own record, status + wallet only.
await check('investor reads own record', assertSucceeds(getDoc(mine(investor))));
await check('investor reads own record with a mixed-case token email', assertSucceeds(getDoc(mine(investorMixedCase))));
await check('investor reads a missing own record (getUserData on a non-investor)', assertSucceeds(getDoc(doc(investor, 'token_sales', 'INVESTOR@example.test'))));
await check("investor cannot read another investor's record", assertFails(getDoc(theirs(investor))));
await check('investor cannot list token_sales', assertFails(getDocs(query(collection(investor, 'token_sales'), limit(5)))));
await check('investor marks own record Registered (userRegister / activateAccountWithToken)', assertSucceeds(updateDoc(mine(investor), { status: 'Registered' })));
await check('investor records own wallet (updateWalletStatus)', assertSucceeds(setDoc(mine(investor), { walletAddress: '0x' + 'a'.repeat(40), status: 'WalletCreated' }, { merge: true })));
await check('investor records the testnet distribution (updateWalletStatus)', assertSucceeds(setDoc(mine(investor), { testnetDistributed: true, distributedAmount: 10000, distributedAt: '2026-12-12T00:00:00Z' }, { merge: true })));
await check('investor cannot raise own amountToken', assertFails(updateDoc(mine(investor), { amountToken: 999999999 })));
await check('investor cannot change own partnerCode', assertFails(updateDoc(mine(investor), { partnerCode: 'P9' })));
await check('investor cannot change own vesting terms', assertFails(updateDoc(mine(investor), { unlockRatio: 100, vestingPeriod: 0 })));
await check('investor cannot set an admin-only status', assertFails(updateDoc(mine(investor), { status: 'VestingDeployed' })));
await check('investor cannot sneak amountToken in beside a status change', assertFails(updateDoc(mine(investor), { status: 'Registered', amountToken: 1 })));
await check('investor cannot delete own record', assertFails(deleteDoc(mine(investor))));
await check('investor cannot create a record for themselves', assertFails(setDoc(doc(investor, 'token_sales', 'investor2@example.test'), SALE)));
await check("investor cannot write another investor's record", assertFails(updateDoc(theirs(investor), { status: 'Registered' })));

// Admin (claim): everything the console does.
await check('claim admin lists token_sales (getTokenSaleParticipants)', assertSucceeds(getDocs(query(collection(claimAdmin, 'token_sales'), limit(500)))));
await check('claim admin uploads a new record (uploadTokenSaleData)', assertSucceeds(setDoc(doc(claimAdmin, 'token_sales', 'new@example.test'), { ...SALE, email: 'new@example.test' }, { merge: true })));
await check('claim admin changes an amount', assertSucceeds(updateDoc(theirs(claimAdmin), { amountToken: 200000 })));
await check('claim admin records a vesting deploy (deployVestingStatus)', assertSucceeds(setDoc(theirs(claimAdmin), { vestingTx: '0x1', status: 'VestingDeployed' }, { merge: true })));
await check('claim admin deletes a record', assertSucceeds(deleteDoc(doc(claimAdmin, 'token_sales', 'new@example.test'))));
await check('claim admin without the 2FA step cannot list token_sales', assertFails(getDocs(query(collection(claimAdminNo2fa, 'token_sales'), limit(500)))));
await check('claim admin without the 2FA step cannot change an amount', assertFails(updateDoc(theirs(claimAdminNo2fa), { amountToken: 1 })));

await env.cleanup();
console.log(`token_sales rules: ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
