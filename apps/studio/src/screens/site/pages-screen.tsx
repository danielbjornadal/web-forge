import { pagePathSchema } from "@forge/schema";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { isApiError } from "../../api/client";
import { api } from "../../api/endpoints";
import type { PageSummary } from "../../api/types";
import { pathFromTitle } from "../../editor/paths";
import { useI18n } from "../../i18n";
import { Button, IconButton } from "../../ui/button";
import { Dialog } from "../../ui/dialog";
import { Checkbox, describedBy, FieldShell, Input, Textarea, useFieldId } from "../../ui/field";
import { Badge, Card, Icon, PageHeader, Spinner } from "../../ui/misc";
import { moveItem, SortableList } from "../../ui/sortable";
import { useToast } from "../../ui/toast";
import { usePages } from "./data";
import { planRefusal } from "./plan-data";
import { SiteScreen } from "./site-layout";

type PageForm = { title: string; path: string; description: string; noindex: boolean };

function usePageErrors() {
  const { t } = useI18n();
  return (form: PageForm, isHome: boolean) => {
    const errors: Partial<Record<keyof PageForm, string>> = {};
    if (!form.title.trim()) errors.title = t.errors.required;
    else if (form.title.length > 120) errors.title = t.errors.tooLong(120);
    if (!isHome && !pagePathSchema.safeParse(form.path).success) errors.path = t.pages.pathRule;
    if (form.description.length > 300) errors.description = t.errors.tooLong(300);
    return errors;
  };
}

function PageFields({
  form,
  onChange,
  errors,
  isHome,
  showSeo,
}: {
  form: PageForm;
  onChange: (form: PageForm) => void;
  errors: Partial<Record<keyof PageForm, string>>;
  isHome: boolean;
  showSeo: boolean;
}) {
  const { t } = useI18n();
  const titleId = useFieldId();
  const pathId = useFieldId();
  const descriptionId = useFieldId();
  const [pathTouched, setPathTouched] = useState(form.path !== "");
  return (
    <div className="space-y-4">
      <FieldShell id={titleId} label={t.pages.title} error={errors.title} required>
        <Input
          id={titleId}
          value={form.title}
          maxLength={120}
          onChange={(e) => {
            const title = e.target.value;
            onChange({
              ...form,
              title,
              path: pathTouched || isHome ? form.path : pathFromTitle(title),
            });
          }}
          {...describedBy(titleId, errors.title, undefined)}
        />
      </FieldShell>
      <FieldShell
        id={pathId}
        label={t.pages.path}
        error={errors.path}
        help={isHome ? t.pages.homePath : undefined}
      >
        <Input
          id={pathId}
          value={form.path}
          disabled={isHome}
          spellCheck={false}
          className="font-mono"
          onChange={(e) => {
            setPathTouched(true);
            onChange({ ...form, path: e.target.value });
          }}
          {...describedBy(pathId, errors.path, undefined)}
        />
      </FieldShell>
      {showSeo && (
        <>
          <FieldShell
            id={descriptionId}
            label={t.pages.description}
            error={errors.description}
            help={t.pages.descriptionHelp}
            counter={<span className="text-xs text-ink-soft">{form.description.length}/300</span>}
          >
            <Textarea
              id={descriptionId}
              value={form.description}
              rows={3}
              onChange={(e) => onChange({ ...form, description: e.target.value })}
              {...describedBy(descriptionId, errors.description, t.pages.descriptionHelp)}
            />
          </FieldShell>
          <Checkbox
            label={t.pages.noindex}
            checked={form.noindex}
            onChange={(e) => onChange({ ...form, noindex: e.target.checked })}
          />
        </>
      )}
    </div>
  );
}

function pageErrorText(error: unknown, t: ReturnType<typeof useI18n>["t"]): string {
  const refusal = planRefusal(error, t);
  if (refusal) return refusal;
  if (isApiError(error, "conflict")) return t.pages.pathTaken;
  if (isApiError(error, "revision_conflict")) return t.pages.changedMeanwhile;
  return t.common.somethingWrong;
}

