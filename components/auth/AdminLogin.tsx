import { createSignal, Show, Switch, Match } from 'solid-js';
import { useNavigate } from '@solidjs/router';
import { signOut } from 'firebase/auth';
import type { MultiFactorResolver, User } from 'firebase/auth';
import QRCode from 'qrcode';
import {
    Shield,
    Lock,
    Eye,
    EyeOff,
    AlertCircle,
    ArrowLeft,
    Cpu,
    Zap,
    Terminal,
    Smartphone
} from 'lucide-solid';
import { getAdminConsoleRole, getAdminFirebaseAuth } from '../../services/firebaseService';
import {
    signInWithPasswordOrTotp,
    completeTotpSignIn,
    hasTotp,
    startTotpEnrollment,
    finishTotpEnrollment,
    totpErrorMessage,
    TotpEnrollment,
} from '../../services/totpMfa';

type Step = 'password' | 'totp' | 'enroll';

export default function AdminLogin() {
    const [email, setEmail] = createSignal('');
    const [password, setPassword] = createSignal('');
    const [showPassword, setShowPassword] = createSignal(false);
    const [error, setError] = createSignal('');
    const [isLoading, setIsLoading] = createSignal(false);

    // Second factor (Google Authenticator / any TOTP app)
    const [step, setStep] = createSignal<Step>('password');
    const [code, setCode] = createSignal('');
    const [resolver, setResolver] = createSignal<MultiFactorResolver | null>(null);
    const [pendingUser, setPendingUser] = createSignal<User | null>(null);
    const [enrollment, setEnrollment] = createSignal<(TotpEnrollment & { qr: string }) | null>(null);

    const navigate = useNavigate();

    const resetToPassword = () => {
        setStep('password');
        setCode('');
        setResolver(null);
        setPendingUser(null);
        setEnrollment(null);
    };

    // Admins must have an authenticator enrolled before they reach the console.
    const beginEnrollment = async (user: User) => {
        try {
            const e = await startTotpEnrollment(user, 'Vision Chain Admin');
            const qr = await QRCode.toDataURL(e.uri, { margin: 1, width: 220 });
            setPendingUser(user);
            setEnrollment({ ...e, qr });
            setCode('');
            setStep('enroll');
        } catch (err: any) {
            console.error('[AdminLogin] TOTP enrollment could not start:', err);
            setError(totpErrorMessage(err));
        }
    };

    // A session that holds the admin claim but skipped the code (the session
    // the authenticator was enrolled in, say) is not an admin to the rules or
    // the functions: end it and sign in again with the code.
    const restartWithCode = async (message: string) => {
        await signOut(getAdminFirebaseAuth()).catch(() => { });
        resetToPassword();
        setPassword('');
        setError(message);
    };

    // After the password (and, if enrolled, the code): who is this?
    const afterSignIn = async (user: User) => {
        const { claims, signInSecondFactor } = await user.getIdTokenResult(true);
        if (claims.admin === true) {
            // Admins must have an authenticator before they reach the console.
            if (!hasTotp(user)) {
                await beginEnrollment(user);
                return;
            }
            if (signInSecondFactor !== 'totp') {
                await restartWithCode('Sign in again and enter the code from your authenticator app.');
                return;
            }
        }
        // Strict Role Check: admin is the custom claim on this session's
        // token (on a two-factor sign-in), never the users document's `role`
        // (which a user could write on their own document). Partner still
        // comes from `role`.
        const role = await getAdminConsoleRole();
        if (role === 'admin') {
            navigate('/adminsystem', { replace: true });
        } else if (role === 'partner') {
            navigate('/adminsystem', { replace: true });
        } else {
            // Access denied for this verified user
            setError('Access denied. This account does not have admin privileges.');
        }
    };

    const handleSubmit = async (e: Event) => {
        e.preventDefault();
        setError('');
        setIsLoading(true);

        const emailVal = email().toLowerCase().trim();
        const pwdVal = password();

        try {
            // 1. Authenticate using Admin Isolated Auth
            const result = await signInWithPasswordOrTotp(getAdminFirebaseAuth(), emailVal, pwdVal);
            if (result.kind === 'totp-required') {
                setResolver(result.resolver);
                setCode('');
                setStep('totp');
                return;
            }
            await afterSignIn(result.user);
        } catch (err: any) {
            console.error('Admin Login error:', err);
            setError('Login failed. Please check your credentials.');
        } finally {
            setIsLoading(false);
        }
    };

    const handleTotp = async (e: Event) => {
        e.preventDefault();
        const r = resolver();
        if (!r) return resetToPassword();
        setError('');
        setIsLoading(true);
        try {
            const user = await completeTotpSignIn(r, code());
            await afterSignIn(user);
        } catch (err: any) {
            console.error('Admin TOTP error:', err);
            setError(totpErrorMessage(err));
            if (err?.code === 'auth/missing-multi-factor-session') resetToPassword();
        } finally {
            setIsLoading(false);
        }
    };

    const handleEnroll = async (e: Event) => {
        e.preventDefault();
        const user = pendingUser();
        const en = enrollment();
        if (!user || !en) return resetToPassword();
        setError('');
        setIsLoading(true);
        try {
            await finishTotpEnrollment(user, en.secret, code(), 'Google Authenticator');
            // Whether the session that enrolled now counts as a two-factor
            // sign-in is up to Firebase; if it does not, sign in once more.
            const { signInSecondFactor } = await user.getIdTokenResult(true);
            if (signInSecondFactor === 'totp') {
                navigate('/adminsystem', { replace: true });
            } else {
                await restartWithCode('Two-factor authentication is on. Sign in again with your password and the 6-digit code.');
            }
        } catch (err: any) {
            console.error('Admin TOTP enrollment error:', err);
            setError(totpErrorMessage(err));
        } finally {
            setIsLoading(false);
        }
    };

    const codeInput = () => (
        <input
            type="text"
            inputmode="numeric"
            autocomplete="one-time-code"
            maxLength={6}
            value={code()}
            onInput={(e) => setCode(e.currentTarget.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="000000"
            class="w-full bg-black/40 border border-white/10 rounded-2xl py-4 px-4 text-center text-2xl font-black tracking-[0.5em] text-white placeholder:text-gray-700 focus:outline-none focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/20 transition-all"
            required
            autofocus
        />
    );

    return (
        <div class="min-h-screen bg-[#08080c] flex items-center justify-center p-4 relative overflow-hidden">
            {/* High-Tech Background Elements */}
            <div class="absolute inset-0 bg-[radial-gradient(circle_at_center,_rgba(6,182,212,0.05)_0%,_transparent_70%)]" />
            <div class="absolute top-0 left-0 w-full h-[1px] bg-gradient-to-r from-transparent via-cyan-500/20 to-transparent" />
            <div class="absolute bottom-0 left-0 w-full h-[1px] bg-gradient-to-r from-transparent via-blue-500/20 to-transparent" />

            {/* Grid Pattern Overlay */}
            <div class="absolute inset-0 opacity-[0.02]" style={{ "background-image": "radial-gradient(#fff 1px, transparent 1px)", "background-size": "30px 30px" }} />

            <div class="w-full max-w-[440px] relative">
                {/* Decorative Frame */}
                <div class="absolute -inset-1 bg-gradient-to-br from-cyan-500/20 via-white/5 to-blue-600/20 rounded-[32px] blur-xl opacity-50" />

                <div class="relative bg-[#0c0c14]/80 backdrop-blur-3xl border border-white/10 rounded-[32px] p-10 shadow-2xl overflow-hidden">
                    {/* Top Accent Bar */}
                    <div class="absolute top-0 left-1/2 -translate-x-1/2 w-32 h-1 bg-cyan-500 rounded-b-full shadow-[0_0_15px_rgba(6,182,212,0.8)]" />

                    {/* Header */}
                    <div class="text-center mb-10">
                        <div class="relative inline-block mb-6">
                            <div class="w-20 h-20 rounded-2xl bg-gradient-to-br from-cyan-500 to-blue-600 flex items-center justify-center shadow-[0_0_30px_rgba(6,182,212,0.3)] animate-float">
                                <Shield class="w-10 h-10 text-white" />
                            </div>
                            <div class="absolute -bottom-2 -right-2 w-8 h-8 rounded-lg bg-black border border-white/10 flex items-center justify-center">
                                <Cpu class="w-4 h-4 text-cyan-400" />
                            </div>
                        </div>

                        <h1 class="text-4xl font-black italic tracking-tighter uppercase text-white mb-2">
                            Vision<span class="text-cyan-400">HQ</span>
                        </h1>
                        <div class="flex items-center justify-center gap-2 mb-1">
                            <div class="h-[1px] w-6 bg-cyan-500/30" />
                            <span class="text-[10px] font-black text-cyan-400 uppercase tracking-[0.3em]">Command Center Access</span>
                            <div class="h-[1px] w-6 bg-cyan-500/30" />
                        </div>
                    </div>

                    <Switch>
                    <Match when={step() === 'password'}>
                    {/* Form */}
                    <form onSubmit={handleSubmit} class="space-y-6 px-4">
                        <div class="space-y-4">
                            {/* Admin ID (Email) */}
                            <div class="space-y-2">
                                <label class="text-[10px] font-black text-gray-500 uppercase tracking-widest ml-1">Admin Identity</label>
                                <div class="relative group">
                                    <div class="absolute inset-y-0 left-4 flex items-center pointer-events-none">
                                        <Terminal class="w-4 h-4 text-gray-500 group-focus-within:text-cyan-400 transition-colors" />
                                    </div>
                                    <input
                                        type="email"
                                        value={email()}
                                        onInput={(e) => setEmail(e.currentTarget.value)}
                                        placeholder="ADMIN@VISION.HQ"
                                        class="w-full bg-black/40 border border-white/10 rounded-2xl py-4 pl-12 pr-4 text-sm font-bold text-white placeholder:text-gray-700 focus:outline-none focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/20 transition-all"
                                        required
                                    />
                                </div>
                            </div>

                            {/* Security Key (Password) */}
                            <div class="space-y-2">
                                <label class="text-[10px] font-black text-gray-500 uppercase tracking-widest ml-1">Security Key</label>
                                <div class="relative group">
                                    <div class="absolute inset-y-0 left-4 flex items-center pointer-events-none">
                                        <Lock class="w-4 h-4 text-gray-500 group-focus-within:text-cyan-400 transition-colors" />
                                    </div>
                                    <input
                                        type={showPassword() ? 'text' : 'password'}
                                        value={password()}
                                        onInput={(e) => setPassword(e.currentTarget.value)}
                                        placeholder="••••••••"
                                        class="w-full bg-black/40 border border-white/10 rounded-2xl py-4 pl-12 pr-12 text-sm font-bold text-white placeholder:text-gray-700 focus:outline-none focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/20 transition-all"
                                        required
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setShowPassword(!showPassword())}
                                        class="absolute right-4 top-1/2 -translate-y-1/2 text-gray-500 hover:text-white transition-colors"
                                    >
                                        <Show when={showPassword()} fallback={<Eye class="w-4 h-4" />}>
                                            <EyeOff class="w-4 h-4" />
                                        </Show>
                                    </button>
                                </div>
                            </div>
                        </div>

                        {/* Error Message */}
                        <Show when={error()}>
                            <div class="flex items-center gap-3 bg-red-500/10 border border-red-500/20 rounded-2xl px-4 py-3 animate-shake">
                                <AlertCircle class="w-5 h-5 text-red-400 flex-shrink-0" />
                                <span class="text-[11px] font-bold text-red-400 uppercase leading-tight">{error()}</span>
                            </div>
                        </Show>

                        {/* Submit Button */}
                        <button
                            type="submit"
                            disabled={isLoading()}
                            class="w-full py-4 rounded-2xl bg-gradient-to-r from-cyan-500 to-blue-600 text-white font-black text-[12px] uppercase tracking-[0.2em] shadow-lg shadow-cyan-500/20 hover:shadow-cyan-500/40 hover:scale-[1.02] active:scale-95 transition-all disabled:opacity-50 disabled:cursor-not-allowed group relative overflow-hidden"
                        >
                            <div class="absolute inset-0 bg-white/10 translate-y-full group-hover:translate-y-0 transition-transform duration-300" />
                            <div class="relative flex items-center justify-center gap-3">
                                <Show when={isLoading()} fallback={
                                    <>
                                        <span>Initialize Session</span>
                                        <Zap class="w-4 h-4" />
                                    </>
                                }>
                                    <div class="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                    <span>Verifying...</span>
                                </Show>
                            </div>
                        </button>
                    </form>
                    </Match>

                    {/* Second factor: code from the authenticator app */}
                    <Match when={step() === 'totp'}>
                        <form onSubmit={handleTotp} class="space-y-6 px-4">
                            <div class="text-center space-y-2">
                                <Smartphone class="w-8 h-8 text-cyan-400 mx-auto" />
                                <p class="text-sm font-bold text-white">Two-factor verification</p>
                                <p class="text-[11px] text-gray-400 leading-relaxed">Enter the 6-digit code from Google Authenticator for this account.</p>
                            </div>
                            {codeInput()}
                            <Show when={error()}>
                                <div class="flex items-center gap-3 bg-red-500/10 border border-red-500/20 rounded-2xl px-4 py-3 animate-shake">
                                    <AlertCircle class="w-5 h-5 text-red-400 flex-shrink-0" />
                                    <span class="text-[11px] font-bold text-red-400 leading-tight">{error()}</span>
                                </div>
                            </Show>
                            <button
                                type="submit"
                                disabled={isLoading() || code().length !== 6}
                                class="w-full py-4 rounded-2xl bg-gradient-to-r from-cyan-500 to-blue-600 text-white font-black text-[12px] uppercase tracking-[0.2em] shadow-lg shadow-cyan-500/20 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                {isLoading() ? 'Verifying...' : 'Verify'}
                            </button>
                            <button type="button" onClick={resetToPassword} class="w-full text-[10px] font-bold text-gray-500 hover:text-white uppercase tracking-widest">
                                Back
                            </button>
                        </form>
                    </Match>

                    {/* First admin sign-in: enroll an authenticator app */}
                    <Match when={step() === 'enroll'}>
                        <form onSubmit={handleEnroll} class="space-y-5 px-2">
                            <div class="text-center space-y-2">
                                <Smartphone class="w-8 h-8 text-cyan-400 mx-auto" />
                                <p class="text-sm font-bold text-white">Set up two-factor authentication</p>
                                <p class="text-[11px] text-gray-400 leading-relaxed">
                                    Admin accounts need an authenticator app. In Google Authenticator tap <b>+</b>, then <b>Scan a QR code</b>, and enter the 6-digit code it shows.
                                </p>
                            </div>
                            <Show when={enrollment()}>
                                <div class="flex flex-col items-center gap-3">
                                    <img src={enrollment()!.qr} alt="Authenticator QR code" class="w-48 h-48 rounded-xl bg-white p-2" />
                                    <details class="w-full text-center">
                                        <summary class="text-[10px] font-bold text-gray-500 uppercase tracking-widest cursor-pointer">Can't scan? Enter the key</summary>
                                        <code class="block mt-2 break-all text-[11px] text-cyan-300 bg-black/40 rounded-xl px-3 py-2 select-all">{enrollment()!.key}</code>
                                    </details>
                                </div>
                            </Show>
                            {codeInput()}
                            <Show when={error()}>
                                <div class="flex items-center gap-3 bg-red-500/10 border border-red-500/20 rounded-2xl px-4 py-3 animate-shake">
                                    <AlertCircle class="w-5 h-5 text-red-400 flex-shrink-0" />
                                    <span class="text-[11px] font-bold text-red-400 leading-tight">{error()}</span>
                                </div>
                            </Show>
                            <button
                                type="submit"
                                disabled={isLoading() || code().length !== 6}
                                class="w-full py-4 rounded-2xl bg-gradient-to-r from-cyan-500 to-blue-600 text-white font-black text-[12px] uppercase tracking-[0.2em] shadow-lg shadow-cyan-500/20 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                {isLoading() ? 'Enrolling...' : 'Turn on two-factor'}
                            </button>
                        </form>
                    </Match>
                    </Switch>

                    {/* Footer Nav */}
                    <div class="mt-10 pt-8 border-t border-white/5 flex items-center justify-between">
                        <a
                            href="/"
                            class="flex items-center gap-2 text-[10px] font-bold text-gray-500 hover:text-white transition-colors uppercase tracking-widest"
                        >
                            <ArrowLeft class="w-3 h-3" />
                            Exit to Home
                        </a>
                        <span class="text-[9px] font-black text-gray-700 uppercase tracking-widest">Vision Node v1.4.2</span>
                    </div>
                </div>

                {/* Status Bar */}
                <div class="mt-6 flex items-center justify-between px-6">
                    <div class="flex items-center gap-2">
                        <div class="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />
                        <span class="text-[9px] font-black text-gray-500 uppercase tracking-widest">Network Protocol: Secured</span>
                    </div>
                    <span class="text-[9px] font-black text-gray-600 uppercase tracking-widest">ENC: 256-BIT AES</span>
                </div>
            </div>

            <style>{`
                @keyframes float {
                    0%, 100% { transform: translateY(0); }
                    50% { transform: translateY(-5px); }
                }
                .animate-float {
                    animation: float 3s ease-in-out infinite;
                }
                @keyframes shake {
                    0%, 100% { transform: translateX(0); }
                    25% { transform: translateX(-4px); }
                    75% { transform: translateX(4px); }
                }
                .animate-shake {
                    animation: shake 0.2s ease-in-out 2;
                }
            `}</style>
        </div>
    );
}
