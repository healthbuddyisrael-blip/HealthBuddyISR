"use client";
import { useState } from "react";
import { WeeklyStepCalendar } from "./weekly-step-calendar";
import { DayDetailDialog } from "@/components/coach/day-detail-dialog";
import type { Day } from "@/lib/steps/model";

export function ReadOnlyStepCalendar({
  days,
  today,
  week,
  basePath,
}: {
  days: Day[];
  today: string;
  week: string;
  basePath: string;
}) {
  const [selected, setSelected] = useState<Day | null>(null);
  return (
    <>
      <WeeklyStepCalendar
        days={days}
        today={today}
        week={week}
        basePath={basePath}
        pending={false}
        onEdit={(day) => {
          if (!day.future) setSelected(day);
        }}
      />
      {selected && (
        <DayDetailDialog day={selected} onClose={() => setSelected(null)} />
      )}
    </>
  );
}
