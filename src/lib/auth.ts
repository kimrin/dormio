export const SLEEP_SCOPE = 'https://www.googleapis.com/auth/googlehealth.sleep.readonly';
export const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();

export interface GoogleSession {
	accessToken: string;
	expiresAt: number;
}

interface TokenResponse {
	access_token?: string;
	expires_in?: number | string;
	scope?: string;
	error?: string;
}

interface GoogleOAuth {
	initTokenClient(config: {
		client_id: string;
		scope: string;
		include_granted_scopes: boolean;
		callback: (response: TokenResponse) => void;
		error_callback: (error: { type: string }) => void;
	}): { requestAccessToken: () => void };
}

function googleOAuth(): GoogleOAuth | undefined {
	return (window as Window & { google?: { accounts?: { oauth2?: GoogleOAuth } } })
		.google?.accounts?.oauth2;
}

let scriptReady: Promise<GoogleOAuth> | undefined;

export function prepareGoogleAuthorization(): Promise<GoogleOAuth> {
	const oauth = googleOAuth();
	if (oauth) return Promise.resolve(oauth);

	scriptReady ??= new Promise<GoogleOAuth>((resolve, reject) => {
		const script = document.createElement('script');
		script.src = 'https://accounts.google.com/gsi/client';
		script.async = true;
		script.onload = () => {
			const loaded = googleOAuth();
			if (loaded) resolve(loaded);
			else {
				script.remove();
				reject(new Error('Google authorization is unavailable.'));
			}
		};
		script.onerror = () => {
			script.remove();
			reject(new Error('Could not load Google authorization.'));
		};
		document.head.append(script);
	}).catch((error: unknown) => {
		scriptReady = undefined;
		throw error;
	});

	return scriptReady;
}

// Call directly from the button click so the browser can open Google's popup.
export function authorizeSleep(): Promise<GoogleSession> {
	return new Promise((resolve, reject) => {
		const oauth = googleOAuth();
		if (!oauth || !GOOGLE_CLIENT_ID) {
			reject(new Error('Google authorization is unavailable.'));
			return;
		}

		const client = oauth.initTokenClient({
			client_id: GOOGLE_CLIENT_ID,
			scope: SLEEP_SCOPE,
			include_granted_scopes: false,
			callback: (response) => {
				if (response.error) {
					reject(new Error(response.error === 'access_denied'
						? 'Google Health access was declined.'
						: 'Google could not authorize access. Please try again.'));
					return;
				}

				const expiresIn = Number(response.expires_in);
				if (!response.access_token || !Number.isFinite(expiresIn) || expiresIn <= 0) {
					reject(new Error('Google did not return a usable access token.'));
					return;
				}
				if (!response.scope?.split(/\s+/).includes(SLEEP_SCOPE)) {
					reject(new Error('Allow access to sleep data to connect Dormio.'));
					return;
				}

				resolve({
					accessToken: response.access_token,
					expiresAt: Date.now() + expiresIn * 1000
				});
			},
			error_callback: ({ type }) => {
				reject(new Error(type === 'popup_failed_to_open'
					? 'Allow popups for this site and try again.'
					: type === 'popup_closed'
						? 'The authorization window was closed.'
						: 'Google authorization did not complete.'));
			}
		});
		client.requestAccessToken();
	});
}
