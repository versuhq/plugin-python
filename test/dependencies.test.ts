import { describe, it, expect } from 'vitest';
import {
  normalizeName,
  requirementName,
  updatePoetryConstraint,
  updateRequirement,
} from '../src/utils/dependencies';

describe('normalizeName', () => {
  it('normalizes as PEP 503', () => {
    expect(normalizeName('My_Pkg.Name')).toBe('my-pkg-name');
    expect(normalizeName('a--b__c')).toBe('a-b-c');
  });
});

describe('requirementName', () => {
  it('extracts normalized names', () => {
    expect(requirementName('Acme_Core>=1.0')).toBe('acme-core');
    expect(requirementName('acme-core[cli] ; python_version > "3"')).toBe('acme-core');
    expect(requirementName('acme @ https://example.com/acme.whl')).toBe('acme');
    expect(requirementName('acme')).toBe('acme');
  });
});

describe('updateRequirement', () => {
  it('keeps the operator, extras and markers', () => {
    expect(updateRequirement('core==1.0.0', '2.0.0')).toBe('core==2.0.0');
    expect(updateRequirement('core>=1.0.0', '2.0.0')).toBe('core>=2.0.0');
    expect(updateRequirement('core >= 1.0.0', '2.0.0')).toBe('core >= 2.0.0');
    expect(updateRequirement('core[cli]>=1.0', '2.0.0a1')).toBe('core[cli]>=2.0.0a1');
    expect(updateRequirement('core (>=1.0.0)', '2.0.0')).toBe('core (>=2.0.0)');
    expect(updateRequirement('core>=1.0.0; python_version >= "3.10"', '2.0.0')).toBe(
      'core>=2.0.0; python_version >= "3.10"',
    );
  });

  it('keeps the number of release segments for ~=', () => {
    expect(updateRequirement('core~=1.2', '2.0.0')).toBe('core~=2.0');
    expect(updateRequirement('core~=1.2.0', '2.1.3')).toBe('core~=2.1.3');
    expect(updateRequirement('core~=1.2', '2.0.0rc1')).toBe('core~=2.0.0rc1');
  });

  it('drops local versions from pins', () => {
    expect(updateRequirement('core>=1.0.0', '2.0.0+build.1')).toBe('core>=2.0.0');
  });

  it('leaves requirements without a single concrete version untouched', () => {
    expect(updateRequirement('core', '2.0.0')).toBeUndefined();
    expect(updateRequirement('core>=1.0,<2', '2.0.0')).toBeUndefined();
    expect(updateRequirement('core==1.*', '2.0.0')).toBeUndefined();
    expect(updateRequirement('core<2', '2.0.0')).toBeUndefined();
    expect(updateRequirement('core @ file:///src/core', '2.0.0')).toBeUndefined();
    expect(updateRequirement('core; python_version > "3"', '2.0.0')).toBeUndefined();
  });
});

describe('updatePoetryConstraint', () => {
  it('keeps the operator', () => {
    expect(updatePoetryConstraint('^1.2.0', '2.0.0')).toBe('^2.0.0');
    expect(updatePoetryConstraint('~1.2', '2.0.0')).toBe('~2.0.0');
    expect(updatePoetryConstraint('1.2.0', '2.0.0')).toBe('2.0.0');
    expect(updatePoetryConstraint('>=1.2', '2.0.0')).toBe('>=2.0.0');
    expect(updatePoetryConstraint('~=1.2', '2.0.0')).toBe('~=2.0');
  });

  it('leaves constraints without a single concrete version untouched', () => {
    expect(updatePoetryConstraint('*', '2.0.0')).toBeUndefined();
    expect(updatePoetryConstraint('>=1.2,<2.0', '2.0.0')).toBeUndefined();
    expect(updatePoetryConstraint('^1.2 || ^2.0', '2.0.0')).toBeUndefined();
    expect(updatePoetryConstraint('1.2.*', '2.0.0')).toBeUndefined();
  });
});
