# Security

Use GitHub’s [private vulnerability reporting form](https://github.com/SuparvaCode/ReDesk-Community/security/advisories/new) to report security issues. Include the affected commit or version, the environment, and steps that reproduce the issue with test devices and accounts you control. Omit real device keys, session contents, and credentials.

ReDesk Community is designed for attended remote support. The device key identifies the host to the signaling service. The 10-digit address routes requests, and the person at the host must approve each session. Screen sharing is visible on Windows and can be stopped locally at any time. Keep control and file permissions off unless the task requires them, and compare session verification codes over a trusted channel before sharing sensitive data.

Operators are responsible for the deployment account, the public viewer origin, security updates, and distribution of their Windows builds.
