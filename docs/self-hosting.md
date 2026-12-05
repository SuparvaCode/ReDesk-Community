# Self-host ReDesk Community

Use a Cloudflare account that you control. The public viewer runs on Pages and forwards API and WebSocket requests to a private signaling Worker through a service binding. Durable Objects store address claims in the Worker’s own deployment. The direct-connection edition uses public STUN servers for network discovery.

## Create the deployment

1. Install dependencies with `npm.cmd ci` and sign in to Wrangler with `npx.cmd wrangler login`.
2. Choose a Pages project name and a Worker name in your account. Create your Pages project with `npx.cmd wrangler pages project create YOUR_PAGES_PROJECT --production-branch main`. Use the Pages origin assigned to that project, or an HTTPS custom domain that you have attached to it.
3. Make a deployment copy of the local Worker configuration and copy the Pages example.

   ~~~powershell
   Copy-Item wrangler.toml wrangler.deploy.toml
   Copy-Item pages/wrangler.example.toml pages/wrangler.toml
   ~~~

4. In `wrangler.deploy.toml`, set `name` to your Worker name. Keep `workers_dev = false` and `preview_urls = false` so Pages is the public entry point. Add a `[vars]` table with `VIEWER_ORIGIN` set to your exact public HTTPS origin, with no trailing slash or path.
5. In `pages/wrangler.toml`, set `name` to your Pages project name and `service` to the exact name of your Worker. Leave the binding named `SIGNAL`.

~~~powershell
$env:REDESK_SIGNAL_URL = 'https://your-pages-project.pages.dev'
npm.cmd run deploy:worker
npm.cmd run package:windows
npm.cmd run deploy:pages
~~~

Replace the example origin before running these commands. The Windows build embeds the configured origin in its application archive. The viewer uses its own origin for signaling. Run the package and Pages deployment again if you change the public origin. Avoid rebuilding the same Windows version against a different origin for distribution.

## Verify the deployment

1. Open your Pages site, then request `/api/health` on that origin and confirm that it returns `{"ok":true}`.
2. Install the Windows build from the viewer. Confirm that the host obtains a 10-digit address.
3. Join that address from the browser on a second computer. Decline one request and approve the next. Check that optional permissions need a separate grant and can be revoked.

Cloudflare usage quotas apply to deployments. Networks that require a TURN relay may be unable to connect with this edition. Use a trusted code-signing certificate before distributing an installer as a verified Windows publisher.

## Keep deployment files private

The Worker deployment config, the Pages deployment config, the generated endpoint, local environment files, and installer output are ignored by Git. Keep account credentials and device profiles outside the repository. Build artifacts contain the public viewer origin and are suitable for distribution only when that origin belongs to the intended deployment.
