import type { LinkTarget } from "@forge/schema";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { type RenderContextValue, useRenderContext } from "./context";

/** A link field's value or a rich text link: a page of the site or an external address. */
export type LinkTo = LinkTarget & { newTab?: boolean; label?: string };

export type ResolvedLink = {
  href: string;
  /** Attributes that open the link in a new tab, with `rel` for external addresses. */
  target?: "_blank";
  rel?: string;
  /** The link points to the page being rendered. */
  current: boolean;
};

/** Where a link goes; undefined for a page the document does not have. */
export function resolveLink(context: RenderContextValue, to: LinkTo): ResolvedLink | undefined {
  const href = to.type === "page" ? context.resolvePage(to.pageId) : to.href;
  if (href === undefined) return undefined;
  const external = to.type === "url";
  const opensTab = Boolean(to.newTab) && !/^(?:mailto|tel):/.test(href);
  return {
    href,
    ...(opensTab && { target: "_blank", rel: external ? "noopener noreferrer" : "noopener" }),
    current: !external && href === context.resolvePath(context.currentPath),
  };
}

export type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "target" | "rel"> & {
  to: LinkTo;
  /** Defaults to the link's label. */
  children?: ReactNode;
};

/**
 * An anchor for a link value. Page links resolve to the page's address through
 * the render context and get `aria-current="page"` on the current page; links
 * opening a new tab get `rel="noopener noreferrer"` when external. A link to a
 * page the document lacks renders its text without an anchor.
 */
export function Link({ to, children, ...rest }: LinkProps) {
  const resolved = resolveLink(useRenderContext(), to);
  const content = children ?? to.label;
  if (!resolved) return <span className={rest.className}>{content}</span>;
  return (
    <a
      {...rest}
      href={resolved.href}
      target={resolved.target}
      rel={resolved.rel}
      aria-current={resolved.current ? "page" : undefined}
    >
      {content}
    </a>
  );
}
