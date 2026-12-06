# Spreadsheet automation

Open **Productivity → Automation** in the desktop app.

1. Choose a CSV or `.xlsx` file (up to 5 MB, 1,000 data rows, 200 columns). Legacy `.xls` is not supported. The first row supplies headers; Excel uses the first sheet. On successful import the **original file bytes and parsed cells are saved immediately in SQLite**, before building a queue. An import failure keeps the previously saved workspace.
2. Map the email, subject and body columns, then **Build queue**. Mapping selections are saved too.
3. Choose the sending account, daily maximum and interval. Daily limits start at 1, not 0. Every successfully sent Automation email automatically starts follow-up tracking with the schedule selected in Settings → Follow-up. Its stage limit, working-day rules and reminder time apply too. No extra toggle is required.
4. Click **Send mail** on any valid pending row to send that particular email. No checkbox is required for per-row sending. Or select multiple rows and use **Send next** / **Start automatic sending**.
5. Inspect **Done**, sent dates and **Follow-up active** badges. Click a message subject to expand its full body before sending.

## Saved workspace and progress

The latest original spreadsheet, parsed table, mapping, queue, selection and sending preferences survive tab changes and application restarts. Open **Manage spreadsheet** to change the mapping or replace the file. Still retains one active spreadsheet workspace, not a multi-file archive. Replacement asks for confirmation. Do not delete the original on your computer if you need an independent backup.

In the desktop app, data is in the local SQLite database. Original file bytes are a BLOB; delivery attempts and counters are recorded separately from the active queue. Clearing/replacing/rebuilding a queue does not delete delivery history or reset daily limits. The old localStorage queue is migrated on first successful load where possible. Original bytes from old imports cannot be recovered if they were never stored.

The progress summary displays **Done in this queue**, **Ready to send**, **Sent today**, and **Automation sends · all time**. The latter two include matching sent history reconciled from local messages. Sent history is retained when clearing the workspace. Counts refer to known locally recorded deliveries, not provider-wide statistics.

## Matching previous sends and follow-ups

Still compares queued rows with **successful delivery records and local outbound messages**, scoped to the selected sending account and recipient. Matching normalizes subject case, Unicode composition, line endings, non-breaking spaces and repeated whitespace. The body must still match after normalization. The currently configured default signature may be omitted from either side. A match is marked **Done**, with its send date and current follow-up status. It cannot be sent again from that row. Re-importing the same data does not reset those matches. Matching history is reflected in the daily/lifetime counters once, not on every refresh.

Matching deliberately does not rely on recipient alone: a genuinely different message to the same person must not be marked done accidentally. Substantively different messages, edited wording or unrecognized signatures are not automatically marked done. Durable successful send records still count even if the local message was removed or the spreadsheet was rebuilt. Failed attempts never count as proof of delivery. Use **Refresh sent status** to recheck immediately. Follow-up status is refreshed when you return to Automation and periodically while it is visible or running. Detection uses data already stored on this device; it does not fetch provider Sent folders, and cannot discover mail that has never been recorded locally.

## Execution and recovery

- Sending uses the main process and SQLite. Claims, daily attempts and intervals are enforced there, not only in the interface. Sends are serial; all per-row and bulk actions share the same limits. Attempts, including failures and reconciled known sends, conservatively count toward the daily cap.
- Still must remain open for automatic sending. Navigating away does not stop it. Pause allows an already-started SMTP send to finish. Restart always requires explicit confirmation to resume.
- Failed or interrupted sends require review and are never retried automatically. SMTP acceptance can be ambiguous: inspect Sent and your provider before starting a replacement send. Provider delivery is not exactly-once guaranteed.
- At the daily cap, automatic mode waits for the next local calendar day. Intervals are minimum delays, not exact deadlines. Device sleep can delay delivery.
- SQLite content is local, but **not encrypted**; it includes imported spreadsheets, message content and send history. Browser preview persists parsed data in localStorage only and cannot send automation mail or save original file bytes in SQLite.
- Automation sends initial messages only. Follow-up tracking creates reminders, not automatic follow-up replies.

Only send to recipients who expect your mail and respect your provider's sending rules.

