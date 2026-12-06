# dormio

A static SvelteKit sleep calendar that reads sleep sessions and stages from the
[Google Health API](https://developers.google.com/health). It runs on GitHub Pages.

## Google Health setup

1. Enable the Google Health API in your Google Cloud project and configure Google Auth Platform. Add the scope `https://www.googleapis.com/auth/googlehealth.sleep.readonly`. If the OAuth app is in Testing, add the Google account that has your synced sleep data as a test user.
2. Create an OAuth client of type **Web application**. Add the exact origins you will use under **Authorized JavaScript origins**, for example `http://localhost:5173` for local development and `https://kimrin.github.io` for GitHub Pages. An origin has no path, so omit `/dormio/`. Google Identity Services opens a popup and delivers the token to the page. This flow has no app redirect URI.
3. Set `VITE_GOOGLE_CLIENT_ID` in an ignored `.env.local` for local development. For GitHub Pages, set the `GOOGLE_CLIENT_ID` repository variable in **Settings → Secrets and variables → Actions → Variables**. Vite embeds the public client ID at build time.
4. Open the app and choose **Connect Google Health** to authorize the sleep scope. Access tokens and sleep data live in page memory. Reloading or disconnecting clears the local session. You can revoke the grant from your Google Account.

GitHub Pages uses the same Google OAuth client only if its origin is registered. Review Google's OAuth verification requirements before opening access to users outside the test list.

## Development

```sh
npm ci
npm run dev
npm run check
npm run build
```

Open the same hostname and port that you registered for OAuth. Serving the site and building it work without a client ID. A live connection requires the client ID, access to `accounts.google.com` and `health.googleapis.com`, and a Google account with available sleep data.

## Deploy

GitHub Actions builds and deploys to GitHub Pages on pushes to `main`. The deploy build requires the `GOOGLE_CLIENT_ID` repository variable. After deploying the migration, check authorization and sleep data from the deployed origin.
