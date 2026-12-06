<script lang="ts">
	import { base } from '$app/paths';
</script>

<div class="mx-auto max-w-2xl px-4 py-10">
	<h1 class="mb-6 text-2xl font-bold text-slate-100">Privacy Policy</h1>
	<div class="space-y-4 text-sm text-slate-400">
		<p>dormio takes your privacy seriously. Here is what you need to know:</p>

		<h2 class="text-base font-semibold text-slate-300">Data we access</h2>
		<p>With your permission, Dormio reads your sleep records and stages from the Google Health API to display your sleep calendar.</p>

		<h2 class="text-base font-semibold text-slate-300">Data storage</h2>
		<p>
			Your access token and sleep records stay in the page's memory. The page connects
			directly to Google for authorization and sleep data. Dormio keeps your theme preference
			in browser storage.
		</p>

		<h2 class="text-base font-semibold text-slate-300">Third parties</h2>
		<p>
			Dormio’s use of information received from Google APIs adheres to the
			<a
				href="https://developers.google.com/terms/api-services-user-data-policy"
				class="text-indigo-400 hover:underline"
				target="_blank"
				rel="noopener noreferrer">Google API Services User Data Policy</a
			>, including the Limited Use requirements.
		</p>

		<h2 class="text-base font-semibold text-slate-300">Revoking access</h2>
		<p>
			Disconnect clears the local session. To withdraw Dormio’s access, remove it from your
			<a href="https://myaccount.google.com/connections" class="text-indigo-400 hover:underline">Google Account connections</a>.
		</p>
	</div>
	<a href="{base}/" class="mt-8 inline-block text-indigo-400 hover:underline">← Back</a>
</div>
