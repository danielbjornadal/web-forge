import {
  type FieldDef,
  type FieldKind,
  type FieldsDescriptor,
  fieldsDescriptorSchema,
} from "@forge/schema";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";
import { isApiError } from "../../api/client";
import { api } from "../../api/endpoints";
import type { CollectionView, ItemView } from "../../api/types";
import { FieldsSaveForm } from "../../editor/fields/fields-editor";
import { itemSummary } from "../../editor/fields/list-widget";
import { pathFromTitle } from "../../editor/paths";
import { type FieldErrors, serverErrors } from "../../editor/validation";
import { useI18n } from "../../i18n";
import { Button, IconButton } from "../../ui/button";
import { Dialog } from "../../ui/dialog";
import { Checkbox, FieldShell, Input, Select, useFieldId } from "../../ui/field";
import { Card, EmptyState, Icon, Notice, PageHeader, Spinner } from "../../ui/misc";
import { moveItem, SortableList } from "../../ui/sortable";
import { useToast } from "../../ui/toast";
import { useCollections, usePages } from "./data";
import { SiteScreen } from "./site-layout";

const editableKinds: FieldKind[] = [
  "text",
  "richText",
  "image",
  "file",
  "link",
  "number",
  "boolean",
  "select",
  "colour",
  "collectionRef",
];

type FieldRow = { label: string; kind: FieldKind; required: boolean; options: string };

/** A camelCase field name from a label: `Price (NOK)` → `priceNok`. */
export function fieldName(label: string, taken: Set<string>): string {
  const words = pathFromTitle(label).slice(1).split("-").filter(Boolean);
  const base =
    words
      .map((w, i) => (i === 0 ? w : w[0]?.toUpperCase() + w.slice(1)))
      .join("")
      .replace(/^[^a-z]+/, "") || "field";
  let name = base.slice(0, 36);
  for (let n = 2; taken.has(name); n++) name = `${base.slice(0, 36)}${n}`;
  return name;
}

function descriptorOf(rows: FieldRow[]): FieldsDescriptor {
  const fields: Record<string, FieldDef> = {};
  const taken = new Set<string>();
  for (const row of rows) {
    const name = fieldName(row.label, taken);
    taken.add(name);
    const base = { label: row.label.trim(), ...(row.required && { required: true }) };
    if (row.kind === "select") {
      const options = row.options
        .split(",")
        .map((o) => o.trim())
        .filter(Boolean)
        .map((label) => ({ value: pathFromTitle(label).slice(1) || label, label }));
      fields[name] = { ...base, kind: "select", options };
    } else fields[name] = { ...base, kind: row.kind } as FieldDef;
  }
  return fields;
}