function AddPageDialog({
  siteId,
  open,
  onClose,
}: {
  siteId: string;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const errorsOf = usePageErrors();
  const [form, setForm] = useState<PageForm>({
    title: "",
    path: "",
    description: "",
    noindex: false,
  });
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setForm({ title: "", path: "", description: "", noindex: false });
      setSubmitted(false);
    }
  }, [open]);
  const errors = errorsOf(form, false);
  const submit = async () => {
    setSubmitted(true);
    if (Object.keys(errors).length > 0) return;
    setBusy(true);
    try {
      await api.createPage(siteId, { title: form.title.trim(), path: form.path });
      await queryClient.invalidateQueries({ queryKey: ["pages", siteId] });
      void queryClient.invalidateQueries({ queryKey: ["draft", siteId] });
      toast.show({ tone: "success", message: t.pages.added });
      onClose();
    } catch (error) {
      toast.show({ tone: "error", message: pageErrorText(error, t) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t.pages.add}
      size="sm"
      closeLabel={t.common.close}
      footer={
        <>
          <Button onClick={onClose}>{t.common.cancel}</Button>
          <Button variant="primary" disabled={busy} onClick={submit}>
            {t.pages.add}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <PageFields
          form={form}
          onChange={setForm}
          errors={submitted ? errors : {}}
          isHome={false}
          showSeo={false}
        />
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

function PageEditorCard({
  siteId,
  page,
  onDone,
}: {
  siteId: string;
  page: PageSummary;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const errorsOf = usePageErrors();
  const isHome = page.path === "/";
  const initial: PageForm = {
    title: page.title,
    path: page.path,
    description: page.description ?? "",
    noindex: page.noindex ?? false,
  };
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const errors = errorsOf(form, isHome);
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["pages", siteId] });
    void queryClient.invalidateQueries({ queryKey: ["draft", siteId] });
  };
  const save = async () => {
    if (Object.keys(errors).length > 0) return;
    setBusy(true);
    try {
      await api.updatePage(siteId, page.id, {
        revision: page.revision,
        title: form.title.trim(),
        ...(!isHome && form.path !== page.path && { path: form.path }),
        description: form.description.trim() ? form.description.trim() : null,
        noindex: form.noindex ? true : null,
      });
      await refresh();
      toast.show({ tone: "success", message: t.common.saved });
      onDone();
    } catch (error) {
      if (isApiError(error, "revision_conflict")) await refresh();
      toast.show({ tone: "error", message: pageErrorText(error, t) });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await api.deletePage(siteId, page.id);
      await refresh();
      toast.show({ message: t.pages.deleted(page.title) });
      onDone();
    } catch (error) {
      toast.show({ tone: "error", message: pageErrorText(error, t) });
    } finally {
      setBusy(false);
      setConfirmDelete(false);
    }
  };
  return (
    <div className="border-t border-line bg-canvas/60 p-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <PageFields form={form} onChange={setForm} errors={errors} isHome={isHome} showSeo />
        <div className="mt-4 flex items-center gap-2">
          {!isHome && (
            <Button variant="ghost" className="text-danger" onClick={() => setConfirmDelete(true)}>
              {t.pages.delete}
            </Button>
          )}
          <div className="ml-auto flex gap-2">
            <Button onClick={onDone}>{t.common.cancel}</Button>
            <Button
              type="submit"
              variant="primary"
              disabled={busy || Object.keys(errors).length > 0}
            >
              {t.common.save}
            </Button>
          </div>
        </div>
      </form>
      <Dialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={t.pages.deleteTitle(page.title)}
        size="sm"
        closeLabel={t.common.close}
        footer={
          <>
            <Button onClick={() => setConfirmDelete(false)}>{t.common.cancel}</Button>
            <Button variant="danger" disabled={busy} onClick={remove}>
              {t.pages.delete}
            </Button>
          </>
        }
      >
        <p className="text-sm">{t.pages.deleteText}</p>
      </Dialog>
    </div>
  );
}

export function PagesScreen() {
  const { siteId = "" } = useParams();
  const { t } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const pages = usePages(siteId);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [order, setOrder] = useState<PageSummary[] | null>(null);
  const list = order ?? pages.data ?? [];

  const move = async (from: number, to: number) => {
    const next = moveItem(list, from, to);
    setOrder(next);
    try {
      const saved = await api.reorderPages(
        siteId,
        next.map((p) => p.id),
      );
      queryClient.setQueryData(["pages", siteId], saved);
    } catch {
      toast.show({ tone: "error", message: t.common.somethingWrong });
      await queryClient.invalidateQueries({ queryKey: ["pages", siteId] });
    } finally {
      setOrder(null);
    }
  };

  return (
    <SiteScreen>
      <PageHeader
        title={t.pages.heading}
        description={t.pages.intro}
        actions={
          <Button variant="primary" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>
            {t.pages.add}
          </Button>
        }
      />
      {pages.isPending ? (
        <Spinner label={t.common.loading} />
      ) : (
        <Card className="p-0">
          <SortableList
            items={list}
            getId={(page) => page.id}
            onMove={move}
            className="divide-y divide-line"
            renderItem={(page, _index, handle) => (
              <div>
                <div className="flex items-center gap-2 px-3 py-2.5">
                  {handle(t.pages.drag(page.title))}
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 text-sm font-medium">
                      {page.title}
                      {page.path === "/" && <Badge tone="brand">{t.pages.home}</Badge>}
                      {page.noindex && <Badge>{t.pages.hidden}</Badge>}
                    </p>
                    <p className="font-mono text-xs text-ink-soft">{page.path}</p>
                  </div>
                  <Link
                    to={`/sites/${encodeURIComponent(siteId)}/edit/${page.id}`}
                    className="rounded-md px-2.5 py-1.5 text-sm font-medium text-brand hover:bg-brand-soft"
                  >
                    {t.pages.editContent}
                  </Link>
                  <IconButton
                    label={t.pages.settingsFor(page.title)}
                    aria-expanded={editing === page.id}
                    onClick={() => setEditing(editing === page.id ? null : page.id)}
                  >
                    <Icon name={editing === page.id ? "chevronDown" : "more"} />
                  </IconButton>
                </div>
                {editing === page.id && (
                  <PageEditorCard siteId={siteId} page={page} onDone={() => setEditing(null)} />
                )}
              </div>
            )}
          />
        </Card>
      )}
      <AddPageDialog siteId={siteId} open={adding} onClose={() => setAdding(false)} />
    </SiteScreen>
  );
}
