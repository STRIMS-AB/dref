import { messageText } from '@dref/validator';
import type { Wording } from '@dref/validator';

/**
 * Every user-facing string of the composer. Hosts translate by passing a
 * partial `labels` object; missing keys fall back to {@link DEFAULT_LABELS}.
 * `{n}` / `{name}` placeholders are interpolated at render time.
 */
export interface ComposerLabels {
  explorer: string;
  settings: string;
  overview: string;
  searchStructure: string;
  noSearchResults: string;
  expandScope: string;
  collapseScope: string;
  reorderScope: string;
  scopeOrderHint: string;
  emptyScope: string;
  fieldsHint: string;
  mappingFieldsHint: string;
  noMappingFields: string;
  editMapping: string;
  unnamed: string;
  modelSettingsHint: string;
  structureHint: string;
  allChangesSaved: string;
  // Toolbar / tabs
  design: string;
  json: string;
  preview: string;
  importJson: string;
  openFile: string;
  download: string;
  copy: string;
  copied: string;
  hints: string;
  hintsHint: string;
  makeFieldType: string;
  useType: string;
  tryTab: string;
  tryTitle: string;
  tryHint: string;
  tryRecord: string;
  tryExample: string;
  tryValid: string;
  tryNotJson: string;
  tryNotRecord: string;
  tryUnknown: string;
  tryUnavailable: string;
  undo: string;
  redo: string;
  reset: string;
  save: string;
  saving: string;
  unsaved: string;
  readOnlyHint: string;
  // Status
  valid: string;
  invalid: string;
  errorsCount: string;
  warningsCount: string;
  // Sidebar
  domain: string;
  domainSettings: string;
  scopes: string;
  models: string;
  unscoped: string;
  addScope: string;
  addModel: string;
  searchModels: string;
  noModels: string;
  noScopes: string;
  modelsCount: string;
  propertiesCount: string;
  // Domain panel
  domainName: string;
  domainNameHint: string;
  version: string;
  description: string;
  formats: string;
  formatsHint: string;
  dateFormat: string;
  timeFormat: string;
  dateTimeFormat: string;
  fieldTypes: string;
  fieldTypesHint: string;
  addStarter: string;
  samples: string;
  samplesHint: string;
  fieldTypeName: string;
  fieldTypeNameHint: string;
  addFieldType: string;
  baseType: string;
  builtinTypes: string;
  modelReferences: string;
  embeddedValues: string;
  /** The group of the host's own types (`extraTypes`) where a type is chosen. */
  extraTypes: string;
  modelReferenceHint: string;
  // Scope panel
  scope: string;
  scopeName: string;
  scopeNameHint: string;
  scopeModels: string;
  deleteScope: string;
  deleteScopeHint: string;
  // Model panel
  model: string;
  modelName: string;
  modelNameHint: string;
  noScope: string;
  authority: string;
  authorityHint: string;
  authorityClient: string;
  authorityInternal: string;
  authorityExternal: string;
  authorityProperty: string;
  /** What a property says about `authority` and `ephemeral` when it leaves them to its model. */
  asModel: string;
  typeString: string;
  typeNumber: string;
  typeInteger: string;
  typeBoolean: string;
  typeDate: string;
  typeDateTime: string;
  typeTime: string;
  typeFieldType: string;
  typeList: string;
  typeReference: string;
  typeEmbeddedValue: string;
  /**
   * What a rule asks, by its code (`rule.minLength`), with `{value}` for its parameter.
   * Optional: a rule without one reads as regl's catalogue says it, in English.
   */
  [rule: `rule.${string}`]: string;
  /** What a ready-made field type holds, by its name (`starter.email`). Optional: without one it reads as DRef says it, in English. */
  [starter: `starter.${string}`]: string;
  /** What a sample domain models, by its id (`sample.shop`). Optional: without one it reads as DRef says it, in English. */
  [sample: `sample.${string}`]: string;
  /**
   * What an error, a warning or a hint says, by its code (`message.required.key`) or by its rule for
   * every code of that rule (`message.required`), with the values of the message as `{name}`. The codes
   * are those of `MESSAGES` of `@dref/validator`. Optional: a message without one is in English.
   */
  [message: `message.${string}`]: string;
  ttl: string;
  ttlHint: string;
  count: string;
  countHint: string;
  display: string;
  displayHint: string;
  deprecated: string;
  ephemeral: string;
  ephemeralHint: string;
  /** Why a value model, and a field of one, offers neither `authority` nor `ephemeral`. */
  valueHint: string;
  searchable: string;
  searchableDefault: string;
  yes: string;
  no: string;
  sensitivity: string;
  sensitivityPublic: string;
  sensitivityInternal: string;
  sensitivityPersonal: string;
  sensitivitySecret: string;
  unit: string;
  relation: string;
  relationAs: string;
  relationDescription: string;
  relationInverse: string;
  relationInverseDescription: string;
  min: string;
  max: string;
  deleteModel: string;
  duplicateModel: string;
  // Properties
  properties: string;
  addProperty: string;
  propertyName: string;
  type: string;
  required: string;
  key: string;
  list: string;
  noProperties: string;
  noPropertiesHint: string;
  moveUp: string;
  moveDown: string;
  reorderRows: string;
  details: string;
  // Rules
  rules: string;
  addRule: string;
  noRules: string;
  fieldRefHint: string;
  warnSeverity: string;
  warnSeverityHint: string;
  warnOnly: string;
  paramNumber: string;
  paramInteger: string;
  paramRange: string;
  paramList: string;
  paramValue: string;
  // Mappings
  mappings: string;
  mappingsHint: string;
  mappingsTab: string;
  fieldsTab: string;
  addMapping: string;
  mappingName: string;
  provider: string;
  sourceVersion: string;
  fields: string;
  fieldsCount: string;
  mappingsCount: string;
  addField: string;
  source: string;
  target: string;
  from: string;
  fromHint: string;
  to: string;
  transform: string;
  addTransform: string;
  noMappings: string;
  noMappingsTitle: string;
  noMappingsHint: string;
  selectModel: string;
  // Generic
  remove: string;
  confirmRemove: string;
  cancel: string;
  none: string;
  issues: string;
  // JSON / import
  jsonHint: string;
  jsonPlaceholder: string;
  apply: string;
  applied: string;
  parseError: string;
  notADomain: string;
  newDomain: string;
}

