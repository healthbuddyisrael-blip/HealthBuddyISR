# Production baseline before shared daily development

Read-only Vercel verification on October 11, 2026 returned READY production
deployment `dpl_FRgSMjxcVDYhgRFGU2KjfQtWoKUr`. The preserved release checkout is
`.local-postgres/healthbuddyisr-deployment-repo`, main commit
`6a43ce4a7000ca57b836b99e2f7afe12dbdbe98f` (documentation follow-up).
The audit verified 14 production migrations through `20261011000100`, nine RLS
application tables, two enrolled trainees and no manual weekly pilot reports.
The pending `20261011000200` was not applied. It is replaced during this phase;
none of the 14 previously applied migrations are edited.

The old pending application depended on `pilot_daily_rollout`,
`pilot_daily_reports`, `pilot_daily_audit`, `pilot-daily-evidence`, and the
coach-only save/overview RPCs. These dependencies must be removed together.
The replacement uses canonical `daily_steps` and additive revision/review data.

No production migrations, deployments, test accounts, or report writes are
authorized in this phase. All database/browser fixtures must stay on loopback.
