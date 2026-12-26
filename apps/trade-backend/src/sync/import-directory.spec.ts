import { BadRequestException } from '@nestjs/common';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HstongSyncService } from './hstong-sync.service';
import { IbkrSyncService } from './ibkr-sync.service';
import { statementDirectory } from './import-directory';

describe('Statement imports', () => {
  const parent = mkdtempSync(join(tmpdir(), 'trade-statements-'));
  const allowed = join(parent, 'allowed');
  const other = join(parent, 'allowed-other');
  const originalRoots = process.env.TRADE_IMPORT_ROOTS;

  beforeAll(() => {
    mkdirSync(allowed);
    mkdirSync(other);
    process.env.TRADE_IMPORT_ROOTS = allowed;
  });

  afterAll(() => {
    if (originalRoots === undefined) delete process.env.TRADE_IMPORT_ROOTS;
    else process.env.TRADE_IMPORT_ROOTS = originalRoots;
    rmSync(parent, { force: true, recursive: true });
  });

  it('accepts the local backend directory by default but not the system root', () => {
    delete process.env.TRADE_IMPORT_ROOTS;
    try {
      expect(statementDirectory(__dirname, '.xml').dir).toBe(realpathSync(__dirname));
      expect(() => statementDirectory('/', '.xml')).toThrow(BadRequestException);
    } finally {
      process.env.TRADE_IMPORT_ROOTS = allowed;
    }
  });

  it('resolves valid nested directories and enumerates statement files only', () => {
    const nested = join(allowed, 'data');
    mkdirSync(nested);
    writeFileSync(join(nested, 'broker.xml'), '');
    writeFileSync(join(nested, 'notes.txt'), '');
    expect(statementDirectory(nested, '.xml')).toEqual({
      dir: realpathSync(nested),
      files: ['broker.xml'],
    });
  });

  it('rejects invalid folders, sibling-prefix escapes, and links to folders or individual files', () => {
    const link = join(allowed, 'link');
    symlinkSync(other, link, 'dir');
    for (const path of [undefined, 1, {}, '', '\0', other, link, allowed + '/../allowed-other']) {
      expect(() => statementDirectory(path, '.xml')).toThrow(BadRequestException);
    }
    for (const ext of ['.xml', '.xlsx'] as const) {
      symlinkSync(join(other, 'external'), join(allowed, 'linked' + ext));
      expect(() => statementDirectory(allowed, ext)).toThrow(BadRequestException);
    }
  });

  it('also rejects a disallowed HSTONG vault fallback or an IBKR import before any parsing', async () => {
    const getResolvedCredentials = jest.fn(() => ({ values: { excelDir: other } }));
    const args = [
      {},
      {},
      {},
      {},
      {},
      { getResolvedCredentials },
    ] as unknown as ConstructorParameters<typeof HstongSyncService>;
    const hstong = new HstongSyncService(...args);
    await expect(hstong.importFromExcelFolder()).rejects.toThrow(BadRequestException);
    expect(getResolvedCredentials).toHaveBeenCalledWith('HSTONG');
    const ibkr = new IbkrSyncService(...args);
    await expect(ibkr.importXmlFolder(other)).rejects.toThrow(BadRequestException);
  });
});
