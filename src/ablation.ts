import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const FEATURES = ['evidence', 'hints', 'versions', 'conventions', 'scripting'] as const;
const SKILLS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../skills');
export type Variant = 'structureclaw' | 'codegen';

export function parseVariant(name = 'structureclaw'): Variant {
  if (name !== 'structureclaw' && name !== 'codegen') throw new Error(`Unknown variant: ${name}`);
  return name;
}

export function parseDisabled(names: string[]): Set<string> {
  for (const name of names) if (!(FEATURES as readonly string[]).includes(name)) throw new Error(`Unknown disabled feature: ${name}`);
  return new Set(names.sort());
}

// Mark only the text that disappears, so the enabled prompt keeps its exact wording and spacing.
export function renderPrompt(template: string, disabled: ReadonlySet<string>): string {
  return template.replace(/<!--(evidence|versions|conventions|scripting)-->([\s\S]*?)<!--\/\1-->/g,
    (_match, feature: string, text: string) => disabled.has(feature) ? '' : text);
}

// A reference named after a feature (conventions, scripting) goes with it.
export function referenceTopics(disabled: ReadonlySet<string>, variant: Variant = 'structureclaw'): string[] {
  if (variant === 'codegen') return ['conventions'];
  return readdirSync(SKILLS).filter(name => name.endsWith('.md')).map(name => name.slice(0, -3)).filter(topic => !disabled.has(topic));
}

export function readReference(topic: string, disabled: ReadonlySet<string>, variant: Variant = 'structureclaw'): string {
  const topics = referenceTopics(disabled, variant);
  if (!topics.includes(topic)) throw new Error(`Unknown topic. Topics: ${topics.join(', ')}`);
  return readFileSync(path.join(SKILLS, `${topic}.md`), 'utf8');
}
