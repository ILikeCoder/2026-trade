import { BadRequestException } from '@nestjs/common';
import { existsSync, realpathSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, relative, resolve, sep } from 'node:path';

function importRoots(): string[] {
  const configured = process.env.TRADE_IMPORT_ROOTS?.trim();
  if (configured)
    return configured
      .split(delimiter)
      .map((root) => root.trim())
      .filter(Boolean);

  const backend = resolve(__dirname, '../..');
  const workspace = resolve(backend, '../..');
  return [
    existsSync(join(workspace, 'pnpm-workspace.yaml')) ? workspace : backend,
    join(homedir(), 'Desktop'),
  ];
}

// 使用真实路径检查边界：相同前缀的兄弟目录、指向目录外的链接都不能越界。
export function statementDirectory(input: unknown, extension: '.xlsx' | '.xml') {
  if (typeof input !== 'string' || !input.trim() || input.includes('\0')) {
    throw new BadRequestException('请提供有效的对账单目录');
  }
  try {
    const path = input.trim();
    const dir = realpathSync(path.startsWith('~/') ? join(homedir(), path.slice(2)) : path);
    const allowed = importRoots().some((root) => {
      if (!existsSync(root)) return false;
      const sub = relative(realpathSync(root), dir);
      return sub !== '..' && !sub.startsWith('..' + sep) && !isAbsolute(sub);
    });
    if (!allowed) throw new BadRequestException('对账单目录不在允许导入的范围内');

    const entries = readdirSync(dir, { withFileTypes: true }).filter((file) =>
      file.name.toLowerCase().endsWith(extension),
    );
    if (entries.some((file) => !file.isFile())) {
      throw new BadRequestException('对账单必须是普通文件，不能是链接或目录');
    }
    return { dir, files: entries.map((file) => file.name).sort() };
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw new BadRequestException('对账单目录不存在或不可读');
  }
}
