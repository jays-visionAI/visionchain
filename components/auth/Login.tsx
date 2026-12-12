import { createSignal, Show } from 'solid-js';
import { useNavigate } from '@solidjs/router';
import {
    Lock,
    Mail,
    Eye,
    EyeOff,
    AlertCircle,
    ArrowLeft
} from 'lucide-solid';
import type { MultiFactorResolver } from 'firebase/auth';
import { useAuth } from './authContext';
import { getUserRole, getUserData, getFirebaseAuth } from '../../services/firebaseService';
import { totpResolverFrom, completeTotpSignIn, totpErrorMessage } from '../../services/totpMfa';
import { useI18n } from '../../i18n/i18nContext';

export default function Login() {
    const [email, setEmail] = createSignal('');
    const [password, setPassword] = createSignal('');
    const [showPassword, setShowPassword] = createSignal(false);
    const [error, setError] = createSignal('');
    const [isLoading, setIsLoading] = createSignal(false);
    // Accounts with an authenticator app enrolled (the admin account) need a
    // second step here too: Firebase will not finish the sign-in without it.
    const [totpResolver, setTotpResolver] = createSignal<MultiFactorResolver | null>(null);
    const [totpCode, setTotpCode] = createSignal('');

    const handleTotp = async (e: Event) => {
        e.preventDefault();
        const r = totpResolver();
        if (!r) return;
        setError('');
        setIsLoading(true);
        try {
            await completeTotpSignIn(r, totpCode());
            navigate('/wallet', { replace: true });
        } catch (err: any) {
            console.error('TOTP sign-in error:', err);
            setError(totpErrorMessage(err));
            if (err?.code === 'auth/missing-multi-factor-session') {
                setTotpResolver(null);
                setTotpCode('');
            }
        } finally {
            setIsLoading(false);
        }
    };

    const auth = useAuth();
    const navigate = useNavigate();
    const { t } = useI18n();

    const handleSubmit = async (e: Event) => {
        e.preventDefault();
        setError('');
        setIsLoading(true);

        const emailVal = email().toLowerCase().trim();
        const pwdVal = password();

        try {
            // 1. Try normal login
            await auth.login(emailVal, pwdVal);

            // 1.5. EMAIL VERIFICATION CHECK (Simplified for testing/UX)
            /* 
            const currentUser = auth.user();
            if (currentUser && !currentUser.emailVerified) {
                const userData = await getUserData(emailVal);
                if (userData?.status !== 'Registered' && userData?.status !== 'WalletCreated' && userData?.status !== 'VestingDeployed') {
                    await auth.logout();
                    setError('Please verify your email before logging in.');
                    return;
                }
            }
            */

            // 2. Check User Role from Firestore
            try {
                const role = await getUserRole(emailVal);

                if (role === 'admin' || role === 'partner') {
                    navigate('/wallet', { replace: true });
                } else {
                    navigate('/wallet', { replace: true });
                }
            } catch (roleErr) {
                console.error("Role check failed:", roleErr);
                // Fallback to Wallet
                navigate('/wallet', { replace: true });
            }

        } catch (err: any) {
            const resolver = totpResolverFrom(getFirebaseAuth(), err);
            if (resolver) {
                setTotpResolver(resolver);
                setTotpCode('');
                return;
            }
            console.error('Login error:', err);

            // Error mapping
            if (err.code === 'auth/user-not-found') {
                setError(t('auth.login.errorNotFound'));
            } else if (err.code === 'auth/invalid-credential' || err.code === 'auth/wrong-password') {
                // Firebase bundles wrong-password into invalid-credential.
                // Check Firestore to distinguish email-not-found vs wrong-password.
                try {
                    const userData = await getUserData(emailVal);
                    if (userData) {
                        // Email exists in Firestore → password is wrong
                        setError(t('auth.login.errorWrongPassword'));
                    } else {
                        // Email not in Firestore → account doesn't exist
                        setError(t('auth.login.errorNotFound'));
                    }
                } catch {
                    // Firestore check failed, show generic credential error
                    setError(t('auth.login.errorWrongPassword'));
                }
            } else if (err.code === 'auth/invalid-email') {
                setError(t('auth.login.errorInvalidEmail'));
            } else {
                setError(t('auth.login.errorGeneric'));
            }
        } finally {
            setIsLoading(false);
        }
    };

    return (
        <div class="min-h-screen bg-[#050505] flex items-center justify-center p-4 relative overflow-hidden">
            {/* Background Effects */}
            <div class="absolute inset-0 bg-gradient-to-br from-cyan-500/5 via-transparent to-blue-500/5" />
            <div class="absolute top-1/4 left-1/4 w-96 h-96 bg-cyan-500/10 rounded-full blur-3xl" />
            <div class="absolute bottom-1/4 right-1/4 w-96 h-96 bg-blue-500/10 rounded-full blur-3xl" />

            <div class="w-full max-w-md relative z-10">
                <div class="rounded-3xl bg-white/[0.02] border border-white/10 p-8 backdrop-blur-xl shadow-2xl overflow-hidden">
                    {/* Header */}
                    <div class="text-center mb-8">
                        <div class="w-20 h-20 rounded-2xl bg-gradient-to-br from-cyan-500/20 to-blue-500/20 flex items-center justify-center mx-auto mb-6 border border-cyan-500/20">
                            <Lock class="w-10 h-10 text-cyan-400" />
                        </div>
                        <h1 class="text-3xl font-bold bg-gradient-to-r from-blue-400 to-indigo-500 bg-clip-text text-transparent">
                            {t('auth.login.title')}
                        </h1>
                        <p class="text-[10px] text-gray-500 mt-2 font-black uppercase tracking-[0.2em]">{t('auth.login.subtitle')}</p>
                    </div>

                    {/* Second factor (authenticator app) */}
                    <Show when={totpResolver()}>
                        <form onSubmit={handleTotp} class="space-y-5">
                            <p class="text-sm text-gray-300 text-center">Enter the 6-digit code from your authenticator app (Google Authenticator).</p>
                            <input
                                type="text"
                                inputmode="numeric"
                                autocomplete="one-time-code"
                                maxLength={6}
                                value={totpCode()}
                                onInput={(e) => setTotpCode(e.currentTarget.value.replace(/\D/g, '').slice(0, 6))}
                                placeholder="000000"
                                class="w-full p-4 bg-white/5 border border-white/10 rounded-xl text-white text-center text-2xl tracking-[0.5em] placeholder-gray-600 focus:outline-none focus:border-cyan-500/50 box-border"
                                required
                                autofocus
                            />
                            <Show when={error()}>
                                <div class="flex items-center gap-3 text-red-400 text-sm bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3">
                                    <AlertCircle class="w-5 h-5 flex-shrink-0" />
                                    <span>{error()}</span>
                                </div>
                            </Show>
                            <button
                                type="submit"
                                disabled={isLoading() || totpCode().length !== 6}
                                class="w-full py-4 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-500 text-white font-semibold transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                {isLoading() ? t('auth.login.loggingIn') : t('auth.login.loginButton')}
                            </button>
                            <button type="button" onClick={() => { setTotpResolver(null); setTotpCode(''); setError(''); }} class="w-full text-xs text-gray-500 hover:text-white">
                                Back
                            </button>
                        </form>
                    </Show>

                    {/* Form */}
                    <Show when={!totpResolver()}>
                    <form onSubmit={handleSubmit} class="space-y-5">
                        {/* Email Input */}
                        <div>
                            <label class="text-gray-400 text-sm mb-2 block font-medium">{t('auth.login.emailLabel')}</label>
                            <div class="relative">
                                <Mail class="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-500" />
                                <input
                                    type="email"
                                    value={email()}
                                    onInput={(e) => setEmail(e.currentTarget.value)}
                                    placeholder={t('auth.login.emailPlaceholder')}
                                    class="w-full p-4 pl-12 bg-white/5 border border-white/10 rounded-xl text-white placeholder-gray-500 focus:outline-none focus:border-cyan-500/50 focus:bg-white/[0.07] transition-all box-border"
                                    required
                                />
                            </div>
                        </div>

                        {/* Password Input */}
                        <div>
                            <label class="text-gray-400 text-sm mb-2 block font-medium">{t('auth.login.passwordLabel')}</label>
                            <div class="relative">
                                <Lock class="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-500" />
                                <input
                                    type={showPassword() ? 'text' : 'password'}
                                    value={password()}
                                    onInput={(e) => setPassword(e.currentTarget.value)}
                                    placeholder={t('auth.login.passwordPlaceholder')}
                                    class="w-full p-4 pl-12 pr-12 bg-white/5 border border-white/10 rounded-xl text-white placeholder-gray-500 focus:outline-none focus:border-cyan-500/50 focus:bg-white/[0.07] transition-all box-border"
                                    required
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowPassword(!showPassword())}
                                    class="absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white transition-colors"
                                >
                                    <Show when={showPassword()} fallback={<Eye class="w-5 h-5" />}>
                                        <EyeOff class="w-5 h-5" />
                                    </Show>
                                </button>
                            </div>
                            <div class="text-right mt-1.5">
                                <a
                                    href="/reset-password"
                                    class="text-xs text-gray-500 hover:text-cyan-400 transition-colors"
                                >
                                    {t('auth.login.forgotPassword')}
                                </a>
                            </div>
                        </div>

                        {/* Error Message */}
                        <Show when={error()}>
                            <div class="flex items-center gap-3 text-red-400 text-sm bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3">
                                <AlertCircle class="w-5 h-5 flex-shrink-0" />
                                <span>{error()}</span>
                            </div>
                        </Show>

                        {/* Submit Button */}
                        <button
                            type="submit"
                            disabled={isLoading()}
                            class="w-full py-4 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-500 text-white font-semibold hover:shadow-lg hover:shadow-cyan-500/25 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                        >
                            <Show when={isLoading()} fallback={t('auth.login.loginButton')}>
                                <div class="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                {t('auth.login.loggingIn')}
                            </Show>
                        </button>

                        <div class="text-center mt-6">
                            <a
                                href="/signup"
                                class="block w-full py-3 rounded-xl border border-white/10 text-gray-300 font-medium hover:bg-white/5 hover:border-white/20 transition-all text-sm"
                            >
                                {t('auth.login.createAccount')}
                            </a>
                        </div>
                    </form>
                    </Show>

                    {/* Back Link */}
                    <div class="mt-8 pt-6 border-t border-white/5 text-center">
                        <a
                            href="/"
                            class="inline-flex items-center gap-2 text-gray-400 hover:text-cyan-400 text-sm transition-colors"
                        >
                            <ArrowLeft class="w-4 h-4" />
                            {t('auth.login.backToHome')}
                        </a>
                    </div>
                </div>
            </div>
        </div>
    );
}
