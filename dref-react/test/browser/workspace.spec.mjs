import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  // The playground must start and work without a CDN or internet connection.
  await page.route(/https:\/\//, (route) => route.abort());
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Product', exact: true })).toBeVisible();
});

/** Puts a document in the designer through its JSON view. */
async function load(page, doc) {
  await page.getByRole('tab', { name: 'JSON', exact: true }).click();
  const json = page.getByRole('textbox', { name: 'JSON', exact: true });
  await json.fill(JSON.stringify(doc, null, 2));
  await json.press('ControlOrMeta+Enter');
}

/** The document as the JSON view gives it. The designer is open again afterwards. */
async function read(page) {
  await page.getByRole('tab', { name: 'JSON', exact: true }).click();
  const doc = JSON.parse(await page.getByRole('textbox', { name: 'JSON', exact: true }).inputValue());
  await page.getByRole('tab', { name: 'Design', exact: true }).click();
  return doc;
}

const openModel = (page, name) => page.locator('.dc-nav-model').filter({ hasText: name }).click();
const row = (page, name) => page.locator('[data-reorder="fields"] tbody > tr').filter({ has: page.locator(`input[value="${name}"]`) });
const choice = (page, name) => page.getByRole('group', { name, exact: true }).getByRole('combobox');

test('scope ordering preserves selection, membership and serialized order', async ({ page }) => {
  const scope = page.locator('.dc-scope-heading .dc-nav');
  await scope.filter({ hasText: 'catalog' }).click();
  await expect(page.getByRole('heading', { name: 'catalog', exact: true })).toBeVisible();
  const handle = page.getByRole('button', { name: 'Reorder scope catalog: drag or use Up / Down', exact: true });
  await handle.focus();
  await page.keyboard.press('ArrowDown');
  await expect(scope.first()).toContainText('inventory');
  await expect(handle).toBeFocused();
  await expect(page.getByRole('heading', { name: 'catalog', exact: true })).toBeVisible();
  await expect(page.locator('.dc-model-card')).toHaveCount(2);
  await page.keyboard.press('ArrowDown');
  await expect(scope.last()).toContainText('catalog');
  await page.getByRole('tab', { name: 'JSON', exact: true }).click();
  const doc = JSON.parse(await page.getByRole('textbox', { name: 'JSON', exact: true }).inputValue());
  expect(doc.scopes.map((s) => s.name)).toEqual(['inventory', 'partners', 'catalog']);
  expect(doc.models.find((m) => m.name === 'Product').scope).toBe('catalog');
});

