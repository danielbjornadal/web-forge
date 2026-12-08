import { expect, it } from "vitest";
import { claimLinkInput } from "./claim-links-data";

it.each([
  { email: "", ttlDays: 14, expected: { ttlDays: 14 } },
  { email: "   ", ttlDays: 3, expected: { ttlDays: 3 } },
  { email: " eier@bedrift.no ", ttlDays: 7, expected: { email: "eier@bedrift.no", ttlDays: 7 } },
])("the claim link form sends $expected for e-mail '$email'", ({ email, ttlDays, expected }) => {
  expect(claimLinkInput(email, ttlDays)).toEqual(expected);
});
