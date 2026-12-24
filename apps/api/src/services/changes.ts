/** For the input of a change, all of whose fields are optional: refuses one that holds none. */
export const hasChange = (input: object) =>
  Object.values(input).some((value) => value !== undefined);

export const noChange = { message: "Send at least one detail to change" };