test('scope drag, collapse, search and model navigation', async ({ page }) => {
  const groups = page.locator('.dc-scope-group');
  await page.getByRole('button', { name: 'Reorder scope catalog: drag or use Up / Down', exact: true }).dragTo(groups.last());
  await expect(groups.last()).toContainText('catalog');
  await page.getByRole('button', { name: 'Collapse inventory', exact: true }).click();
  await expect(page.locator('.dc-nav-model').filter({ hasText: 'Warehouse' })).toBeHidden();
  await page.getByRole('textbox', { name: 'Find a scope or model…' }).fill('Warehouse');
  await page.locator('.dc-nav-model').filter({ hasText: 'Warehouse' }).click();
  await expect(page.getByRole('heading', { name: 'Warehouse', exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Find a scope or model…' }).fill('nothing-matches');
  await expect(page.getByText('No matching scopes or models.')).toBeVisible();
});

test('fields, mappings and settings are focused workspaces with keyboard tabs', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await expect(page.getByRole('textbox', { name: 'Model name', exact: true })).toBeHidden();
  await page.getByRole('tab', { name: /^Fields/ }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: /^Mappings/ })).toBeFocused();
  await expect(page.getByRole('heading', { name: 'ERPProduct' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add property', exact: true })).toBeHidden();
  await page.getByRole('button', { name: '+ Add field', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Source', exact: true }).last()).toBeFocused();
  await page.getByRole('textbox', { name: 'Source', exact: true }).last().fill('new_source');
  await page.getByRole('combobox', { name: 'Target', exact: true }).last().fill('name');
  await page.getByRole('tab', { name: 'Settings', exact: true }).click();
  await page.getByRole('textbox', { name: 'Model name', exact: true }).fill('ProductRecord');
  await expect(page.locator('.dc-nav-model').first()).toContainText('ProductRecord');
  await page.getByRole('tab', { name: /^Fields/ }).click();
  await page.screenshot({ path: testInfo.outputPath('workspace-light.png'), fullPage: true });
  await page.getByRole('button', { name: 'Dark theme', exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath('workspace-dark.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('mapping-only and read-only modes retain the correct boundaries', async ({ page }) => {
  await page.getByLabel('Workspace mode').selectOption('mappings');
  await expect(page.getByRole('tab', { name: /^Fields/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Reorder scope/ })).toHaveCount(0);
  await page.getByRole('tab', { name: 'JSON', exact: true }).click();
  await expect(page.locator('.dc textarea')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Design', exact: true }).click();
  await page.getByLabel('Read only', { exact: true }).check();
  await expect(page.locator('.dc input, .dc select, .dc textarea, .dc-grip')).toHaveCount(0);
  await expect(page.getByRole('cell', { name: 'product_id', exact: true })).toBeVisible();
});

test('a reader opens the details of a field and changes nothing', async ({ page }) => {
  await page.getByLabel('Read only', { exact: true }).check();
  await expect(page.getByText('Sensitivity', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: /^Details: / }).first().click();
  await expect(page.getByText('Sensitivity', { exact: true })).toBeVisible();
  await expect(page.locator('[data-reorder="fields"]').locator('input, select, textarea, .dc-grip')).toHaveCount(0);
});

test('a document of a wrong shape is not applied, and the place that is wrong is named', async ({ page }) => {
  await page.getByRole('tab', { name: 'JSON', exact: true }).click();
  const json = page.getByRole('textbox', { name: 'JSON', exact: true });
  const doc = JSON.parse(await json.inputValue());
  doc.models[0].properties[1].rules = 'email';
  await json.fill(JSON.stringify(doc));
  await json.press('ControlOrMeta+Enter');
  await expect(page.getByText('Cannot read this: models[0].properties[1].rules: Expected a list, got string.')).toBeVisible();
});

test('field keyboard reorder follows the moved row and save clears dirty state', async ({ page }) => {
  const rows = page.locator('[data-reorder="fields"] tbody > tr');
  await rows.first().locator('.dc-grip').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(2).getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('id');
  await expect(rows.nth(2).locator('.dc-grip')).toBeFocused();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
});

test('mapping field ordering and validation navigation reach the right view', async ({ page }) => {
  await page.getByRole('tab', { name: /^Mappings/ }).click();
  const rows = page.locator('[data-reorder="mapping-fields"] tbody > tr');
  await rows.first().locator('.dc-grip').focus();
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(1).getByRole('textbox', { name: 'Source', exact: true })).toHaveValue('product_id');
  await expect(rows.nth(1).locator('.dc-grip')).toBeFocused();
  await page.getByRole('button', { name: 'Try validation', exact: true }).click();
  await expect(page.getByRole('tab', { name: /^Fields/ })).toHaveAttribute('aria-selected', 'true');
  await page.locator('.dc-pill-invalid').click();
  await expect(page.getByRole('tab', { name: /^Mappings/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('Mapping definition requires a name.', { exact: true })).toBeVisible();
});

test('narrow dashboard embedding keeps the workspace inside its container', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 950 });
  await expect(page.getByRole('button', { name: 'Add property', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('tab', { name: /^Mappings/ }).click();
  await expect(page.getByRole('heading', { name: 'ERPProduct' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('the buttons for a new scope and a new model stay apart, however long their words', async ({ page }) => {
  const add = page.locator('.dc-scope-toolbar .dc-btn');
  /** Where the two buttons are, and whether each holds its words and stays in the sidebar. */
  const look = () => add.evaluateAll((all) => {
    const side = all[0].closest('.dc-sidebar').getBoundingClientRect();
    const [a, b] = all.map((e) => e.getBoundingClientRect());
    return { sameLine: a.top === b.top, apart: a.right <= b.left || a.bottom <= b.top,
      whole: all.every((e) => e.scrollWidth <= e.clientWidth && e.getBoundingClientRect().right <= side.right) };
  });
  expect(await look(), 'English fits on one line').toEqual({ sameLine: true, apart: true, whole: true });
  await page.setViewportSize({ width: 700, height: 950 });
  expect(await look(), 'English, narrow').toMatchObject({ apart: true, whole: true });
  await add.evaluateAll((all) => ['Nouveau scope', 'Nouveau modèle'].forEach((text, i) => { all[i].lastChild.textContent = text; }));
  for (const width of [1440, 700, 390]) {
    await page.setViewportSize({ width, height: 950 });
    expect(await look(), `French, ${width} wide`).toMatchObject({ apart: true, whole: true });
  }
});

test('try a record: the example is valid, and a change shows what the model refuses', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.getByRole('tab', { name: 'Try', exact: true }).click();
  const record = page.getByRole('textbox', { name: 'A record of Product, as JSON', exact: true });
  await expect(page.getByText('This record is valid.')).toBeVisible();
  const example = JSON.parse(await record.inputValue());
  expect(Object.keys(example)).toEqual(['id', 'sku', 'name', 'price', 'tags']);
  expect(example.price).toBeGreaterThan(0);

  // A price below zero, a blank sku and a name the model does not have
  await record.fill(JSON.stringify({ ...example, price: -4, sku: ' ', colour: 'red' }, null, 2));
  await expect(page.getByText('This record is valid.')).toBeHidden();
  const issues = page.locator('.dc-try .dc-issue');
  await expect(issues).toHaveCount(3);
  await expect(issues.filter({ hasText: 'price' })).toHaveCount(1);
  await expect(issues.filter({ hasText: 'sku' })).toHaveCount(1);
  await expect(page.getByText('The model has no property colour.')).toBeVisible();
  await record.fill('{"id": ');
  await expect(issues).toHaveCount(1);
  await expect(issues).toContainText('Not JSON');

  // Back to the example; it then follows the model as it is edited
  await page.getByRole('button', { name: 'New example', exact: true }).click();
  await expect(page.getByText('This record is valid.')).toBeVisible();
  await page.getByRole('tab', { name: 'Settings', exact: true }).click();
  await page.getByRole('textbox', { name: 'Model name', exact: true }).fill('Article');
  await page.getByRole('tab', { name: 'Try', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'A record of Article, as JSON', exact: true })).toBeVisible();
  await expect(page.getByText('This record is valid.')).toBeVisible();

  // A reader of the document sees it too
  await page.getByRole('checkbox', { name: 'Read only' }).check();
  await expect(page.getByRole('heading', { name: 'Try a record' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a hint where two models disagree is followed with one click', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // The sample agrees with itself: no hint anywhere
  await expect(page.locator('.dc-coherence')).toHaveCount(0);

  // Warehouse gets an email without rules; Supplier's is checked
  await page.getByRole('tab', { name: 'JSON', exact: true }).click();
  const json = page.getByRole('textbox', { name: 'JSON', exact: true });
  const doc = JSON.parse(await json.inputValue());
  doc.models.find((m) => m.name === 'Warehouse').properties.push({ name: 'email', type: 'String' });
  await json.fill(JSON.stringify(doc, null, 2));
  await json.press('ControlOrMeta+Enter');
  await page.locator('.dc-nav-model').filter({ hasText: 'Warehouse' }).click();
  const hint = page.locator('.dc-coherence-hint');
  await expect(hint).toHaveCount(1);
  await expect(hint).toContainText("'email' has no rules here; in Supplier it is checked (email).");
  await expect(page.locator('.dc-pill')).toContainText('Valid');

  // The message leads to the property; the domain's settings list every hint
  await page.getByRole('tab', { name: 'Settings', exact: true }).click();
  await hint.getByRole('button', { name: /has no rules here/ }).click();
  await expect(page.getByRole('tab', { name: /^Fields/ })).toHaveAttribute('aria-selected', 'true');
  await page.locator('button.dc-nav-settings').click();
  await expect(page.getByRole('heading', { name: 'Hints', exact: true })).toBeVisible();
  await page.locator('.dc-coherence-hint').getByRole('button', { name: /has no rules here/ }).click();
  await expect(page.getByRole('heading', { name: 'Warehouse', exact: true })).toBeVisible();

  // One click: a field type holds the rule, both properties use it, the hint is gone
  await page.getByRole('button', { name: 'Make field type email', exact: true }).click();
  await expect(page.locator('.dc-coherence')).toHaveCount(0);
  await page.getByRole('tab', { name: 'JSON', exact: true }).click();
  const after = JSON.parse(await page.getByRole('textbox', { name: 'JSON', exact: true }).inputValue());
  expect(after.defaults.fields.email).toEqual({ type: 'String', rules: [{ type: 'email' }] });
  const email = (model) => after.models.find((m) => m.name === model).properties.find((p) => p.name === 'email');
  expect(email('Warehouse').type).toBe('email');
  expect(email('Supplier').type).toBe('email');
  expect(email('Supplier').rules ?? []).toEqual([]);
  expect(errors).toEqual([]);
});

test('every choice says what it means: a rule, an authority, a type', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  // A rule on a row: its sentence on hover, with its value once it has one
  await page.getByRole('button', { name: 'Rules: sku', exact: true }).hover();
  await expect(page.getByRole('tooltip')).toHaveText('Requires text to contain at least one non-whitespace character.');
  await page.getByRole('button', { name: 'Rules: sku', exact: true }).click();
  const picker = page.getByRole('combobox', { name: '+ rule', exact: true });
  await expect(picker.locator('option', { hasText: 'trimmed — Requires no leading or trailing whitespace.' })).toHaveCount(1);
  await expect(picker.locator('option[value="notEmpty"]')).toHaveCount(0);
  await picker.selectOption('minLength');
  const rule = page.locator('.dc-rule').filter({ hasText: 'minLength' });
  await rule.locator('.dc-rule-type').hover();
  await expect(page.getByRole('tooltip')).toHaveText('Requires text to be at least … characters.');
  await rule.getByRole('textbox').fill('12');
  await rule.getByRole('textbox').press('Tab');
  await rule.locator('.dc-rule-type').hover();
  await expect(page.getByRole('tooltip')).toHaveText('Requires text to be at least 12 characters.');

  // A type says what it holds, on the control and on each choice
  const type = page.getByRole('row').filter({ has: page.locator('input[value="price"]') }).getByRole('combobox', { name: 'Type', exact: true });
  await expect(type).toHaveAttribute('title', 'A number, with or without decimals.');
  await expect(type.locator('option[value="Date"]')).toHaveAttribute('title', 'A day without a time, written as YYYY-MM-DD.');
  await expect(type.locator('option[value="#Category"]')).toHaveAttribute('title', 'A reference: the key of Category, with its type and rules.');

  // An authority says who it is as soon as it is chosen
  await page.getByRole('tab', { name: 'Settings', exact: true }).click();
  const authority = page.getByRole('group', { name: 'Authority', exact: true });
  await expect(authority).toContainText('Generated and managed by the backend itself.');
  await authority.getByRole('combobox').selectOption('external');
  await expect(authority).toContainText('Ingested or synced from another platform (a payment provider, an ERP, a CRM).');
  expect(errors).toEqual([]);
});

test('a ready-made field type is added with one choice, and a property takes it with one click', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.locator('button.dc-nav-settings').click();
  const starters = page.getByRole('combobox', { name: 'Add a ready-made type', exact: true });
  await expect(starters.locator('option')).toHaveCount(12); // the placeholder and eleven types
  await starters.selectOption('email');
  // The field type is there, with its rule, and is no longer offered
  await expect(page.locator('.dc-card input[value="email"]')).toHaveCount(1);
  await expect(starters.locator('option[value="email"]')).toHaveCount(0);
  await expect(page.locator('.dc-pill')).toContainText('Valid');

  // Supplier.email wrote the same rule by hand: it is told so, and takes the type
  const hint = page.locator('.dc-coherence-hint');
  await expect(hint).toHaveCount(1);
  await expect(hint).toContainText("'email' repeats the rules of the domain's field type email.");
  await hint.getByRole('button', { name: /repeats the rules/ }).click();
  await expect(page.getByRole('heading', { name: 'Supplier', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Use email', exact: true }).click();
  await expect(hint).toHaveCount(0);
  await page.locator('button.dc-nav-settings').click();
  await starters.selectOption('currencyCode');
  await page.getByRole('tab', { name: 'JSON', exact: true }).click();
  const json = page.getByRole('textbox', { name: 'JSON', exact: true });
  const doc = JSON.parse(await json.inputValue());
  expect(doc.defaults.fields.currencyCode).toEqual({ type: 'String', rules: [{ type: 'pattern', param: '^[A-Z]{3}$' }] });
  doc.models.find((m) => m.name === 'Product').properties.push({ name: 'currencyCode', type: 'String' });
  await json.fill(JSON.stringify(doc, null, 2));
  await json.press('ControlOrMeta+Enter');
  await expect(hint).toHaveCount(1);
  await expect(hint).toContainText("'currencyCode' is a String here; the domain has a field type currencyCode.");
  await page.getByRole('button', { name: 'Use currencyCode', exact: true }).click();
  await expect(hint).toHaveCount(0);
  // Its example now follows the type
  await page.getByRole('tab', { name: 'Try', exact: true }).click();
  const example = JSON.parse(await page.getByRole('textbox', { name: 'A record of Product, as JSON', exact: true }).inputValue());
  expect(example.currencyCode).toMatch(/^[A-Z]{3}$/);
  await expect(page.getByText('This record is valid.')).toBeVisible();
  expect(errors).toEqual([]);
});

test('an empty domain starts from a sample and keeps its own name', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.getByRole('tab', { name: 'JSON', exact: true }).click();
  const json = page.getByRole('textbox', { name: 'JSON', exact: true });
  await json.fill(JSON.stringify({ name: 'Mine', description: 'Our own', scopes: [{ name: 'default' }], models: [] }));
  await json.press('ControlOrMeta+Enter');
  await expect(page.getByRole('heading', { name: 'Start from a sample', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^Support desk/ }).click();

  // The first model is open, the domain is valid, and the samples are no longer offered
  await expect(page.getByRole('heading', { name: 'Agent', exact: true })).toBeVisible();
  await expect(page.locator('.dc-pill')).toContainText('Valid');
  await expect(page.locator('.dc-coherence-hint')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Try', exact: true }).click();
  await expect(page.getByText('This record is valid.')).toBeVisible();
  await page.locator('button.dc-nav-settings').click();
  await expect(page.getByRole('heading', { name: 'Start from a sample', exact: true })).toHaveCount(0);

  // What the host saves: the domain's own name, its scope beside the sample's, the models with what they are
  await page.getByRole('tab', { name: 'JSON', exact: true }).click();
  const doc = JSON.parse(await page.getByRole('textbox', { name: 'JSON', exact: true }).inputValue());
  expect(doc.name).toBe('Mine');
  expect(doc.description).toBe('Our own');
  expect(doc.scopes.map((s) => s.name)).toEqual(['default', 'people', 'tickets']);
  expect(doc.models.map((m) => m.name)).toEqual(['Agent', 'Customer', 'Ticket', 'Message']);
  expect(doc.models[0].description).toBe('Someone who answers.');
  expect(Object.keys(doc.defaults.fields).sort()).toEqual(['email', 'languageCode', 'nonEmptyText', 'url', 'uuid']);
  // One undo takes the sample away again
  await page.getByRole('tab', { name: 'Design', exact: true }).click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.locator('button.dc-nav-settings').click();
  await expect(page.getByRole('heading', { name: 'Start from a sample', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a value: its model has no key, a property holds it, and a mapping fills what is inside', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // A model without a key whose properties never change is a value
  await page.getByRole('button', { name: 'New model', exact: true }).click();
  await page.getByRole('tab', { name: 'Settings', exact: true }).click();
  await page.getByRole('textbox', { name: 'Model name', exact: true }).fill('Address');
  await page.getByRole('tab', { name: /^Fields/ }).click();
  await row(page, 'id').getByRole('checkbox', { name: 'Key', exact: true }).uncheck();
  await row(page, 'id').getByRole('textbox', { name: 'Name', exact: true }).fill('street');
  await expect(page.locator('.dc-kicker .dc-badge')).toHaveText('value');
  // It stays one when a property is added
  await page.getByRole('button', { name: 'Add property', exact: true }).click();
  await row(page, 'field2').getByRole('textbox', { name: 'Name', exact: true }).fill('city');
  await expect(page.locator('.dc-kicker .dc-badge')).toHaveText('value');

  // Product holds it. A value is no key, and it is not offered to itself
  await openModel(page, 'Product');
  await page.getByRole('button', { name: 'Add property', exact: true }).click();
  await row(page, 'field6').getByRole('textbox', { name: 'Name', exact: true }).fill('origin');
  await expect(row(page, 'origin').getByRole('combobox', { name: 'Type', exact: true }).locator('option[value^="@"]')).toHaveText(['@Address']);
  await expect(row(page, 'origin').getByRole('checkbox', { name: 'Key', exact: true })).toHaveCount(1);
  await row(page, 'origin').getByRole('combobox', { name: 'Type', exact: true }).selectOption('@Address');
  await expect(row(page, 'origin').getByRole('checkbox', { name: 'Key', exact: true })).toHaveCount(0);

  // A mapping's target can be a property inside it. The value itself is one too, and a wrong path is said on the mapping
  await page.getByRole('tab', { name: /^Mappings/ }).click();
  await page.getByRole('button', { name: '+ Add field', exact: true }).click();
  await page.getByRole('textbox', { name: 'Source', exact: true }).last().fill('made_in');
  const target = page.getByRole('combobox', { name: 'Target', exact: true }).last();
  const offered = await target.evaluate((input) => [...input.list.options].map((o) => o.value));
  expect(offered).toEqual(['id', 'sku', 'name', 'price', 'tags', 'origin', 'origin.street', 'origin.city']);
  await target.fill('origin.town');
  await expect(page.locator('.dc-mapping-card .dc-issue')).toContainText("targets unknown property 'origin.town' on model 'Product'");
  await target.fill('origin.city');
  await expect(page.locator('.dc-pill')).toContainText('Valid');

  // A record of Product holds an address, and a wrong name is found inside it
  await page.getByRole('tab', { name: 'Try', exact: true }).click();
  const record = page.getByRole('textbox', { name: 'A record of Product, as JSON', exact: true });
  const example = JSON.parse(await record.inputValue());
  expect(Object.keys(example.origin)).toEqual(['street', 'city']);
  await expect(page.getByText('This record is valid.')).toBeVisible();
  await record.fill(JSON.stringify({ ...example, origin: { street: 4, town: 'Lund' } }));
  await expect(page.locator('.dc-try .dc-issue').filter({ hasText: 'origin.street' })).toHaveCount(1);
  await expect(page.getByText('The model has no property origin.town.')).toBeVisible();

  // Its model changes its name: the property still holds it
  await openModel(page, 'Address');
  await page.getByRole('tab', { name: 'Settings', exact: true }).click();
  await page.getByRole('textbox', { name: 'Model name', exact: true }).fill('Place');
  await expect(page.locator('.dc-pill')).toContainText('Valid');
  const doc = await read(page);
  const immutable = [{ type: 'immutable' }];
  expect(doc.models.find((m) => m.name === 'Place').properties).toEqual([{ name: 'street', type: 'String', required: true, rules: immutable }, { name: 'city', type: 'String', rules: immutable }]);
  expect(doc.models[0].properties.at(-1)).toEqual({ name: 'origin', type: '@Place' });
  expect(doc.models[0].mapsFrom[0].fields.at(-1)).toEqual({ from: 'made_in', to: 'origin.city' });
  expect(errors).toEqual([]);
});

test('ephemeral is yes, no, or as the model says, and is offered where it can be said', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const price = async () => (await read(page)).models[0].properties.find((p) => p.name === 'price');
  await page.getByRole('button', { name: 'Details: price', exact: true }).click();
  const ephemeral = choice(page, 'Ephemeral');
  await expect(ephemeral.locator('option')).toHaveText(['As the model says', 'Yes', 'No']);
  await expect(ephemeral).toHaveValue('');
  await ephemeral.selectOption('Yes');
  expect((await price()).ephemeral).toBe(true);
  await page.getByRole('button', { name: 'Details: price', exact: true }).click();
  await ephemeral.selectOption('No');
  expect((await price()).ephemeral).toBe(false);
  await page.getByRole('button', { name: 'Details: price', exact: true }).click();
  await ephemeral.selectOption('As the model says');
  expect(await price()).not.toHaveProperty('ephemeral');

  // What is stored needs its key
  await page.getByRole('button', { name: 'Details: id', exact: true }).click();
  await expect(choice(page, 'Searchable')).toHaveCount(1);
  await expect(ephemeral).toHaveCount(0);

  // In an ephemeral model a property can be stored all the same, and then its key is too
  await page.getByRole('tab', { name: 'Settings', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Ephemeral', exact: true }).check();
  await page.getByRole('tab', { name: /^Fields/ }).click();
  await page.getByRole('button', { name: 'Details: price', exact: true }).click();
  await ephemeral.selectOption('No');
  await page.locator('.dc-pill-invalid').click();
  await expect(page.getByRole('button', { name: 'Details: id', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.dc-detail .dc-issue')).toContainText("Key 'id' is ephemeral, but other properties are stored");
  await ephemeral.selectOption('No');
  await expect(page.locator('.dc-pill')).toContainText('Valid');
  expect(errors).toEqual([]);
});

test('what a document says against the specification is shown where it is, and can be taken away', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const rules = [{ type: 'immutable' }];
  await load(page, {
    name: 'Orders',
    models: [
      { name: 'Address', authority: 'client', ephemeral: false, properties: [
        { name: 'street', type: 'String', authority: 'client', rules }, { name: 'city', type: 'String', ephemeral: false, rules }] },
      { name: 'Order', properties: [
        { name: 'id', type: 'String', key: true, ephemeral: true }, { name: 'to', type: '@Address', key: true },
        { name: 'note', type: 'String', relation: { as: 'note' } }] },
    ],
  });
  const issues = page.locator('.dc-main .dc-issues').first().locator('.dc-issue');
  await expect(page.locator('.dc-pill')).toContainText('7 errors');

  // Who may set a value, and whether it is stored, is said by the property that holds it
  await expect(issues).toHaveCount(4);
  await issues.filter({ hasText: "Value model 'Address' declares an authority" }).getByRole('button').click();
  await expect(page.getByRole('tab', { name: 'Settings', exact: true })).toHaveAttribute('aria-selected', 'true');
  await choice(page, 'Authority').selectOption('');
  await expect(choice(page, 'Authority')).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Ephemeral', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Ephemeral', exact: true })).toHaveCount(0);
  await issues.filter({ hasText: "Property 'Address.street'" }).getByRole('button').click();
  await choice(page, 'Authority').selectOption('');
  await expect(choice(page, 'Authority')).toHaveCount(0);
  await page.getByRole('button', { name: 'Details: city', exact: true }).click();
  await choice(page, 'Ephemeral').selectOption('');
  await expect(choice(page, 'Ephemeral')).toHaveCount(0);
  await expect(page.locator('.dc-main .dc-issue')).toHaveCount(0);

  await openModel(page, 'Order');
  await expect(issues).toHaveCount(3);
  await row(page, 'to').getByRole('checkbox', { name: 'Key', exact: true }).click();
  await expect(row(page, 'to').getByRole('checkbox', { name: 'Key', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Details: id', exact: true }).click();
  await choice(page, 'Ephemeral').selectOption('');
  await expect(choice(page, 'Ephemeral')).toHaveCount(0);
  await page.getByRole('button', { name: 'Details: note', exact: true }).click();
  await page.getByRole('group', { name: 'Forward name', exact: true }).getByRole('textbox').fill('');
  await expect(page.getByRole('group', { name: 'Relation', exact: true })).toHaveCount(0);
  await expect(page.locator('.dc-pill')).toContainText('Valid');
  expect(errors).toEqual([]);
});

test('on a phone the details of a field and the target of a mapping can be read whole', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 2000 });
  await page.getByRole('button', { name: 'Details: price', exact: true }).click();
  const main = await page.locator('.dc-main').boundingBox();
  for (const name of ['Description', 'Authority', 'Ephemeral', 'Searchable', 'Sensitivity', 'Unit', 'Rules']) {
    const box = await page.locator('.dc-detail').getByRole('group', { name, exact: true }).boundingBox();
    expect(box.x, name).toBeGreaterThanOrEqual(main.x);
    expect(box.x + box.width, name).toBeLessThanOrEqual(main.x + main.width);
  }
  await page.getByRole('tab', { name: /^Mappings/ }).click();
  const target = page.getByRole('combobox', { name: 'Target', exact: true }).first();
  await target.fill('address.city');
  expect(await target.evaluate((input) => input.scrollWidth <= input.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
