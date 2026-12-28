import { type OpeningHours, openingHoursSchema } from "@forge/schema";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";
import { isApiError } from "../../api/client";
import { api } from "../../api/endpoints";
import type {
  BookingEmployeeView,
  BookingServiceView,
  BookingSettings,
  BookingSetup,
} from "../../api/types";
import { hasErrors } from "../../editor/validation";
import { deepEqual } from "../../editor/values";
import { schemaErrors } from "../../editor/zod-errors";
import { type Messages, useI18n } from "../../i18n";
import { Button } from "../../ui/button";
import { Dialog } from "../../ui/dialog";
import { Checkbox, FieldShell, Input, Select, Textarea, useFieldId } from "../../ui/field";
import { Badge, Card, EmptyState, Icon, Notice, PageHeader, Spinner } from "../../ui/misc";
import { Switch } from "../../ui/switch";
import { useToast } from "../../ui/toast";
import { useBookingSetup } from "./bookings-data";
import { useSite } from "./data";
import { OpeningHoursEditor } from "./opening-hours-editor";
import { planRefusal, useModule } from "./plan-data";
import { SiteScreen } from "./site-layout";

const emptyHours: OpeningHours = { weekly: {} };

function setupFailure(error: unknown, t: Messages): string {
  const refusal = planRefusal(error, t);
  if (refusal) return refusal;
  const reason = isApiError(error)
    ? (error.details as { reason?: unknown } | undefined)?.reason
    : undefined;
  if (isApiError(error, "conflict") && reason === "has_bookings") return t.bookingSetup.hasBookings;
  if (isApiError(error, "forbidden")) return t.site.notAllowed;
  return t.common.somethingWrong;
}

/** Saves through `action` and refreshes the setup; answers whether it worked. */
function useSetupSaver(siteId: string) {
  const { t } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  return async (action: () => Promise<unknown>, message = t.common.saved): Promise<boolean> => {
    try {
      await action();
      await queryClient.invalidateQueries({ queryKey: ["booking-setup", siteId] });
      await queryClient.invalidateQueries({ queryKey: ["bookings", siteId] });
      toast.show({ tone: "success", message });
      return true;
    } catch (error) {
      toast.show({ tone: "error", message: setupFailure(error, t) });
      return false;
    }
  };
}