## Local Trash

Inbox and reading-pane actions move whole conversations to local Trash and restore them. They do not move/delete provider-side mail. Permanent deletion and individual-message deletion are not implemented.


## Follow-up date tabs

Follow-ups opens on **Today**, showing only active conversations whose effective reminder date is today in your local timezone, including reminder hours later today. **Due** contains unfinished follow-ups dated before today. **Upcoming** contains future dates, including future snoozes. Snoozed items use the snoozed-until date, not the original reminder date. **Waiting** and **Completed** (including replied/cancelled) remain separate.

The displayed date buckets update every 30 seconds and when the window regains focus, so yesterday’s items move from Today to Due without restarting. This changes the list presentation, not reminder delivery times or automatic message sending.


Clicking a follow-up opens a reply draft addressed to its recipient using the original sending account and conversation. **Open conversation** remains available for reading without composing. Clicking a row never sends email automatically. Replies resolve `In-Reply-To` and `References` from saved message headers, so reopening a draft preserves threading. If the original Message-ID is missing, sending is blocked with a request to sync instead of silently creating an unthreaded message.


## Recipient email providers

Automation displays the recipient's email service beneath their address and in the per-row send confirmation. Public domains such as Gmail and Outlook are recognized locally. For custom domains, the desktop app looks up DNS MX records to identify hosts such as Google Workspace, Microsoft 365 or Zoho. These domain-only DNS queries use the system-configured DNS resolver; the mailbox name, subject and body are not included. Results are cached temporarily, with bounded lookup concurrency and timeouts.

Provider identification is a best-effort hint, not mailbox validation or a delivery guarantee. MX gateways (for example Proofpoint or Mimecast) are labelled as gateways because they can hide the actual mailbox host. Unsupported providers, offline DNS and missing MX records show Unknown. Sending does not wait for provider detection. Browser preview does not query DNS for custom domains.


## MX and SMTP recipient checks

Automation now requires a receiving MX record and successful SMTP `RCPT TO` acceptance before a pending recipient can be selected or sent. The row's **Send mail** button is hidden for invalid, checking, or inconclusive recipients. Manual batch and automatic sending skip these recipients, and the desktop send handler enforces the same check independently of the UI. Use **Recheck recipients** to refresh the display; completed checks are remembered and saved to the local database, so an already checked email is not probed again.

Checks disclose the recipient address to the destination mail server on TCP port 25, using `EHLO`, an empty envelope sender, and `RCPT TO`. They do not authenticate, issue `DATA`, or send message content. Connections use pinned public IPv4 addresses only; private, loopback, link-local, multicast, and reserved destinations are blocked. IPv6-only destinations are inconclusive. DNS and SMTP have bounded timeouts; at most three MX hosts are considered. Browser preview cannot verify recipients and never unlocks sending.

**This is not proof of delivery.** Catch-all domains may accept nonexistent recipients. Servers may reject probes due to policy or block port 25, greylist, require TLS, or refuse verification. Such inconclusive checks do not unlock sending. A recipient rejection may reflect policy rather than a nonexistent mailbox. MX/SMTP checks are separate from the provider-name hint described above. Live DNS/SMTP verification must be tested from the desktop network; this development sandbox does not permit outbound mail-server connections.

## Follow-up Excel / CSV import and export

The **Follow-ups** page includes **Import Excel / CSV**, **Download Excel template**, **Export Excel**, and **Export CSV**. Exports include all tracked conversations across the date tabs, not just the visible tab. They contain Email, Account (sending email address), Conversation ID, Subject, three empty message columns, Status, Next due, and Current stage (one-based). Exported message columns are intentionally blank: fill them with your own follow-up templates. Downloads contain recipient data; store and share them carefully.

