import { BadRequestException } from '@nestjs/common';
import { assertAcyclic } from './test-suites.service';

describe('assertAcyclic', () => {
  it('accepts chains', () => {
    expect(() => assertAcyclic([{ key: 'a' }, { key: 'b', dependsOnKey: 'a' }, { key: 'c', dependsOnKey: 'b' }])).not.toThrow();
  });
  it('rejects cycles and unknown deps', () => {
    expect(() => assertAcyclic([{ key: 'a', dependsOnKey: 'b' }, { key: 'b', dependsOnKey: 'a' }])).toThrow(BadRequestException);
    expect(() => assertAcyclic([{ key: 'a', dependsOnKey: 'zzz' }])).toThrow(/unknown/);
  });
});
