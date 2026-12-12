/**
 * Authenticator-app (TOTP) second factor, through Firebase Auth's own
 * multi-factor support (needs Firebase Authentication with Identity Platform
 * and the TOTP provider enabled on the project).
 *
 * Why Firebase's MFA rather than an app-level code check: once an account has
 * a TOTP factor enrolled, Firebase itself refuses to mint an ID token from the
 * password alone. A stolen password is no longer enough to obtain a session,
 * for the admin console or for any other client of the same account.
 *
 * The admin console and the wallet sign in to separate Firebase app instances
 * (AdminConsole and the default app) but the same account, so both sign-in
 * screens handle the second step. Enrollment is per account and covers both.
 */
import {
    Auth,
    User,
    MultiFactorError,
    MultiFactorResolver,
    TotpMultiFactorGenerator,
    TotpSecret,
    getMultiFactorResolver,
    multiFactor,
    signInWithEmailAndPassword,
} from 'firebase/auth';

export type PasswordSignIn =
    | { kind: 'signed-in'; user: User }
    | { kind: 'totp-required'; resolver: MultiFactorResolver };

const TOTP = TotpMultiFactorGenerator.FACTOR_ID;

/**
 * If `err` is Firebase's "second factor required" error and the account has
 * an authenticator enrolled, the resolver that finishes the sign-in;
 * otherwise null.
 */
export function totpResolverFrom(auth: Auth, err: unknown): MultiFactorResolver | null {
    if ((err as { code?: string })?.code !== 'auth/multi-factor-auth-required') return null;
    const resolver = getMultiFactorResolver(auth, err as MultiFactorError);
    return resolver.hints.some((h) => h.factorId === TOTP) ? resolver : null;
}

/** Password sign-in that reports, instead of throwing, when a TOTP code is still needed. */
export async function signInWithPasswordOrTotp(auth: Auth, email: string, password: string): Promise<PasswordSignIn> {
    try {
        const cred = await signInWithEmailAndPassword(auth, email, password);
        return { kind: 'signed-in', user: cred.user };
    } catch (err) {
        const resolver = totpResolverFrom(auth, err);
        if (resolver) return { kind: 'totp-required', resolver };
        throw err;
    }
}

/** Second step of sign-in: the 6-digit code from the authenticator app. */
export async function completeTotpSignIn(resolver: MultiFactorResolver, code: string): Promise<User> {
    const hint = resolver.hints.find((h) => h.factorId === TOTP);
    if (!hint) throw new Error('This account has no authenticator app enrolled.');
    const assertion = TotpMultiFactorGenerator.assertionForSignIn(hint.uid, code.replace(/\s+/g, ''));
    const cred = await resolver.resolveSignIn(assertion);
    return cred.user;
}

export function hasTotp(user: User): boolean {
    return multiFactor(user).enrolledFactors.some((f) => f.factorId === TOTP);
}

export interface TotpEnrollment {
    secret: TotpSecret;
    /** otpauth:// URI for the QR code. */
    uri: string;
    /** The same secret as text, for typing into the app by hand. */
    key: string;
}

/** Enrollment step 1. Needs a recent sign-in (Firebase: auth/requires-recent-login). */
export async function startTotpEnrollment(user: User, issuer: string): Promise<TotpEnrollment> {
    const session = await multiFactor(user).getSession();
    const secret = await TotpMultiFactorGenerator.generateSecret(session);
    return { secret, uri: secret.generateQrCodeUrl(user.email || user.uid, issuer), key: secret.secretKey };
}

/** Enrollment step 2: the first code the app shows proves it holds the secret. */
export async function finishTotpEnrollment(user: User, secret: TotpSecret, code: string, displayName = 'Authenticator app'): Promise<void> {
    const assertion = TotpMultiFactorGenerator.assertionForEnrollment(secret, code.replace(/\s+/g, ''));
    await multiFactor(user).enroll(assertion, displayName);
}

/** A short, user-facing message for the Firebase errors these steps raise. */
export function totpErrorMessage(err: unknown): string {
    switch ((err as { code?: string })?.code) {
        case 'auth/invalid-verification-code':
        case 'auth/invalid-credential':
            return 'That code is not valid. Check the time on your phone and enter the current code.';
        case 'auth/too-many-requests':
            return 'Too many attempts. Wait a few minutes and try again.';
        case 'auth/requires-recent-login':
            return 'For security, sign in again before setting up the authenticator.';
        case 'auth/unverified-email':
            return 'Verify this account\'s email address before setting up the authenticator.';
        case 'auth/operation-not-allowed':
        case 'auth/admin-restricted-operation':
            return 'Authenticator sign-in is not enabled for this project yet.';
        case 'auth/missing-multi-factor-session':
        case 'auth/multi-factor-info-not-found':
            return 'The sign-in step expired. Start again.';
        default:
            return 'Verification failed. Try again.';
    }
}
