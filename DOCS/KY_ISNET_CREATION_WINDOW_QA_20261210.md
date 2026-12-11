# İşNet creation-window QA / 10.12.2026

REV02 #873 merged at 35fda5ce; CI 48576025287 success. This package prepares the missing incremental SOAP acceptance, not a production scheduler switch.

Original user-supplied InvoiceService WSDL parsed: 53 operations; SearchInvoiceRequest and SearchDespatchAdviceRequest expose matching Min/Max*CreationDate xs:dateTime. Response types expose corresponding creation date. Their real arrival semantics and time zone remain unverified. Issue date must not be conflated with creation time: a late-arriving older invoice would fail the existing archive and UBL issue date checks if the window were reused.

Native export probeOfficeCreationWindow: company verification, fixed incoming operations, strict UTC input, <=24h, <=100 records, exact WSDL fields, explicit provider timezone, bounded pagination and dedup. Only aggregate result returned; no ETTN/VKN, XML/PDF, or ERP writes. Empty result is not proof that provider creation time means arrival. Existing agent/worker task contract remains unchanged; no automatic invocation, official send, migration or billing change.

Acceptance gates: from authorized office IP, use known nonempty windows for both sources; compare provider counts with issue-date search and independently verified late-arrival sample; timezone and page consistency. Then implement durable per-tenant/source checkpoint with overlap and per-document verified issue date for original downloads, only advance after durable handoff. Agent capability handshake required to prevent legacy agent silently using issue date. Retain long-range reconciliation. Do not activate based on mock tests alone.
