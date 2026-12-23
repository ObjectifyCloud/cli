/**
 * Writes the TypeScript types of one project's tables. The dashboard's "Download types" button and
 * `objectify types` both use this file: ui/src/api-ext/table-types.ts and cli/src/sdk/table-types.ts are copies
 * (a test in each keeps them the same), so it imports nothing.
 */

/** A column as GET /v1/object-types/:id/properties returns it. */
export interface ColumnInfo {
  property_id?: string;
  name: string;
  data_type: string;
  /** What a lookup or total holds, for example `currency`. */
  result_type?: string | null;
  is_required?: number | boolean | null;
  is_unique?: number | boolean | null;
  default_value?: unknown;
  validation_json?: string | null;
  settings_json?: string | null;
  settings?: Record<string, unknown> | null;
}

export interface TableInfo {
  name: string;
  columns: ColumnInfo[];
}

const TYPES: Record<string, string> = {
  string: 'string',
  text: 'string',
  email: 'string',
  url: 'string',
  phone: 'string',
  slug: 'string',
  color: 'string',
  richtext: 'string',
  enum: 'string',
  date: 'string',
  datetime: 'string',
  time: 'string',
  number: 'number',
  integer: 'number',
  float: 'number',
  percent: 'number',
  currency: 'number',
  rating: 'number',
  boolean: 'boolean',
  json: 'unknown',
  array: 'unknown[]',
  object: 'Record<string, unknown>',
};

/** Names an interface cannot have here: built-in types this file or its readers use, and the map at the end. */
const TAKEN = ['Array', 'Boolean', 'Date', 'Error', 'Function', 'Map', 'Number', 'Object', 'Promise', 'Record', 'Set'];

function parsed(json: string | null | undefined): Record<string, unknown> {
  try {
    const rules: unknown = JSON.parse(json ?? 'null');
    return rules && typeof rules === 'object' ? (rules as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Worked out when a record is read, so nobody can write them. */
const CALCULATED = ['lookup', 'rollup', 'formula'];

function typeOf(column: ColumnInfo, columns: ColumnInfo[]): string {
  if (column.data_type === 'formula') return 'string | number | boolean';
  if (CALCULATED.includes(column.data_type)) {
    const result = typeOf({ name: column.name, data_type: column.result_type ?? '' }, []);
    const link = columns.find((c) => c.property_id && c.property_id === column.settings?.relation_property_id);
    // Through a link that can hold several records a lookup is the list of their values; a total is one value.
    const several = column.data_type === 'lookup' && link?.settings?.multiple;
    return several && result !== 'unknown' ? `${result}[]` : result;
  }
  const rules = { ...parsed(column.settings_json), ...parsed(column.validation_json), ...column.settings };
  // A link to another table holds the id of that record, or a list of ids.
  if (column.data_type === 'relation') {
    if (!rules.target_type_id) return 'string | string[]';
    return rules.multiple ? 'string[]' : 'string';
  }

  const base = Object.hasOwn(TYPES, column.data_type) ? TYPES[column.data_type] : 'unknown';
  const choices = Array.isArray(rules.enum_values) ? [...new Set(rules.enum_values.map(String))] : [];
  if (choices.length === 0 || (base !== 'string' && base !== 'number' && column.data_type !== 'array')) return base;
  const union = choices
    .map((choice) =>
      base === 'number' && Number.isFinite(Number(choice)) ? String(Number(choice)) : JSON.stringify(choice),
    )
    .join(' | ');
  return column.data_type === 'array' ? `Array<${union}>` : union;
}

/** `customer-orders` → CustomerOrders. A number is added when two tables would get one name. */
function interfaceName(table: string, used: Set<string>): string {
  const words = table.match(/[A-Za-z0-9]+/g) ?? [];
  let name = words.map((w) => w[0].toUpperCase() + w.slice(1)).join('') || 'Table';
  if (/^\d/.test(name)) name = `Table${name}`;
  if (TAKEN.includes(name) || name === 'Tables') name += 'Row';
  let free = name;
  for (let n = 2; used.has(free); n++) free = `${name}${n}`;
  used.add(free);
  return free;
}

const key = (name: string) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name));
const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/**
 * One interface per table, and the map `Tables` for createObjectify<Tables>(). The same tables always give the same
 * text, so the file can be kept in version control and checked in a pipeline.
 */
export function tableTypes(tables: TableInfo[]): string {
  const used = new Set<string>();
  const sorted = [...tables].sort(byName).map((table) => ({ ...table, type: interfaceName(table.name, used) }));

  const interfaces = sorted.map(({ type, columns }) => {
    const fields = [...columns].sort(byName).map((column) => {
      // A column with a default may be left out when a record is made. Other columns can be empty on any record.
      const required = Boolean(column.is_required) && (column.default_value ?? null) === null;
      const readOnly = CALCULATED.includes(column.data_type);
      const note = `${column.data_type.replace(/[^\w -]/g, '')}${column.is_unique ? ', unique' : ''}${readOnly ? ', read-only' : ''}`;
      const value = typeOf(column, columns);
      return `  /** ${note} */\n  ${readOnly ? 'readonly ' : ''}${key(column.name)}${required ? '' : '?'}: ${value}${required || value === 'unknown' ? '' : ' | null'};\n`;
    });
    return `export interface ${type} {\n${fields.join('')}}\n`;
  });
  const map = sorted.map(({ name, type }) => `  ${key(name)}: ${type};\n`).join('');

  return [
    `// The tables of this Objectify project. Made by "Download types" or \`objectify types\`: make it again after a\n// change to the tables, do not edit it.\n`,
    ...interfaces,
    `/** Use as createObjectify<Tables>(): records('…') then knows the tables and their columns. */\nexport interface Tables {\n${map}}\n`,
  ].join('\n');
}
