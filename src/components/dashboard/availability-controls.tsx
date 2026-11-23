"use client";

import { useActionState, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { formatDate } from "@/lib/format";
import type {
  AddedExceptionBlock,
  OwnerExceptionItem,
  OwnerWeekdaySchedule,
  RemovedExceptionBlock,
  UpdatedExceptionBlock,
  WeeklyHoursRow,
} from "@/services/availability";
import type { ValidationIssue } from "@/validation";

import {
  ActionOutcomeBanner,
  type OwnerActionOutcome,
  type SuccessFeedback,
} from "./action-feedback";

const WEEKDAY_NAMES: ReadonlyArray<string> = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

export type UpdateWeeklyHoursAction = (
  input: unknown,
) => Promise<OwnerActionOutcome<WeeklyHoursRow[]>>;

export type AddExceptionBlockAction = (
  input: unknown,
) => Promise<OwnerActionOutcome<AddedExceptionBlock>>;

export type UpdateExceptionBlockAction = (
  input: unknown,
) => Promise<OwnerActionOutcome<UpdatedExceptionBlock>>;

export type RemoveExceptionBlockAction = (
  input: unknown,
) => Promise<OwnerActionOutcome<RemovedExceptionBlock>>;

function humanizeWeeklyIssuePath(path: string): string {
  const match = /^([0-6])(?:\.weekday|\.hours(?:\.(opens|closes))?)?$/.exec(
    path,
  );

  if (!match) {
    return path;
  }

  const dayName = WEEKDAY_NAMES[Number(match[1])] ?? `Day ${match[1]}`;
  const field = match[2];

  return field ? `${dayName} ${field}` : dayName;
}

export async function runUpdateWeeklyHoursForm(
  onUpdateWeeklyHours: UpdateWeeklyHoursAction,
  _previous: OwnerActionOutcome<WeeklyHoursRow[]> | null,
  formData: FormData,
): Promise<OwnerActionOutcome<WeeklyHoursRow[]>> {
  const entries = WEEKDAY_NAMES.map((_name, weekday) => {
    const isOpen = formData.get(`weekday_${weekday}_open`) !== null;
    const opens = String(formData.get(`weekday_${weekday}_opens`) ?? "").trim();
    const closes = String(
      formData.get(`weekday_${weekday}_closes`) ?? "",
    ).trim();

    return {
      weekday,
      hours: isOpen ? { opens, closes } : null,
    };
  });

  const outcome = await onUpdateWeeklyHours(entries);

  if (outcome.status !== "invalid") {
    return outcome;
  }

  return {
    status: "invalid",
    issues: outcome.issues.map((issue) => ({
      ...issue,
      path: humanizeWeeklyIssuePath(issue.path),
    })),
  };
}

export async function runAddExceptionBlockForm(
  onAddExceptionBlock: AddExceptionBlockAction,
  _previous: OwnerActionOutcome<AddedExceptionBlock> | null,
  formData: FormData,
): Promise<OwnerActionOutcome<AddedExceptionBlock>> {
  const date = String(formData.get("date") ?? "").trim();
  const mode = String(formData.get("mode") ?? "hours");
  const startsAt = String(formData.get("startsAt") ?? "").trim();
  const endsAt = String(formData.get("endsAt") ?? "").trim();

  if (mode === "closed") {
    return onAddExceptionBlock({ date });
  }

  if (startsAt.length === 0 && endsAt.length === 0) {
    return onAddExceptionBlock({ date, startsAt: "", endsAt: "" });
  }

  return onAddExceptionBlock({
    date,
    ...(startsAt.length > 0 ? { startsAt } : {}),
    ...(endsAt.length > 0 ? { endsAt } : {}),
  });
}

export async function runUpdateExceptionBlockForm(
  onUpdateExceptionBlock: UpdateExceptionBlockAction,
  _previous: OwnerActionOutcome<UpdatedExceptionBlock> | null,
  formData: FormData,
): Promise<OwnerActionOutcome<UpdatedExceptionBlock>> {
  const id = String(formData.get("exceptionId") ?? "").trim();
  const date = String(formData.get("date") ?? "").trim();
  const mode = String(formData.get("mode") ?? "hours");
  const startsAt = String(formData.get("startsAt") ?? "").trim();
  const endsAt = String(formData.get("endsAt") ?? "").trim();

  if (mode === "closed") {
    return onUpdateExceptionBlock({ id, date });
  }

  return onUpdateExceptionBlock({
    id,
    date,
    startsAt,
    endsAt,
  });
}

export async function runRemoveExceptionBlockForm(
  onRemoveExceptionBlock: RemoveExceptionBlockAction,
  _previous: OwnerActionOutcome<RemovedExceptionBlock> | null,
  formData: FormData,
): Promise<OwnerActionOutcome<RemovedExceptionBlock>> {
  const exceptionId = formData.get("exceptionId");

  return onRemoveExceptionBlock(
    typeof exceptionId === "string" ? exceptionId : "",
  );
}

function describeWeeklySuccess(rows: WeeklyHoursRow[]): SuccessFeedback {
  return {
    tone: "ok",
    message:
      rows.length === 0
        ? "Weekly hours saved. Every weekday is currently closed."
        : `Weekly hours saved (${rows.length} ${rows.length === 1 ? "open day" : "open days"}).`,
  };
}

function describeAddExceptionSuccess(
  added: AddedExceptionBlock,
): SuccessFeedback {
  if (added.ambiguousLocalTime) {
    return {
      tone: "warning",
      message: `Exception block saved for ${added.block.date}. One of the entered times occurs twice during the daylight-saving fall-back transition, so the earlier occurrence was stored.`,
    };
  }

  if (added.block.startsAt === null) {
    return {
      tone: "ok",
      message: `Date ${added.block.date} marked closed all day.`,
    };
  }

  return {
    tone: "ok",
    message: `Opening hours block added for ${added.block.date}.`,
  };
}

function describeUpdateExceptionSuccess(
  updated: UpdatedExceptionBlock,
): SuccessFeedback {
  if (updated.ambiguousLocalTime) {
    return {
      tone: "warning",
      message: `Exception block updated for ${updated.block.date}. One of the entered times occurs twice during fall-back, so the earlier occurrence was stored.`,
    };
  }

  return {
    tone: "ok",
    message: `Updated exception for ${updated.block.date}.`,
  };
}

function describeRemoveExceptionSuccess(): SuccessFeedback {
  return {
    tone: "ok",
    message: "Exception block removed.",
  };
}

function fieldIssueFor(
  issues: ValidationIssue[] | null,
  fieldName: string,
): string | null {
  if (issues === null) {
    return null;
  }

  const matched = issues.find((issue) => issue.path === fieldName);

  return matched ? matched.message : null;
}

const TIMELINE_HOURS = Array.from({ length: 24 }, (_, idx) => idx);

function parseMinutesOrNull(hhmm: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!match) {
    return null;
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

function WeekdayRowEditor({ day }: { day: OwnerWeekdaySchedule }) {
  const [isOpen, setIsOpen] = useState(day.isOpen);
  const [opens, setOpens] = useState(day.opens);
  const [closes, setCloses] = useState(day.closes);

  const openId = `weekday-${day.weekday}-open`;
  const opensId = `weekday-${day.weekday}-opens`;
  const closesId = `weekday-${day.weekday}-closes`;

  const openMinutes = parseMinutesOrNull(opens);
  const closeMinutes = parseMinutesOrNull(closes);
  const validSpan =
    isOpen &&
    openMinutes !== null &&
    closeMinutes !== null &&
    closeMinutes > openMinutes;
  const durationHoursLabel = validSpan
    ? `${Math.round(((closeMinutes - openMinutes) / 60) * 10) / 10}h open`
    : isOpen
      ? "Set hours"
      : "Closed";

  return (
    <div
      data-weekday-row={day.weekday}
      className={`flex flex-col gap-3 p-4 transition-colors ${
        isOpen ? "bg-card" : "bg-muted/45"
      }`}
    >
      <div className="grid gap-3 sm:grid-cols-[11.5rem_minmax(0,1fr)_minmax(0,1fr)] sm:items-end">
        <div className="flex flex-col gap-1.5">
          <Badge
            variant={isOpen ? "default" : "muted"}
            className="w-fit font-mono text-[10px]"
          >
            {durationHoursLabel}
          </Badge>
          <label
            htmlFor={openId}
            className="inline-flex min-h-8 cursor-pointer items-center gap-2.5 text-sm font-medium text-foreground"
          >
            <input
              id={openId}
              name={`weekday_${day.weekday}_open`}
              type="checkbox"
              checked={isOpen}
              onChange={(event) => setIsOpen(event.target.checked)}
              aria-label={`Open ${day.dayName}`}
              className="size-4 rounded border border-input bg-background accent-primary outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring"
            />
            <span>Open {day.dayName}</span>
          </label>
        </div>

        <label
          htmlFor={opensId}
          className={`flex flex-col gap-1.5 transition-opacity ${
            isOpen ? "" : "opacity-55"
          }`}
        >
          <span className="text-xs font-medium text-muted-foreground">
            {`${day.dayName} opens (24h HH:MM)`}
          </span>
          <Input
            id={opensId}
            name={`weekday_${day.weekday}_opens`}
            type="text"
            inputMode="numeric"
            placeholder={isOpen ? "09:00" : "Closed"}
            value={opens}
            onChange={(event) => setOpens(event.target.value)}
          />
        </label>

        <label
          htmlFor={closesId}
          className={`flex flex-col gap-1.5 transition-opacity ${
            isOpen ? "" : "opacity-55"
          }`}
        >
          <span className="text-xs font-medium text-muted-foreground">
            {`${day.dayName} closes (24h HH:MM)`}
          </span>
          <Input
            id={closesId}
            name={`weekday_${day.weekday}_closes`}
            type="text"
            inputMode="numeric"
            placeholder={isOpen ? "17:00" : "Closed"}
            value={closes}
            onChange={(event) => setCloses(event.target.value)}
          />
        </label>
      </div>

      {/* 24-hour visual availability timeline */}
      <div
        aria-hidden="true"
        data-weekday-timeline={day.weekday}
        className="grid grid-cols-24 gap-0.5 pt-0.5"
      >
        {TIMELINE_HOURS.map((hour) => {
          const hourStart = hour * 60;
          const hourEnd = (hour + 1) * 60;
          const active =
            validSpan && closeMinutes > hourStart && openMinutes < hourEnd;

          return (
            <span
              key={hour}
              className={`h-1.5 rounded-xs transition-colors ${
                active ? "bg-primary/80" : "bg-muted/60"
              }`}
            />
          );
        })}
      </div>
    </div>
  );
}

export function WeeklyHoursEditor({
  week,
  onUpdateWeeklyHours,
}: {
  week: OwnerWeekdaySchedule[];
  onUpdateWeeklyHours: UpdateWeeklyHoursAction;
}) {
  const [outcome, submitAction, pending] = useActionState(
    (
      previous: OwnerActionOutcome<WeeklyHoursRow[]> | null,
      formData: FormData,
    ) => runUpdateWeeklyHoursForm(onUpdateWeeklyHours, previous, formData),
    null,
  );

  return (
    <form
      action={submitAction}
      data-weekly-hours-form=""
      className="flex flex-col gap-4"
    >
      <ActionOutcomeBanner
        outcome={outcome}
        describeSuccess={describeWeeklySuccess}
      />

      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        <div
          aria-hidden="true"
          className="flex items-center justify-between bg-muted/30 px-4 py-2 font-mono text-[10px] text-muted-foreground"
        >
          <span>00:00</span>
          <span>06:00</span>
          <span>12:00</span>
          <span>18:00</span>
          <span>24:00</span>
        </div>
        {week.map((day) => (
          <WeekdayRowEditor
            key={`${day.weekday}-${day.isOpen}-${day.opens}-${day.closes}`}
            day={day}
          />
        ))}
      </div>

      <div>
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? "Saving weekly hours…" : "Save weekly hours"}
        </Button>
      </div>
    </form>
  );
}

export function AddExceptionForm({
  today,
  onAddExceptionBlock,
}: {
  today: string;
  onAddExceptionBlock: AddExceptionBlockAction;
}) {
  const [mode, setMode] = useState<"hours" | "closed">("hours");
  const [outcome, submitAction, pending] = useActionState(
    (
      previous: OwnerActionOutcome<AddedExceptionBlock> | null,
      formData: FormData,
    ) => runAddExceptionBlockForm(onAddExceptionBlock, previous, formData),
    null,
  );

  const issues = outcome?.status === "invalid" ? outcome.issues : null;
  const dateIssue = fieldIssueFor(issues, "date");
  const startsIssue = fieldIssueFor(issues, "startsAt");
  const endsIssue = fieldIssueFor(issues, "endsAt");
  const ambiguousSaved =
    outcome?.status === "ok" && outcome.data.ambiguousLocalTime;
  const isClosingAllDay = mode === "closed";

  return (
    <form
      action={submitAction}
      data-add-exception-form=""
      className="flex flex-col gap-4 rounded-xl border border-border bg-background p-4"
    >
      <div
        data-ambiguous-local-time={ambiguousSaved ? "true" : undefined}
        className="contents"
      >
        <ActionOutcomeBanner
          outcome={outcome}
          describeSuccess={describeAddExceptionSuccess}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="exception-date" className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-foreground">
              Date (YYYY-MM-DD)
            </span>
            <Input
              id="exception-date"
              name="date"
              type="text"
              inputMode="numeric"
              placeholder="YYYY-MM-DD"
              defaultValue={today}
              aria-invalid={dateIssue !== null ? true : undefined}
              aria-describedby={
                dateIssue !== null ? "exception-date-error" : undefined
              }
            />
          </label>
          {dateIssue !== null ? (
            <p id="exception-date-error" className="text-xs text-destructive">
              {dateIssue}
            </p>
          ) : null}
        </div>

        <label htmlFor="exception-mode" className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-foreground">
            Exception mode
          </span>
          <select
            id="exception-mode"
            name="mode"
            defaultValue="hours"
            onInput={(event) =>
              setMode(
                event.currentTarget.value === "closed" ? "closed" : "hours",
              )
            }
            onBlur={(event) =>
              setMode(event.target.value === "closed" ? "closed" : "hours")
            }
            className="h-9 w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground shadow-2xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring"
          >
            <option value="hours">Custom opening hours block</option>
            <option value="closed">Close studio all day</option>
          </select>
        </label>

        <div
          className={`flex flex-col gap-1.5 transition-opacity ${
            isClosingAllDay ? "opacity-50" : ""
          }`}
        >
          <label
            htmlFor="exception-starts-at"
            className="flex flex-col gap-1.5"
          >
            <span className="text-sm font-medium text-foreground">
              Starts at (24h HH:MM)
            </span>
            <Input
              id="exception-starts-at"
              name="startsAt"
              type="text"
              inputMode="numeric"
              disabled={isClosingAllDay}
              placeholder={isClosingAllDay ? "Closed all day" : "10:00"}
              aria-invalid={startsIssue !== null ? true : undefined}
              aria-describedby={
                startsIssue !== null ? "exception-starts-error" : undefined
              }
            />
          </label>
          {startsIssue !== null ? (
            <p id="exception-starts-error" className="text-xs text-destructive">
              {startsIssue}
            </p>
          ) : null}
        </div>

        <div
          className={`flex flex-col gap-1.5 transition-opacity ${
            isClosingAllDay ? "opacity-50" : ""
          }`}
        >
          <label htmlFor="exception-ends-at" className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-foreground">
              Ends at (24h HH:MM)
            </span>
            <Input
              id="exception-ends-at"
              name="endsAt"
              type="text"
              inputMode="numeric"
              disabled={isClosingAllDay}
              placeholder={isClosingAllDay ? "Closed all day" : "14:00"}
              aria-invalid={endsIssue !== null ? true : undefined}
              aria-describedby={
                endsIssue !== null ? "exception-ends-error" : undefined
              }
            />
          </label>
          {endsIssue !== null ? (
            <p id="exception-ends-error" className="text-xs text-destructive">
              {endsIssue}
            </p>
          ) : null}
        </div>
      </div>

      <div>
        <Button
          type="submit"
          variant={isClosingAllDay ? "destructive" : "default"}
          size="lg"
          disabled={pending}
        >
          {pending
            ? "Saving exception…"
            : isClosingAllDay
              ? "Close studio for date"
              : "Add exception"}
        </Button>
      </div>
    </form>
  );
}

export function ExceptionRowControls({
  item,
  onUpdateExceptionBlock,
  onRemoveExceptionBlock,
}: {
  item: OwnerExceptionItem;
  onUpdateExceptionBlock?: UpdateExceptionBlockAction;
  onRemoveExceptionBlock: RemoveExceptionBlockAction;
}) {
  const [editing, setEditing] = useState(false);

  const [removeOutcome, submitRemove, removePending] = useActionState(
    (
      previous: OwnerActionOutcome<RemovedExceptionBlock> | null,
      formData: FormData,
    ) =>
      runRemoveExceptionBlockForm(onRemoveExceptionBlock, previous, formData),
    null,
  );

  const [updateOutcome, submitUpdate, updatePending] = useActionState(
    (
      previous: OwnerActionOutcome<UpdatedExceptionBlock> | null,
      formData: FormData,
    ) =>
      onUpdateExceptionBlock
        ? runUpdateExceptionBlockForm(
            onUpdateExceptionBlock,
            previous,
            formData,
          )
        : Promise.resolve({
            status: "denied",
          } as OwnerActionOutcome<UpdatedExceptionBlock>),
    null,
  );

  const summary = item.isClosed
    ? `${formatDate(item.date)} full-day closure`
    : `${formatDate(item.date)} ${item.localStartsAt} to ${item.localEndsAt}`;

  const dateId = `edit-exception-${item.id}-date`;
  const modeId = `edit-exception-${item.id}-mode`;
  const startsId = `edit-exception-${item.id}-starts`;
  const endsId = `edit-exception-${item.id}-ends`;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {onUpdateExceptionBlock ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setEditing(true)}
            aria-expanded={editing}
            aria-label={`Edit ${summary}`}
          >
            Edit
          </Button>
        ) : null}

        <form action={submitRemove} data-remove-exception-form="">
          <input type="hidden" name="exceptionId" value={item.id} />
          <Button
            type="submit"
            variant="outline"
            size="sm"
            disabled={removePending}
            aria-label={`Remove ${summary}`}
          >
            {removePending ? "Removing…" : "Remove"}
          </Button>
        </form>
      </div>

      <ActionOutcomeBanner
        outcome={removeOutcome}
        describeSuccess={describeRemoveExceptionSuccess}
      />
      <ActionOutcomeBanner
        outcome={updateOutcome}
        describeSuccess={describeUpdateExceptionSuccess}
      />

      {onUpdateExceptionBlock ? (
        <Sheet open={editing} onOpenChange={setEditing}>
          <SheetContent side="right" className="overflow-y-auto">
            <SheetHeader>
              <SheetTitle>Edit date exception</SheetTitle>
              <SheetDescription className="sr-only">
                Edit date exception form
              </SheetDescription>
            </SheetHeader>

            <div className="flex flex-col gap-4 px-5 pb-6">
              <ActionOutcomeBanner
                outcome={updateOutcome}
                describeSuccess={describeUpdateExceptionSuccess}
              />

              <form
                action={submitUpdate}
                data-update-exception-form=""
                className="flex flex-col gap-4"
              >
                <input type="hidden" name="exceptionId" value={item.id} />

                <label htmlFor={dateId} className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium text-muted-foreground">
                    Date (YYYY-MM-DD)
                  </span>
                  <Input
                    id={dateId}
                    name="date"
                    type="text"
                    defaultValue={item.date}
                  />
                </label>

                <label htmlFor={modeId} className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium text-muted-foreground">
                    Exception type
                  </span>
                  <select
                    id={modeId}
                    name="mode"
                    defaultValue={item.isClosed ? "closed" : "hours"}
                    className="h-8 w-full rounded-lg border border-input bg-background px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring"
                  >
                    <option value="hours">Custom hours</option>
                    <option value="closed">Closed all day</option>
                  </select>
                </label>

                <div className="grid gap-4 sm:grid-cols-2">
                  <label htmlFor={startsId} className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted-foreground">
                      Starts (24h HH:MM)
                    </span>
                    <Input
                      id={startsId}
                      name="startsAt"
                      type="text"
                      defaultValue={item.localStartsAt ?? ""}
                      placeholder="09:00"
                    />
                  </label>

                  <label htmlFor={endsId} className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted-foreground">
                      Ends (24h HH:MM)
                    </span>
                    <Input
                      id={endsId}
                      name="endsAt"
                      type="text"
                      defaultValue={item.localEndsAt ?? ""}
                      placeholder="17:00"
                    />
                  </label>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setEditing(false)}
                  >
                    Close
                  </Button>
                  <Button type="submit" disabled={updatePending}>
                    {updatePending ? "Saving…" : "Save exception"}
                  </Button>
                </div>
              </form>
            </div>
          </SheetContent>
        </Sheet>
      ) : null}
    </div>
  );
}

// Preserved alias for backwards-compatible callers.
export function RemoveExceptionForm({
  item,
  onRemoveExceptionBlock,
}: {
  item: OwnerExceptionItem;
  onRemoveExceptionBlock: RemoveExceptionBlockAction;
}) {
  return (
    <ExceptionRowControls
      item={item}
      onRemoveExceptionBlock={onRemoveExceptionBlock}
    />
  );
}
