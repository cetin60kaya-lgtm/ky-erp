# İşNet LIVE creation window — office acceptance runner

REV03 #874 merged a9758e37; CI 48577492709 success. Native test runner is explicit and does not change the daemon, Worker, tenant automation, production D1 or document delivery.

Run only on the existing authorized office IP using the existing canonical repository and approved local environment. Provide KYERP_ISNET_QA_TAX_CODE through the existing authorized local environment (never via command line, chat, repository or log). Command: node TOOLS/isnet/office-creation-qa.mjs --read-only <from-UTC-ISO> <to-UTC-ISO>. Maximum 24 hours, two incoming sources, up to 100 records per source. No new device credential or service installation. Only aggregate results, no document identifiers or originals. Empty results require a nonempty sample. Even a successful nonempty result does not certify arrival semantics or permit activation.

Acceptance: actual provider counts and known late-arriving issue date comparison from authorized office; then durable per-source watermark and exact issue date manifest, agent capability handshake and end-to-end original intake. No official send or production data mutation. 10.12.2026: DESEN status request sent via existing bridge, no matching response observed; live publication status not verified. No workaround for access controls.
