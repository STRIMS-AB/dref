import type { DomainDocument, DrefFieldType } from './types.js';
import type { DomainDraft } from './composer.js';
import { fromDocument } from './composer.js';
import { STARTER_FIELD_TYPES } from './starters.js';

/** A small, complete domain to start from and change into one's own. */
export interface SampleDomain {
  id: string;
  name: string;
  /** What it models, in a sentence. */
  description: string;
  document: DomainDocument;
}

const starter = (name: string): DrefFieldType => {
  const found = STARTER_FIELD_TYPES.find((s) => s.name === name);
  if (!found) throw new Error(`Unknown starter field type: '${name}'.`);
  return { type: found.definition.type, rules: (found.definition.rules ?? []).map((r) => ({ ...r })) };
};
const starters = (...names: string[]): Record<string, DrefFieldType> => Object.fromEntries(names.map((n) => [n, starter(n)]));

/**
 * Domains to start from: each is small, valid, and uses what a real one uses (scopes,
 * field types, references, enums, lists, dates, the three authorities), so that a first
 * look at a domain is a look at a whole one. They are examples, not part of the
 * specification.
 */
export const SAMPLE_DOMAINS: readonly SampleDomain[] = [
  {
    id: 'shop',
    name: 'Online shop',
    description: 'Products, customers and their orders, with money in minor units.',
    document: {
      name: 'Online shop',
      version: '1.0.0',
      description: 'Products, customers and their orders.',
      defaults: {
        fields: {
          ...starters('email', 'countryCode', 'currencyCode', 'amountMinor', 'nonEmptyText', 'uuid'),
          sku: { type: 'String', rules: [{ type: 'pattern', param: '^[A-Z0-9]{3,12}$' }] },
        },
      },
      scopes: [
        { name: 'catalog', description: 'What is sold.' },
        { name: 'sales', description: 'Who buys, and what they bought.' },
      ],
      models: [
        { name: 'Product', scope: 'catalog', authority: 'internal', description: 'An article in the catalogue.', properties: [
          { name: 'sku', type: 'sku', key: true, required: true, description: 'The article number.' },
          { name: 'name', type: 'nonEmptyText', required: true },
          { name: 'price', type: 'amountMinor', required: true, description: 'In the smallest unit of its currency.' },
          { name: 'currency', type: 'currencyCode', required: true },
          { name: 'tags', type: 'String', list: true },
          { name: 'active', type: 'Boolean' },
        ] },
        { name: 'Customer', scope: 'sales', authority: 'client', description: 'Someone who buys.', properties: [
          { name: 'id', type: 'String', key: true, required: true, rules: [{ type: 'pattern', param: '^cus_[a-z0-9]{6,24}$' }] },
          { name: 'email', type: 'email', required: true },
          { name: 'name', type: 'nonEmptyText' },
          { name: 'country', type: 'countryCode' },
        ] },
        { name: 'Order', scope: 'sales', authority: 'internal', description: 'What a customer bought, and where it stands.', properties: [
          { name: 'number', type: 'String', key: true, required: true, rules: [{ type: 'pattern', param: '^ORD-\\d{6}$' }] },
          { name: 'customer', type: '#Customer', required: true },
          { name: 'status', type: 'String', required: true, rules: [{ type: 'enum', param: ['new', 'paid', 'shipped', 'cancelled'] }] },
          { name: 'placedAt', type: 'DateTime', required: true },
          { name: 'total', type: 'amountMinor', required: true },
          { name: 'currency', type: 'currencyCode', required: true },
        ] },
        { name: 'OrderLine', scope: 'sales', authority: 'internal', description: 'One product of an order.', properties: [
          { name: 'id', type: 'uuid', key: true, required: true },
          { name: 'order', type: '#Order', required: true },
          { name: 'product', type: '#Product', required: true },
          { name: 'quantity', type: 'Integer', required: true, rules: [{ type: 'positive' }] },
          { name: 'unitPrice', type: 'amountMinor', required: true },
        ] },
      ],
    },
  },
  {
    id: 'bookings',
    name: 'Bookings',
    description: 'Rooms, guests and the bookings between them, with days and times.',
    document: {
      name: 'Bookings',
      version: '1.0.0',
      description: 'Rooms, guests and their bookings.',
      defaults: {
        fields: starters('email', 'phoneNumber', 'languageCode', 'currencyCode', 'amountMinor', 'nonEmptyText', 'slug', 'uuid'),
      },
      scopes: [
        { name: 'places', description: 'What can be booked.' },
        { name: 'bookings', description: 'Who books, and when.' },
      ],
      models: [
        { name: 'Room', scope: 'places', authority: 'internal', description: 'A room that can be booked.', properties: [
          { name: 'code', type: 'slug', key: true, required: true },
          { name: 'name', type: 'nonEmptyText', required: true },
          { name: 'capacity', type: 'Integer', required: true, rules: [{ type: 'positive' }] },
          { name: 'opens', type: 'Time' },
          { name: 'closes', type: 'Time' },
        ] },
        { name: 'Guest', scope: 'bookings', authority: 'client', description: 'Someone who books.', properties: [
          { name: 'id', type: 'uuid', key: true, required: true },
          { name: 'email', type: 'email', required: true },
          { name: 'phone', type: 'phoneNumber' },
          { name: 'language', type: 'languageCode' },
        ] },
        { name: 'Booking', scope: 'bookings', authority: 'client', description: 'A room for a guest on a day.', properties: [
          { name: 'reference', type: 'String', key: true, required: true, rules: [{ type: 'pattern', param: '^BK-[A-Z0-9]{6}$' }] },
          { name: 'room', type: '#Room', required: true },
          { name: 'guest', type: '#Guest', required: true },
          { name: 'day', type: 'Date', required: true },
          { name: 'from', type: 'Time', required: true },
          { name: 'until', type: 'Time', required: true },
          { name: 'people', type: 'Integer', rules: [{ type: 'positive' }] },
          { name: 'status', type: 'String', required: true, rules: [{ type: 'enum', param: ['requested', 'confirmed', 'cancelled'] }] },
          { name: 'price', type: 'amountMinor' },
          { name: 'currency', type: 'currencyCode' },
        ] },
      ],
    },
  },
  {
    id: 'support',
    name: 'Support desk',
    description: 'Customers, agents, tickets and the messages on them.',
    document: {
      name: 'Support desk',
      version: '1.0.0',
      description: 'Customers, agents and their tickets.',
      defaults: {
        fields: starters('email', 'url', 'languageCode', 'nonEmptyText', 'uuid'),
      },
      scopes: [
        { name: 'people', description: 'Who asks and who answers.' },
        { name: 'tickets', description: 'What is asked, and the answers.' },
      ],
      models: [
        { name: 'Agent', scope: 'people', authority: 'internal', description: 'Someone who answers.', properties: [
          { name: 'id', type: 'uuid', key: true, required: true },
          { name: 'email', type: 'email', required: true },
          { name: 'name', type: 'nonEmptyText', required: true },
          { name: 'languages', type: 'languageCode', list: true },
        ] },
        { name: 'Customer', scope: 'people', authority: 'external', description: 'Someone who asks; the customer system is its source.', properties: [
          { name: 'id', type: 'String', key: true, required: true, rules: [{ type: 'startsWith', param: 'cus_' }] },
          { name: 'email', type: 'email', required: true },
          { name: 'name', type: 'nonEmptyText' },
        ] },
        { name: 'Ticket', scope: 'tickets', authority: 'client', description: 'A question and where it stands.', properties: [
          { name: 'number', type: 'Integer', key: true, required: true, rules: [{ type: 'positive' }] },
          { name: 'customer', type: '#Customer', required: true },
          { name: 'assignee', type: '#Agent', authority: 'internal' },
          { name: 'subject', type: 'nonEmptyText', required: true, rules: [{ type: 'maxLength', param: 120 }] },
          { name: 'priority', type: 'String', rules: [{ type: 'enum', param: ['low', 'normal', 'high', 'urgent'] }] },
          { name: 'status', type: 'String', required: true, authority: 'internal', rules: [{ type: 'enum', param: ['open', 'waiting', 'solved'] }] },
          { name: 'openedAt', type: 'DateTime', required: true },
          { name: 'solvedAt', type: 'DateTime', authority: 'internal' },
        ] },
        { name: 'Message', scope: 'tickets', authority: 'client', description: 'One message on a ticket.', properties: [
          { name: 'id', type: 'uuid', key: true, required: true },
          { name: 'ticket', type: '#Ticket', required: true },
          { name: 'sender', type: 'String', required: true, rules: [{ type: 'enum', param: ['customer', 'agent'] }] },
          { name: 'body', type: 'nonEmptyText', required: true },
          { name: 'sentAt', type: 'DateTime', required: true },
          { name: 'attachments', type: 'url', list: true },
        ] },
      ],
    },
  },
];

/**
 * A draft that starts from a sample: the sample's models, its scopes beside the ones the
 * draft has, and its field types where the draft has none of that name. The draft keeps
 * its own name, version, description and formats: a host's domain is already someone's.
 */
export function applySample(draft: DomainDraft, sample: SampleDomain): DomainDraft {
  const from = fromDocument(sample.document);
  const scopes = [...draft.scopes, ...from.scopes.filter((s) => !draft.scopes.some((own) => own.name === s.name))];
  return { ...draft, scopes, fields: { ...from.fields, ...draft.fields }, models: from.models };
}