1. Export your tracked conversations to Excel, or download the template.
2. Fill **Follow-up 1**, **Follow-up 2**, and **Follow-up 3** with the desired message bodies. Leave Account, Conversation ID, Email, and Subject unchanged when using an export.
3. Upload `.xlsx` or `.csv` (maximum 5 MB / 5,000 rows; first worksheet for Excel). Legacy `.xls` files are not supported. Only the Email header is required. Follow-up message columns are optional; choose Write my own message to enter bodies in the app.
4. Choose **Use spreadsheet messages** or **Write my own message**. With custom bodies, type your first, second, and third messages in the app; **Add another follow-up body** supports up to ten. Select recipient rows with their checkboxes (or Select all matched rows), choose a follow-up number separately on each row, then click **Review follow-up 1/2/3** on a selected matched row. Still opens a normal reply composer using the original account, recipient, subject and conversation thread, with the chosen body filled in. Review it and click Send normally. Uploading never sends anything.

Only existing tracked conversations can be matched. For an existing sent email not yet tracked, enable follow-up from Sent first. Unknown recipients, ambiguous matches, completed/replied/cancelled conversations and empty message cells cannot open replies. Email matching is case-insensitive; optional Account, Conversation ID and Subject disambiguate recipients with multiple conversations. Status, due dates and exported stage values are informational and never overwrite tracking data. Choosing a third message template does not skip or reset the reminder schedule: the normal stage advances only after a successful send.

Follow-up imports persist in local SQLite, including the original file bytes, parsed rows, messages and subjects. They restore after navigating away or restarting the desktop app. No imported file is uploaded to an external service. Excel exports use explicit string cells to avoid formulas. CSV exports prefix formula-like values with an apostrophe for spreadsheet safety; use Excel export for exact text round trips. Browser/desktop download handling saves the generated files through the normal download mechanism.


Custom follow-up bodies, row selections, per-row follow-up numbers and message-source choices are saved in the same local workspace. They are not written back to the source spreadsheet. You can choose different follow-up numbers for different recipients, and deselect rows to disable their review buttons. The default follow-up applies to rows without an individual choice. Opening a review is not a delivery confirmation; sending still happens explicitly in the composer, and its normal draft saving applies. Spreadsheet mode detects numbered message columns (up to ten); custom mode supports up to ten bodies.

### Business-email draft sheet layout (five follow-ups)

The importer also accepts the **Follow-up drafts** layout: Company Name, Business Email, Email Verification Status, Official Website, Company Category, Draft Status, Original Subject, Initial Email, and numbered **Follow-up N Subject / Follow-up N Message** pairs. The Excel template now uses this five-follow-up layout. Existing Email / Follow-up 1–3 files and recipient-only files remain supported. Spreadsheet mode detects numbered columns through follow-up 10, with at least three choices shown; missing message columns are treated as empty.

Business Email identifies the recipient; Original Subject is used to match the existing tracked conversation. Company Name is shown in the preview. Each row's chosen Follow-up N Subject and Message populate the reply composer while keeping the original conversation/thread and sending account. Blank follow-up subjects fall back to the normal reply subject. Initial Email is never sent as a follow-up. Website, category and draft-status fields do not change eligibility. Email Verification Status is only a sheet-provided label, **not** proof of MX/SMTP validation.

Literal escaped `\n`, `\r\n` and `\uXXXX` sequences in imported message and subject fields are decoded for draft sheets that store escaped text; multiline subjects are rejected. Imported subjects are limited to 1,000 characters. Existing match/terminal-status checks, row selection, manual review, and no-stage-override safeguards still apply. Download a Google Sheet as Excel (.xlsx) or CSV and upload it in Still; this feature does not add live Google Sheets synchronization or change the source sheet. No recipient addresses or message content from a real customer sheet are bundled into the app or its regression fixtures.


### Saved follow-up workspace and sending before the due date

The Follow-ups importer stores one current workspace in SQLite using a versioned migration. A new upload replaces it only after parsing and a successful save; failed imports retain the previous workspace. File bytes are stored as a BLOB. Parsed messages, subjects, selections and custom bodies are saved alongside it. **Clear saved import** removes the uploaded source and rows from the saved workspace (custom bodies remain available). Storage is local and not encrypted. Browser preview uses localStorage instead of SQLite and may hit browser storage quotas; storage failures are displayed rather than reported as successful saves.

