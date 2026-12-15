import { BadRequestException } from '@nestjs/common';
import { decycle, decycleWithinBudget } from './spec-loader';

// Not used by the functions under test: an ESM-only package Jest cannot parse, and a module that loads env config.
jest.mock('@apidevtools/swagger-parser', () => ({}));
jest.mock('../../common/infra/outbound', () => ({}));

/** n levels, each object holding `width` links to the next shared object: tree expansion is width^n. */
function crossLinked(levels: number, width: number) {
  let node: Record<string, unknown> = { type: 'string' };
  for (let i = 0; i < levels; i++)
    node = {
      type: 'object',
      properties: Object.fromEntries(Array.from({ length: width }, (_, k) => [`p${k}`, node])),
    };
  return node;
}

describe('decycle', () => {
  it('replaces cycles with a placeholder', () => {
    const a: Record<string, unknown> = { name: 'a' };
    a.self = a;
    expect(decycle(a)).toEqual({ name: 'a', self: { $ref: '#circular' } });
  });

  it('keeps arrays as arrays at the depth limit', () => {
    expect(decycle({ anyOf: [{ type: 'string' }], required: ['id'] }, 0)).toEqual({
      anyOf: [{ $ref: '#circular' }],
      required: ['id'],
    });
  });
});

describe('decycleWithinBudget', () => {
  it('keeps small documents intact', () => {
    const doc = crossLinked(3, 2);
    expect(decycleWithinBudget(doc)).toEqual(JSON.parse(JSON.stringify(doc)));
  });

  it('shrinks depth instead of exploding on heavily shared schemas', () => {
    const out = decycleWithinBudget(crossLinked(30, 4), 100_000);
    expect(JSON.stringify(out)).toContain('#circular');
  });

  it('rejects documents that do not fit even at the smallest depth', () => {
    expect(() => decycleWithinBudget(crossLinked(30, 4), 10)).toThrow(BadRequestException);
  });
});
