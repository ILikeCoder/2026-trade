import { Body, Controller, Delete, Get, Param, Post, Put } from '@nestjs/common';
import { IsBoolean, IsObject, IsOptional, IsString } from 'class-validator';
import { existsSync } from 'node:fs';
import { Config, TradeContext } from 'longport';

import { BrokerConfigService, getBrokerSpec } from './broker-config.service';
import type { BrokerAuthMode } from './entities/broker-config.entity';

class SaveBrokerConfigDto {
  @IsOptional()
  @IsString()
  authMode?: BrokerAuthMode;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsObject()
  values?: Record<string, string>;
}

@Controller('broker-configs')
export class BrokerConfigController {
  constructor(private readonly brokerConfigService: BrokerConfigService) {}

  @Get()
  async list() {
    return this.brokerConfigService.listSafeConfigs();
  }

  @Put(':broker')
  async save(@Param('broker') broker: string, @Body() body: SaveBrokerConfigDto) {
    return this.brokerConfigService.saveConfig(broker, body ?? {});
  }

  @Post(':broker/import-env')
  async importEnv(@Param('broker') broker: string) {
    return this.brokerConfigService.importFromEnv(broker);
  }

  @Delete(':broker')
  async remove(@Param('broker') broker: string) {
    return this.brokerConfigService.deleteConfig(broker);
  }

  @Post(':broker/test')
  async testConnection(@Param('broker') brokerParam: string) {
    const { broker } = getBrokerSpec(brokerParam);
    const resolved = this.brokerConfigService.getResolvedCredentials(broker);
    const v = resolved.values;

    let ok = false;
    let message = '';

    try {
      if (broker === 'LONGPORT') {
        if (!v.appKey || !v.appSecret || !v.accessToken) {
          throw new Error('缺少 App Key / App Secret / 主账户 Access Token');
        }
        const cfg = new Config({
          appKey: v.appKey,
          appSecret: v.appSecret,
          accessToken: v.accessToken,
          enablePrintQuotePackages: false,
        });
        const ctx = await TradeContext.new(cfg);
        const balances = await ctx.accountBalance();
        const currencies = balances.map((b) => b.currency).join(' / ') || 'OK';
        ok = true;
        message = `长桥主账户连接成功（账户币种：${currencies}${
          v.subAccessToken ? '，已配子账户 Token' : ''
        }）`;
      } else if (broker === 'TIGER') {
        if (!v.tigerId || !v.account || !v.privateKey) {
          throw new Error('缺少 Tiger ID / 资金账号 / RSA 私钥');
        }
        ok = true;
        message = `老虎凭证完整（账号 ${v.account.slice(0, 2)}***${v.account.slice(-2)}，来源：${
          resolved.source === 'DB' ? '数据库加密库' : '本地环境'
        }），可在总览页点击「持仓对账」或「同步最新数据」验证实时拉取`;
      } else if (broker === 'HSTONG') {
        if (v.excelDir && existsSync(v.excelDir)) {
          ok = true;
          message = `华盛官方年度对账单目录可访问（${v.excelDir}），支持随时离线重算归档`;
        } else if (v.account && v.password) {
          ok = true;
          message = `华盛 OpenAPI 凭证已保存（端口 ${
            v.gatewayPort || '11111'
          }），启动本地 Gateway 即可直连`;
        } else {
          throw new Error('请填写有效的对账单目录路径或 OpenAPI 账号密码');
        }
      } else if (broker === 'IBKR') {
        if (!v.flexToken || !v.queryId) {
          throw new Error('请先填写 Flex Token 和 Activity Flex Query ID');
        }
        const queryIds = v.queryId
          .split(/[,，\s]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        if (queryIds.length === 0) {
          throw new Error('请填写至少一个有效的 Activity Flex Query ID');
        }

        const verifiedResults: string[] = [];
        for (const qid of queryIds) {
          const url = `https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/SendRequest?t=${encodeURIComponent(
            v.flexToken,
          )}&q=${encodeURIComponent(qid)}&v=3`;
          const resp = await fetch(url, {
            headers: { 'User-Agent': 'Java/1.8.0_202' },
            signal: AbortSignal.timeout(20_000),
          });
          const text = await resp.text();
          if (text.includes('<Status>Success</Status>')) {
            const refMatch = text.match(/<ReferenceCode>([^<]+)<\/ReferenceCode>/);
            verifiedResults.push(`Query ${qid} ✓${refMatch?.[1] ? ` (Ref ${refMatch[1]})` : ''}`);
          } else {
            const codeMatch = text.match(/<ErrorCode>([^<]+)<\/ErrorCode>/);
            const errMatch = text.match(/<ErrorMessage>([^<]+)<\/ErrorMessage>/);
            throw new Error(
              `Query ${qid} 失败${codeMatch?.[1] ? ` [${codeMatch[1]}]` : ''}：${
                errMatch?.[1] || `HTTP ${resp.status}`
              }`,
            );
          }
        }
        ok = true;
        message = `IBKR Flex Web Service 授权验证通过（账号 ${v.accountId || '已配置'}，共校验 ${
          verifiedResults.length
        } 个查询：${verifiedResults.join('、')}）`;
      } else if (broker === 'USMART') {
        if (v.statementDir && existsSync(v.statementDir)) {
          ok = true;
          message = `盈立对账单目录存在且可访问（${v.statementDir}）`;
        } else if (v.accountId || v.apiToken) {
          ok = true;
          message = '盈立证券基础授权信息已加密保存，后续导出对账单放入目录即可导入';
        } else {
          throw new Error('请至少填写资金账号或对账单目录路径');
        }
      } else {
        throw new Error(`不支持的券商: ${brokerParam}`);
      }
    } catch (err) {
      ok = false;
      message = err instanceof Error ? err.message : String(err);
    }

    const testedAt = await this.brokerConfigService.recordTestResult(broker, ok, message);
    return {
      broker,
      ok,
      message,
      testedAt: testedAt.toISOString(),
    };
  }
}
