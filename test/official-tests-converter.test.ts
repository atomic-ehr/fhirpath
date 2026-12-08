import { describe, expect, it } from 'bun:test';
import { FhirXmlConverter, findPackageDir } from '../tools/official-tests/fhir-xml';

// The FHIR XML -> JSON converter of tools/official-tests.ts, on its own. It needs the R4 core package unpacked
// (the engine's canonical-manager cache or ~/.fhir/packages); without it the suite is skipped.
let dir: string | undefined;
try {
  dir = findPackageDir('hl7.fhir.r4.core', '4.0.1', ['./tmp/.fhir-cache']);
} catch {
  dir = undefined;
}

describe.skipIf(!dir)('FHIR XML to JSON converter', () => {
  const c = dir ? new FhirXmlConverter(dir) : undefined;
  const conv = (xml: string) => c!.convert(xml);

  it('makes repeating elements arrays, also with one occurrence', () => {
    const r = conv('<Patient xmlns="http://hl7.org/fhir"><name><given value="A"/></name><gender value="male"/></Patient>');
    expect(r.json).toEqual({ resourceType: 'Patient', name: [{ given: ['A'] }], gender: 'male' });
    expect(r.issues).toEqual([]);
  });

  it('types booleans, integers and decimals by the model, strings stay strings', () => {
    const r = conv(`<Patient xmlns="http://hl7.org/fhir"><active value="true"/><multipleBirthInteger value="2"/>
      <address><postalCode value="3999"/></address><birthDate value="1974-12-25"/></Patient>`);
    expect(r.json).toEqual({ resourceType: 'Patient', active: true, multipleBirthInteger: 2, address: [{ postalCode: '3999' }], birthDate: '1974-12-25' });
  });

  it('puts id and extensions of primitives in _field, aligned with the values', () => {
    const r = conv(`<Patient xmlns="http://hl7.org/fhir"><name><given value="A"/><given id="g2">
      <extension url="u"><valueString value="x"/></extension></given></name>
      <birthDate value="2000"><extension url="b"><valueDateTime value="2000-01-01T10:00:00Z"/></extension></birthDate></Patient>`);
    expect(r.json).toEqual({
      resourceType: 'Patient',
      name: [{ given: ['A', null], _given: [null, { id: 'g2', extension: [{ url: 'u', valueString: 'x' }] }] }],
      birthDate: '2000',
      _birthDate: { extension: [{ url: 'b', valueDateTime: '2000-01-01T10:00:00Z' }] },
    });
  });

  it('keeps xhtml as a string, and converts contained resources and choice types', () => {
    const r = conv(`<Observation xmlns="http://hl7.org/fhir"><text><status value="generated"/><div xmlns="http://www.w3.org/1999/xhtml"><p>a <b>b</b></p></div></text>
      <contained><Patient><id value="p1"/></Patient></contained><status value="final"/>
      <code><text value="t"/></code><valueQuantity><value value="1.50"/><unit value="mg"/></valueQuantity></Observation>`);
    expect(r.json).toEqual({
      resourceType: 'Observation',
      text: { status: 'generated', div: '<div xmlns="http://www.w3.org/1999/xhtml"><p>a <b>b</b></p></div>' },
      contained: [{ resourceType: 'Patient', id: 'p1' }],
      status: 'final',
      code: { text: 't' },
      valueQuantity: { value: 1.5, unit: 'mg' },
    });
    expect(r.issues).toEqual([{ path: 'Observation.valueQuantity[0].value[0]', kind: 'decimal-lexical-form-lost', detail: '1.50 -> 1.5' }]);
  });

  it('follows contentReference (Questionnaire.item.item) and reports what JSON cannot carry', () => {
    const r = conv(`<Questionnaire xmlns="http://hl7.org/fhir"><status value="draft"/><item><linkId value="1"/><type value="group"/>
      <item><linkId value="1.1"/><type value="decimal"/><initialDecimal value="1e999"/></item></item><bogus value="x"/></Questionnaire>`);
    expect((r.json as { item: Array<{ item: unknown[] }> }).item[0]!.item).toEqual([{ linkId: '1.1', type: 'decimal' }]);
    expect(r.issues.map((i) => i.kind).sort()).toEqual(['unknown-element', 'unknown-element']);
  });

  it('refuses a document that is not FHIR', () => {
    expect(() => conv('<ClinicalDocument xmlns="urn:hl7-org:v3"/>')).toThrow('not a FHIR XML document');
  });
});