export const DEFAULT_LABELS: ComposerLabels = {
  explorer: 'Explorer',
  settings: 'Settings',
  overview: 'Overview',
  searchStructure: 'Find a scope or model…',
  noSearchResults: 'No matching scopes or models.',
  expandScope: 'Expand {name}',
  collapseScope: 'Collapse {name}',
  reorderScope: 'Reorder scope {name}: drag or use Up / Down',
  scopeOrderHint: 'Drag scopes to arrange your workspace.',
  emptyScope: '',
  fieldsHint: 'Define the data each record carries. Open a field to edit its rules.',
  mappingFieldsHint: 'Match an incoming source field to a model field. Add transforms when the values need to change.',
  noMappingFields: 'No field rules yet. Add a source field and choose where its value belongs.',
  editMapping: 'Mapping details',
  unnamed: 'Untitled',
  modelSettingsHint: 'Identity, ownership and retention for this model.',
  structureHint: 'Group related models into scopes, then define their fields and incoming mappings.',
  allChangesSaved: 'No unsaved changes',
  design: 'Design',
  json: 'JSON',
  preview: 'Generated JSON',
  importJson: 'Paste / import',
  openFile: 'Open file…',
  download: 'Download',
  copy: 'Copy JSON',
  copied: 'Copied',
  hints: 'Hints',
  hintsHint: 'Where the models disagree or repeat each other.',
  makeFieldType: 'Make field type {name}',
  useType: 'Use {name}',
  tryTab: 'Try',
  tryTitle: 'Try a record',
  tryHint: 'An example that follows the model. Change it to see what the model refuses.',
  tryRecord: 'A record of {name}, as JSON',
  tryExample: 'New example',
  tryValid: 'This record is valid.',
  tryNotJson: 'Not JSON: {message}',
  tryNotRecord: 'A record is a JSON object.',
  tryUnknown: 'The model has no property {name}.',
  tryUnavailable: 'The model cannot be checked: {message}',
  undo: 'Undo',
  redo: 'Redo',
  reset: 'Reset changes',
  save: 'Save',
  saving: 'Saving…',
  unsaved: 'Unsaved changes',
  readOnlyHint: 'Read-only view',
  valid: 'Valid',
  invalid: 'Not valid',
  errorsCount: '{n} errors',
  warningsCount: '{n} warnings',
  domain: 'Domain',
  domainSettings: 'Domain settings',
  scopes: 'Scopes',
  models: 'Models',
  unscoped: 'No scope',
  addScope: 'New scope',
  addModel: 'New model',
  searchModels: 'Filter models…',
  noModels: 'No models yet.',
  noScopes: 'No scopes. Scopes are optional groups for models.',
  modelsCount: '{n} models',
  propertiesCount: '{n} props',
  domainName: 'Domain name',
  domainNameHint: 'e.g. Billing',
  version: 'Version',
  description: 'Description',
  formats: 'Default formats',
  formatsHint: 'How Date, Time and DateTime values are serialized, unless overridden.',
  dateFormat: 'Date',
  timeFormat: 'Time',
  dateTimeFormat: 'Date-time',
  fieldTypes: 'Field types',
  fieldTypesHint: 'Reusable named types (e.g. emailAddress) that properties can use as their type.',
  addStarter: 'Add a ready-made type',
  samples: 'Start from a sample',
  samplesHint: 'A small, whole domain to change into yours.',
  fieldTypeName: 'Type name',
  fieldTypeNameHint: 'identifier, not a builtin',
  addFieldType: 'New field type',
  baseType: 'Base type',
  builtinTypes: 'Builtin',
  modelReferences: 'Model references',
  embeddedValues: 'Embedded values',
  extraTypes: 'More types',
  modelReferenceHint: 'Links this property to another model’s key — a cross-model relationship.',
  scope: 'Scope',
  scopeName: 'Scope name',
  scopeNameHint: 'lowercase kebab-case, e.g. billing or order-lines',
  scopeModels: 'Models in this scope',
  deleteScope: 'Delete scope',
  deleteScopeHint: 'Models in this scope are kept and become unscoped.',
  model: 'Model',
  modelName: 'Model name',
  modelNameHint: 'PascalCase, e.g. Customer or PaymentIntent',
  noScope: '— none —',
  authority: 'Authority',
  authorityHint: 'Who owns the record.',
  authorityClient: 'Created or supplied directly by users or client applications.',
  authorityInternal: 'Generated and managed by the backend itself.',
  authorityExternal: 'Ingested or synced from another platform (a payment provider, an ERP, a CRM).',
  authorityProperty: 'Who may set this value.',
  asModel: 'As the model says',
  typeString: 'Text.',
  typeNumber: 'A number, with or without decimals.',
  typeInteger: 'A whole number.',
  typeBoolean: 'true or false.',
  typeDate: 'A day without a time, written as {format}.',
  typeDateTime: 'A moment in time, written as {format}.',
  typeTime: 'A time of day, written as {format}.',
  typeFieldType: 'A field type of this domain: {base}, {rules}.',
  typeList: '{type} list',
  typeReference: 'A reference: the key of {name}, with its type and rules.',
  typeEmbeddedValue: 'A value: {name} itself, with its properties.',
  ttl: 'TTL',
  ttlHint: 'Retention, integer + unit (s m h d M y), e.g. 30d',
  count: 'Instance count',
  countHint: 'Inclusive range; max 1 (or no key) = configuration model.',
  display: 'Display',
  displayHint: 'Label property or template, e.g. {name}, {address.city}',
  deprecated: 'Deprecated',
  ephemeral: 'Ephemeral',
  ephemeralHint: 'Never stored: in memory or on the wire only.',
  valueHint: 'The property that holds this value says who may set it and whether it is stored.',
  searchable: 'Searchable',
  searchableDefault: 'Default',
  yes: 'Yes',
  no: 'No',
  sensitivity: 'Sensitivity',
  sensitivityPublic: 'public',
  sensitivityInternal: 'internal',
  sensitivityPersonal: 'personal',
  sensitivitySecret: 'secret',
  unit: 'Unit',
  relation: 'Relation',
  relationAs: 'Forward name',
  relationDescription: 'Forward description',
  relationInverse: 'Inverse name',
  relationInverseDescription: 'Inverse description',
  min: 'Min',
  max: 'Max',
  deleteModel: 'Delete model',
  duplicateModel: 'Duplicate',
  properties: 'Properties',
  addProperty: 'Add property',
  propertyName: 'Name',
  type: 'Type',
  required: 'Required',
  key: 'Key',
  list: 'List',
  noProperties: 'No properties yet.',
  noPropertiesHint: 'Properties are the fields a record of this model carries. Add the first one — entities and events need at least a key.',
  moveUp: 'Move up',
  moveDown: 'Move down',
  reorderRows: 'Reorder row (drag, or focus and use arrow keys)',
  details: 'Details',
  rules: 'Rules',
  addRule: '+ rule',
  noRules: 'No rules',
  warnSeverity: 'warn',
  warnSeverityHint: 'Report failures as warnings instead of blocking errors',
  warnOnly: 'warn only',
  fieldRefHint: 'Use $otherProperty to compare with a sibling property',
  paramNumber: 'e.g. 0',
  paramInteger: 'e.g. 3',
  paramRange: 'min..max, e.g. 1..10',
  paramList: 'a, b, c',
  paramValue: 'value',
  mappings: 'Incoming mappings',
  mappingsHint: 'How payloads from other systems map onto this model.',
  mappingsTab: 'Mappings',
  fieldsTab: 'Fields',
  addMapping: 'Add mapping',
  mappingName: 'Source model',
  provider: 'Provider',
  sourceVersion: 'Source version',
  fields: 'Fields',
  fieldsCount: '{n} fields',
  mappingsCount: '{n} mappings',
  addField: 'Add field',
  source: 'Source',
  target: 'Target',
  from: 'From',
  fromHint: 'source field(s), comma-separated',
  to: 'To',
  transform: 'Transform',
  addTransform: '+ step',
  noMappings: 'No incoming mappings.',
  noMappingsTitle: 'No mappings yet',
  noMappingsHint: 'A mapping tells DRef how a payload from another system (a source model) fills this model’s properties. Add one per upstream source.',
  selectModel: 'Select a model in the sidebar to configure its mappings.',
  remove: 'Remove',
  confirmRemove: 'Confirm',
  cancel: 'Cancel',
  none: 'None',
  issues: 'Issues',
  jsonHint: 'Paste an existing domain descriptor, then apply it to load it into the designer.',
  jsonPlaceholder: 'Paste a DRef domain document here…',
  apply: 'Apply',
  applied: 'Applied',
  parseError: 'Cannot read this: {name}',
  notADomain: 'This JSON is not a domain document (expected an object with a "name" and "models").',
  newDomain: 'New domain',
};

