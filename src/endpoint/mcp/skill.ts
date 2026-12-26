import { readSkill } from './skill-read.ts';

/** The build replaces this module with the text itself. */
export const SKILL = readSkill(new URL('../../../skills/pdf-studio-templates/', import.meta.url));
