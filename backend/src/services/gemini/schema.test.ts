import { describe, expect, it } from 'vitest';
import { describeSchemaForPrompt, toGeminiSchema, toResponseJsonSchema } from './schema';

describe('toGeminiSchema', () => {
  it('convertit les types en majuscules, ordonne les propriétés et filtre `required`', () => {
    const out = toGeminiSchema({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string', description: 'Nom', minLength: 1 },
        servings: { type: 'integer', minimum: 1, maximum: 20 },
        price: { type: 'number', exclusiveMinimum: 0 },
        vegetarian: { type: 'boolean' },
        tags: { type: 'array', items: { type: 'string' }, maxItems: 5, uniqueItems: true },
      },
      required: ['name', 'servings', 'inconnu'],
    });
    expect(out).toEqual({
      type: 'OBJECT',
      properties: {
        name: { type: 'STRING', description: 'Nom', minLength: 1 },
        servings: { type: 'INTEGER', minimum: 1, maximum: 20 },
        price: { type: 'NUMBER', minimum: 0 },
        vegetarian: { type: 'BOOLEAN' },
        tags: { type: 'ARRAY', items: { type: 'STRING' }, maxItems: 5 },
      },
      propertyOrdering: ['name', 'servings', 'price', 'vegetarian', 'tags'],
      required: ['name', 'servings'],
    });
    expect(JSON.stringify(out)).not.toMatch(/additionalProperties|\$schema|uniqueItems|exclusiveMinimum/);
  });

  it('traduit type [x, null] et enum contenant null en nullable', () => {
    expect(toGeminiSchema({ type: ['string', 'null'], description: 'Note' })).toEqual({ type: 'STRING', nullable: true, description: 'Note' });
    expect(toGeminiSchema({ type: ['integer', 'null'], minimum: 0 })).toEqual({ type: 'INTEGER', nullable: true, minimum: 0 });
    expect(toGeminiSchema({ enum: ['g', 'ml', null] })).toEqual({ type: 'STRING', nullable: true, enum: ['g', 'ml'], format: 'enum' });
  });

  it('garde les énumérations de chaînes et reporte les autres dans la description', () => {
    expect(toGeminiSchema({ type: 'string', enum: ['lunch', 'dinner'] })).toEqual({ type: 'STRING', enum: ['lunch', 'dinner'], format: 'enum' });
    const num = toGeminiSchema({ type: 'integer', enum: [1, 2, 3], description: 'Jour' });
    expect(num.type).toBe('INTEGER');
    expect(num.enum).toBeUndefined();
    expect(num.description).toBe('Jour (valeurs possibles : 1, 2, 3)');
    expect(toGeminiSchema({ const: 'recette' })).toEqual({ type: 'STRING', enum: ['recette'], format: 'enum' });
  });

  it('limite les formats et ajoute une indication pour les dates', () => {
    expect(toGeminiSchema({ type: 'string', format: 'date-time' })).toEqual({ type: 'STRING', format: 'date-time' });
    expect(toGeminiSchema({ type: 'string', format: 'date' })).toEqual({ type: 'STRING', description: 'date au format AAAA-MM-JJ' });
    expect(toGeminiSchema({ type: 'string', format: 'date', description: 'Péremption' })).toEqual({
      type: 'STRING',
      description: 'Péremption (date au format AAAA-MM-JJ)',
    });
    expect(toGeminiSchema({ type: 'string', format: 'hostname' })).toEqual({ type: 'STRING' });
  });

  it('transforme oneOf en anyOf et simplifie les unions avec null', () => {
    expect(toGeminiSchema({ oneOf: [{ type: 'string' }, { type: 'number' }] })).toEqual({ anyOf: [{ type: 'STRING' }, { type: 'NUMBER' }] });
    expect(toGeminiSchema({ anyOf: [{ type: 'string', maxLength: 10 }, { type: 'null' }], description: 'Marque' })).toEqual({
      type: 'STRING',
      maxLength: 10,
      nullable: true,
      description: 'Marque',
    });
    expect(toGeminiSchema({ type: ['string', 'number'] })).toEqual({ anyOf: [{ type: 'STRING' }, { type: 'NUMBER' }] });
  });

  it('résout les $ref locaux ($defs, definitions) et coupe les cycles', () => {
    const out = toGeminiSchema({
      type: 'object',
      $defs: { ingredient: { type: 'object', properties: { label: { type: 'string' } }, required: ['label'] } },
      definitions: { unit: { type: 'string', enum: ['g', 'piece'] } },
      properties: {
        ingredients: { type: 'array', items: { $ref: '#/$defs/ingredient' } },
        unit: { $ref: '#/definitions/unit', description: 'Unité' },
      },
    });
    expect(out.properties?.ingredients).toEqual({
      type: 'ARRAY',
      items: { type: 'OBJECT', properties: { label: { type: 'STRING' } }, propertyOrdering: ['label'], required: ['label'] },
    });
    expect(out.properties?.unit).toEqual({ type: 'STRING', enum: ['g', 'piece'], format: 'enum', description: 'Unité' });
    expect(JSON.stringify(out)).not.toContain('$ref');
    expect(JSON.stringify(out)).not.toContain('$defs');

    const recursive = toGeminiSchema({
      $defs: { node: { type: 'object', properties: { name: { type: 'string' }, children: { type: 'array', items: { $ref: '#/$defs/node' } } } } },
      $ref: '#/$defs/node',
    });
    expect(recursive.type).toBe('OBJECT');
    expect(recursive.properties?.children?.items).toEqual({ description: 'structure libre' });
  });

  it('fusionne allOf et déduit les types implicites', () => {
    const out = toGeminiSchema({
      allOf: [
        { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] },
        { properties: { b: { type: 'number' } }, required: ['b'] },
      ],
    });
    expect(out).toEqual({
      type: 'OBJECT',
      properties: { a: { type: 'STRING' }, b: { type: 'NUMBER' } },
      propertyOrdering: ['a', 'b'],
      required: ['a', 'b'],
    });
    expect(toGeminiSchema({ properties: { x: { type: 'boolean' } } }).type).toBe('OBJECT');
    expect(toGeminiSchema({ items: { type: 'string' } }).type).toBe('ARRAY');
  });
});

describe('toResponseJsonSchema / describeSchemaForPrompt', () => {
  it('retire les méta-données de premier niveau et garde le reste intact', () => {
    const schema = { $schema: 'x', $id: 'y', type: 'object', properties: { a: { type: ['string', 'null'] } }, additionalProperties: false };
    expect(toResponseJsonSchema(schema)).toEqual({ type: 'object', properties: { a: { type: ['string', 'null'] } }, additionalProperties: false });
    expect(describeSchemaForPrompt(schema)).toBe('{"type":"object","properties":{"a":{"type":["string","null"]}},"additionalProperties":false}');
  });
});