function CreateCollectionDialog({
  siteId,
  open,
  onClose,
}: {
  siteId: string;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const nameId = useFieldId();
  const [name, setName] = useState("");
  const [rows, setRows] = useState<FieldRow[]>([
    { label: "", kind: "text", required: true, options: "" },
  ]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const descriptor = descriptorOf(rows);
  const valid =
    name.trim().length > 0 &&
    rows.length > 0 &&
    rows.every((r) => r.label.trim()) &&
    fieldsDescriptorSchema.safeParse(descriptor).success;
  const create = async () => {
    if (!valid) return;
    setBusy(true);
    setError(undefined);
    try {
      await api.createCollection(siteId, {
        name: name.trim(),
        slug: pathFromTitle(name).slice(1) || "collection",
        fields: descriptor,
      });
      await queryClient.invalidateQueries({ queryKey: ["collections", siteId] });
      setName("");
      setRows([{ label: "", kind: "text", required: true, options: "" }]);
      onClose();
    } catch (e) {
      setError(isApiError(e, "conflict") ? t.collections.nameTaken : t.common.somethingWrong);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t.collections.create}
      size="lg"
      closeLabel={t.common.close}
      footer={
        <>
          <Button onClick={onClose}>{t.common.cancel}</Button>
          <Button variant="primary" disabled={!valid || busy} onClick={create}>
            {t.collections.create}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {error && <Notice tone="danger">{error}</Notice>}
        <FieldShell id={nameId} label={t.collections.name} required>
          <Input
            id={nameId}
            value={name}
            maxLength={80}
            placeholder={t.collections.namePlaceholder}
            onChange={(e) => setName(e.target.value)}
          />
        </FieldShell>
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">{t.collections.fields}</legend>
          {rows.map((row, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id and keep their order
            <div key={index} className="space-y-2 rounded-lg border border-line p-3">
              <div className="grid grid-cols-[1fr_11rem_auto_auto] items-center gap-2">
                <Input
                  aria-label={t.collections.fieldLabel}
                  placeholder={t.collections.fieldLabel}
                  value={row.label}
                  maxLength={80}
                  onChange={(e) =>
                    setRows(rows.map((r, i) => (i === index ? { ...r, label: e.target.value } : r)))
                  }
                />
                <Select
                  aria-label={t.collections.fieldKind}
                  value={row.kind}
                  onChange={(e) =>
                    setRows(
                      rows.map((r, i) =>
                        i === index ? { ...r, kind: e.target.value as FieldKind } : r,
                      ),
                    )
                  }
                >
                  {editableKinds.map((kind) => (
                    <option key={kind} value={kind}>
                      {t.collections.kinds[kind as keyof typeof t.collections.kinds]}
                    </option>
                  ))}
                </Select>
                <Checkbox
                  label={t.collections.required}
                  checked={row.required}
                  onChange={(e) =>
                    setRows(
                      rows.map((r, i) => (i === index ? { ...r, required: e.target.checked } : r)),
                    )
                  }
                />
                <IconButton
                  label={t.common.remove}
                  onClick={() => setRows(rows.filter((_, i) => i !== index))}
                >
                  <Icon name="trash" />
                </IconButton>
              </div>
              {row.kind === "select" && (
                <Input
                  aria-label={t.collections.options}
                  placeholder={t.collections.optionsPlaceholder}
                  value={row.options}
                  onChange={(e) =>
                    setRows(
                      rows.map((r, i) => (i === index ? { ...r, options: e.target.value } : r)),
                    )
                  }
                />
              )}
            </div>
          ))}
          <Button
            size="sm"
            icon={<Icon name="plus" />}
            disabled={rows.length >= 40}
            onClick={() =>
              setRows([...rows, { label: "", kind: "text", required: false, options: "" }])
            }
          >
            {t.collections.addField}
          </Button>
        </fieldset>
      </div>
    </Dialog>
  );
}

function ItemDialog({
  siteId,
  collection,
  item,
  onClose,
}: {
  siteId: string;
  collection: CollectionView;
  item: ItemView | "new" | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const pages = usePages(siteId);
  const collections = useCollections(siteId);
  const [errors, setErrors] = useState<FieldErrors>();
  if (!item) return null;
  const save = async (data: Record<string, unknown>) => {
    try {
      if (item === "new") await api.createItem(siteId, collection.id, data);
      else await api.updateItem(siteId, collection.id, item.id, data);
      await queryClient.invalidateQueries({ queryKey: ["items", siteId, collection.id] });
      void queryClient.invalidateQueries({ queryKey: ["collections", siteId] });
      toast.show({ tone: "success", message: t.common.saved });
      onClose();
    } catch (error) {
      if (isApiError(error, "invalid_props")) {
        const issues = (error.details as { issues?: [] } | undefined)?.issues ?? [];
        setErrors(serverErrors(collection.fields, issues, ["data"], t.errors));
      } else toast.show({ tone: "error", message: t.common.somethingWrong });
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={item === "new" ? t.collections.newItem : t.collections.editItem}
      size="md"
      closeLabel={t.common.close}
    >
      <FieldsSaveForm
        siteId={siteId}
        pages={pages.data ?? []}
        collections={collections.data ?? []}
        fields={collection.fields}
        initial={item === "new" ? {} : item.data}
        extraErrors={errors}
        onSave={save}
      />
    </Dialog>
  );
}

function CollectionItems({ siteId, collection }: { siteId: string; collection: CollectionView }) {
  const { t } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const items = useQuery({
    queryKey: ["items", siteId, collection.id],
    queryFn: () => api.listItems(siteId, collection.id),
  });
  const [editing, setEditing] = useState<ItemView | "new" | null>(null);
  const [order, setOrder] = useState<ItemView[] | null>(null);
  const list = order ?? items.data ?? [];
  const columns = Object.entries(collection.fields).slice(0, 3);
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ["items", siteId, collection.id] });

  const remove = async (item: ItemView) => {
    try {
      await api.deleteItem(siteId, collection.id, item.id);
      await refresh();
      void queryClient.invalidateQueries({ queryKey: ["collections", siteId] });
      toast.show({
        message: t.collections.itemDeleted,
        action: {
          label: t.common.undo,
          onClick: async () => {
            await api.createItem(siteId, collection.id, item.data);
            await refresh();
          },
        },
      });
    } catch {
      toast.show({ tone: "error", message: t.common.somethingWrong });
    }
  };

  const move = async (from: number, to: number) => {
    const next = moveItem(list, from, to);
    setOrder(next);
    try {
      queryClient.setQueryData(
        ["items", siteId, collection.id],
        await api.reorderItems(
          siteId,
          collection.id,
          next.map((i) => i.id),
        ),
      );
    } catch {
      toast.show({ tone: "error", message: t.common.somethingWrong });
      await refresh();
    } finally {
      setOrder(null);
    }
  };

  const cell = (def: FieldDef, value: unknown): string => {
    if (value === undefined || value === null) return "";
    if (typeof value === "string" || typeof value === "number") return String(value);
    if (typeof value === "boolean") return value ? t.common.yes : t.common.no;
    return itemSummary(def, value) ?? "…";
  };

  return (
    <div className="space-y-3">
      {items.isPending ? (
        <Spinner label={t.common.loading} />
      ) : list.length === 0 ? (
        <EmptyState>{t.collections.noItems}</EmptyState>
      ) : (
        <SortableList
          items={list}
          getId={(item) => item.id}
          onMove={move}
          className="divide-y divide-line rounded-lg border border-line bg-white"
          renderItem={(item, _index, handle) => (
            <div className="flex items-center gap-2 px-2 py-2">
              {handle(t.collections.dragItem)}
              <button
                type="button"
                onClick={() => setEditing(item)}
                className="grid min-w-0 flex-1 grid-cols-3 gap-3 text-left text-sm"
              >
                {columns.map(([name, def]) => (
                  <span key={name} className="truncate">
                    {cell(def, item.data[name])}
                  </span>
                ))}
              </button>
              <IconButton label={t.common.delete} onClick={() => remove(item)}>
                <Icon name="trash" />
              </IconButton>
            </div>
          )}
        />
      )}
      <Button size="sm" icon={<Icon name="plus" />} onClick={() => setEditing("new")}>
        {t.collections.addItem}
      </Button>
      <ItemDialog
        siteId={siteId}
        collection={collection}
        item={editing}
        onClose={() => setEditing(null)}
      />
    </div>
  );
}

export function CollectionsScreen() {
  const { siteId = "" } = useParams();
  const { t } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const collections = useCollections(siteId);
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<CollectionView | null>(null);

  const remove = async () => {
    if (!deleting) return;
    try {
      await api.deleteCollection(siteId, deleting.id);
      await queryClient.invalidateQueries({ queryKey: ["collections", siteId] });
      void queryClient.invalidateQueries({ queryKey: ["draft", siteId] });
    } catch {
      toast.show({ tone: "error", message: t.common.somethingWrong });
    } finally {
      setDeleting(null);
    }
  };

  return (
    <SiteScreen>
      <PageHeader
        title={t.collections.title}
        description={t.collections.intro}
        actions={
          <Button variant="primary" icon={<Icon name="plus" />} onClick={() => setCreating(true)}>
            {t.collections.create}
          </Button>
        }
      />
      {collections.isPending ? (
        <Spinner label={t.common.loading} />
      ) : (collections.data ?? []).length === 0 ? (
        <EmptyState>{t.collections.none}</EmptyState>
      ) : (
        <div className="space-y-4">
          {(collections.data ?? []).map((collection) => (
            <Card key={collection.id} className="p-0">
              <div className="flex items-center gap-2 px-4 py-3">
                <button
                  type="button"
                  aria-expanded={open === collection.id}
                  onClick={() => setOpen(open === collection.id ? null : collection.id)}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <Icon
                    name={open === collection.id ? "chevronDown" : "chevronRight"}
                    className="text-ink-soft"
                  />
                  <span className="font-medium">{collection.name}</span>
                  <span className="text-sm text-ink-soft">
                    {t.collections.itemCount(collection.itemCount)}
                  </span>
                </button>
                <IconButton
                  label={t.collections.delete(collection.name)}
                  onClick={() => setDeleting(collection)}
                >
                  <Icon name="trash" />
                </IconButton>
              </div>
              {open === collection.id && (
                <div className="border-t border-line p-4">
                  <CollectionItems siteId={siteId} collection={collection} />
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
      <CreateCollectionDialog siteId={siteId} open={creating} onClose={() => setCreating(false)} />
      <Dialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title={t.collections.delete(deleting?.name ?? "")}
        size="sm"
        closeLabel={t.common.close}
        footer={
          <>
            <Button onClick={() => setDeleting(null)}>{t.common.cancel}</Button>
            <Button variant="danger" onClick={remove}>
              {t.common.delete}
            </Button>
          </>
        }
      >
        <p className="text-sm">{t.collections.deleteText}</p>
      </Dialog>
    </SiteScreen>
  );
}
