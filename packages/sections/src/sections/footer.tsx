import { Container, field, Link, useRenderContext } from "@forge/kit";
import { useMessages } from "../messages";
import { addressLines, ContactDetails, itemKey, LanguageLinks, SocialLinks } from "../parts";
import { cx, useTemplateStyle } from "../style";
import type { SectionComponentProps } from "../types";

export function FooterSection({ id, variant, props }: SectionComponentProps<"footer">) {
  const context = useRenderContext();
  const messages = useMessages();
  const style = useTemplateStyle();
  const business = context.site.business;
  const name = business?.name ?? context.site.name;
  const note = props.note || `© ${context.today.slice(0, 4)} ${name}`;
  const showDetails = props.showBusinessDetails && business;
  const social = props.showSocialLinks ? (business?.socialLinks ?? []) : [];
  const columns = props.columns.filter((column) => column.links.length > 0 || column.heading);
  const simple = variant === "simple";

  return (
    <footer
      id={id}
      data-section-id={context.mode === "preview" ? id : undefined}
      className={cx("py-12", style.footer)}
    >
      <Container
        className={cx(
          "grid gap-10",
          simple ? "justify-items-center text-center" : "md:grid-cols-[2fr_repeat(3,1fr)]",
        )}
      >
        <div className={cx("space-y-4", simple && "flex flex-col items-center")}>
          <p className="font-heading text-xl font-bold">{name}</p>
          {showDetails && (
            <ContactDetails
              address={addressLines(business.address)}
              phone={business.phone}
              email={business.email}
              className={cx(simple && "text-left")}
            />
          )}
          {social.length > 0 && (
            <div {...field("showSocialLinks")}>
              <p className="sr-only">{messages.followUs}</p>
              <SocialLinks links={social} className={cx(simple && "justify-center")} />
            </div>
          )}
        </div>
        {columns.length > 0 && (
          <nav
            aria-label={messages.footerNavigation}
            className={cx(
              "grid gap-8",
              simple ? "sm:grid-flow-col" : "sm:grid-cols-3 md:col-span-3",
            )}
          >
            {columns.map((column, index) => (
              <div key={itemKey(index, column.heading ?? "")} {...field(`columns.${index}`)}>
                {column.heading && <p className="mb-3 font-semibold">{column.heading}</p>}
                <ul className="space-y-1">
                  {column.links.map((link, linkIndex) => (
                    <li key={itemKey(linkIndex, link.label)}>
                      <Link
                        to={link}
                        className="inline-flex min-h-8 items-center underline-offset-4 hover:underline"
                      />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        )}
      </Container>
      <Container
        className={cx(
          "mt-10 flex flex-wrap items-center gap-x-8 gap-y-3 border-t border-current/15 pt-6 text-sm",
          simple ? "justify-center text-center" : "justify-between",
        )}
      >
        <p {...field("note")}>{note}</p>
        <LanguageLinks />
      </Container>
    </footer>
  );
}
