import { Container, field, Heading, Image, Section } from "@forge/kit";
import { headingId, itemKey, SectionIntro, telHref } from "../parts";
import { cx, useTemplateStyle } from "../style";
import type { SectionComponentProps } from "../types";

export function TeamSection({ id, variant, props }: SectionComponentProps<"team">) {
  const style = useTemplateStyle();
  const list = variant === "list";

  return (
    <Section id={id} labelledBy={props.heading ? headingId(id) : undefined}>
      <Container>
        <SectionIntro sectionId={id} heading={props.heading} intro={props.intro} />
        <ul
          className={cx(
            "grid gap-gutter",
            list ? "mx-auto max-w-4xl" : "sm:grid-cols-2 lg:grid-cols-3",
            !list && style.align === "center" && "text-center",
          )}
        >
          {props.members.map((member, index) => (
            <li
              key={itemKey(index, member.name)}
              className={cx("flex gap-5", list ? "flex-col sm:flex-row" : "flex-col")}
              {...field(`members.${index}`)}
            >
              {member.image ? (
                <Image
                  image={member.image}
                  sizes={
                    list ? "10rem" : "(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
                  }
                  pictureClassName={cx(list && "sm:w-40 sm:shrink-0")}
                  className={cx(
                    "w-full object-cover",
                    list ? "aspect-square" : "aspect-[4/5]",
                    style.image,
                  )}
                />
              ) : (
                <div
                  aria-hidden="true"
                  className={cx(
                    "flex items-center justify-center bg-surface font-heading text-5xl text-primary",
                    list ? "aspect-square sm:w-40 sm:shrink-0" : "aspect-[4/5]",
                    style.image,
                  )}
                >
                  {member.name.charAt(0)}
                </div>
              )}
              <div>
                <Heading level={3} className="text-xl font-semibold">
                  {member.name}
                </Heading>
                {member.role && <p className="font-medium text-secondary">{member.role}</p>}
                {member.bio && <p className="mt-3 whitespace-pre-line text-muted">{member.bio}</p>}
                {(member.email || member.phone) && (
                  <p className="mt-3 flex flex-col gap-1">
                    {member.email && (
                      <a href={`mailto:${member.email}`} className="break-all underline">
                        {member.email}
                      </a>
                    )}
                    {member.phone && (
                      <a href={telHref(member.phone)} className="underline">
                        {member.phone}
                      </a>
                    )}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Container>
    </Section>
  );
}