The **All active** date tab includes due, upcoming, snoozed and waiting conversations. Dates are organizational filters, not a prerequisite for sending: imported rows match against the complete tracked-conversation list regardless of the selected date tab. You can manually review and send before a due date. Completed, replied and cancelled tracking remains blocked in spreadsheet matching. Emails that have never had follow-up tracking enabled must still be enabled from Sent before matching; this change does not send new unthreaded emails to unknown recipients.


### Automatic body fill from a saved import

The normal **Send follow-up** action in the follow-up list and reading pane now loads the saved import and fills the matching recipient's subject/body automatically. It automatically uses the next follow-up number from successfully recorded send history (with the existing stage as a fallback for older data), and respects the saved spreadsheet/custom body source. Saved manual template choices do not override the normal Send follow-up action. You do not need to select the row checkbox or open Review from the import table first. The composer retains the original conversation and sending account; click Send there without retyping. The normal send-confirmation setting still applies.

An explicitly reviewed row continues to use that row's chosen message directly. If no saved row matches, normal blank follow-up composition remains available. Duplicate matching imported rows, an empty chosen body, or a workspace-load failure show an error rather than silently substituting another message. Sending is never triggered merely by loading or filling a body.


### History-based follow-ups and progressive recipient checks

Previously sent emails and follow-up events are retained; they are not deleted when advancing a schedule. Active/date filters may hide terminal conversations, which remain available in Completed. The desktop follow-up list now includes a conversation-wide count of recorded follow-up-sent events, including previous tracking sequences. This count selects the next message so that the first recorded send uses follow-up 1, the next uses follow-up 2, and so on. Older progress without recorded events falls back to the existing current-stage value. If all imported message stages have been used, Still reports this rather than recycling the last body. It cannot reconstruct sends that were never recorded locally.

Imported follow-up rows no longer display message-body/subject previews: they show readiness/errors and the follow-up number. Automatic next-message selection is enabled by default; turn it off only for explicit manual template review. The normal Send follow-up action always uses history-based selection. The full body appears only in the composer (or custom body editor).

Automation now checks recipients individually in spreadsheet order and exposes each Send mail action immediately on successful verification, rather than waiting for five sequential checks to finish. Existing results are retained when a row is sent so unrelated rows do not flash back to Checking. Explicit Recheck clears displayed results and starts again; the service's short-lived caches still apply. Domain MX responses are cached separately from mailbox-specific SMTP results.

SMTP probes use a five-second per-connection limit and a shared twelve-second attempt budget per recipient (DNS operations have their own short timeouts). EHLO falls back to HELO when unsupported. Explicit mailbox-not-found responses are invalid; policy blocks, greylisting, blocked port 25, and inability to verify are inconclusive, not proof of a nonexistent address. The checker still sends no DATA or message content, still blocks private/reserved destinations, and still does not guarantee deliverability for catch-all mailboxes. Live DNS/SMTP behavior must be verified on the desktop network; tests exercise the SMTP protocol using simulated sockets without contacting recipient servers.

### Reliable body matching for subsequent follow-ups

Imported message matching tolerates reply-prefix (`Re:`), capitalization, Unicode normalization and whitespace differences in the original subject. An explicit Conversation ID takes precedence over a stale subject while recipient/account checks still apply. Older completed/cancelled tracking sequences no longer make a single active sequence ambiguous; multiple active matches still require disambiguation.

If saved rows exist for a recipient/account but none can be safely matched to the requested conversation, Still reports the matching problem instead of silently opening an empty imported body. Each composer opening also gets a fresh session identity so a repeated opening for the same thread loads its new body rather than retaining React state from an earlier opening. Regression coverage includes distinct recipients at first/second/third stages and three successive threaded sends without typing the imported bodies. These sending tests use the browser-preview path, not a live SMTP account.

### Single-escaped draft-cell compatibility

Some draft sheets contain literal single-backslash sequences such as `\u2014` and `\n`. The earlier decoder mistakenly matched only double-backslash forms, leaving subjects unmatched against Unicode sent subjects and message paragraphs undecoded. The shared decoder now handles both forms. It is used while parsing new spreadsheets, reading existing SQLite/browser-preview workspaces, matching subjects and resolving composer bodies. Existing saved imports are normalized on read without modifying their original file bytes or custom-written bodies, so reimport is not required. Regression fixtures cover actual single-backslash text as well as legacy double-backslash text; no real recipient data is included in tests.


