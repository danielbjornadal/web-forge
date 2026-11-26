import { z } from "zod";
import type { IssuePath } from "./references";
import { type SectionProps, sectionPropsSchema } from "./sections";
import type { Page, SiteDocument } from "./site";

/** The inputs a contact form can show, in the order it shows them, with the longest value each accepts. */
export const contactFormInputs = {
  name: { maxLength: 200 },
  email: { maxLength: 320 },
  phone: { maxLength: 50 },
  message: { maxLength: 5000 },
} as const;

export type ContactFormInput = keyof typeof contactFormInputs;

export type ContactFormField = { name: ContactFormInput; required: boolean };

export type ContactFormProps = SectionProps["contact"];

/** The inputs a contact section's form shows, in order; empty when the section shows no form. */
export function contactFormFields(props: ContactFormProps): ContactFormField[] {
  if (!props.showForm) return [];
  const modes: Record<ContactFormInput, string> = {
    name: props.nameInput,
    email: props.emailInput,
    phone: props.phoneInput,
    message: props.messageInput,
  };
  return (Object.keys(contactFormInputs) as ContactFormInput[])
    .filter((name) => modes[name] !== "hidden")
    .map((name) => ({ name, required: modes[name] === "required" }));
}

export const emailAddressSchema = z.email().max(contactFormInputs.email.maxLength);

/**
 * The contact section with a form by section id, its page, and its props with field
 * defaults filled in, so snapshots published before a field existed read like new ones.
 * Null when the document has no such section or the section shows no form.
 */
export function findContactForm(
  document: SiteDocument,
  sectionId: string,
): { page: Page; props: ContactFormProps } | null {
  for (const page of document.pages)
    for (const section of page.sections) {
      if (section.id !== sectionId) continue;
      if (section.type !== "contact") return null;
      const parsed = sectionPropsSchema("contact").safeParse(section.props);
      if (!parsed.success || !parsed.data.showForm) return null;
      return { page, props: parsed.data };
    }
  return null;
}

/** Problems of a contact section's props that their field types cannot express. */
export function contactPropsIssues(
  props: ContactFormProps,
  path: IssuePath,
): { path: IssuePath; message: string }[] {
  if (props.recipient && !emailAddressSchema.safeParse(props.recipient).success)
    return [{ path: [...path, "recipient"], message: "Expected an e-mail address" }];
  return [];
}
