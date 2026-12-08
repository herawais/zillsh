import { currentStepOf } from './current-step.js';

describe('currentStepOf', () => {
  it('returns the last task name without its role', () => {
    const log = [
      'PLAY [Deploy an Odoo instance] ***',
      '',
      'TASK [Gathering Facts] ***',
      'ok: [testserver]',
      '',
      "TASK [odoo_instance : Create the instance's user] ***",
      'changed: [testserver]',
      '',
      'TASK [odoo_instance : Install the Python packages of Odoo and the repository] ***',
      'changed: [testserver]',
      '',
    ].join('\n');
    expect(currentStepOf(log)).toBe(
      'Install the Python packages of Odoo and the repository',
    );
    expect(currentStepOf('TASK [Gathering Facts] ***\nok: [testserver]')).toBe(
      'Gathering Facts',
    );
  });

  it('returns null without a TASK line', () => {
    expect(currentStepOf('')).toBeNull();
    expect(
      currentStepOf('PLAY [Deploy an Odoo instance] ***\n  TASK [indented] *'),
    ).toBeNull();
  });

  it("reads only the log's tail", () => {
    const filler = `${'x'.repeat(99)}\n`.repeat(700); // 70,000 characters
    expect(currentStepOf(`TASK [odoo_instance : Early] ***\n${filler}`)).toBe(
      null,
    );
    expect(
      currentStepOf(`TASK [Early] ***\n${filler}TASK [role-x : Late] ***\n`),
    ).toBe('Late');
  });
});
