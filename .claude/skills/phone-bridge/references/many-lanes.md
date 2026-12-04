# Several lanes, one phone

Every session posts as the OWNER account, so the page cannot tell lanes apart: it runs every OWNER ` ```apex-cmd `
comment created after its hello, oldest first (`js/agent/apex-bridge.js`). On 2026-11-18 two sessions posted the
same block seconds apart because the hand-over of who drives crossed in flight, and a third lane's request was already queued.

- **One driver, enforced by the page (#7921 m4).** The bridge issue's body carries two lines, each at the start of a row:
  `driver: <host>:<session id>` (host `cloud` | `cursor` | `codex` | `grok`) and `lease-until: <ISO UTC>`. While the
  lease is live the page runs only commands whose fence carries `"by":"<that driver>"`
  (`{"cmd":"ping","by":"cloud:cse_…"}`) and answers every other one `{ok:false, error:"not-driver", driver, until}`.
  No `driver:` line, or a `lease-until` in the past, leaves the link open to every OWNER command. A `driver:` with no
  readable `lease-until` holds until the body changes. A poll that finds commands reads the body before running them,
  at most every 60 s (`LEASE_MS`), so a hand-over takes up to a minute to hold. Until one body read has succeeded on
  the link, commands wait (unrun, not refused). Only an OWNER-authored bridge issue's body counts, and lines inside a
  ``` fence never do, so a format example in the body is safe. The lease keeps honest lanes apart; it is not a
  security boundary (every lane posts as the OWNER and `by` is self-asserted). Hand-over is a body edit by the current
  driver; the new driver posts nothing until it has read the edited body. A lane that needs a reading asks the driver
  in a plain comment naming the command. Send `by` on every command even with no lease: it costs nothing, and a lease
  added mid-run then holds.
- **One bridge issue per device.** A device links to one issue (`?apex=1&bridge=<n>`, or SETTINGS › CLAUDE LINK… on the
  Home Screen app), so the iPhone, Mac Chrome and Mac Safari each get their own issue, titled `Phone bridge — <device>`,
  each with its own `driver:` / `lease-until:` lines. Their checks of one window then run at the same time, and a
  command meant for the Mac never lands on the phone.
- **Read the queue first.** Before posting, count the OWNER `apex-cmd` comments since the newest hello that have no
  reply with a matching `re`. They run before yours.
- **Link, queue, then send him in.** Bryce reads chat on the same phone, and the page neither polls nor draws while
  it is hidden. Commands posted before a hello are never replayed (SKILL.md §2), so the order is: get the hello,
  post every command block, and only then send Bryce ONE message: keep the game in front until the badge reads
  `CLAUDE LINK · <N> · TAP TO END`. N is the number of commands since that hello, other lanes' included; a `batch`
  counts as 1.
- **A new hello after your posts** (a reload, `path`, `bench start`, a cold launch of the Home Screen app) means the
  count restarted at 0 and the queue was dropped. Post the blocks again; never ask him to resend anything.
- **Do not ask mid-run.** A question in chat takes the game off screen. If nothing arrives, wait for the count he
  was given, then read the thread.
