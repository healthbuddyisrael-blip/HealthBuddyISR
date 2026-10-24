import { Pagination } from "@/components/shared/pagination";
import Form from "next/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** Admin activity links always carry the selected calendar week. */
export function weekHref(path: string, week: string, page = 1, search = "") {
  const params = new URLSearchParams({ week });
  if (page > 1) params.set("page", String(page));
  if (search) params.set("q", search);
  return `${path}?${params}`;
}
export function AnalyticsSearch({
  path,
  week,
  search,
  label,
}: {
  path: string;
  week: string;
  search: string;
  label: string;
}) {
  return (
    <Form
      key={`${path}:${search}`}
      action={path}
      className="flex flex-wrap items-end gap-3"
    >
      <input type="hidden" name="week" value={week} />
      <div className="min-w-40 flex-1">
        <label
          htmlFor="analytics-search"
          className="mb-2 block text-sm font-semibold"
        >
          {label}
        </label>
        <Input
          id="analytics-search"
          type="search"
          name="q"
          defaultValue={search}
          maxLength={200}
        />
      </div>
      <Button type="submit" variant="outline">
        חיפוש
      </Button>
    </Form>
  );
}
export function AnalyticsPagination({
  path,
  week,
  search,
  page,
  total,
}: {
  path: string;
  week: string;
  search: string;
  page: number;
  total: number;
}) {
  return (
    <Pagination
      previous={page > 1 ? weekHref(path, week, page - 1, search) : undefined}
      next={
        total > page * 25 ? weekHref(path, week, page + 1, search) : undefined
      }
    />
  );
}
