import type { DrefFieldType } from './types.js';

/** A ready-made field type: a kind of value most domains define again, with the rules that make it what it is. */
export interface StarterFieldType {
  /** The name it takes in a domain's `defaults.fields`. */
  name: string;
  /** What it holds, in a sentence, with an example where one helps. */
  description: string;
  definition: DrefFieldType;
}

/**
 * Field types to start a domain from: the values almost every backend carries, each
 * written the way its standard writes it. A domain takes the ones it needs into its
 * `defaults.fields` and changes them freely afterwards: they are a starting point,
 * not part of the specification.
 */
export const STARTER_FIELD_TYPES: readonly StarterFieldType[] = [
  { name: 'email', description: 'An e-mail address.', definition: { type: 'String', rules: [{ type: 'email' }] } },
  { name: 'url', description: 'An HTTP or HTTPS address.', definition: { type: 'String', rules: [{ type: 'url' }] } },
  { name: 'uuid', description: 'A universally unique identifier.', definition: { type: 'String', rules: [{ type: 'uuid' }] } },
  { name: 'countryCode', description: 'A country as two capital letters (ISO 3166-1): SE, DE.',
    definition: { type: 'String', rules: [{ type: 'pattern', param: '^[A-Z]{2}$' }] } },
  { name: 'currencyCode', description: 'A currency as three capital letters (ISO 4217): EUR, SEK.',
    definition: { type: 'String', rules: [{ type: 'pattern', param: '^[A-Z]{3}$' }] } },
  { name: 'languageCode', description: 'A language as a BCP-47 tag: en, pt-BR.', definition: { type: 'String', rules: [{ type: 'languageCode' }] } },
  { name: 'amountMinor', description: 'An amount of money in its currency\'s smallest unit, never below zero: 1250 is 12.50.',
    definition: { type: 'Integer', rules: [{ type: 'greaterThanOrEqual', param: 0 }] } },
  { name: 'percentage', description: 'A number from 0 to 100.',
    definition: { type: 'Number', rules: [{ type: 'greaterThanOrEqual', param: 0 }, { type: 'lessThanOrEqual', param: 100 }] } },
  { name: 'phoneNumber', description: 'A phone number in international form (E.164): +46701234567.',
    definition: { type: 'String', rules: [{ type: 'pattern', param: '^\\+[1-9]\\d{6,14}$' }] } },
  { name: 'slug', description: 'Lower-case words joined by hyphens, as in an address: summer-sale.',
    definition: { type: 'String', rules: [{ type: 'pattern', param: '^[a-z0-9]+(?:-[a-z0-9]+)*$' }] } },
  { name: 'nonEmptyText', description: 'Text with at least one visible character and no space around it.',
    definition: { type: 'String', rules: [{ type: 'notEmpty' }, { type: 'trimmed' }] } },
];
