import { agentFunctions } from "./functions";
import { areas } from "./index";
import type { AgentFunction } from "./operation";
import { headline, signature } from "./signature";

/** How many functions are shown with a line each, and how many more by name. */
const MAX_LINES = 6;
const MAX_NAMES = 12;

/** Words without their endings, so that booking finds book; a name such as `getCustomer` in parts. */
const stems = (text: string) =>
  new Set(
    (text.match(/\p{Lu}?[\p{Ll}\p{N}]+|\p{Lu}+/gu) ?? []).map((word) =>
      word.toLowerCase().replace(/(?<=...)(?:ions?|ings?|ed|es|e|s)$/, ""),
    ),
  );

type Entry = { operation: AgentFunction; name: Set<string>; area: Set<string>; text: Set<string> };

/** What a query is looked up in: the names, the areas, and all that a signature says. */
const entries: Entry[] = Object.entries(areas).flatMap(([area, operations]) =>
  operations.flatMap(({ name }) => {
    const operation = agentFunctions.get(name);
    return operation
      ? [{ operation, name: stems(name), area: stems(area), text: stems(signature(operation)) }]
      : [];
  }),
);

const weightIn = ({ name, area, text }: Entry, stem: string) =>
  name.has(stem) ? 3 : area.has(stem) ? 2 : text.has(stem) ? 1 : 0;

/**
 * The functions the words fit, the best first and of equals the one with the shortest name. A
 * word that fits many functions says little about each.
 */
function find(words: string): AgentFunction[] {
  const scores = new Map<AgentFunction, number>();
  for (const stem of stems(words)) {
    const fits = entries.flatMap((entry) => {
      const weight = weightIn(entry, stem);
      return weight > 0 ? [{ operation: entry.operation, weight }] : [];
    });
    for (const { operation, weight } of fits)
      scores.set(operation, (scores.get(operation) ?? 0) + weight / fits.length);
  }
  return [...scores]
    .toSorted(([a, one], [b, other]) => other - one || a.name.length - b.name.length)
    .map(([operation]) => operation);
}

function lines(found: AgentFunction[]): string {
  if (found.length === 0) return "Nothing fits. Try the name of an area, such as bookings.";
  const more = found.slice(MAX_LINES, MAX_LINES + MAX_NAMES).map(({ name }) => name);
  return [
    "Search for the names you need to see how to call them:",
    ...found.slice(0, MAX_LINES).map(headline),
    ...(more.length > 0 ? [`Others: ${more.join(", ")}`] : []),
  ].join("\n");
}

/** The signatures of the functions a query names, and a line for each that its other words fit. */
export function searchFunctions(query: string): string {
  const words: string[] = query.match(/[\p{L}\p{N}]+/gu) ?? [];
  const named = [...new Set(words)].flatMap((word) => agentFunctions.get(word) ?? []);
  const unknown = words.filter((word) => /[a-z][A-Z]/.test(word) && !agentFunctions.has(word));
  const parts: string[] = [];
  if (named.length > 0)
    parts.push("A property without a type is a string.", ...named.map(signature));
  if (unknown.length > 0) parts.push(`There is no function ${unknown.join(", ")}.`);
  if (named.length === 0 || unknown.length > 0)
    parts.push(lines(find(named.length > 0 ? unknown.join(" ") : query)));
  return parts.join("\n\n");
}
