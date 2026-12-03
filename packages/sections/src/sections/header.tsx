import { Button, Container, field, Icon, Image, Link, useRenderContext } from "@forge/kit";
import { useMessages } from "../messages";
import { itemKey, LanguageMenu } from "../parts";
import { cx, useTemplateStyle } from "../style";
import type { SectionComponentProps } from "../types";

const navLink =
  "inline-flex min-h-11 items-center rounded-theme px-3 font-medium no-underline hover:bg-text/5 aria-[current=page]:text-primary aria-[current=page]:underline aria-[current=page]:decoration-2";

export function HeaderSection({ id, variant, props }: SectionComponentProps<"header">) {
  const context = useRenderContext();
  const messages = useMessages();
  const style = useTemplateStyle();
  const title = props.siteTitle || context.site.name;
  const centered = variant === "centered";
  const navigation = props.navigation;

  const brand = (
    <a
      href={context.resolvePath("/")}
      className="inline-flex min-h-11 min-w-0 items-center gap-3 no-underline"
      aria-label={props.logo ? `${title} – ${messages.home}` : undefined}
      {...field(props.logo ? "logo" : "siteTitle")}
    >
      {props.logo ? (
        <Image
          image={props.logo}
          alt=""
          priority
          sizes="12rem"
          pictureClassName="min-w-0"
          className="h-10 w-auto max-w-full object-contain object-left sm:h-12"
        />
      ) : (
        <span className="font-heading text-xl font-bold sm:text-2xl">{title}</span>
      )}
    </a>
  );

  const items = navigation.map((item, index) => (
    <li key={itemKey(index, item.label)}>
      <Link to={item} className={navLink} {...field(`navigation.${index}`)} />
    </li>
  ));

  const action = props.action && (
    <Button link={props.action} variant="primary" className="shrink-0" {...field("action")} />
  );

  return (
    <header
      id={id}
      data-section-id={context.mode === "preview" ? id : undefined}
      className={cx("relative", style.header)}
    >
      <Container
        className={cx(
          "flex items-center justify-between gap-x-6 gap-y-2 py-3 md:flex-wrap",
          centered && "md:flex-col md:justify-center",
        )}
      >
        {brand}
        <LanguageMenu className={cx(centered && "md:order-last")} />
        {navigation.length === 0 ? (
          action
        ) : (
          <>
            <nav aria-label={messages.mainNavigation} className="hidden md:block">
              <ul className={cx("flex flex-wrap items-center gap-1", centered && "justify-center")}>
                {items}
                {action && <li className="ml-2">{action}</li>}
              </ul>
            </nav>
            <details className="group shrink-0 md:hidden" data-menu>
              <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-theme border border-text/20 px-3 font-medium [&::-webkit-details-marker]:hidden">
                <Icon name="menu" className="size-5 group-open:hidden" />
                <Icon name="close" className="hidden size-5 group-open:block" />
                {messages.menu}
              </summary>
              <nav
                aria-label={messages.mainNavigation}
                className="absolute inset-x-0 z-50 mt-3 border-b border-text/10 bg-background shadow-lg"
              >
                <ul className="flex flex-col gap-1 px-5 py-4">
                  {items}
                  {action && <li className="pt-2">{action}</li>}
                </ul>
              </nav>
            </details>
          </>
        )}
      </Container>
    </header>
  );
}
