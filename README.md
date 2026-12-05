# ReDesk Community

ReDesk Community is a self-hosted remote support app. The Windows x64 app can share or view a desktop, and the browser viewer can join sessions. Run a local copy for testing or deploy your own signaling service and viewer.

## Features

- Connect with a 10-digit address and approve each request at the computer being shared.
- Share a selected display. Grant mouse, keyboard, system audio, text snippets, and file transfer independently.
- Revoke permissions during a session. Use **Stop sharing** or **Ctrl + Alt + Shift + F12** to end it from the host.
- Compare a six-digit session verification code with the other person over a trusted call or chat.
- Use encrypted peer-to-peer WebRTC, with hybrid post-quantum key exchange when both peers support it.

## Run locally

You need Windows x64, Node.js 24, and the .NET Framework 4.x C# compiler. Open PowerShell in the repository.

~~~powershell
npm.cmd ci
npm.cmd run build:native
npm.cmd run worker
~~~

Leave the Worker running and use a second terminal to open the desktop app.

~~~powershell
npm.cmd start
~~~

Open [the local viewer](http://127.0.0.1:8787/) in a browser. Copy the address from the Windows app, enter it in the viewer, and approve the request on Windows. Desktop development profiles can be isolated by setting the `REDESK_PROFILE` environment variable to a separate folder before launch.

~~~powershell
npm.cmd test
~~~

## Build and deploy

Use the [self-hosting guide](docs/self-hosting.md) to configure your own Cloudflare Workers and Pages projects and package a Windows installer. This repository ships source code and local development defaults. The installer you build is specific to your selected deployment.

## Privacy and limitations

The signaling service uses Durable Objects to store the device key hash, address claims, and recent request timestamps. It also carries the information peers need to connect. Screen, audio, input, text, and file payloads travel between devices over WebRTC. WebRTC connections and the public STUN service can expose network addresses. The Windows app protects the installation key at rest and keeps outgoing history locally.

Sessions require an attended Windows host. Direct connections depend on the peers’ networks, and some NATs or firewalls require a relay. System audio depends on Windows, and browser file reception requires a compatible file picker. Installers built with default settings are unsigned.

Report vulnerabilities through the [security policy](SECURITY.md). ReDesk Community is available under the [MIT License](LICENSE).
