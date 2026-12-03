import { type FieldDef, f, fieldsSchema } from "@forge/schema";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { MediaView } from "../../api/types";
import { I18nProvider } from "../../i18n";
import { FieldsSaveForm } from "./fields-editor";

const cake: MediaView = {
  id: "media-1",
  kind: "image",
  mime: "image/jpeg",
  width: 800,
  height: 600,
  alt: null,
  filename: "cake.jpg",
  byteSize: 1000,
  sha256: "x",
  sourceUrl: null,
  storageKey: "sites/s/media/media-1/original.jpg",
  variants: [],
  createdAt: "2026-11-26T12:00:00.000Z",
  updatedAt: "2026-11-26T12:00:00.000Z",
};

vi.mock("../../api/endpoints", () => ({
  api: {
    listMedia: async () => ({ media: [cake], total: 1 }),
    mediaContentPath: () => "/media/content",
    listDataSources: async () => [{ slug: "bookings", name: "Bookings" }],
    getDataSource: async () => ({
      slug: "bookings",
      fields: [
        { path: "available_today", type: "number", example: 46 },
        { path: "meta_json", type: "object", example: null },
      ],
    }),
  },
}));

type Step = (user: UserEvent) => Promise<void>;

async function pickImage(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "Choose image" }));
  const dialog = await screen.findByRole("dialog");
  await user.click(await within(dialog).findByRole("button", { name: "cake.jpg" }));
}

const rows: { kind: string; def: FieldDef; valid: Step; invalid: Step; saves?: unknown }[] = [
  {
    kind: "text",
    def: f.text({ label: "Name", required: true, maxLength: 10 }),
    valid: (user) => user.type(screen.getByLabelText(/^Name/), "Bakery"),
    invalid: (user) => user.type(screen.getByLabelText(/^Name/), "A far too long name"),
  },
  {
    kind: "number",
    def: f.number({ label: "Rating", min: 1, max: 5, integer: true }),
    valid: (user) => user.type(screen.getByLabelText("Rating"), "4"),
    invalid: (user) => user.type(screen.getByLabelText("Rating"), "9"),
  },
  {
    kind: "boolean",
    def: f.boolean({ label: "Show map", required: true }),
    valid: (user) => user.click(screen.getByRole("switch", { name: "Show map" })),
    invalid: async () => {},
  },
  {
    kind: "select",
    def: f.select({
      label: "Size",
      required: true,
      options: [
        { value: "small", label: "Small" },
        { value: "large", label: "Large" },
      ],
    }),
    valid: (user) => user.selectOptions(screen.getByLabelText(/^Size/), "large"),
    invalid: async () => {},
  },
  {
    kind: "colour",
    def: f.colour({ label: "Colour", required: true }),
    valid: (user) => user.type(screen.getByRole("textbox", { name: /^Colour/ }), "#1a2b3c"),
    invalid: (user) => user.type(screen.getByRole("textbox", { name: /^Colour/ }), "red"),
  },
  {
    kind: "link",
    def: f.link({ label: "Button", required: true }),
    valid: async (user) => {
      await user.selectOptions(screen.getByLabelText("Link to"), "url");
      await user.type(screen.getByLabelText("Web address"), "https://example.com");
      await user.type(screen.getByLabelText("Link text"), "Read more");
    },
    invalid: async (user) => {
      await user.selectOptions(screen.getByLabelText("Link to"), "url");
      await user.type(screen.getByLabelText("Web address"), "javascript:alert(1)");
      await user.type(screen.getByLabelText("Link text"), "Read more");
    },
  },
  {
    kind: "image",
    def: f.image({ label: "Photo", required: true }),
    valid: async (user) => {
      await pickImage(user);
      await user.type(screen.getByLabelText("Description for screen readers"), "A layer cake");
    },
    invalid: pickImage,
  },
  {
    kind: "list",
    def: f.list({ label: "Tags", required: true, minItems: 1, of: f.text({ label: "Tag" }) }),
    valid: async (user) => {
      await user.click(screen.getByRole("button", { name: "Add tag" }));
      await user.type(screen.getByLabelText("Tag"), "Gluten free");
    },
    invalid: async () => {},
  },
  {
    kind: "group",
    def: f.group({
      label: "Opening",
      required: true,
      fields: { day: f.text({ label: "Day", required: true }) },
    }),
    valid: (user) => user.type(screen.getByLabelText(/^Day/), "Monday"),
    invalid: async (user) => {
      await user.type(screen.getByLabelText(/^Day/), "x");
      await user.clear(screen.getByLabelText(/^Day/));
    },
  },
  {
    kind: "collectionRef",
    def: f.collectionRef({ label: "Menu", required: true }),
    valid: (user) => user.selectOptions(screen.getByLabelText(/^Menu/), "collection-1"),
    invalid: async () => {},
  },
  {
    kind: "dataRef",
    def: f.dataRef({ label: "Figure", required: true }),
    valid: async (user) => {
      await screen.findByRole("option", { name: "Bookings" });
      await user.selectOptions(screen.getByLabelText("Data source"), "bookings");
      await screen.findByRole("option", { name: "available_today: 46" });
      await user.selectOptions(screen.getByLabelText("Value"), "available_today");
    },
    invalid: async () => {},
    saves: { source: "bookings", path: "available_today" },
  },
];

function renderForm(def: FieldDef, onSave: (value: Record<string, unknown>) => void) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider lang="en">
        <FieldsSaveForm
          siteId="site-1"
          pages={[{ id: "page-1", title: "Home", path: "/" }]}
          collections={[{ id: "collection-1", name: "Lunch menu" }]}
          fields={{ field: def }}
          initial={{}}
          onSave={onSave}
        />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("generated forms", () => {
  it.each(rows)(
    "the $kind widget saves a value its schema accepts",
    async ({ def, valid, saves }) => {
      const user = userEvent.setup();
      const onSave = vi.fn();
      renderForm(def, onSave);
      await valid(user);
      await user.click(screen.getByRole("button", { name: "Save" }));
      expect(onSave).toHaveBeenCalledTimes(1);
      const saved = onSave.mock.calls[0]?.[0];
      expect(fieldsSchema({ field: def }).safeParse(saved).success).toBe(true);
      if (saves !== undefined) expect(saved).toEqual({ field: saves });
    },
  );

  it.each(rows)(
    "the $kind widget shows an invalid input and blocks the save",
    async ({ def, invalid }) => {
      const user = userEvent.setup();
      const onSave = vi.fn();
      renderForm(def, onSave);
      await invalid(user);
      expect(screen.getAllByRole("alert").length).toBeGreaterThan(0);
      const save = screen.getByRole("button", { name: "Save" });
      expect(save).toHaveProperty("disabled", true);
      await user.click(save);
      expect(onSave).not.toHaveBeenCalled();
    },
  );
});
