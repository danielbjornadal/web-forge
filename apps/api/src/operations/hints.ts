/** What an agent should do about each refusal of a function, by its code. */
const hints: Partial<Record<string, string>> = {
  invalid_props:
    "Fix the props at each issue path in details. getSectionTypes gives the props of a section type and an example.",
  invalid_document:
    "validateSite lists the issues by page and section. Fix them, then publish again.",
  revision_conflict:
    "The content changed since you read it. Read it again, reapply your change and send details.currentRevision.",
  draft_changed:
    "The draft kept changing while it was being published. Publish again once the other changes are done.",
  invalid_custom_section:
    "Fix the source at each diagnostic's line and column in details and save again. The custom section guide of forge_get_guide explains the stages.",
  custom_section_in_use:
    "details.usages lists the sections that use it. Remove them with removeSection first.",
  sandbox_not_configured:
    "This installation cannot compile custom sections. Build the content with built-in section types.",
  sandbox_busy: "Wait details.retryAfterSeconds seconds and try again.",
  sandbox_unavailable: "Try again in a minute.",
  not_found:
    "Check the ids. listSites lists your sites, getSite a site's pages, and the list functions the rest.",
  conflict: "Pick another slug or path, or change the existing one.",
  media_in_use:
    "details.usages lists where the media is used. Remove or replace those references first; a published snapshot keeps using it until the next publish.",
  url_not_allowed:
    "Only public http(s) addresses on port 80 or 443 can be fetched. Send a media file with forge_upload_media instead.",
  fetch_failed:
    "details.reason says why the address did not deliver (status, timeout, too_large, not_json, unreachable). Check it, or send a media file with forge_upload_media.",
  unsupported_media_type:
    "The file is not an accepted image, document, video or audio file, or it is an SVG with scripts.",
  payload_too_large: "The file is over the limit in details.maxBytes; use a smaller version.",
  slot_taken:
    "The employee has another booking or time off then, or the arrival window is full. Pick a start from listBookingSlots.",
  last_owner:
    "Every site keeps an owner. Give another member the owner role with updateMemberRoles first, or invite one with inviteMember.",
  rate_limited: "Wait details.retryAfterSeconds seconds.",
  invalid_hostname:
    "details.reason says why. Send the hostname alone, such as www.bakeri.no: no https://, path, port, * or IP address. reserved names belong to Web Forge itself.",
};

/** Hints for refusals whose code is shared, by `<code>:<details.reason>`. */
const reasonHints: Partial<Record<string, string>> = {
  "conflict:hostname_taken":
    "Another site uses this hostname. Check the site and the hostname; never remove another site's domain to free it.",
  "conflict:email_taken":
    "details.customerId is the customer who has the e-mail address. Change that one with updateCustomer, or leave the address out.",
  "conflict:status":
    "The booking's status (details.from) does not allow it. Declined and cancelled bookings are final: make a new one with createBooking.",
  "conflict:service_gone":
    "The booking's service was deleted, so the booking cannot be moved. Cancel it and book another service.",
  "conflict:has_bookings":
    "Upcoming bookings hold it. Set active to false instead, which keeps it off the site.",
  "conflict:feedback_asked":
    "The customer is asked once about a booking. feedbackSentAt of getBooking tells when they were, and feedback what they answered.",
  "conflict:feedback_closed":
    "The booking must have ended as confirmed or completed, the customer have an e-mail address and not have opted out, and the site be live, ask for feedback and have a published page with a booking section.",
  "conflict:feedback_private":
    "The customer did not allow the website to show it, or wrote no comment. Leave it private.",
  "conflict:already_member":
    "The person already works on the site. Change their roles with updateMemberRoles.",
  "conflict:site_not_archived":
    "Only an archived site can be restored or deleted. archiveSite takes a site offline.",
  "conflict:storage_limit":
    "The workspace's media take all the space they may (details.maxBytes). Delete media no site uses with deleteMedia, or ask the operator for more.",
  "conflict:domain_limit":
    "The site has the most domains it may have (details.max). Remove one with removeDomain first.",
  "conflict:domain_not_active":
    "Only an active domain can be primary. listDomains says what the domain still needs.",
  "forbidden:not_author":
    "A key changes its own notes only, unless it has the scope workspace:admin. Add a note of your own instead.",
  "conflict:plan_exceeded":
    "details.exceeded lists what the site uses beyond the plan. Tell the person you work for: remove it from the draft, publish, and switch off what the booking setup has on, or choose a larger plan.",
  "conflict:plan_required":
    "The site has no plan. Ask the person you work for which one it gets, and give it with setSitePlan.",
  "conflict:no_plans": "Sites of this installation have no plans: nothing restricts them.",
  "forbidden:not_in_plan":
    "The site's plan does not hold it: details names the module, or the limit and its max. Do without it, or tell the person you work for; getSitePlan shows the plan. Retrying will not help.",
  "forbidden:site_archived": "The site is archived and can only be read.",
};

/** Every hint, for the test that what they name exists. */
export const allHints = [...Object.values(hints), ...Object.values(reasonHints)];

/** The hint for a refusal by the function `name`, when there is one. */
export function functionHint(name: string, code: string, details: unknown): string | undefined {
  const { reason, scope, field } = (details ?? {}) as Record<string, unknown>;
  if (code === "forbidden" && reason === "missing_scope")
    return `The API key lacks the scope ${String(scope)}. Ask the operator for a key with it; retrying will not help.`;
  if (name === "createSite" && code === "conflict" && field === "slug")
    return "Leave the slug out to get a free one, or pick another. Never change a site you did not create to free its slug.";
  return reasonHints[`${code}:${String(reason)}`] ?? hints[code];
}
