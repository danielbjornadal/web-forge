import {
  type Fields,
  isSectionType,
  type SectionVariant,
  type SiteDocument,
  sectionTypes,
} from "@forge/schema";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { api } from "../../api/endpoints";
import type { SiteDetails, SiteView } from "../../api/types";
import { useMe } from "../../auth/session";

export function useSite(siteId: string) {
  return useQuery({ queryKey: ["site", siteId], queryFn: () => api.getSite(siteId) });
}

export function usePages(siteId: string) {
  return useQuery({ queryKey: ["pages", siteId], queryFn: () => api.listPages(siteId) });
}

export function useDraft(siteId: string) {
  return useQuery({ queryKey: ["draft", siteId], queryFn: () => api.getDraft(siteId) });
}

export function useCollections(siteId: string) {
  return useQuery({
    queryKey: ["collections", siteId],
    queryFn: () => api.listCollections(siteId),
  });
}

/** The address of the draft preview without a trailing slash, renewed before its link expires. */
export function usePreviewBase(siteId: string): string | null {
  const link = useQuery({
    queryKey: ["preview-link", siteId],
    queryFn: () => api.createPreviewLink(siteId, 3600),
    staleTime: 50 * 60 * 1000,
    refetchInterval: 50 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
  return link.data ? link.data.url.replace(/\/$/, "") : null;
}

/** Stores a site the API answered, so every screen shows it without reading it again. */
export function useSetSite() {
  const queryClient = useQueryClient();
  return useCallback(
    (site: SiteView) => {
      queryClient.setQueryData<SiteDetails>(["site", site.id], (old) => old && { ...old, ...site });
      void queryClient.invalidateQueries({ queryKey: ["draft", site.id] });
    },
    [queryClient],
  );
}

export type SectionTypeInfo = {
  type: string;
  label: string;
  description: string;
  variants: readonly SectionVariant[];
  fields: Fields;
  custom: boolean;
};

/** A section type's label, variants and fields: built-in, or a custom section of the draft. */
export function sectionTypeInfo(
  type: string,
  document: SiteDocument | undefined,
): SectionTypeInfo | null {
  if (isSectionType(type)) {
    const def = sectionTypes[type];
    return {
      type,
      label: def.label,
      description: def.description,
      variants: def.variants,
      fields: def.fields,
      custom: false,
    };
  }
  const slug = type.startsWith("custom:") ? type.slice(7) : null;
  const custom = document?.customSections.find((c) => c.slug === slug);
  if (!custom) return null;
  return {
    type,
    label: custom.name,
    description: "",
    variants: [],
    fields: custom.fields,
    custom: true,
  };
}

/**
 * The address of a live site on the sites domain, from the API's `siteUrlTemplate`; none
 * until the signed-in person is loaded.
 */
export function useLiveSiteUrl(): (site: Pick<SiteView, "hostLabel">) => string | null {
  const template = useMe().data?.siteUrlTemplate;
  return (site) => (template ? template.replace("{hostLabel}", site.hostLabel) : null);
}
