import type { FieldDef, Fields } from "@forge/schema";
import { useI18n } from "../../i18n";
import { type Path, pathKey } from "../values";
import { useFieldForm } from "./context";
import { DataRefWidget } from "./data-ref-widget";
import { LinkWidget } from "./link-widget";
import { ListWidget } from "./list-widget";
import { FileWidget, ImageWidget } from "./media-widgets";
import { RichTextWidget } from "./rich-text-widget";
import {
  BooleanWidget,
  CollectionRefWidget,
  ColourWidget,
  NumberWidget,
  SelectWidget,
  TextWidget,
} from "./simple-widgets";

export type WidgetProps<V = unknown> = {
  def: FieldDef;
  path: Path;
  value: V | undefined;
  onChange: (value: V | undefined) => void;
  label: string;
  help: string | undefined;
  error: string | undefined;
};

/** A form for the values of a field list, one widget per field. */
export function FieldsForm({
  fields,
  value,
  onChange,
  path = [],
}: {
  fields: Fields;
  value: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
  path?: Path;
}) {
  return (
    <div className="space-y-5">
      {Object.entries(fields).map(([name, def]) => (
        <FieldWidget
          key={name}
          def={def}
          path={[...path, name]}
          value={value[name]}
          onChange={(next) => {
            const updated = { ...value };
            if (next === undefined) delete updated[name];
            else updated[name] = next;
            onChange(updated);
          }}
        />
      ))}
    </div>
  );
}

export function FieldWidget({
  def,
  path,
  value,
  onChange,
}: {
  def: FieldDef;
  path: Path;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const { errors } = useFieldForm();
  const { schemaText } = useI18n();
  const key = pathKey(path);
  const props: WidgetProps = {
    def,
    path,
    value,
    onChange,
    label: schemaText(def.label),
    help: def.help ? schemaText(def.help) : undefined,
    error: errors[key],
  };
  return (
    <div data-field-path={key}>
      <Widget {...props} />
    </div>
  );
}

function Widget(props: WidgetProps) {
  switch (props.def.kind) {
    case "text":
      return <TextWidget {...(props as WidgetProps<string>)} />;
    case "richText":
      return <RichTextWidget {...props} />;
    case "image":
      return <ImageWidget {...props} />;
    case "file":
      return <FileWidget {...props} />;
    case "link":
      return <LinkWidget {...props} />;
    case "number":
      return <NumberWidget {...(props as WidgetProps<number>)} />;
    case "boolean":
      return <BooleanWidget {...(props as WidgetProps<boolean>)} />;
    case "select":
      return <SelectWidget {...(props as WidgetProps<string>)} />;
    case "colour":
      return <ColourWidget {...(props as WidgetProps<string>)} />;
    case "collectionRef":
      return <CollectionRefWidget {...(props as WidgetProps<string>)} />;
    case "dataRef":
      return <DataRefWidget {...props} />;
    case "list":
      return <ListWidget {...props} />;
    case "group":
      return <GroupWidget {...props} />;
  }
}

function GroupWidget({ def, path, value, onChange, label }: WidgetProps) {
  if (def.kind !== "group") return null;
  const values = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  return (
    <fieldset className="space-y-4 rounded-lg border border-line p-4">
      <legend className="px-1 text-sm font-medium">{label}</legend>
      <FieldsForm fields={def.fields} value={values} onChange={onChange} path={path} />
    </fieldset>
  );
}
