import type { MessageValue, ValidationError, Wording } from './types.js';
import { givenParam, valueKind } from './values.js';

/**
 * Every message of the validator and of the coherence hints, in English, by its code. A code is
 * the rule of the error (`unknownScope`), with a word after it where one rule has several messages
 * (`required.key`). `{name}` stands for a value of the message. The last ones are parts of other messages.
 */
export const MESSAGES = {
  // The shape of a document
  'shape.text': 'Expected a text, got {got}.',
  'shape.flag': 'Expected true or false, got {got}.',
  'shape.number': 'Expected a number, got {got}.',
  'shape.list': 'Expected a list, got {got}.',
  'shape.object': 'Expected an object, got {got}.',
  'shape.oneOf': 'Expected one of {allowed}, got {got}.',
  'shape.missing': 'Expected a {name}, got none.',
  unknownAttribute: "'{place}' is not an attribute of DRef, so it is ignored.",

  // The domain, its scopes and its field types
  'required.domain': 'Domain document must be a non-null object.',
  'required.domainName': 'Domain document must have a name.',
  'pattern.format': "defaults.formats.{slot} must be a non-empty format string, got '{got}'.",
  'pattern.scopeName': "Each scope must have a lowercase kebab-case name (e.g. 'catalog', 'orders').",
  duplicateScope: 'Duplicate scope name: {name}',
  'extensionFormat.key': "Extension key '{key}' must be '<owner>.<name>' in lowercase letters, digits and hyphens (e.g. 'acme.storage').",
  'extensionFormat.reserved': "Extension key '{key}' starts with 'dref.', which is reserved for the DRef specification.",
  'extensionFormat.object': "Extension '{key}' must be an object, got {got}.",
  'pattern.fieldTypeName': "Domain field type names must be identifiers matching [a-zA-Z][a-zA-Z0-9_]* (no '#' prefix).",
  shadowBuiltin: "Domain field type '{name}' shadows a builtin field type.",
  'required.baseType': "Domain field type '{name}' must declare a base 'type'.",
  fieldTypeCycle: "Domain field type '{name}' builds on '{base}', which leads back to '{name}'.",
  'unknownFieldType.base': "Domain field type '{name}' references unknown field type '{base}'.",
  'fieldRef.fieldType': "Rule '{rule}' of field type '{name}' has an empty field reference.",

  // A model and its properties
  'pattern.modelName': "Model name must be PascalCase alphanumeric (e.g. 'Customer', 'PaymentIntent').",
  'pattern.modelScope': "Model scope must be a lowercase kebab-case scope identifier (e.g. 'catalog', 'orders').",
  'pattern.ttl': "Model ttl must be a positive integer followed by s, m, h, d, M, or y (e.g. '30d', '24h').",
  'greaterThanOrEqual.countMin': 'count.min must be non-negative.',
  'range.countMax': 'count.max must be non-negative.',
  'range.count': 'count.min ({min}) cannot exceed count.max ({max}).',
  duplicateProperty: 'Duplicate property name in model: {name}',
  embeddedValueKey: "Property '{name}' holds a value '{type}' and cannot be a key.",
  ephemeralKey: "Key '{name}' is ephemeral, but other properties are stored, and what is stored needs its key.",
  invalidRelation: "Property '{name}' declares a relation but its type is not a '#Model' reference.",
  'invalidRelationName.as': "Relation name '{name}' is invalid.",
  'invalidRelationName.inverse': "Inverse relation name '{name}' is invalid.",
  'pattern.display': 'Model display template has unbalanced or empty braces: {display}',
  unknownDisplayProperty: "Model display references unknown property '{name}'.",
  embeddedValueDisplay: "Model display names '{name}', which holds a value: name a property inside it.",
  'required.key': "Entity model '{model}' must declare at least one key property.",

  // A rule on a property
  'param.none': "Rule '{rule}' does not accept a parameter.",
  'param.text': "Rule '{rule}' requires a non-empty string parameter, got {got}.",
  'param.integer': "Rule '{rule}' requires an integer parameter, got {got}.",
  'param.number': "Rule '{rule}' requires a number parameter, got {got}.",
  'param.list': "Rule '{rule}' requires a non-empty array of string values, got {got}.",
  'param.range': "Rule '{rule}' requires an object parameter { min?, max? }, got {got}.",
  'param.bound': "Rule '{rule}' requires a whole number from 0 up as its '{bound}'.",
  'param.minAboveMax': "Rule '{rule}' has a 'min' ({min}) above its 'max' ({max}).",
  'rulePattern.length': 'Regex pattern is longer than {max} characters.',
  'rulePattern.syntax': '{reason}',
  unknownRule: "Unknown rule '{rule}': regl's catalog has no such rule.",
  'ruleType.embeddedValue': "Property '{name}' holds a value '{type}' and takes no rule '{rule}': put it on a property of the value model.",
  'ruleType.target': "Field declares type {type} but rule '{rule}' targets {target}.",
  'fieldRef.property': "Rule '{rule}' on '{name}' has an empty field reference.",
  selfFieldRef: "Rule '{rule}' on '{name}' must not reference the property itself.",
  unknownFieldRef: "Rule '{rule}' on '{name}' references unknown property '{sibling}'.",
  'fieldRefType.list': "Rule '{rule}' expects a {expected} parameter, but property '{sibling}' is a list.",
  'fieldRefType.type': "Rule '{rule}' expects a {expected} parameter, but property '{sibling}' is of type {type}.",

  // A mapping
  'required.mappingName': 'Mapping definition requires a name.',
  'required.from': 'Every mapping field needs a `from` source property.',
  'required.to': 'A multi-field mapping requires a `to` target property.',
  'required.payload': 'Foreign payload must be a non-null map. Validate it against its source model document first.',
  duplicateFrom: 'Duplicate source field in mapping: {name}',
  unknownMappingTarget: "Mapping '{name}' targets unknown property '{target}' on model '{model}'.",
  unknownTransform: "Unknown transform '{transform}': the transformation catalog has no such transform.",
  'param.transformNone': "Transform '{transform}' does not accept a parameter.",
  'param.transform': "Transform '{transform}' requires {expected} as its parameter, got {got}.",

  // A model in its domain
  duplicateModel: 'Duplicate model name within domain: {name}',
  unknownScope: "Model '{model}' references unknown scope '{scope}'.",
  'embeddedValueAuthority.model': "Value model '{name}' declares an authority: the property that holds the value says who writes it.",
  'embeddedValueAuthority.property': "Property '{name}' of a value declares an authority: the property that holds the value says who writes it.",
  'embeddedValueEphemeral.model': "Value model '{name}' declares 'ephemeral': the property that holds the value says whether it is stored.",
  'embeddedValueEphemeral.property': "Property '{name}' of a value declares 'ephemeral': the property that holds the value says whether it is stored.",
  embeddedValueTooLarge: "Model '{name}' has more than {max} properties when the values it holds are opened out.",
  modelReference: "Property '{name}' has an invalid model reference '{type}' (expected '#ModelName' with an upper-case model name).",
  unknownModelReference: "Property '{name}' references unknown model '#{model}' (declare the model in this domain).",
  embeddedValue: "Property '{name}' has an invalid embedded value '{type}' (expected '@ModelName' with an upper-case model name).",
  'unknownEmbeddedValue.model': "Property '{name}' holds unknown value model '@{model}' (declare the model in this domain).",
  embeddedValueNotValue: "Property '{name}' holds '@{model}', which is {kind}: a value model has only immutable properties, and no key.",
  embeddedValueCycle: "Property '{name}' holds '@{model}', which leads back to '{holder}': a value cannot hold itself.",
  'unknownFieldType.property': "Property '{name}' references unknown field type '{type}' (declare it under defaults.fields or use a builtin type).",
  relationTargetKey: "Relation target model '{model}' must declare exactly one key property (found {count}).",
  'relationNameCollision.as': "Relation name '{name}' on '{model}' collides with {taken}.",
  'relationNameCollision.inverse': "Inverse relation name '{name}' on '{model}' collides with {taken}.",

  // A record
  'required.record': 'Instance data must be a non-null object.',
  'required.field': "Field '{field}' is required.",
  notNull: "Field '{field}' must not be null.",
  'type.list': "Field '{field}' must be an array.",
  'type.embeddedValue': "Expected an embedded '{type}' object, got {got}.",
  'type.date': 'Expected a date/time value, got {got}.',
  'type.string': 'Expected a String, got {got}.',
  'type.number': 'Expected a Number, got {got}.',
  'type.integer': 'Expected an Integer, got {got}.',
  'type.whole': 'Expected a whole number, got a fractional one.',
  'type.boolean': 'Expected a Boolean, got {got}.',
  'unknownEmbeddedValue.record': "The value model '{type}' is not known here, so the value cannot be checked.",
  'format.date': "Value '{value}' does not match date format '{format}'.",
  'format.epoch': 'Expected an epoch value (a whole Number of seconds since the Unix epoch), got {got}.',
  'format.epochMillis': 'Expected an epochMillis value (a whole Number of milliseconds since the Unix epoch), got {got}.',
  authority: "Property '{name}' is {authority}-authored and cannot be written by '{writer}'.",
  immutable: "Property '{name}' is immutable and cannot be modified.",

  // A rule against a value
  'range.min': 'List must have at least {min} items, found {count}.',
  'range.max': 'List cannot exceed {max} items, found {count}.',
  unique: 'All elements in the list must be unique.',
  minLength: 'Minimum length is {param}, but got {length}.',
  maxLength: 'Maximum length is {param}, but got {length}.',
  length: 'Exact length must be {param}, but got {length}.',
  'pattern.value': 'Value does not match required regex pattern: {param}',
  contains: "Value must contain '{param}'.",
  startsWith: "Value must start with '{param}'.",
  endsWith: "Value must end with '{param}'.",
  email: 'Value is not a valid email address.',
  url: 'Value must be a valid HTTP or HTTPS URL.',
  uuid: 'Value is not a valid UUID format.',
  languageCode: "Value is not a well-formed BCP-47 language tag (e.g. 'en', 'pt-BR').",
  lowercase: 'Value must be all lowercase.',
  uppercase: 'Value must be all uppercase.',
  trimmed: 'Value must not have leading or trailing whitespace.',
  notEmpty: 'Value cannot be blank or empty.',
  enum: "Value '{value}' is not in allowed values: [{allowed}].",
  dateFormat: 'Value does not match required date format: {param}',
  isoDate: 'Value must be a valid ISO-8601 date (YYYY-MM-DD).',
  isoDateTime: 'Value must be a valid ISO-8601 date-time timestamp.',
  isoTime: 'Value must be a valid ISO-8601 time (HH:mm:ss).',
  after: "Value '{value}' must be chronologically after '{param}'.",
  before: "Value '{value}' must be chronologically before '{param}'.",
  greaterThan: 'Value must be strictly greater than {param}.',
  'greaterThanOrEqual.value': 'Value must be greater than or equal to {param}.',
  lessThan: 'Value must be strictly less than {param}.',
  lessThanOrEqual: 'Value must be less than or equal to {param}.',
  positive: 'Value must be positive (> 0).',
  negative: 'Value must be negative (< 0).',
  positiveInteger: 'Value must be an integer greater than zero.',
  negativeInteger: 'Value must be an integer less than zero.',
  multipleOf: 'Value must be a multiple of {param}.',
  precision: 'Value has {decimals} decimal places, maximum allowed is {param}.',
  epoch: 'Value must be a valid whole-number Unix timestamp in seconds.',
  epochMillis: 'Value must be a valid whole-number Unix timestamp in milliseconds.',
  isTrue: 'Field must be true.',
  isFalse: 'Field must be false.',

  // Why a domain cannot be resolved, or gives no example
  'unresolved.fieldType': "Unknown field type: '{type}' (declare it under defaults.fields or use a builtin type).",
  'unresolved.cycle': 'Domain field type cycle detected: {chain}',
  'noExample.model': "Unknown model: '{model}'.",
  'noExample.cycle': "No example: the value model '{model}' leads back to itself.",
  'noExample.size': 'No example: it would hold more than 10,000 values.',

  // Coherence hints
  sameNameType: "'{name}' is {type} here, {elsewhere}.",
  'sameNameRules.reference': "'{name}' has no rules here; in {model} it is a reference to {type}.",
  'sameNameRules.fieldType': "'{name}' has no rules here; in {model} it is {a} {type}.",
  'sameNameRules.checked': "'{name}' has no rules here; in {model} it is checked ({rules}).",
  'namedFieldType.repeated': "'{name}' repeats the rules of the domain's field type {name}.",
  'namedFieldType.plain': "'{name}' is {type} here; the domain has a field type {name}.",
  repeatedRules: "The rules of '{name}' ({rules}) are also on {others}.",

  // Parts: what was found
  'kind.null': 'null',
  'kind.undefined': 'undefined',
  'kind.none': 'none',
  'kind.empty': 'an empty one',
  'kind.string': 'string',
  'kind.number': 'number',
  'kind.boolean': 'boolean',
  'kind.array': 'array',
  'kind.object': 'object',
  // Parts: what a model is
  'modelKind.entity': 'an entity',
  'modelKind.event': 'an event',
  'modelKind.value': 'a value',
  'modelKind.configuration': 'a configuration',
  // Parts: the parameter a transform takes
  'takes.text': 'a text',
  'takes.number': 'a number',
  'takes.value': 'a value',
  'takes.whole': 'a whole number',
  'takes.replace': 'an object { pattern, replacement? } of texts whose pattern is not empty',
  'takes.substring': 'an object { start?, end? } of whole numbers from 0 up',
  // Parts: what has taken the name of a relation
  'taken.property': "property '{name}'",
  'taken.relation': "relation '{name}'",
  'taken.inverse': "inverse relation from '{name}'",
  // Parts: the type of a property in a hint. `{a}` is the English article
  'typed.plain': '{a} {type}',
  'typed.list': '{a} {type} list',
  'typed.fieldType': '{a} {name} ({type})',
  'typed.fieldTypeList': '{a} {name} ({type} list)',
  'typed.reference': 'a reference to {model}',
  'typed.embeddedValue': 'an embedded value {model}',
  'typed.in': '{type} in {models}',
  'listed.more': '{items} and {n} more'
} as const satisfies Record<string, string>;

