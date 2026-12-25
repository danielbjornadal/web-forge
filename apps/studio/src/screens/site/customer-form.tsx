import { useState } from "react";
import type { CustomerView } from "../../api/types";
import { useI18n } from "../../i18n";
import { Button } from "../../ui/button";
import { Dialog } from "../../ui/dialog";
import { FieldShell, Input, useFieldId } from "../../ui/field";
import { fieldRows, KeyValueInput, rowsToFields } from "../../ui/key-value-input";
import { addTags, TagInput } from "../../ui/tag-input";
import { useToast } from "../../ui/toast";
import { bookingFailure } from "./booking-dialogs";
import { useCustomerActions, useCustomerFields, useCustomerTags } from "./customers-data";

const sameFields = (a: Record<string, string>, b: Record<string, string>) =>
  Object.keys(a).length === Object.keys(b).length &&
  Object.entries(a).every(([key, value]) => b[key] === value);

type Details = {
  name: string;
  email: string;
  phone: string;
  tags: string[];
  fields: Record<string, string>;
};

/** Name, address, phone, tags and custom fields of a customer, for a new one or to change one. */
export function DetailsForm({
  siteId,
  initial,
  isNew = false,
  submitLabel,
  onSubmit,
}: {
  siteId: string;
  initial: Details;
  /** The details may be submitted as they are; those of a customer that exists, once changed. */
  isNew?: boolean;
  submitLabel: string;
  onSubmit: (details: {
    name: string;
    email: string | null;
    phone: string | null;
    tags: string[];
    fields: Record<string, string>;
  }) => Promise<void>;
}) {
  const { t } = useI18n();
  const ids = {
    name: useFieldId(),
    email: useFieldId(),
    phone: useFieldId(),
    tags: useFieldId(),
    fields: useFieldId(),
  };
  const { fields: initialFields, ...initialDetails } = initial;
  const [value, setValue] = useState(initialDetails);
  const [rows, setRows] = useState(() => fieldRows(initialFields));
  const [saving, setSaving] = useState(false);
  const [pendingTag, setPendingTag] = useState("");
  const knownTags = useCustomerTags(siteId);
  const knownFields = useCustomerFields(siteId);
  const { fields, invalid } = rowsToFields(rows, knownFields.data);
  const dirty =
    JSON.stringify(value) !== JSON.stringify(initialDetails) ||
    pendingTag.trim() !== "" ||
    !sameFields(fields, initialFields);
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        try {
          await onSubmit({
            name: value.name.trim(),
            email: value.email.trim() || null,
            phone: value.phone.trim() || null,
            tags: addTags(value.tags, [pendingTag], { known: knownTags.data }),
            fields,
          });
        } finally {
          setSaving(false);
        }
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <FieldShell id={ids.name} label={t.customers.name} required>
          <Input
            id={ids.name}
            value={value.name}
            maxLength={200}
            onChange={(e) => setValue({ ...value, name: e.target.value })}
          />
        </FieldShell>
        <FieldShell id={ids.email} label={t.customers.email}>
          <Input
            id={ids.email}
            type="email"
            value={value.email}
            onChange={(e) => setValue({ ...value, email: e.target.value })}
          />
        </FieldShell>
        <FieldShell id={ids.phone} label={t.customers.phone}>
          <Input
            id={ids.phone}
            type="tel"
            value={value.phone}
            onChange={(e) => setValue({ ...value, phone: e.target.value })}
          />
        </FieldShell>
      </div>
      <FieldShell id={ids.tags} label={t.customers.tags}>
        <TagInput
          id={ids.tags}
          value={value.tags}
          onChange={(tags) => setValue((v) => ({ ...v, tags }))}
          known={knownTags.data}
          onTextChange={setPendingTag}
          labels={{
            placeholder: t.customers.tagsPlaceholder,
            remove: t.customers.removeTag,
            suggestions: t.customers.tagSuggestions,
            popular: t.customers.popularTags,
          }}
        />
      </FieldShell>
      <FieldShell
        id={ids.fields}
        label={t.customers.fields}
        error={invalid.length > 0 ? t.customers.fieldsInvalid : undefined}
      >
        <KeyValueInput
          id={ids.fields}
          rows={rows}
          onChange={setRows}
          known={knownFields.data}
          invalid={invalid}
          labels={{
            key: t.customers.fieldKey,
            value: t.customers.fieldValue,
            remove: t.customers.removeField,
            add: t.customers.addField,
          }}
        />
      </FieldShell>
      <div className="flex justify-end">
        <Button
          type="submit"
          variant="primary"
          disabled={(!isNew && !dirty) || !value.name.trim() || invalid.length > 0 || saving}
        >
          {saving ? t.common.saving : submitLabel}
        </Button>
      </div>
    </form>
  );
}

/** Adds a customer, with the details that are known of them filled in. */
export function NewCustomerDialog({
  siteId,
  known = {},
  onClose,
  onCreated,
}: {
  siteId: string;
  known?: Partial<Pick<Details, "name" | "email" | "phone">>;
  onClose: () => void;
  onCreated: (customer: CustomerView) => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const actions = useCustomerActions(siteId);
  return (
    <Dialog
      open
      onClose={onClose}
      title={t.customers.newCustomer}
      size="md"
      closeLabel={t.common.close}
    >
      <DetailsForm
        siteId={siteId}
        initial={{ name: "", email: "", phone: "", tags: [], fields: {}, ...known }}
        isNew
        submitLabel={t.customers.create}
        onSubmit={async (details) => {
          try {
            onCreated(await actions.create(details));
          } catch (error) {
            toast.show({ tone: "error", message: bookingFailure(error, t) });
          }
        }}
      />
    </Dialog>
  );
}
