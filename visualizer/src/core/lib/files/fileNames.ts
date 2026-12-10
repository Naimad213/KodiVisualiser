import { PROJECT_EXTENSION, stripProjectExtension } from "../../utils/filename";

/** `name` with the current extension, replacing a legacy `.pp` ending. */
export const withExtension = (name: string) =>
  `${stripProjectExtension(name)}${PROJECT_EXTENSION}`;
