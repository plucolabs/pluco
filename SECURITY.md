# Security Policy

## Reporting a vulnerability

Do not publish exploit details, credentials, private keys, recovery phrases, or
proof-of-concept payloads in public issues or pull requests.

1. If GitHub's **Report a vulnerability** option is available in this repository's
   Security tab, use private vulnerability reporting.
2. If that option is not available, contact the repository owner privately
   through GitHub and request a private disclosure channel before sending
   technical details.

Include the affected commit or release, product surface, impact, prerequisites,
a minimal reproduction, and any suggested mitigation. Redact secrets and
personal data from logs, screenshots, and requests.

## Scope

Reports may cover authentication, authorization, cryptography, data exposure,
unsafe parsing, dependency vulnerabilities, build/release integrity, smart
contracts, wallet interactions and deployment configuration in this repository.

Pluco security review must cover contract ownership and privileged setters,
treasury and royalty settlement, non-custodial transfer assumptions, chain-ID
validation, transaction simulation, deployment-manifest integrity, verified
source and deployed-bytecode matching. Never place wallet private keys or seed
phrases in the application, build system, CI logs or support channels. A
successful CI or RPC verification is not an independent contract audit.

Do not test against third-party services, accounts, wallets, homeservers,
production deployments, or other users' data without explicit authorization.
Do not perform destructive testing, denial-of-service testing, or social
engineering.

## Coordinated disclosure

Allow the maintainers reasonable time to validate and address a report before
public disclosure. No fixed response or remediation SLA is promised. Security
fixes and release notes will identify affected versions and mitigations when
available.

Never send passwords, API keys, private keys, recovery phrases, or live access
tokens as part of a report.

## Known residual: artwork upload abuse

Artwork and metadata uploads go directly from the browser to the public
`pluco-artwork` Supabase Storage bucket under the uploader's wallet
account (row-level security: own UID folder, wallet accounts only).
There is no PLUCO server in that path, so the following are **not**
currently enforced server-side and remain a known residual risk:

- **No per-account quota or rate limit.** Any wallet account can upload
  repeatedly up to the bucket limits (10 MiB per object; JPEG/PNG/WebP/
  GIF/JSON). A determined account can consume storage and egress at the
  project owner's expense until the objects or the account are removed
  manually.
- **Content type is only checked client-side.** The app sniffs image
  magic bytes before upload and the bucket restricts declared MIME
  types, but a caller using the Storage API directly can bypass the
  client check and store non-image bytes under an image MIME type.
  Objects are publicly readable, so uploaded content is served from the
  project's storage domain.
- **No content moderation or malware scanning** runs on uploads.

Mitigations in place: wallet-account-only writes scoped to the
uploader's own folder, bucket size/MIME limits, client-side magic-byte
verification, and public-read limited to this one bucket. Closing the
residual needs a server-side upload path (or storage triggers/quotas)
with per-account rate limits and content verification; until then,
treat the bucket as untrusted public content and monitor its size and
egress. The public SELECT policy is intentional — ERC-721 metadata and
artwork URLs must resolve for wallets and marketplaces — and must not
be tightened without first verifying public metadata fetch still works
end to end.