function NumberField({
  label,
  help,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  help?: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  const id = useFieldId();
  const invalid = !Number.isInteger(value) || value < min || value > max;
  return (
    <FieldShell id={id} label={label} help={help} error={invalid ? `${min}–${max}` : undefined}>
      <Input
        id={id}
        type="number"
        min={min}
        max={max}
        value={Number.isNaN(value) ? "" : value}
        aria-invalid={invalid ? true : undefined}
        onChange={(e) => onChange(e.target.valueAsNumber)}
      />
    </FieldShell>
  );
}

/** The settings of each card on their own, so saving one card leaves what is typed in the others. */
function rulesOf({
  hours: _hours,
  feedbackEnabled: _enabled,
  feedbackDelayHours: _delay,
  feedbackAutoPublish: _publish,
  ...rules
}: BookingSettings) {
  return rules;
}

const feedbackSettingsOf = ({
  feedbackEnabled,
  feedbackDelayHours,
  feedbackAutoPublish,
}: BookingSettings) => ({ feedbackEnabled, feedbackDelayHours, feedbackAutoPublish });

function RulesCard({
  siteId,
  settings,
  live,
}: {
  siteId: string;
  settings: BookingSettings;
  live: boolean;
}) {
  const { t } = useI18n();
  const save = useSetupSaver(siteId);
  const notifyId = useFieldId();
  const saved = rulesOf(settings);
  const [value, setValue] = useState(saved);
  const invalid = (
    [
      [value.slotIntervalMinutes, 5, 240],
      [value.minNoticeMinutes, 0, 43_200],
      [value.horizonDays, 1, 365],
      [value.cancelNoticeHours, 0, 720],
      [value.reminderHours, 0, 168],
    ] as const
  ).some(([v, min, max]) => !Number.isInteger(v) || v < min || v > max);
  return (
    <Card>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!invalid) await save(() => api.updateBookingSettings(siteId, value));
        }}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold">{t.bookingSetup.onWebsite}</h2>
            <p className="mt-0.5 text-sm text-ink-soft">{t.bookingSetup.onWebsiteHelp}</p>
          </div>
          <Switch
            label={t.bookingSetup.onWebsite}
            checked={value.enabled}
            onChange={(enabled) => setValue({ ...value, enabled })}
          />
        </div>
        {value.enabled && !live && <Notice tone="warn">{t.bookingSetup.notLive}</Notice>}
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberField
            label={t.bookingSetup.interval}
            value={value.slotIntervalMinutes}
            min={5}
            max={240}
            onChange={(slotIntervalMinutes) => setValue({ ...value, slotIntervalMinutes })}
          />
          <NumberField
            label={t.bookingSetup.minNotice}
            value={value.minNoticeMinutes}
            min={0}
            max={43_200}
            onChange={(minNoticeMinutes) => setValue({ ...value, minNoticeMinutes })}
          />
          <NumberField
            label={t.bookingSetup.horizon}
            value={value.horizonDays}
            min={1}
            max={365}
            onChange={(horizonDays) => setValue({ ...value, horizonDays })}
          />
          <NumberField
            label={t.bookingSetup.cancelNotice}
            value={value.cancelNoticeHours}
            min={0}
            max={720}
            onChange={(cancelNoticeHours) => setValue({ ...value, cancelNoticeHours })}
          />
          <NumberField
            label={t.bookingSetup.reminder}
            help={t.bookingSetup.reminderHelp}
            value={value.reminderHours}
            min={0}
            max={168}
            onChange={(reminderHours) => setValue({ ...value, reminderHours })}
          />
          <FieldShell
            id={notifyId}
            label={t.bookingSetup.notifyEmail}
            help={t.bookingSetup.notifyEmailHelp}
          >
            <Input
              id={notifyId}
              type="email"
              value={value.notifyEmail ?? ""}
              onChange={(e) => setValue({ ...value, notifyEmail: e.target.value.trim() || null })}
            />
          </FieldShell>
        </div>
        <div className="flex justify-end border-t border-line pt-4">
          <Button type="submit" variant="primary" disabled={invalid || deepEqual(saved, value)}>
            {t.common.save}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** Whether customers are asked for feedback after their booking, when, and what happens to their comments. */
