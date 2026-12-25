# Security

Please do not open a public issue for a vulnerability.

Report it privately on GitHub: open the repository's **Security** tab and choose **Report a vulnerability**. Say which version you use and how the problem can be reproduced.

Fixes are released for the latest version only.

## What counts

The package is built so that it does not store query values, query strings, credentials, request and job payloads or error messages, and so that the dashboard is closed to everyone unless the application opens it. A way around any of these is a vulnerability. The known limits are listed in the README under [Privacy](README.md#privacy).