### Catch-all recipients are sendable with a warning

After the real recipient is accepted by SMTP, the checker tries one randomly generated test recipient at the same domain in the same connection. If both are accepted, it returns a distinct **catch-all** result (a best-effort indication, not proof that every address exists). No DATA command is sent, so neither address receives a message. This extra recipient command discloses a generated test address to the destination server and stays within the existing connection timeout. If only the optional catch-all test is inconclusive, the already observed real-recipient acceptance is retained without claiming mailbox verification.

Automation displays Send mail for both ordinary accepted and catch-all results. Manual selection, batch/automatic sending and the desktop send handler share this eligibility rule. Catch-all sends show a warning in the row and send confirmation: the specific mailbox is unverified and delivery may bounce. Invalid mailboxes, missing MX records, and unknown checks without real-recipient acceptance remain blocked. Existing tracked follow-ups do not gain a catch-all restriction; their normal Send follow-up action remains available under existing active-conversation rules. Catch-all detection is not a guarantee of delivery and live network behavior still needs desktop validation.


### Consistent verification at send time

Each successful recipient check now includes a recipient-bound approval ID from the desktop checker. The UI sends that approval with the queue row; the desktop send handler validates the same approval without issuing a second DNS/SMTP probe. Approval validation is independent of DNS-result cache eviction. It does not trust a renderer-supplied status and cannot authorize a different recipient. Approvals are session state: after a restart, an already saved check is reused and a fresh approval is issued for it without re-probing; only an explicit Recheck re-runs DNS and SMTP. Unknown and invalid results receive no approval.

Expired accepted/catch-all results no longer unlock Send. The page updates its clock, automatically schedules renewed checks at expiry, and refreshes results after an expired/changed-approval error. If expiry occurs while a confirmation is open, sending stops with a recheck explanation rather than performing a hidden network probe. The queue's claim, duplicate-send protection, daily limit, interval and account validation still apply. The manual Send buttons now show those constraints before clicking: they disable while waiting for the interval, after the daily limit, without a valid account, or while preference edits are unsaved. The sending status displays the interval countdown/daily-limit reason.

This fixes disagreement between a stale visible Send action and a fresh send-time deliverability probe. It cannot guarantee that SMTP delivery succeeds: authentication, connectivity or destination-server rejection can still fail an actual send and will be reported separately.

### Check once per app session; three-attempt failure limit

Recipient verification no longer runs on an expiry timer. Success and catch-all acceptance stay sendable for the current desktop-process session, with the same recipient-bound approval used when sending. Pending recipients are checked one at a time; a failed verification is retried up to three total attempts, stopping immediately on success. Malformed addresses are rejected immediately without network probes.

Only **Recheck recipients** explicitly starts fresh attempts for settled results (including bypassing the MX cache and revoking previous approvals). Navigating away/back or queue refreshes reuse session results rather than probing again. A desktop restart starts a new verification session; checks already saved to the database are reused without re-probing. Settled results are bounded to 10,000 recipients per session; reaching that limit asks for a restart instead of evicting an approval behind a visible Send button. The one-second UI clock is only for the send-interval countdown; it does not perform email checks. The 15-second sent-status refresh also remains local and does not restart verification for unchanged rows.

This session-based policy supersedes the earlier five-minute approval expiry/automatic renewal described above. It intentionally does not guarantee future delivery; actual SMTP sending can still be rejected by the destination server.

### MX and SMTP failure handling

An empty MX answer or DNS `ENODATA` now uses the domain itself as the implicit MX (SMTP fallback). This is not used after NXDOMAIN, DNS timeouts or server failures. A single priority-zero Null MX (`.` or its resolver-normalized empty form) explicitly declares no receiving mail and remains blocked. Stray null entries alongside real MX hosts are ignored so those hosts can be checked.

For each of up to three priority-ordered MX hosts, the checker tries up to three distinct public IPv4 addresses within the existing 12-second lookup budget. An unavailable address or thrown connection error no longer prevents trying another address or backup MX. Private/reserved addresses remain blocked. IPv6-only destinations are still unsupported and cannot be verified by this checker.