function FeedbackCard({
  siteId,
  setup,
  live,
}: {
  siteId: string;
  setup: BookingSetup;
  live: boolean;
}) {
  const { t } = useI18n();
  const save = useSetupSaver(siteId);
  const saved = feedbackSettingsOf(setup.settings);
  const [value, setValue] = useState(saved);
  const delay = value.feedbackDelayHours;
  const invalid = !Number.isInteger(delay) || delay < 0 || delay > 168;
  return (
    <Card>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!invalid) await save(() => api.updateBookingSettings(siteId, value));
        }}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold">{t.bookingSetup.feedback}</h2>
            <p className="mt-0.5 text-sm text-ink-soft">{t.bookingSetup.feedbackHelp}</p>
          </div>
          <Switch
            label={t.bookingSetup.feedback}
            checked={value.feedbackEnabled}
            onChange={(enabled) =>
              setValue({ ...(enabled ? value : saved), feedbackEnabled: enabled })
            }
          />
        </div>
        {value.feedbackEnabled && (
          <>
            {!setup.hasBookingPage ? (
              <Notice tone="warn">{t.bookingSetup.feedbackNoPage}</Notice>
            ) : (
              !live && <Notice tone="warn">{t.bookingSetup.feedbackNotLive}</Notice>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <NumberField
                label={t.bookingSetup.feedbackDelay}
                value={delay}
                min={0}
                max={168}
                onChange={(feedbackDelayHours) => setValue({ ...value, feedbackDelayHours })}
              />
            </div>
            <Checkbox
              label={t.bookingSetup.feedbackAutoPublish}
              checked={value.feedbackAutoPublish}
              onChange={(e) => setValue({ ...value, feedbackAutoPublish: e.target.checked })}
            />
          </>
        )}
        <div className="flex justify-end border-t border-line pt-4">
          <Button type="submit" variant="primary" disabled={invalid || deepEqual(saved, value)}>
            {t.common.save}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** Hours of their own, or none to follow `fallback`; the editor shows while own hours are on. */
function HoursChoice({
  value,
  onChange,
  fallback,
}: {
  value: OpeningHours | null;
  onChange: (value: OpeningHours | null) => void;
  fallback: string;
}) {
  const { t } = useI18n();
  const errors = value ? schemaErrors(openingHoursSchema, value, t.errors) : {};
  return (
    <div className="space-y-3">
      <Checkbox
        label={t.bookingSetup.ownHours}
        checked={value !== null}
        onChange={(e) => onChange(e.target.checked ? emptyHours : null)}
      />
      {value ? (
        <OpeningHoursEditor value={value} onChange={onChange} errors={errors} />
      ) : (
        <p className="text-sm text-ink-soft">{fallback}</p>
      )}
    </div>
  );
}

function HoursCard({ siteId, settings }: { siteId: string; settings: BookingSettings }) {
  const { t } = useI18n();
  const save = useSetupSaver(siteId);
  const [hours, setHours] = useState(settings.hours);
  const invalid = hours ? hasErrors(schemaErrors(openingHoursSchema, hours, t.errors)) : false;
  return (
    <Card className="space-y-4">
      <div>
        <h2 className="text-base font-semibold">{t.bookingSetup.hours}</h2>
        <p className="mt-0.5 text-sm text-ink-soft">{t.bookingSetup.hoursHelp}</p>
      </div>
      <HoursChoice value={hours} onChange={setHours} fallback={t.bookingSetup.usesOpeningHours} />
      <div className="flex justify-end border-t border-line pt-4">
        <Button
          variant="primary"
          disabled={invalid || deepEqual(hours, settings.hours)}
          onClick={() => void save(() => api.updateBookingSettings(siteId, { hours }))}
        >
          {t.common.save}
        </Button>
      </div>
    </Card>
  );
}

function ServiceDialog({
  siteId,
  service,
  open,
  onClose,
}: {
  siteId: string;
  service: BookingServiceView | null;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const save = useSetupSaver(siteId);
  const ids = {
    name: useFieldId(),
    description: useFieldId(),
    price: useFieldId(),
    confirmation: useFieldId(),
  };
  const [value, setValue] = useState({
    name: service?.name ?? "",
    description: service?.description ?? "",
    durationMinutes: service?.durationMinutes ?? 30,
    arrivalWindowCapacity: service?.arrivalWindowCapacity ?? null,
    bufferMinutes: service?.bufferMinutes ?? 0,
    price: service?.price ?? "",
    confirmation: service?.confirmation ?? "automatic",
    active: service?.active ?? true,
  });
  const capacity = value.arrivalWindowCapacity;
  const invalid =
    !value.name.trim() ||
    (capacity !== null && (!Number.isInteger(capacity) || capacity < 1 || capacity > 50)) ||
    !Number.isInteger(value.durationMinutes) ||
    value.durationMinutes < 5 ||
    value.durationMinutes > 720 ||
    !Number.isInteger(value.bufferMinutes) ||
    value.bufferMinutes < 0 ||
    value.bufferMinutes > 240;
  const body = {
    ...value,
    name: value.name.trim(),
    description: value.description.trim() || null,
    price: value.price.trim() || null,
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={service ? t.bookingSetup.editService(service.name) : t.bookingSetup.addService}
      size="md"
      closeLabel={t.common.close}
      footer={
        <>
          <Button onClick={onClose}>{t.common.cancel}</Button>
          <Button
            variant="primary"
            disabled={invalid}
            onClick={async () => {
              const done = await save(() =>
                service
                  ? api.updateService(siteId, service.id, body)
                  : api.createService(siteId, body),
              );
              if (done) onClose();
            }}
          >
            {t.common.save}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <FieldShell id={ids.name} label={t.bookingSetup.serviceName} required>
          <Input
            id={ids.name}
            value={value.name}
            maxLength={120}
            onChange={(e) => setValue({ ...value, name: e.target.value })}
          />
        </FieldShell>
        <FieldShell id={ids.description} label={t.bookingSetup.description}>
          <Textarea
            id={ids.description}
            value={value.description}
            maxLength={500}
            className="min-h-16"
            onChange={(e) => setValue({ ...value, description: e.target.value })}
          />
        </FieldShell>
        <Checkbox
          label={t.bookingSetup.useArrivalWindows}
          checked={capacity !== null}
          onChange={(e) =>
            setValue({ ...value, arrivalWindowCapacity: e.target.checked ? 1 : null })
          }
        />
        <div
          className={capacity === null ? "grid gap-3 sm:grid-cols-3" : "grid gap-3 sm:grid-cols-2"}
        >
          <NumberField
            label={capacity === null ? t.bookingSetup.duration : t.bookingSetup.windowMinutes}
            value={value.durationMinutes}
            min={5}
            max={720}
            onChange={(durationMinutes) => setValue({ ...value, durationMinutes })}
          />
          {capacity !== null && (
            <NumberField
              label={t.bookingSetup.windowCapacity}
              value={capacity}
              min={1}
              max={50}
              onChange={(arrivalWindowCapacity) => setValue({ ...value, arrivalWindowCapacity })}
            />
          )}
          <NumberField
            label={t.bookingSetup.buffer}
            help={capacity === null ? t.bookingSetup.bufferHelp : undefined}
            value={value.bufferMinutes}
            min={0}
            max={240}
            onChange={(bufferMinutes) => setValue({ ...value, bufferMinutes })}
          />
          <FieldShell id={ids.price} label={t.bookingSetup.price}>
            <Input
              id={ids.price}
              value={value.price}
              maxLength={40}
              placeholder={t.bookingSetup.pricePlaceholder}
              onChange={(e) => setValue({ ...value, price: e.target.value })}
            />
          </FieldShell>
        </div>
        <FieldShell id={ids.confirmation} label={t.bookingSetup.confirmation}>
          <Select
            id={ids.confirmation}
            value={value.confirmation}
            onChange={(e) =>
              setValue({ ...value, confirmation: e.target.value as "automatic" | "manual" })
            }
          >
            <option value="automatic">{t.bookingSetup.confirmations.automatic}</option>
            <option value="manual">{t.bookingSetup.confirmations.manual}</option>
          </Select>
        </FieldShell>
        <Checkbox
          label={t.bookingSetup.active}
          checked={value.active}
          onChange={(e) => setValue({ ...value, active: e.target.checked })}
        />
      </div>
    </Dialog>
  );
}

function EmployeeDialog({
  siteId,
  setup,
  employee,
  open,
  onClose,
}: {
  siteId: string;
  setup: BookingSetup;
  employee: BookingEmployeeView | null;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const save = useSetupSaver(siteId);
  const ids = { name: useFieldId(), title: useFieldId(), email: useFieldId() };
  const [value, setValue] = useState({
    name: employee?.name ?? "",
    title: employee?.title ?? "",
    email: employee?.email ?? "",
    active: employee?.active ?? true,
    serviceIds: employee?.serviceIds ?? setup.services.map((s) => s.id),
    hours: employee?.hours ?? null,
  });
  const hoursInvalid = value.hours
    ? hasErrors(schemaErrors(openingHoursSchema, value.hours, t.errors))
    : false;
  const body = {
    ...value,
    name: value.name.trim(),
    title: value.title.trim() || null,
    email: value.email.trim() || null,
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={employee ? t.bookingSetup.editEmployee(employee.name) : t.bookingSetup.addEmployee}
      size="lg"
      closeLabel={t.common.close}
      footer={
        <>
          <Button onClick={onClose}>{t.common.cancel}</Button>
          <Button
            variant="primary"
            disabled={!value.name.trim() || hoursInvalid}
            onClick={async () => {
              const done = await save(() =>
                employee
                  ? api.updateEmployee(siteId, employee.id, body)
                  : api.createEmployee(siteId, body),
              );
              if (done) onClose();
            }}
          >
            {t.common.save}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <FieldShell id={ids.name} label={t.bookingSetup.employeeName} required>
            <Input
              id={ids.name}
              value={value.name}
              maxLength={120}
              onChange={(e) => setValue({ ...value, name: e.target.value })}
            />
          </FieldShell>
          <FieldShell id={ids.title} label={t.bookingSetup.employeeTitle}>
            <Input
              id={ids.title}
              value={value.title}
              maxLength={120}
              onChange={(e) => setValue({ ...value, title: e.target.value })}
            />
          </FieldShell>
          <FieldShell
            id={ids.email}
            label={t.bookingSetup.employeeEmail}
            help={t.bookingSetup.employeeEmailHelp}
          >
            <Input
              id={ids.email}
              type="email"
              value={value.email}
              onChange={(e) => setValue({ ...value, email: e.target.value })}
            />
          </FieldShell>
        </div>
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium">{t.bookingSetup.employeeServices}</legend>
          {setup.services.length === 0 && (
            <p className="text-sm text-ink-soft">{t.bookingSetup.noServices}</p>
          )}
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {setup.services.map((service) => (
              <Checkbox
                key={service.id}
                label={service.name}
                checked={value.serviceIds.includes(service.id)}
                onChange={(e) =>
                  setValue({
                    ...value,
                    serviceIds: e.target.checked
                      ? [...value.serviceIds, service.id]
                      : value.serviceIds.filter((id) => id !== service.id),
                  })
                }
              />
            ))}
          </div>
        </fieldset>
        <Checkbox
          label={t.bookingSetup.active}
          checked={value.active}
          onChange={(e) => setValue({ ...value, active: e.target.checked })}
        />
        <HoursChoice
          value={value.hours}
          onChange={(hours) => setValue({ ...value, hours })}
          fallback={t.bookingSetup.usesBookingHours}
        />
      </div>
    </Dialog>
  );
}

export function BookingSetupScreen() {
  const { siteId = "" } = useParams();
  const { t } = useI18n();
  const site = useSite(siteId);
  const setup = useBookingSetup(siteId);
  const canChange = useModule(siteId, "booking") === "on";
  const canAsk = useModule(siteId, "feedback") === "on";
  const save = useSetupSaver(siteId);
  const [service, setService] = useState<BookingServiceView | "new" | null>(null);
  const [employee, setEmployee] = useState<BookingEmployeeView | "new" | null>(null);
  const [removing, setRemoving] = useState<
    | { kind: "service"; item: BookingServiceView }
    | { kind: "employee"; item: BookingEmployeeView }
    | null
  >(null);
  const remove = async () => {
    if (!removing) return;
    const done = await save(
      () =>
        removing.kind === "service"
          ? api.deleteService(siteId, removing.item.id)
          : api.deleteEmployee(siteId, removing.item.id),
      t.bookingSetup.removed,
    );
    if (done) setRemoving(null);
  };
  return (
    <SiteScreen>
      <PageHeader title={t.bookingSetup.title} description={t.bookingSetup.intro} />
      {setup.isPending ? (
        <Spinner label={t.common.loading} />
      ) : setup.isError ? (
        <Notice tone="danger">{t.common.loadFailed}</Notice>
      ) : (
        <div className="space-y-6">
          {canChange && (
            <>
              <RulesCard
                key={`rules-${JSON.stringify(rulesOf(setup.data.settings))}`}
                siteId={siteId}
                settings={setup.data.settings}
                live={Boolean(site.data?.liveAt)}
              />
              <HoursCard
                key={JSON.stringify(setup.data.settings.hours)}
                siteId={siteId}
                settings={setup.data.settings}
              />
            </>
          )}
          {canAsk && (
            <FeedbackCard
              key={`feedback-${JSON.stringify(feedbackSettingsOf(setup.data.settings))}`}
              siteId={siteId}
              setup={setup.data}
              live={Boolean(site.data?.liveAt)}
            />
          )}
          <Card className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">{t.bookingSetup.services}</h2>
                <p className="mt-0.5 text-sm text-ink-soft">{t.bookingSetup.servicesHelp}</p>
              </div>
              {canChange && (
                <Button size="sm" icon={<Icon name="plus" />} onClick={() => setService("new")}>
                  {t.bookingSetup.addService}
                </Button>
              )}
            </div>
            {setup.data.services.length === 0 ? (
              <EmptyState>{t.bookingSetup.noServices}</EmptyState>
            ) : (
              <ul className="divide-y divide-line">
                {setup.data.services.map((s) => (
                  <li key={s.id} className="flex items-center gap-3 py-2.5">
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{s.name}</span>
                      <span className="block text-xs text-ink-soft">
                        {[
                          t.bookingSetup.minutes(s.durationMinutes),
                          s.arrivalWindowCapacity &&
                            t.bookingSetup.visitsPerWindow(s.arrivalWindowCapacity),
                          s.price,
                          t.bookingSetup.confirmations[s.confirmation],
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    {!s.active && <Badge>{t.bookingSetup.inactive}</Badge>}
                    {canChange && (
                      <Button size="sm" variant="ghost" onClick={() => setService(s)}>
                        {t.bookingSetup.edit}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-danger"
                      onClick={() => setRemoving({ kind: "service", item: s })}
                    >
                      {t.common.remove}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">{t.bookingSetup.employees}</h2>
                <p className="mt-0.5 text-sm text-ink-soft">{t.bookingSetup.employeesHelp}</p>
              </div>
              {canChange && (
                <Button size="sm" icon={<Icon name="plus" />} onClick={() => setEmployee("new")}>
                  {t.bookingSetup.addEmployee}
                </Button>
              )}
            </div>
            {setup.data.employees.length === 0 ? (
              <EmptyState>{t.bookingSetup.noEmployees}</EmptyState>
            ) : (
              <ul className="divide-y divide-line">
                {setup.data.employees.map((e) => (
                  <li key={e.id} className="flex items-center gap-3 py-2.5">
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{e.name}</span>
                      <span className="block text-xs text-ink-soft">
                        {[
                          e.title,
                          t.bookingSetup.serviceCount(e.serviceIds.length),
                          e.hours ? t.bookingSetup.ownHoursShort : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    {!e.active && <Badge>{t.bookingSetup.inactive}</Badge>}
                    {canChange && (
                      <Button size="sm" variant="ghost" onClick={() => setEmployee(e)}>
                        {t.bookingSetup.edit}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-danger"
                      onClick={() => setRemoving({ kind: "employee", item: e })}
                    >
                      {t.common.remove}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {service && (
            <ServiceDialog
              key={service === "new" ? "new" : service.id}
              siteId={siteId}
              service={service === "new" ? null : service}
              open
              onClose={() => setService(null)}
            />
          )}
          {employee && (
            <EmployeeDialog
              key={employee === "new" ? "new" : employee.id}
              siteId={siteId}
              setup={setup.data}
              employee={employee === "new" ? null : employee}
              open
              onClose={() => setEmployee(null)}
            />
          )}
        </div>
      )}
      <Dialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        title={removing ? t.bookingSetup.removeTitle(removing.item.name) : ""}
        size="sm"
        closeLabel={t.common.close}
        footer={
          <>
            <Button onClick={() => setRemoving(null)}>{t.common.cancel}</Button>
            <Button variant="danger" onClick={() => void remove()}>
              {t.common.remove}
            </Button>
          </>
        }
      >
        <p className="text-sm">{t.bookingSetup.removeText}</p>
      </Dialog>
    </SiteScreen>
  );
}
