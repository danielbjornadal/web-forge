import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it } from "vitest";
import { TagInput } from "./tag-input";

function Harness({ initial = [], known }: { initial?: string[]; known?: string[] }) {
  const [tags, setTags] = useState(initial);
  return (
    <>
      <TagInput
        id="tags"
        value={tags}
        onChange={setTags}
        known={known}
        labels={{
          remove: (tag) => `Remove ${tag}`,
          suggestions: "Existing tags",
          popular: "Most used:",
        }}
      />
      <output data-testid="tags">{JSON.stringify(tags)}</output>
    </>
  );
}

const saved = () => JSON.parse(screen.getByTestId("tags").textContent ?? "[]");

it("turns comma-separated text into one tag per part", async () => {
  const user = userEvent.setup();
  render(<Harness />);

  await user.type(screen.getByRole("combobox"), "VIP, stamkunde{Enter}");

  expect(saved()).toEqual(["VIP", "stamkunde"]);
});

it("suggests known tags the customer lacks and keeps their spelling", async () => {
  const user = userEvent.setup();
  render(<Harness initial={["vinter"]} known={["VIP", "vinter", "stamkunde"]} />);
  const input = screen.getByRole("combobox");

  await user.type(input, "vi");
  expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["VIP"]);
  await user.keyboard("{ArrowDown}{Enter}");
  await user.type(input, "vip{Enter}");

  expect(saved()).toEqual(["vinter", "VIP"]);
});
