# Security Policy

## Integrity Rising Business Command Center

This repository contains the source code for the Integrity Rising Business Command Center. The live application may be publicly reachable; repository visibility does not grant visitors permission to modify the code or access private application data.

## Supported Versions

Security fixes are applied to the current supported application branch and the deployed production version.

## Reporting a Vulnerability

Please do not publish suspected vulnerabilities, credentials, private records, or exploit instructions in a public issue.

Report concerns privately to the repository owner through a private GitHub communication channel. Include:
- A concise description of the issue and its potential impact
- Steps to reproduce, if safe to provide
- Relevant screenshots or logs with all secrets and personal information removed

Do not access, download, alter, or disclose another person's data while investigating a concern. The owner will review the report and coordinate any remediation.

## Access and Change-Control Policy

1. Production changes must be proposed through a pull request targeting `main`.
2. Require at least one approving review before merging, where repository plan and settings support it.
3. Require applicable automated checks to pass before merging. Do not guess or configure a required check name until the workflow has produced that exact check.
4. Do not force-push or delete the protected production branch.
5. Bots and automation must use least-privilege credentials and may only perform actions within their assigned role.
6. Bots may prepare drafts, analyses, plans, and recommendations. They must not independently publish, spend money, send external messages, change access or permissions, modify security settings, alter database schemas or policies, or deploy production changes.
7. Owner approval must be recorded before any sensitive or externally consequential action. An approval for one action does not authorize other actions.
8. Routine low-risk work must remain auditable and must not expose private business or member data.

## Secrets and Private Data

- Never commit API keys, passwords, access tokens, service-role keys, private customer/member records, or other confidential information.
- Store deployment credentials in approved secret storage, such as repository or hosting-provider secrets.
- Use public/anonymous client keys only where the application architecture explicitly requires them and access is enforced by server-side authorization and database row-level security.
- Keep Supabase Row Level Security enabled on tables containing private or member-specific data. Test policies with the intended user roles.
- Rotate any credential that may have been exposed. Removing a secret from the latest commit does not invalidate a leaked credential.
- Do not place personal Google Drive content or private business documents in this public source repository.

## Incident Response

If a credential or private record is exposed:
1. Restrict access and revoke or rotate the affected credential immediately.
2. Identify the affected systems, records, and time window.
3. Review available logs and access policies.
4. Correct the cause, test the fix, and document the incident and owner-approved follow-up actions.

## Important Limitations

This document describes the project's intended security practices. It does not itself enable GitHub branch protection, configure required reviews or checks, change repository visibility, or guarantee that every control is active. Those controls must be enabled and verified in the repository and connected services.