export type MessageCode = keyof typeof MESSAGES;

/** What a message says, by its code, with its values. */
export const say = (code: MessageCode, values?: Record<string, MessageValue>): Wording => (values ? { code, values } : { code });

const isWording = (value: unknown): value is Wording =>
  typeof value === 'object' && value !== null && typeof (value as Wording).code === 'string';

/**
 * The text of a message. `texts` gives the words of another language by their code; for a code it
 * has no words for, it is asked for the rule alone (`required` after `required.key`), and the
 * message is in English when it has none for that either. A `{name}` the message has no value for stays.
 */
export function messageText(wording: Wording, texts?: (code: string) => string | undefined): string {
  const { code, values = {} } = wording;
  const template =
    texts?.(code) ?? texts?.(code.split('.')[0]) ?? (Object.hasOwn(MESSAGES, code) ? MESSAGES[code as MessageCode] : code);
  const textOf = (value: unknown): string => {
    if (Array.isArray(value)) return value.map(textOf).join(', ');
    return isWording(value) ? messageText(value, texts) : String(value);
  };
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (Object.hasOwn(values, name) ? textOf(values[name]) : whole));
}

/** An error of a document or a record: its message in English, and what it says for other languages. */
export function worded(field: string, rule: string, wording: Wording): ValidationError {
  return { field, rule, message: messageText(wording), wording };
}

/** An `Error` to throw, with its `wording` for other languages. */
export const wordedError = (wording: Wording): Error => Object.assign(new Error(messageText(wording)), { wording });

const kind = (word: string): MessageValue => (Object.hasOwn(MESSAGES, `kind.${word}`) ? { code: `kind.${word}` } : word);

/** What kind of value this is, for a message. */
export const kindOf = (value: unknown): MessageValue => kind(valueKind(value));

/** What a document gives where a parameter is asked for, for a message. */
export const givenOf = (param: unknown): MessageValue => (param === '' ? say('kind.empty') : kind(givenParam(param)));