export function fmt(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** An error or a hint in the composer's language. One without a wording, such as a host's own, says what it says. */
export function said(issue: { message: string; wording?: Wording }, labels: ComposerLabels): string {
  return issue.wording ? messageText(issue.wording, (code) => labels[`message.${code}`]) : issue.message;
}

/** Why something failed, in the composer's language when DRef says why. */
export function failure(error: unknown, labels: ComposerLabels): string {
  return error instanceof Error ? said(error, labels) : String(error);
}

// Locale registry
const localeRegistry: Record<string, ComposerLabels> = {
  en: DEFAULT_LABELS,
};

let currentLocale = 'en';

/** The labels of a language, for the composer's `locale`. One that is left out reads in English. */
export function registerLocale(code: string, labels: Partial<ComposerLabels>): void {
  localeRegistry[code] = { ...DEFAULT_LABELS, ...labels } as ComposerLabels;
}

export function setLocale(code: string): boolean {
  if (code in localeRegistry) {
    currentLocale = code;
    return true;
  }
  return false;
}

export function getLocale(): string {
  return currentLocale;
}

export function getLabels(locale?: string): ComposerLabels {
  const code = locale ?? currentLocale;
  return localeRegistry[code] ?? DEFAULT_LABELS;
}

export function resolveLabels(overrides?: Partial<ComposerLabels>, locale?: string): ComposerLabels {
  const base = getLabels(locale);
  // A partial override leaves a rule's own words out, never undefined in their place
  return overrides ? ({ ...base, ...overrides } as ComposerLabels) : base;
}