SMTP connections that close without a final reply settle immediately. Enhanced `5.7.x` policy rejections remain inconclusive even if their text mentions an unknown user. The final result retains the SMTP diagnostic, including possible blocked outbound port 25. There is no periodic recheck and no email DATA is sent. Local/provider port restrictions, greylisting and servers that refuse verification can still prevent a successful check even for a real mailbox.

### Microsoft-hosted mail and once-only saved checks

Microsoft-hosted mail — consumer Outlook domains and Microsoft 365 / Exchange Online — accepts every recipient at SMTP and rejects unknown mailboxes only after `DATA`, which the checker never sends. Microsoft's definitive `550 5.1.10 RESOLVER.ADR.RecipientNotFound` reply is now recognized as a nonexistent mailbox when a server does reject at `RCPT TO`, and sender-side `5.1.0` denials stay inconclusive. When a Microsoft check cannot confirm or refute the mailbox — throttled or blocked probes, or MX hosts with no resolvable address — the result is **catch-all style: sendable with a warning that the specific mailbox is unverified and delivery may bounce**, instead of a failed check. Definitive rejections stay invalid. The same fallback applies to the well-known Outlook consumer domains even when DNS lookups fail entirely.

Every completed check is now saved to the local database. An email that has been checked once is **already checked**: later sessions (and later queue loads) reuse the saved result without another DNS or SMTP probe, and issue a fresh sending approval for it. Only **Recheck recipients** re-probes and replaces the stored outcome. The saved record keeps the outcome and reason only; sending approvals remain session state, so a displayed result is still required before any send.

### Inconclusive checks are not failed mailboxes

A check that ends because of timeouts, greylisting, throttling, policy refusals, DNS resolver failures or blocked outbound port 25 is now reported as **unverified**, not as a failed address. Only an explicit mailbox rejection — a `550`/`551`/`553` reply whose text names an unknown mailbox, Null MX, or NXDOMAIN for the domain — is remembered as unusable. Before this change every failed probe was stored as `Not valid for sending`, so a temporary network problem (or a recipient provider that refuses third-party probes) blocked a real address until someone pressed Recheck.

Provider-hosted mail that cannot answer an unauthenticated probe is treated like the Microsoft case, **sendable with an unverified warning**. Proton (`mail.protonmail.ch`) rate-limits and defers unfamiliar probers, and Zoho (`mx.zoho.*`) rejects or defers unauthenticated third-party probes with `5.7.x` policy codes; both routinely refuse probes for perfectly valid mailboxes. Their explicit unknown-mailbox rejections still mark an address invalid. The row shows **Unverified · send with caution** for these results instead of the verified label, and the send confirmation repeats that delivery may bounce.

Saved results are now reusable only when they are a verdict. A stored `status = 'unknown'` is probed again on the next check instead of being replayed. On startup, saved rows from earlier builds that were never a confirmed mailbox rejection (a stored `unknown`, or any `Not valid for sending …` row) are cleared once so the addresses are actually checked again. Definitive rejections, Null MX and NXDOMAIN results are kept.

An explicit rejection from the receiving server is not retried: the retry allowance only covers failures a retry could change (an MX lookup that failed for a transient reason). The previous "3 attempts" label is gone with it.

### Short verification labels instead of a paragraph

The queue's Action column is narrow, so it no longer prints the whole check explanation. An unusable or inconclusive check shows one short line — **Verification failed** — and the stored message is equally short (`Verification failed: <last SMTP/DNS result>. Recheck to try again.`). The raw diagnostic stays in the cell's tooltip.

The status pill now distinguishes the states that used to look identical: **Checking** while the first probe runs, **Not verified** when a settled result cannot unlock sending, **Ready** only for a passed check, and **Invalid data** for an unreadable spreadsheet row. Older builds showed **Ready** even when the check had failed, which made a blocked row look sendable.

The wording no longer claims the mailbox is bad. Network, policy and provider-throttling failures still say only that verification failed — Proton and Zoho refuse third-party probes, so a failed check is not proof the address is invalid.

