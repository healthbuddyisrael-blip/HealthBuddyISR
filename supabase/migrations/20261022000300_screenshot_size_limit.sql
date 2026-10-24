begin;

-- Screenshots are compressed by the app (≤1600px long side, JPEG ≈150–400KB;
-- src/lib/pilot/image.ts) and the server actions refuse larger images. This
-- caps every path — including direct Storage API uploads — at 1MB per object
-- in both evidence buckets (was 3MB). Existing objects are not touched.
update storage.buckets set file_size_limit = 1048576
where id in ('trainee-daily-evidence','pilot-step-evidence');

commit;
