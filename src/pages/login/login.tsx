import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { Card, CardContent, CardHeader } from '../../components/ui/card';
import { StrandMark } from '../../components/illustrations/StrandMark';
import { toast } from 'sonner';
import { Eye, EyeOff, Mail, Lock, AlertCircle, RefreshCw } from 'lucide-react';
import { login as apiLogin, ApiError } from '../../api';
import type { LoginResponse } from '../../api';
import { GoogleButton } from '../../components/auth/GoogleButton';
import { executeRecaptcha, isRecaptchaAvailable } from '../../lib/recaptcha';

interface LoginProps {
	onLogin: (token: string, userData: { id: number | string; username: string; email: string; avatar?: string; role?: string; status?: string }) => void;
}

export function Login({ onLogin }: LoginProps) {
	// index.html ships a neutral title now; auth pages claim their own.
	useEffect(() => { document.title = 'Sign in · Lumid'; }, []);
	const navigate = useNavigate();
	const [showPassword, setShowPassword] = useState(false);
	const [loading, setLoading] = useState(false);

	// Form states
	const [email, setEmail] = useState('');
	const [password, setPassword] = useState('');

	// Validation states
	const [emailError, setEmailError] = useState('');
	const [passwordError, setPasswordError] = useState('');

	// Email validation
	const validateEmail = (email: string) => {
		const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
		if (!emailRegex.test(email)) {
			setEmailError('Please enter a valid email address');
			return false;
		}
		if (email.length > 128) {
			setEmailError('Email must be less than 128 characters');
			return false;
		}
		setEmailError('');
		return true;
	};

	// Handle email login
	const handleEmailLogin = async (e: React.FormEvent) => {
		e.preventDefault();

		if (!validateEmail(email)) return;
		if (!password) {
			setPasswordError('Password is required');
			return;
		}

		setLoading(true);
		setPasswordError('');

		try {
			// Execute reCAPTCHA v3
			let recaptchaToken = '';
			if (isRecaptchaAvailable()) {
				try {
					recaptchaToken = await executeRecaptcha('login');
				} catch (recaptchaError) {
					console.error('reCAPTCHA execution failed:', recaptchaError);
					toast.error('Security verification failed. Please try again.');
					setLoading(false);
					return;
				}
			}

			const response: LoginResponse = await apiLogin({
				email: email,
				password: password,
				recaptcha_token: recaptchaToken,
			});

			// Call parent onLogin with token and user info
			onLogin(response.token, response.user_info);
			toast.success(`Welcome back!`);
			// AuthGuard will automatically redirect to /strategy
		} catch (error) {
			if (error instanceof ApiError) {
				// API returned an error
				if (error.ret_code === 401 || error.message.includes('Invalid credentials')) {
					setPasswordError('Invalid email or password');
				} else {
					toast.error(error.message || 'Login failed. Please try again.');
				}
			} else {
				toast.error('Network error. Please check your connection.');
			}
		} finally {
			setLoading(false);
		}
	};

	const renderLoginForm = () => (
		<div className="space-y-6">
			<GoogleButton disabled={loading} />

			{/* Email Login Form */}
			<form onSubmit={handleEmailLogin} className="space-y-4">
				<div className="space-y-2">
					<Label htmlFor="email">Email</Label>
					<div className="relative">
						<Mail className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
						<Input
							id="email"
							type="email"
							placeholder="Enter your email"
							value={email}
							onChange={(e) => {
								setEmail(e.target.value);
								if (emailError) validateEmail(e.target.value);
							}}
							className="pl-10"
							disabled={loading}
							autoComplete="email"
						/>
					</div>
					{emailError && (
						<p className="text-sm text-destructive flex items-center gap-1">
							<AlertCircle className="w-3 h-3" />
							{emailError}
						</p>
					)}
				</div>

				<div className="space-y-2">
					<Label htmlFor="password">Password</Label>
					<div className="relative">
						<Lock className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
						<Input
							id="password"
							type={showPassword ? 'text' : 'password'}
							placeholder="Enter your password"
							value={password}
							onChange={(e) => {
								setPassword(e.target.value);
								if (passwordError) setPasswordError('');
							}}
							className="pl-10 pr-10"
							disabled={loading}
							autoComplete="current-password"
						/>
						<Button
							type="button"
							variant="ghost"
							size="sm"
							className="absolute right-0 top-0 h-full px-3 py-2 hover:bg-transparent"
							onClick={() => setShowPassword(!showPassword)}
							disabled={loading}
							aria-label={showPassword ? 'Hide password' : 'Show password'}
						>
							{showPassword ? (
								<EyeOff className="h-4 w-4 text-muted-foreground" />
							) : (
								<Eye className="h-4 w-4 text-muted-foreground" />
							)}
						</Button>
					</div>
					{passwordError && (
						<p className="text-sm text-destructive flex items-center gap-1">
							<AlertCircle className="w-3 h-3" />
							{passwordError}
						</p>
					)}
					<div className="text-right">
						<Button
							type="button"
							variant="link"
							size="sm"
							className="p-0 h-auto text-xs text-muted-foreground hover:text-ink-900"
							onClick={() => navigate('/auth/forgot-password')}
							disabled={loading}
						>
							Forgot password?
						</Button>
					</div>
				</div>

				<Button type="submit" className="w-full h-12 cursor-pointer" disabled={loading || !email || !password}>
					{loading ? <RefreshCw className="w-4 h-4 mr-2 animate-spin" /> : null}
					Sign In
				</Button>

				<div className="text-center text-sm">
					<span className="text-muted-foreground">Don't have an account? </span>
					<Button
						type="button"
						variant="link"
						className="p-0 h-auto font-semibold cursor-pointer"
						onClick={() => navigate(`/auth/register${window.location.search}`)}
						disabled={loading}
					>
						Sign Up
					</Button>
				</div>
				<p className="text-center text-sm">
					<Link to="/auth/welcome" className="text-muted-foreground underline-offset-4 hover:text-ink-900 hover:underline">New here? See what Lumid does</Link>
				</p>
			</form>
		</div>
	);

	return (
		<div className="min-h-screen flex items-center justify-center lumen-paper bg-background">
			<Card className="w-full max-w-md mx-4 rounded-2xl border border-border bg-card shadow-e3">
				<CardHeader className="space-y-1 pb-6">
					<div className="text-center space-y-2">
						<StrandMark size={40} state="draw" className="mx-auto mb-3" />
						<h1 className="font-display text-h1 font-medium text-ink-900">Welcome Back</h1>
						<p className="text-muted-foreground">Sign in to your Lumid account</p>
					</div>
				</CardHeader>

				<CardContent className="pb-8">{renderLoginForm()}</CardContent>
			</Card>
		</div>
	);
}
