import { expect, it } from "vitest";
import { ZodError } from "zod";
import { allScopes, keyPrincipal, testServices } from "../../test/support";
import { listBlocks } from "./bookings/blocks";
import { updateCustomer } from "./bookings/customers";
import { updateEmployee, updateService } from "./bookings/setup";
import { updateCollection } from "./collections";
import { updateMedia } from "./media/service";

const deps = testServices(undefined as never);
const principal = keyPrincipal("workspace", allScopes);
const site = [deps, principal, "site"] as const;

it.each([
  { name: "a customer", call: () => updateCustomer(...site, "id", {}) },
  { name: "a booking service", call: () => updateService(...site, "id", {}) },
  { name: "a booking employee", call: () => updateEmployee(...site, "id", {}) },
  { name: "a collection", call: () => updateCollection(...site, "id", {}) },
  { name: "a media item", call: () => updateMedia(...site, "id", {}) },
  {
    name: "the period of time off",
    call: () => listBlocks(...site, { from: "monday", to: "sunday" }),
  },
])("says what is wrong with an input for $name it cannot use", async ({ call }) => {
  await expect(call()).rejects.toBeInstanceOf(ZodError);
});
